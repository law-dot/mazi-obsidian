import { TFile } from 'obsidian'
import type { CompletionKind } from './completionIndex'

/** 可以参与正文链接的条目（只包含主名与已登记别称） */
export interface LinkTarget {
  kind: Extract<CompletionKind, 'character' | 'scene' | 'item' | 'dictionary'>
  /** 主名，写入链接的目标 */
  name: string
  /** 正文中实际出现的字面：主名或别称 */
  literal: string
  /** 替换后的链接文本 */
  insert: string
}

export interface LinkOccurrence {
  target: LinkTarget
  count: number
  samples: string[]
  /** 名称≥3 字或出现≥2 次，默认勾选 */
  confident: boolean
}

export interface ChapterLinkScan {
  file: TFile
  chapter: string
  occurrences: LinkOccurrence[]
}

const MASK_CODE_BLOCK = /```[\s\S]*?```/g
const MASK_INLINE_CODE = /`[^`\n]*`/g
const MASK_WIKILINK = /!?\[\[[^\]]*\]\]/g
const MASK_MD_LINK = /!?\[[^\]]*\]\([^)]*\)/g

/** 把 frontmatter 与正文分开，正文索引从 0 开始 */
export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const match = raw.match(/^---\n[\s\S]*?\n---\n?/)
  if (!match) return { frontmatter: '', body: raw }
  return {
    frontmatter: match[0],
    body: raw.slice(match[0].length)
  }
}

/** 用空格遮蔽代码块、行内代码、已有链接，保留字符位置 */
function maskBody(body: string): string {
  return body
    .replace(MASK_CODE_BLOCK, (text) => ' '.repeat(text.length))
    .replace(MASK_INLINE_CODE, (text) => ' '.repeat(text.length))
    .replace(MASK_WIKILINK, (text) => ' '.repeat(text.length))
    .replace(MASK_MD_LINK, (text) => ' '.repeat(text.length))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 建立 字面 → 条目 的映射；同一字面对应多个条目时视为歧义 */
export function buildLiteralMap(
  targets: LinkTarget[]
): Map<string, LinkTarget[]> {
  const map = new Map<string, LinkTarget[]>()
  for (const target of targets) {
    if (!target.literal || target.literal.length < 2) continue
    const list = map.get(target.literal) || []
    if (!list.some((item) => item.kind === target.kind && item.name === target.name)) {
      list.push(target)
    }
    map.set(target.literal, list)
  }
  return map
}

/** 扫描单章正文，返回可转链接的出现项 */
export function scanChapter(
  file: TFile,
  chapter: string,
  body: string,
  literalMap: Map<string, LinkTarget[]>
): ChapterLinkScan {
  const masked = maskBody(body)
  const literals = [...literalMap.keys()].sort((a, b) => b.length - a.length)
  if (literals.length === 0) {
    return { file, chapter, occurrences: [] }
  }

  const pattern = new RegExp(literals.map(escapeRegExp).join('|'), 'g')
  const found = new Map<string, LinkOccurrence>()

  for (const match of masked.matchAll(pattern)) {
    const literal = match[0]
    const index = match.index ?? 0
    const candidates = literalMap.get(literal)
    if (!candidates || candidates.length !== 1) continue
    const target = candidates[0]
    const key = `${target.kind}:${target.name}:${target.literal}`
    const existing = found.get(key)
    const sample = body
      .slice(Math.max(0, index - 18), index + literal.length + 18)
      .replace(/\s+/g, ' ')
      .trim()

    if (existing) {
      existing.count += 1
      if (existing.samples.length < 2 && sample) existing.samples.push(sample)
    } else {
      found.set(key, {
        target,
        count: 1,
        samples: sample ? [sample] : [],
        confident: false
      })
    }
  }

  const occurrences = [...found.values()]
  for (const item of occurrences) {
    item.confident = item.target.literal.length >= 3 || item.count >= 2
  }
  occurrences.sort((a, b) => b.count - a.count)

  return { file, chapter, occurrences }
}

/** 把选中的字面替换成链接，返回新正文与替换次数 */
export function applyLinks(
  body: string,
  targets: LinkTarget[]
): { body: string; replaced: number } {
  const insertMap = new Map<string, string>()
  for (const target of targets) {
    if (!target.literal || target.literal.length < 2) continue
    // 同一字面重复选择时保持第一个
    if (!insertMap.has(target.literal)) {
      insertMap.set(target.literal, target.insert)
    }
  }
  const literals = [...insertMap.keys()].sort((a, b) => b.length - a.length)
  if (literals.length === 0) return { body, replaced: 0 }

  const masked = maskBody(body)
  const pattern = new RegExp(literals.map(escapeRegExp).join('|'), 'g')
  const ranges: Array<{ start: number; end: number; insert: string }> = []

  for (const match of masked.matchAll(pattern)) {
    const literal = match[0]
    const insert = insertMap.get(literal)
    if (!insert) continue
    const start = match.index ?? 0
    ranges.push({ start, end: start + literal.length, insert })
  }

  if (ranges.length === 0) return { body, replaced: 0 }

  // 从后往前替换，避免前面替换影响后面的索引
  let result = body
  for (let i = ranges.length - 1; i >= 0; i -= 1) {
    const range = ranges[i]
    result = result.slice(0, range.start) + range.insert + result.slice(range.end)
  }
  return { body: result, replaced: ranges.length }
}
