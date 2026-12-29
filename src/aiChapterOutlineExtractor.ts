/**
 * AI 提取章节大纲（v1.21.0）—— 章节大纲面板「✦ AI 提取」调用。
 *
 * 从章节正文提取「概要 / 情节 / 伏笔」三段，供作者在候选弹窗里逐段比对后确认写入卷大纲。
 * 「状态」是作者的进度管理（未开始/写中/已完成），属创作决策，AI 不提取、不改写。
 *
 * 分级契约：大纲概要/情节属 L1，但本功能一律走候选确认（不自动覆盖），
 * AI 永不直接写文件；确认后由调用方串行写回卷大纲。
 *
 * 纯函数（解析/对照构造）不依赖 obsidian，便于单测。
 */
import type MaziPlugin from './main'
import type { ChapterMeta } from './chapterMetaStore'
import type { ChapterOutlineData } from './utils/chapterOutlineBlock'
import type { AiClientConfig, ChatMessage } from './aiClient'
import { chatComplete, AiRequestAbortedError } from './aiClient'
import { DATA_BOUNDARY_RULES, dataBoundaryRules, wrapDataBlock } from './aiSkills'
import { aiText, chapterOutlineExtractPromptEn } from './i18n/aiPrompts'
import { stripFrontmatter } from './consistencyChecker'
import { readChapterOutlineFromVolume } from './utils/volumeOutline'
import {
  parseExtractedOutline,
  buildOutlineFromChoices,
  type ExtractedOutline,
  type FieldChoice
} from './utils/chapterOutlineParse'

// 供调用方复用（弹窗从本模块 import 这些纯函数）
export { parseExtractedOutline, buildOutlineFromChoices }
export type { ExtractedOutline, FieldChoice }

const MAX_CHAPTER_CHARS = 16000

export const CHAPTER_OUTLINE_EXTRACT_PROMPT = `你是一位严谨的长篇小说大纲整理助手。你的任务是从【本章正文】提炼出章节大纲的三段内容，供作者核对。

【只提取这三段】
- 概要（summary）：用一句话（不超过 60 字）概括本章发生了什么，适合显示在章节卡片上。
- 情节（plot）：按顺序列出本章的关键事件，每项一行，以「- 」开头，3–8 项；只写正文里确实发生的事。
- 伏笔（foreshadow）：本章埋下或回收的伏笔、悬念、未解之谜，每项一行，以「- 」开头；没有就填空字符串。

【硬性要求】
1. 只依据【本章正文】，不要跨章检索、不要用互联网、不要臆造正文里没有的情节。
2. 概括保留原意与人称，不要写成点评或建议；情节要具体到事件，不要空泛。
3. 没有明显伏笔时，foreshadow 必须返回空字符串 ""，不要编造。
4. 「状态」是你的禁区：不要输出状态字段，那是作者管理写作进度的，与你无关。
5. 只输出一个 JSON 对象，不要解释、不要代码块，格式：
   {"summary":"…","plot":"- …\\n- …","foreshadow":"- …\\n- …"}

【资料边界】
${DATA_BOUNDARY_RULES}`

/** 按当前界面语言取章节大纲提取提示词 */
export function getChapterOutlineExtractPrompt(): string {
  return aiText(
    CHAPTER_OUTLINE_EXTRACT_PROMPT,
    chapterOutlineExtractPromptEn({ dataBoundaryRules: dataBoundaryRules() })
  )
}

/** 单章提取结果：同时带上原文已有大纲，供弹窗并排显示 */
export interface ChapterOutlineExtractResult {
  chapter: ChapterMeta
  existing: ChapterOutlineData | null
  extracted: ExtractedOutline | null
  error?: string
  truncated: boolean
  contextChars: number
}

/** 批量进度 */
export interface OutlineExtractProgress {
  index: number
  total: number
  chapter: string
  stage: 'reading' | 'requesting' | 'parsing' | 'done' | 'failed'
  error?: string
}

export interface BatchOutlineExtractResult {
  results: ChapterOutlineExtractResult[]
  totalChapters: number
  processedChapters: number
  failedChapters: number
}

/** 正文过长时在段落边界截断 */
function truncateChapterBody(body: string): { text: string; truncated: boolean } {
  if (body.length <= MAX_CHAPTER_CHARS) return { text: body, truncated: false }
  const head = body.slice(0, MAX_CHAPTER_CHARS)
  const boundary = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('。'))
  return {
    text: `${head.slice(0, boundary > MAX_CHAPTER_CHARS * 0.7 ? boundary : MAX_CHAPTER_CHARS)}\n\n[本轮正文过长，已在段落边界截断]`,
    truncated: true
  }
}

/** 单章提取：读正文 → 调模型 → 解析；同时读出已有大纲供对照 */
export async function extractOutlineFromChapter(
  plugin: MaziPlugin,
  config: AiClientConfig,
  apiKey: string,
  chapter: ChapterMeta,
  options: { signal?: AbortSignal; onStage?: (stage: OutlineExtractProgress['stage']) => void } = {}
): Promise<ChapterOutlineExtractResult> {
  options.onStage?.('reading')
  const raw = await plugin.app.vault.cachedRead(chapter.file)
  const body = stripFrontmatter(raw).trim()
  const { text, truncated } = truncateChapterBody(body)
  let existing: ChapterOutlineData | null = null
  try {
    existing = await readChapterOutlineFromVolume(plugin.app, chapter.file)
  } catch {
    existing = null
  }
  const data = [
    '【提取范围】当前文档单章；不要跨章检索，也不要使用互联网。',
    `【章节路径（插件提供）】${chapter.file.path}`,
    `【章节名（插件提供）】${chapter.chapter}`,
    `【卷（插件提供）】${chapter.volume}`,
    '【本章正文】',
    text
  ].join('\n')
  const messages: ChatMessage[] = [
    { role: 'system', content: getChapterOutlineExtractPrompt() },
    {
      role: 'user',
      content: `${wrapDataBlock(data)}\n\n${aiText(
        '请从上述资料里的【本章正文】提取大纲三段，严格按系统规则输出 JSON 对象。',
        'Extract the three outline sections from 【本章正文】 in the data above and output a JSON object strictly following the system rules.'
      )}`
    }
  ]
  options.onStage?.('requesting')
  let reply: string
  try {
    reply = await chatComplete(config, apiKey, messages, { signal: options.signal })
  } catch (err) {
    if (err instanceof AiRequestAbortedError) throw err
    return {
      chapter, existing, extracted: null, error: err instanceof Error ? err.message : String(err),
      truncated, contextChars: data.length
    }
  }
  options.onStage?.('parsing')
  const extracted = parseExtractedOutline(reply)
  options.onStage?.('done')
  return {
    chapter,
    existing,
    extracted,
    error: extracted ? undefined : '模型返回无法解析为大纲三段',
    truncated,
    contextChars: data.length
  }
}

/** 批量逐章提取：单章失败跳过继续，支持中断和进度回调 */
export async function extractOutlineFromChapters(
  plugin: MaziPlugin,
  config: AiClientConfig,
  apiKey: string,
  chapters: ChapterMeta[],
  options: { signal?: AbortSignal; onProgress?: (p: OutlineExtractProgress) => void } = {}
): Promise<BatchOutlineExtractResult> {
  const results: ChapterOutlineExtractResult[] = []
  let processed = 0
  let failed = 0
  for (let i = 0; i < chapters.length; i++) {
    if (options.signal?.aborted) throw new AiRequestAbortedError()
    const chapter = chapters[i]
    try {
      const r = await extractOutlineFromChapter(plugin, config, apiKey, chapter, {
        signal: options.signal,
        onStage: (stage) => options.onProgress?.({ index: i + 1, total: chapters.length, chapter: chapter.chapter, stage })
      })
      results.push(r)
      if (r.extracted) processed += 1
      else failed += 1
      options.onProgress?.({ index: i + 1, total: chapters.length, chapter: chapter.chapter, stage: r.extracted ? 'done' : 'failed', error: r.error })
    } catch (err) {
      if (err instanceof AiRequestAbortedError) throw err
      failed += 1
      results.push({
        chapter, existing: null, extracted: null,
        error: err instanceof Error ? err.message : String(err), truncated: false, contextChars: 0
      })
      options.onProgress?.({ index: i + 1, total: chapters.length, chapter: chapter.chapter, stage: 'failed', error: err instanceof Error ? err.message : String(err) })
    }
  }
  return { results, totalChapters: chapters.length, processedChapters: processed, failedChapters: failed }
}
