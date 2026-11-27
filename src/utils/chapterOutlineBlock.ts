import { App, TFile } from 'obsidian'

/**
 * 【旧格式 / 仅用于迁移】章节正文里的「章节设定」区块读写工具。
 *
 * v0.0.52~0.0.53 曾把设定写在正文里；v0.0.54 起设定统一存到每卷的
 * 「大纲.md」（见 volumeOutline.ts），正文不再含此区块。
 * 本文件现在只保留两类用途：
 *   - 常量 OUTLINE_BLOCK_START/END：给 wordCount / exporter 兜底剥离残留旧区块；
 *   - 数据类型、normalizeStatus、parseOutlineBlock：给 outlineMigration 解析旧正文。
 * buildOutlineBlock / writeChapterOutline / readChapterOutline 等写入函数已退役，
 * 请勿在新代码里调用（会把设定重新写回正文，破坏新架构）。
 *
 * 区块形态（历史）：
 *
 * 区块形态：
 *   <!-- MAZI_OUTLINE:START -->
 *   ## 章节设定
 *
 *   ### 概要
 *   ...
 *
 *   ### 情节
 *   ...
 *
 *   ### 伏笔
 *   ...
 *
 *   ### 状态
 *   未开始
 *   <!-- MAZI_OUTLINE:END -->
 */

export const OUTLINE_BLOCK_START = '<!-- MAZI_OUTLINE:START -->'
export const OUTLINE_BLOCK_END = '<!-- MAZI_OUTLINE:END -->'
export const OUTLINE_BLOCK_TITLE = '章节设定'

export const OUTLINE_STATUSES = ['未开始', '写中', '已完成'] as const
export type OutlineStatus = (typeof OUTLINE_STATUSES)[number]

export interface ChapterOutlineData {
  summary: string
  plot: string
  foreshadow: string
  status: string
}

export const EMPTY_OUTLINE: ChapterOutlineData = {
  summary: '',
  plot: '- ',
  foreshadow: '- ',
  status: '未开始'
}

/** 规范化状态：非法值回落到「未开始」 */
export function normalizeStatus(v: string | undefined | null): string {
  const s = (v || '').trim()
  return (OUTLINE_STATUSES as readonly string[]).includes(s) ? s : '未开始'
}

/**
 * 从正文文本中解析章节设定区块。
 * 找不到标记返回 null；找到了但缺字段则用空值补全。
 */
export function parseOutlineBlock(content: string): ChapterOutlineData | null {
  const start = content.indexOf(OUTLINE_BLOCK_START)
  const end = content.indexOf(OUTLINE_BLOCK_END)
  if (start < 0 || end < 0 || end <= start) return null
  const inner = content.slice(start + OUTLINE_BLOCK_START.length, end)

  // 逐行扫描，按 ### 小标题切段（避免正则里 \s 吃掉换行导致多行内容被截断）
  const sections: Record<string, string[]> = {}
  let current: string | null = null
  for (const line of inner.split('\n')) {
    const h = line.match(/^###\s*(.+?)\s*$/)
    if (h) {
      current = h[1].trim()
      sections[current] = []
      continue
    }
    if (current) sections[current].push(line)
  }
  const readSection = (name: string): string =>
    sections[name] ? sections[name].join('\n').trim() : ''

  return {
    summary: readSection('概要'),
    plot: readSection('情节'),
    foreshadow: readSection('伏笔'),
    status: normalizeStatus(readSection('状态') || '未开始')
  }
}

/** 生成章节设定区块文本（含起止标记） */
export function buildOutlineBlock(data: ChapterOutlineData): string {
  const summary = (data.summary || '').trim() || '（一句话概括这一章）'
  const plot = (data.plot || '').trim() || '- '
  const foreshadow = (data.foreshadow || '').trim() || '- '
  const status = normalizeStatus(data.status)
  return [
    OUTLINE_BLOCK_START,
    `## ${OUTLINE_BLOCK_TITLE}`,
    '',
    '### 概要',
    summary,
    '',
    '### 情节',
    plot,
    '',
    '### 伏笔',
    foreshadow,
    '',
    '### 状态',
    status,
    OUTLINE_BLOCK_END
  ].join('\n')
}

/**
 * 把章节设定区块写入正文文本：
 * - 已有区块 → 原位置替换
 * - 无区块 → 插在正文第一个 H1 之后（若 frontmatter 在前则 H1 在 frontmatter 之后，天然正确）
 * - 无 H1 → 插在 frontmatter 之后或文件末尾
 */
export function writeOutlineBlockIntoContent(
  content: string,
  data: ChapterOutlineData
): string {
  const block = buildOutlineBlock(data)
  const start = content.indexOf(OUTLINE_BLOCK_START)
  const end = content.indexOf(OUTLINE_BLOCK_END)

  if (start >= 0 && end > start) {
    const before = content.slice(0, start)
    const after = content.slice(end + OUTLINE_BLOCK_END.length)
    return `${before}${block}${after}`
  }

  // 找第一个一级标题行（跳过 frontmatter 区块内的 # 注释可能性极低，按行判断）
  const lines = content.split('\n')
  let h1End = -1
  let inFrontmatter = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (i === 0 && line.trim() === '---') {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (line.trim() === '---') inFrontmatter = false
      continue
    }
    if (/^#\s+/.test(line)) {
      h1End = i + 1
      break
    }
  }

  if (h1End >= 0) {
    const head = lines.slice(0, h1End).join('\n')
    const tail = lines.slice(h1End).join('\n')
    return `${head}\n\n${block}\n\n${tail.replace(/^\n+/, '')}`
  }

  // 无 H1：frontmatter 之后插入
  if (content.startsWith('---')) {
    const fmEnd = content.indexOf('\n---', 3)
    if (fmEnd >= 0) {
      const cut = fmEnd + 4
      return `${content.slice(0, cut)}\n\n${block}\n${content.slice(cut).replace(/^\n+/, '')}`
    }
  }
  return `${content.trimEnd()}\n\n${block}\n`
}

/** 读取正文的章节设定；无区块返回 null（调用方可回填默认值） */
export async function readChapterOutline(
  app: App,
  file: TFile
): Promise<ChapterOutlineData | null> {
  try {
    const content = await app.vault.read(file)
    return parseOutlineBlock(content)
  } catch {
    return null
  }
}

/** 读取概要文本（看板卡片用），兼容旧大纲文件的 ## 概要 写法 */
export function extractSummaryFromContent(content: string): string {
  const block = parseOutlineBlock(content)
  if (block) return block.summary.replace(/^[（(]|[）)]$/g, '').trim()
  // 兼容旧大纲文件：## 概要
  const m = content.match(/##\s*概要\s*\n([\s\S]*?)(?=\n##\s|$)/)
  if (!m) return ''
  return m[1].trim().replace(/^[（(]|[）)]$/g, '').trim()
}

/** 把章节设定写入正文（保留其它内容） */
export async function writeChapterOutline(
  app: App,
  file: TFile,
  data: ChapterOutlineData
): Promise<void> {
  const content = await app.vault.read(file)
  const next = writeOutlineBlockIntoContent(content, data)
  if (next !== content) await app.vault.modify(file, next)
}
