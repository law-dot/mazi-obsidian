import { App, normalizePath, TFile } from 'obsidian'

/**
 * 计算章节正文字数：
 * - 去掉 frontmatter / 代码块 / 行内代码 / 图片 / 链接 URL / 标记符号 / 空白
 * - 中文按字算，英文按字符算（与章节树显示一致）
 */
export function countWords(markdown: string): number {
  const body = markdown.replace(/^---[\s\S]*?---\s*/, '')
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
  field = '字数'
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

/**
 * 把正文字数回填到对应大纲的 wordCount 字段（仅回填，不改 status）。
 * 匹配优先级：frontmatter.chapterPath 精确命中 → 同卷同名大纲文件。
 * 大纲文件与正文文件不同路径，写它不会触发正文的字数写回，故不会递归。
 */
export async function writeOutlineWordCount(
  app: App,
  chapterFile: TFile,
  outlineRoot: string,
  wc: number
): Promise<void> {
  const root = normalizePath(outlineRoot || '小说/大纲')
  let target: TFile | null = null

  // 1) 优先按 chapterPath 精确匹配
  const candidates = app.vault.getMarkdownFiles().filter(
    (f) => f.path.startsWith(root + '/') && f.path !== chapterFile.path
  )
  for (const f of candidates) {
    const fm = app.metadataCache.getFileCache(f)?.frontmatter
    if (!fm || fm['mazi-type'] !== 'outline') continue
    const cp = typeof fm['chapterPath'] === 'string' ? fm['chapterPath'] : ''
    if (cp && normalizePath(cp) === chapterFile.path) {
      target = f
      break
    }
  }

  // 2) 回退：同卷目录下的同名大纲（新建章节会自动建同名大纲）
  if (!target) {
    const parts = chapterFile.path.split('/')
    const volume = parts.length >= 3 ? parts[parts.length - 2] : ''
    const guess = volume
      ? normalizePath(`${root}/${volume}/${chapterFile.basename}.md`)
      : normalizePath(`${root}/${chapterFile.basename}.md`)
    const maybe = app.vault.getAbstractFileByPath(guess)
    if (maybe instanceof TFile) target = maybe
  }

  if (!target) return
  if (wordCountWrites.has(target.path)) return
  wordCountWrites.add(target.path)
  try {
    await app.fileManager.processFrontMatter(target, (fm) => {
      if (fm['wordCount'] === wc) return
      fm['wordCount'] = wc
    })
  } catch (err) {
    console.warn('[mazi] 回填大纲字数失败', target.path, err)
  } finally {
    wordCountWrites.delete(target.path)
  }
}
