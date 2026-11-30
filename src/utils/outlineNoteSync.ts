import { App, TFile } from 'obsidian'
import type { OutlineNoteStore } from '../outlineNoteStore'
import { isVolumeOutlinePath } from './volumeOutline'

/**
 * 大纲笔记 ↔ 章节 双向联动的解析/同步逻辑。
 *
 * 锚点：章节 frontmatter 的「大纲块」= `[[笔记名#^o-xxx]]`。
 * 方向 A（章节拖动→笔记）：章节顺序变了，把对应笔记里的块按新顺序重排。
 * 方向 B（笔记拖动→章节）：块顺序变了，把对应章节按顺序重排（按卷分组）。
 */

export interface ChapterBlockRef {
  chapter: TFile
  noteName: string
  blockId: string
}

/**
 * 解析 frontmatter 里的反向链接字符串 → { noteName, blockId }。
 * 兼容 `[[笔记名#^o-xxx]]`、`[[笔记名#^o-xxx|别名]]`、以及无 [[]] 的旧值。
 */
export function parseBacklink(raw: unknown): { noteName: string; blockId: string } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let s = raw.trim()
  const wiki = /^\[\[([^\]]+)\]\]$/.exec(s)
  if (wiki) s = wiki[1]
  const [target] = s.split('|')
  const hash = target.indexOf('#')
  if (hash < 0) return null
  const noteName = target.slice(0, hash).trim()
  const anchor = target.slice(hash + 1).trim()
  const idm = /^\^(o-[0-9a-z]+)$/.exec(anchor)
  if (!noteName || !idm) return null
  return { noteName, blockId: idm[1] }
}

/**
 * 从文件正文直接读 frontmatter 里的某个字段值（不依赖可能滞后的 metadataCache）。
 * 只支持单行标量值，够用于「大纲块」这种 wiki 链接字段。
 */
export function readFrontmatterField(content: string, field: string): string | null {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)
  if (!fm) return null
  const re = new RegExp(`^${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:[ \\t]*(.*)$`, 'm')
  const m = re.exec(fm[1])
  if (!m) return null
  let v = m[1].trim()
  // 去掉包裹引号
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1)
  }
  return v.trim()
}

/** 按笔记分组收集"章节→块"反向链接，保留章节的新顺序（读盘，避免缓存滞后） */
export async function groupChapterBlockRefs(
  app: App,
  orderedChapters: TFile[],
  field = '大纲块'
): Promise<ChapterBlockRef[]> {
  const refs: ChapterBlockRef[] = []
  for (const chapter of orderedChapters) {
    let raw: string | null = null
    try {
      raw = readFrontmatterField(await app.vault.read(chapter), field)
    } catch {
      // 读不到就跳过该章节，不影响其它章节联动
    }
    const parsed = parseBacklink(raw)
    if (parsed) refs.push({ chapter, noteName: parsed.noteName, blockId: parsed.blockId })
  }
  return refs
}

/**
 * 按块 ID 反查章节：遍历章节正文的「大纲块」frontmatter，建立 blockId → TFile。
 *
 * 方向 B（笔记拖动→重排章节）必须用这个映射，而不是笔记行尾的 `→ [[章节名]]`：
 * 后者会被 Obsidian 在章节重命名时自动改写，且大纲笔记视图的防抖保存可能覆盖
 * 改写结果，导致块尾链接过期/指向错误章节，按 basename 就找不到章节了。
 * 章节 frontmatter 的反向链接指向的是「笔记名#^块ID」（笔记从不因章节排序而改名），
 * 是跨重命名的稳定锚点。
 */
export async function mapBlocksToChapters(
  app: App,
  chapterRoot: string,
  noteName: string,
  field = '大纲块'
): Promise<Map<string, TFile>> {
  const result = new Map<string, TFile>()
  const root = (chapterRoot || '').replace(/\/+$/, '')
  for (const file of app.vault.getMarkdownFiles()) {
    if (!root || !file.path.startsWith(root + '/')) continue
    if (isVolumeOutlinePath(file.path)) continue
    let raw: string | null = null
    try {
      raw = readFrontmatterField(await app.vault.read(file), field)
    } catch {
      continue
    }
    const parsed = parseBacklink(raw)
    if (parsed?.noteName === noteName) result.set(parsed.blockId, file)
  }
  return result
}

/**
 * 方向 A：章节重排后，同步各笔记里的块顺序 + 块尾章节链接。
 * @param orderedChapters 已按新顺序排列的章节
 * @param newNames 与 orderedChapters 同序的新 basename（改名后）
 */
export async function syncNoteBlocksAfterChapterReorder(
  app: App,
  store: OutlineNoteStore,
  orderedChapters: TFile[],
  newNames: string[],
  field = '大纲块'
): Promise<void> {
  const refs = await groupChapterBlockRefs(app, orderedChapters, field)
  if (refs.length === 0) return

  const byNote = new Map<string, { blockId: string; chapterName: string }[]>()
  refs.forEach((ref, i) => {
    const chapterName = newNames[i] ?? ref.chapter.basename
    const list = byNote.get(ref.noteName) ?? []
    list.push({ blockId: ref.blockId, chapterName })
    byNote.set(ref.noteName, list)
  })

  for (const [noteName, items] of byNote) {
    const file = store.findNoteByName(noteName)
    if (!file) continue
    await store.reorderLines(file, items.map((x) => x.blockId))
    await store.updateChapterLinks(file, items)
  }
}
