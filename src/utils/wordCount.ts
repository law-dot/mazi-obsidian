import { App, TFile } from 'obsidian'
import { t } from '../i18n'
import {
  OUTLINE_BLOCK_END,
  OUTLINE_BLOCK_START
} from './chapterOutlineBlock'

/**
 * 计算章节正文字数：
 * - 去掉 frontmatter / 章节设定区块 / 代码块 / 行内代码 / 图片 / 链接 URL / 标记符号 / 空白
 * - 中文按字算，英文按字符算（与章节树显示一致）
 */
/** 当前界面语言对应的字数 frontmatter 键：中文项目「字数」，英文项目「wordCount」；用户自定义优先 */
export function effectiveWordCountField(configured?: string): string {
  const c = (configured || '').trim()
  return c || t('s.wordField.key')
}

/** 兼容中英两种字数键读取 frontmatter */
export function readFrontmatterWordCount(fm: Record<string, unknown>, configured?: string): number {
  const field = effectiveWordCountField(configured)
  return Number(fm[field] ?? fm['字数'] ?? fm.wordCount) || 0
}

export function countWords(markdown: string): number {
  let body = markdown.replace(/^---[\s\S]*?---\s*/, '')
  // 章节设定区块是大纲内容，不算进写作字数
  const s = body.indexOf(OUTLINE_BLOCK_START)
  const e = body.indexOf(OUTLINE_BLOCK_END)
  if (s >= 0 && e > s) body = body.slice(0, s) + body.slice(e + OUTLINE_BLOCK_END.length)
  const plain = body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target, display) => {
      if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(String(target))) return ''
      return display || target
    })
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~\-|]/g, '')
    .replace(/\s+/g, '')
  return plain.length
}

/** 读取章节文件并计算字数 */
export async function computeChapterWordCount(
  app: App,
  file: TFile
): Promise<number> {
  try {
    const text = await app.vault.read(file)
    return countWords(text)
  } catch {
    return 0
  }
}

/** 正在写入字数的文件集合，防止插件自身写入触发的嵌套调用 */
const wordCountWrites = new Set<string>()

/** 计算单章字数并写入 frontmatter 的「字数」字段 */
export async function writeChapterWordCount(
  app: App,
  file: TFile,
  field = effectiveWordCountField()
): Promise<number> {
  const wc = await computeChapterWordCount(app, file)
  const key = file.path
  if (wordCountWrites.has(key)) return wc
  wordCountWrites.add(key)
  try {
    await app.fileManager.processFrontMatter(file, (fm) => {
      // 值未变化时不写，避免自身写入触发的文件变更事件造成回写循环
      if (fm[field] === wc) return
      fm[field] = wc
    })
  } catch (err) {
    console.warn('[mazi] 写入字数字段失败', file.path, err)
  } finally {
    wordCountWrites.delete(key)
  }
  return wc
}
