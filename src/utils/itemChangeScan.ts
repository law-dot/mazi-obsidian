import { t } from '../i18n'
/**
 * 物品改变扫描（v1.20.0）—— 一致性面板 AI 分析的一个专用维度。
 *
 * 职责边界（用户拍板）：
 * - AI 只做「物品改变扫描」：从正文找出物品易手(transfer) 或 属性/性状/功能改变(state)。
 * - 不判定矛盾、不写库、不提取建卡；只出结构化清单，供与作者手工登记的轨迹比对。
 * - 本模块把 AI 报出的「改变声明」与物品卡里的手工轨迹比对，
 *   只保留「正文有改变、但轨迹里没有对应记录」的项，降低噪音。
 *
 * 纯函数：不依赖 obsidian，便于单测。
 */

import type { Issue } from '../consistencyChecker'
import type { ItemEvent } from './itemTimeline'

/** AI 从正文扫描出的一条「物品改变声明」 */
export interface ItemChangeClaim {
  /** 物品名（须与库内登记名或别称一致，解析后由调用方校正） */
  item: string
  /** 改变类型：流转 / 状态 */
  kind: 'transfer' | 'state'
  /** 章节 basename（可空） */
  chapter: string
  /** 从什么 → 变成什么，如「沈砚 → 柳青」或「完好 → 断为两截」 */
  change: string
  /** 原句证据 */
  evidence: string
}

/** 一件物品供 AI 比对的轨迹摘要 */
export interface ItemTrackSummary {
  name: string
  aliases: string[]
  owner: string
  ability: string
  /** 手工轨迹事件 */
  events: ItemEvent[]
}

/**
 * 解析 AI 返回的物品改变声明。容错去 ```json 包裹，只取数组，
 * 字段做长度截断，非法 kind 归入 state。纯函数。
 */
export function parseItemChangeClaims(text: string): ItemChangeClaim[] {
  if (!text || !text.trim()) return []
  let raw = text.trim()
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) raw = fence[1].trim()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: ItemChangeClaim[] = []
  for (const v of parsed) {
    if (!v || typeof v !== 'object') continue
    const o = v as Record<string, unknown>
    const item = typeof o.item === 'string' ? o.item.trim() : ''
    if (!item) continue
    out.push({
      item: item.slice(0, 40),
      kind: o.kind === 'transfer' ? 'transfer' : 'state',
      chapter: typeof o.chapter === 'string' ? o.chapter.trim().slice(0, 80) : '',
      change: typeof o.change === 'string' ? o.change.trim().slice(0, 120) : '',
      evidence: typeof o.evidence === 'string' ? o.evidence.trim().slice(0, 300) : ''
    })
  }
  return out
}

/** 名称归一：登记名或别称命中即视为同一件物品 */
function matchItem(claimName: string, summaries: ItemTrackSummary[]): ItemTrackSummary | null {
  const key = (claimName || '').trim()
  if (!key) return null
  for (const s of summaries) {
    if (s.name === key) return s
    if ((s.aliases || []).some((a) => a && a === key)) return s
  }
  // 退化：包含匹配（AI 可能写「青云古剑」而登记名「青云剑」），仅在唯一命中时采纳
  const loose = summaries.filter(
    (s) =>
      (s.name && (s.name.includes(key) || key.includes(s.name))) ||
      (s.aliases || []).some((a) => a && (a.includes(key) || key.includes(a)))
  )
  return loose.length === 1 ? loose[0] : null
}

/**
 * 把「X → Y」拆成两端。兼容 → / -> / 变成 / 转为 等分隔。
 */
function splitChange(change: string): { from: string; to: string } {
  const parts = (change || '').split(/\s*(?:→|->|变为|变成|转为|沦为)\s*/)
  if (parts.length < 2) return { from: '', to: (change || '').trim() }
  return { from: parts[0].trim(), to: parts.slice(1).join(' → ').trim() }
}

/**
 * 判断一条 AI 改变声明是否已在手工轨迹里登记。
 * 比对策略（保守，宁可漏报）：必须「起点对起点、终点对终点」整条对应才算已登记。
 * 只看单端点会把「沈砚→柳青」之后的「柳青→赵无极」误当成重复（柳青是正常的中转），故两端都要对上。
 * 端点值长度≥2 才参与匹配，避免单字误命中；用互相包含容忍表述差异。
 */
function isClaimRecorded(claim: ItemChangeClaim, track: ItemTrackSummary | null): boolean {
  if (!track) return false
  const { from, to } = splitChange(claim.change)
  if (!from || !to) return false
  const same = (a: string, b: string): boolean => {
    const x = (a || '').trim(), y = (b || '').trim()
    if (x.length < 2 || y.length < 2) return x === y && x.length > 0
    return x.includes(y) || y.includes(x)
  }
  for (const ev of track.events || []) {
    if (ev.type !== claim.kind) continue
    if (same(from, ev.from) && same(to, ev.to)) return true
  }
  return false
}

/**
 * 把 AI 改变声明与手工轨迹比对，只保留「正文有改变但轨迹没记」的项，输出 Issue[]。
 * 无轨迹的物品：AI 报出的改变一律视为未记录（本来就没登记任何轨迹）。
 */
export function filterUnrecordedChanges(
  claims: ItemChangeClaim[],
  summaries: ItemTrackSummary[]
): Issue[] {
  const issues: Issue[] = []
  const seen = new Set<string>()
  for (const claim of claims) {
    const track = matchItem(claim.item, summaries)
    if (isClaimRecorded(claim, track)) continue
    const label = track?.name || claim.item
    const kindLabel = t(claim.kind === 'transfer' ? 'm.itemScan.kind.transfer' : 'm.itemScan.kind.state')
    const key = `${label}|${claim.kind}|${claim.change}`
    if (seen.has(key)) continue
    seen.add(key)
    const detailParts: string[] = []
    if (claim.chapter) detailParts.push(t('m.itemScan.chapter', { chapter: claim.chapter }))
    if (claim.change) detailParts.push(t('m.itemScan.change', { change: claim.change }))
    if (claim.evidence) detailParts.push(t('m.itemScan.evidence', { evidence: claim.evidence }))
    issues.push({
      type: '物品改变未记录',
      severity: 'warning',
      message: t('m.itemScan.message', { label, kind: kindLabel }),
      filePath: claim.chapter,
      detail: detailParts.join(' · ')
    })
  }
  return issues
}
