import { Notice } from 'obsidian'

/**
 * mazi-* 代码块的 JSON 读写保护工具。
 *
 * 背景：用户手改笔记里的 mazi 代码块时若写错一个逗号，JSON.parse 会抛错。
 * 旧逻辑静默 return []，面板显示为空，随后任意写入操作会用 [] 覆盖原文，
 * 造成真实数据丢失。这里统一：解析失败时弹 Notice + 记日志，且 save 前校验
 * 现有块是否损坏，损坏则拒绝写入。
 */

/** 尝试解析 JSON，失败返回 null（不弹提示，供纯判断用）。 */
export function parseMaziJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

/** 笔记中是否存在 mazi 块且其 JSON 语法损坏（无块不算损坏）。 */
export function isMaziBlockCorrupt(text: string, pattern: RegExp): boolean {
  const match = text.match(pattern)
  if (!match) return false
  return parseMaziJson(match[1]) === null
}

/** 同类提示 60 秒内只弹一次，避免面板反复刷新时 Notice 无限堆叠 */
const lastNotified = new Map<string, number>()

function notifyThrottled(key: string, message: string): void {
  const now = Date.now()
  if (now - (lastNotified.get(key) ?? 0) < 60_000) return
  lastNotified.set(key, now)
  new Notice(message, 8000)
}

/** load 路径：解析失败时通知用户数据已损坏、已暂停写入。 */
export function warnMaziCorrupt(label: string, err?: unknown): void {
  notifyThrottled(
    `corrupt:${label}`,
    `码字助手：${label} 数据损坏（JSON 语法错误），已暂停自动写入以保护原文。` +
      '请修复笔记中对应代码块后重试。'
  )
  console.error(`[mazi] ${label} JSON 解析失败：`, err ?? '(详见上下文)')
}

/** save 路径：现有块损坏时拒绝覆盖，给用户明确反馈。 */
export function warnMaziSaveBlocked(label: string): void {
  notifyThrottled(
    `save:${label}`,
    `码字助手：${label} 数据已损坏，本次写入被拒绝以保护原文。` +
      '请先修复代码块语法再操作。'
  )
  console.error(`[mazi] ${label} 写入被拒绝：现有 mazi 块 JSON 损坏`)
}
