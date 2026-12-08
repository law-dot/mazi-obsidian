/**
 * 章节大纲提取的纯函数（v1.21.0）—— 不依赖 obsidian，便于单测。
 * - parseExtractedOutline：解析 AI 返回的三段 JSON。
 * - buildOutlineFromChoices：按作者逐段选择，合成最终 ChapterOutlineData。
 */
import type { ChapterOutlineData } from './chapterOutlineBlock'

export interface ExtractedOutline {
  summary: string
  plot: string
  foreshadow: string
}

/** 每段的处理方式 */
export type FieldChoice = 'keep' | 'ai' | 'clear'

/** 解析 AI 返回的三段 JSON。容错去代码块、取首个 {...}，字段截断。 */
export function parseExtractedOutline(text: string): ExtractedOutline | null {
  if (!text || !text.trim()) return null
  let raw = text.trim()
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) raw = fence[1].trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const o = parsed as Record<string, unknown>
  const clean = (v: unknown): string =>
    typeof v === 'string' ? v.trim().slice(0, 2000) : ''
  return {
    summary: clean(o.summary).slice(0, 200),
    plot: clean(o.plot),
    foreshadow: clean(o.foreshadow)
  }
}

/**
 * 依据逐段选择，把「原有 + AI 提取」合成最终要写入的 ChapterOutlineData。
 * 状态字段不参与提取，始终保留原有值（创作决策，AI 不碰）。
 */
export function buildOutlineFromChoices(
  existing: ChapterOutlineData | null,
  extracted: ExtractedOutline | null,
  choices: { summary: FieldChoice; plot: FieldChoice; foreshadow: FieldChoice }
): ChapterOutlineData {
  const base: ChapterOutlineData = existing
    ? { ...existing }
    : { summary: '', plot: '- ', foreshadow: '- ', status: '未开始' }
  const pick = (key: 'summary' | 'plot' | 'foreshadow'): string => {
    const choice = choices[key]
    if (choice === 'clear') return key === 'summary' ? '' : '- '
    if (choice === 'ai') return (extracted?.[key] || '').trim()
    return base[key]
  }
  return {
    summary: pick('summary'),
    plot: pick('plot') || '- ',
    foreshadow: pick('foreshadow') || '- ',
    status: base.status || '未开始'
  }
}
