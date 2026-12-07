/**
 * 物品轨迹事件流（v1.18.0）。
 *
 * 一件物品的「流转」（谁→谁）与「状态」（完好→损坏→…）本质是同一类东西：
 * 带章节锚点的事件。因此用一条统一的事件流记录，同时驱动三个视图：
 *   1. 流转链：历任持有者
 *   2. 状态时间线：这件物品的生命史
 *   3. 当前快照：最后一条流转 / 状态事件
 *
 * 落盘：物品 md 末尾的 ```mazi-item-timeline JSON 代码块（与雪花板同惯例）。
 * 正文是唯一真源，不写 frontmatter，不污染 Bases 列。
 */

import { parseMaziJson } from './maziBlock'

export const ITEM_TIMELINE_BLOCK = 'mazi-item-timeline'
export const ITEM_TIMELINE_PATTERN = new RegExp(
  '```' + ITEM_TIMELINE_BLOCK + '\\s*\\n([\\s\\S]*?)```'
)

export type ItemEventType = 'transfer' | 'state'

export interface ItemEvent {
  /** 事件 ID，e-xxxxxxxx */
  id: string
  /** 流转 / 状态 */
  type: ItemEventType
  /** 章节锚点（章节 basename，可空） */
  chapter: string
  /** 前值：流转=原持有者，状态=原状态 */
  from: string
  /** 后值：流转=新持有者，状态=新状态 */
  to: string
  /** 原因 / 说明 */
  reason: string
}

export interface ItemTimeline {
  version: 1
  events: ItemEvent[]
}

/** 生成一个短事件 ID（不依赖 obsidian，便于纯函数测试） */
export function makeItemEventId(): string {
  const s = Math.random().toString(36).slice(2, 10)
  return `e-${s}`
}

/** 从物品 md 全文解析事件流：无块 / 损坏 / 结构异常都返回空数组，绝不抛错 */
export function parseItemTimeline(text: string): ItemEvent[] {
  const m = text.match(ITEM_TIMELINE_PATTERN)
  if (!m) return []
  const data = parseMaziJson<ItemTimeline>(m[1])
  if (!data || !Array.isArray(data.events)) return []
  return data.events
    .filter((e): e is ItemEvent => !!e && typeof e === 'object')
    .map((e) => ({
      id: typeof e.id === 'string' && e.id ? e.id : makeItemEventId(),
      type: e.type === 'state' ? 'state' : 'transfer',
      chapter: typeof e.chapter === 'string' ? e.chapter : '',
      from: typeof e.from === 'string' ? e.from : '',
      to: typeof e.to === 'string' ? e.to : '',
      reason: typeof e.reason === 'string' ? e.reason : ''
    }))
}

/** 单条事件的文本摘要（用于列表/日志展示） */
export function describeEvent(e: ItemEvent): string {
  const arrow = e.from && e.to ? `${e.from} → ${e.to}` : e.to || e.from
  const head = e.type === 'transfer' ? '流转' : '状态'
  return `${head}：${arrow || '—'}`
}

/** 当前持有者：最后一条流转事件的 to */
export function currentOwner(events: ItemEvent[]): string {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'transfer') return events[i].to
  }
  return ''
}

/** 当前状态：最后一条状态事件的 to */
export function currentState(events: ItemEvent[]): string {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'state') return events[i].to
  }
  return ''
}

/** 流转链：按时间顺序的持有者节点（含起点） */
export function transferChain(events: ItemEvent[]): string[] {
  const out: string[] = []
  for (const e of events) {
    if (e.type !== 'transfer') continue
    if (e.from && out[out.length - 1] !== e.from && !out.includes(e.from)) out.push(e.from)
    if (e.to && out[out.length - 1] !== e.to) out.push(e.to)
  }
  return out
}

/** 状态时间线：按时间顺序的状态节点（含起点） */
export function stateChain(events: ItemEvent[]): string[] {
  const out: string[] = []
  for (const e of events) {
    if (e.type !== 'state') continue
    if (e.from && out[out.length - 1] !== e.from && !out.includes(e.from)) out.push(e.from)
    if (e.to && out[out.length - 1] !== e.to) out.push(e.to)
  }
  return out
}

/** 删除事件后重新编号 / 规范化：过滤空壳、去重 ID、保证合法 type */
export function normalizeEvents(events: ItemEvent[]): ItemEvent[] {
  const seen = new Set<string>()
  return events
    .filter((e) => !!e && (e.from || e.to || e.reason))
    .map((e) => {
      let id = e.id
      if (!id || seen.has(id)) id = makeItemEventId()
      seen.add(id)
      return {
        id,
        type: e.type === 'state' ? 'state' as ItemEventType : 'transfer' as ItemEventType,
        chapter: e.chapter || '',
        from: e.from || '',
        to: e.to || '',
        reason: e.reason || ''
      }
    })
}

/** 把事件流序列化成 md 代码块（含结尾换行）。无事件返回空串。 */
export function buildTimelineBlock(events: ItemEvent[]): string {
  if (events.length === 0) return ''
  const data: ItemTimeline = { version: 1, events: normalizeEvents(events) }
  return '```' + ITEM_TIMELINE_BLOCK + '\n' + JSON.stringify(data) + '\n```\n'
}

/**
 * 用事件流更新 md 正文里的轨迹块：有旧块则整块替换，无块则追加到末尾。
 * 无事件时移除旧块。始终保证块前后有空行，不影响其它正文。
 */
export function upsertTimelineBlock(text: string, events: ItemEvent[]): string {
  const block = buildTimelineBlock(events)
  const without = text.replace(ITEM_TIMELINE_PATTERN, '').replace(/\n{3,}/g, '\n\n')
  if (!block) return without.replace(/\s+$/, '') + '\n'
  return without.replace(/\s+$/, '') + '\n\n' + block
}
