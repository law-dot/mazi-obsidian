import { App, normalizePath, TAbstractFile, TFile, Vault } from 'obsidian'
import {
  ChapterOutlineData,
  EMPTY_OUTLINE,
  OUTLINE_BLOCK_END,
  OUTLINE_BLOCK_START,
  normalizeStatus,
  parseOutlineBlock
} from './chapterOutlineBlock'
import { getLanguage } from '../i18n'

/**
 * 卷大纲：每卷文件夹里唯一的一份「大纲.md」，集中存放该卷所有章节的
 * 概要 / 情节 / 伏笔 / 状态。
 *
 * 架构（v0.0.54 起）：
 * - 章节正文里不再放任何设定内容，只有一个 H1、正文、以及 frontmatter 里
 *   一条指向本卷大纲文件的卷级链接（只作路标，插件不靠它定位数据）。
 * - 设定内容全部存在「大纲目录/<卷>/大纲.md」里，用 `## [[章节文件名]]` 分章，
 *   章节标题是 wiki 链接，Obsidian 会在章节改名时自动跟随更新。
 * - 插件按「章节文件 basename」去本卷大纲里找同名标题段，这是唯一的定位方式。
 *   因此章节改名 / 重排 / 换卷时，正文 frontmatter 那条路标完全不用改。
 *
 * 存放位置：大纲目录下的卷子目录，例如 `小说/01-大纲/001-第一卷/大纲.md`。
 *
 * 文件形态：
 *   ---
 *   mazi-type: volume-outline
 *   mazi-volume: 001-第一卷
 *   ---
 *   # 第一卷 · 大纲设定
 *   > 说明…
 *   ## [[003-第三章-雨夜]]
 *   ### 概要
 *   …
 *   ### 情节
 *   …
 *   ### 伏笔
 *   …
 *   ### 状态
 *   未开始
 *   ## [[004-第四章-…]]
 *   …
 */

export const VOLUME_OUTLINE_BASENAME = '大纲'
export const VOLUME_OUTLINE_FILENAME = '大纲.md'
/** 英文界面新项目使用的卷大纲文件名；老项目仍读 大纲.md */
export const VOLUME_OUTLINE_BASENAME_EN = 'Outline'
export const VOLUME_OUTLINE_FILENAME_EN = 'Outline.md'
export const VOLUME_OUTLINE_FILENAMES = [VOLUME_OUTLINE_FILENAME, VOLUME_OUTLINE_FILENAME_EN]
export const VOLUME_OUTLINE_FM_TYPE = 'volume-outline'
/** 章节正文 frontmatter 里的卷级大纲路标字段（只是给人点的入口） */
export const OUTLINE_LINK_FIELD = '设定总览'

/**
 * 卷大纲集中存放在「大纲目录」下，每个卷一个同名子目录：
 *   <outlineRoot>/001-第一卷/大纲.md（英文界面新项目为 Outline.md）
 * 正文目录里不再放任何大纲文件。outlineRoot 由插件 onload 时注入；
 * 这里存模块级配置，避免改动几十处调用点的函数签名。
 */
let configuredOutlineRoot = ''
let configuredVault: Vault | null = null
export function configureVolumeOutlineRoot(root: string): void {
  configuredOutlineRoot = (root || '').replace(/\/+$/, '')
}
/** 注入 vault，使路径计算能识别并复用已存在的中文/英文卷大纲，避免切换语言生成重复文件 */
export function configureVolumeOutlineVault(vault: Vault | null): void {
  configuredVault = vault
}
export function configuredOutlineRootPath(): string {
  return configuredOutlineRoot || '小说/01-大纲'
}
/** 当前界面语言对应的卷大纲文件名 */
export function volumeOutlineFileName(lang: 'zh' | 'en' = getLanguage()): string {
  return lang === 'en' ? VOLUME_OUTLINE_FILENAME_EN : VOLUME_OUTLINE_FILENAME
}

/** 从「正文卷目录路径」或卷名里取卷名（最后一段） */
function volumeNameOf(volumeFolderPathOrName: string): string {
  const parts = volumeFolderPathOrName.replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || volumeFolderPathOrName
}

/** 卷标识（正文卷目录路径或卷名） → 大纲目录下该卷的大纲文件路径 */
export function volumeOutlinePath(volumeFolderPath: string): string {
  const dir = `${configuredOutlineRootPath()}/${volumeNameOf(volumeFolderPath)}`
  const preferred = volumeOutlineFileName()
  const ordered = [preferred, ...VOLUME_OUTLINE_FILENAMES.filter((n) => n !== preferred)]
  if (configuredVault) {
    for (const name of ordered) {
      const candidate = normalizePath(`${dir}/${name}`)
      if (configuredVault.getAbstractFileByPath(candidate)) return candidate
    }
  }
  return normalizePath(`${dir}/${preferred}`)
}

/** 章节文件 → 它所属卷的大纲文件路径（在大纲目录下） */
export function volumeOutlinePathForChapter(chapter: TFile): string | null {
  const name = chapter.parent?.name
  return name ? volumeOutlinePath(name) : null
}

/**
 * 是否卷大纲文件（纯路径判断，不依赖 metadataCache，供所有扫描章节的地方排除）。
 * 同时识别中文「大纲.md」与英文「Outline.md」；第二参数保留兼容旧调用，
 * 但判定一律以注入的 outlineRoot 为准。
 */
export function isVolumeOutlinePath(path: string, _legacyRoot?: string): boolean {
  const p = path.replace(/\\/g, '/')
  if (
    !VOLUME_OUTLINE_FILENAMES.some((name) => p.endsWith('/' + name) || p === name)
  ) {
    return false
  }
  const root = configuredOutlineRootPath()
  if (!p.startsWith(root + '/')) return false
  return p.slice(root.length + 1).split('/').length === 2
}

/** 从段落标题文本里取出章节 basename，兼容 [[链接]]、[[链接|别名]]、纯文本标题 */
export function basenameFromHeading(text: string): string {
  let s = text.trim()
  const wiki = s.match(/\[\[([^\]]+)\]\]/)
  if (wiki) s = wiki[1]
  s = s.split('|')[0].trim()
  s = s.split('/').pop() || s
  return s.replace(/\.md$/i, '').trim()
}

export interface VolumeSection {
  basename: string
  /** 从标题行下一行到下一个 ## 标题前的内容（不含标题行） */
  bodyLines: string[]
  /** 标题行在 lines 里的下标 */
  headingIndex: number
  /** 段落结束行下标（不含） */
  endIndex: number
}

/** 逐行扫描切分卷大纲里的章节段落（不用正则 \s，避免吞换行这个老坑） */
export function parseVolumeSections(content: string): {
  lines: string[]
  sections: VolumeSection[]
  /** 第一个章节段落标题行的下标；没有段落时为 lines.length */
  firstSectionIndex: number
} {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const heads: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+\S/.test(lines[i])) heads.push(i)
  }
  const sections: VolumeSection[] = heads.map((h, idx) => ({
    basename: basenameFromHeading(lines[h].replace(/^##\s+/, '')),
    bodyLines: lines.slice(h + 1, idx + 1 < heads.length ? heads[idx + 1] : lines.length),
    headingIndex: h,
    endIndex: idx + 1 < heads.length ? heads[idx + 1] : lines.length
  }))
  return {
    lines,
    sections,
    firstSectionIndex: heads.length ? heads[0] : lines.length
  }
}

/** 从段落正文里解析四个字段（逐行按 ### 切段） */
export function parseSectionBody(bodyLines: string[]): ChapterOutlineData {
  const fields: Record<string, string[]> = {}
  let current: string | null = null
  for (const line of bodyLines) {
    const h = line.match(/^###\s*(.+?)\s*$/)
    if (h) {
      current = h[1].trim()
      fields[current] = []
      continue
    }
    if (current) fields[current].push(line)
  }
  const read = (name: string): string =>
    fields[name] ? fields[name].join('\n').trim() : ''
  // 把生成空段落时的占位文字还原成空，避免弹窗/看板把占位当成真实内容
  const clean = (v: string): string => {
    const s = v.replace(/^[（(]|[）)]$/g, '').trim()
    return (
      s === '一句话概括这一章' ||
      s === 'One-sentence summary of this chapter'
    ) ? '' : v
  }
  return {
    summary: clean(read('概要')),
    plot: read('情节') || '- ',
    foreshadow: read('伏笔') || '- ',
    status: normalizeStatus(read('状态') || '未开始')
  }
}

/** 生成某章段落的正文行（不含 `## [[…]]` 标题行） */
export function buildSectionBody(data: ChapterOutlineData): string[] {
  const isEn = getLanguage() === 'en'
  return [
    '',
    '### 概要',
    (data.summary || '').trim() || (isEn ? '(One-sentence summary of this chapter)' : '（一句话概括这一章）'),
    '',
    '### 情节',
    (data.plot || '').trim() || '- ',
    '',
    '### 伏笔',
    (data.foreshadow || '').trim() || '- ',
    '',
    '### 状态',
    normalizeStatus(data.status),
    ''
  ]
}

/** 卷大纲文件的头部（frontmatter + H1 + 使用提示） */
export function buildVolumeHeader(volumeFolderName: string): string {
  const volumeName = volumeFolderName.replace(/\/+$/, '').split('/').pop() || volumeFolderName
  const escaped = volumeName.replace(/"/g, '\\"')
  const isEn = getLanguage() === 'en'
  return [
    '---',
    `mazi-type: ${VOLUME_OUTLINE_FM_TYPE}`,
    `mazi-volume: "${escaped}"`,
    '---',
    '',
    isEn ? `# ${volumeName} · Volume Outline` : `# ${volumeName} · 大纲设定`,
    '',
    isEn
      ? '> Summaries, plots, foreshadowing and statuses for all chapters of this volume are recorded here; chapter headings are links to the prose.'
      : '> 本卷所有章节的概要、情节、伏笔与状态集中记录在这里；章节标题是正文链接，点击可跳转。',
    isEn
      ? '> Edit through the "Chapter Outline" view → "Write outline"; heading lines are maintained by the plugin, do not edit them manually.'
      : '> 请到「章节大纲」面板点「写大纲」修改，标题行由插件维护，不要手动改动。',
    ''
  ].join('\n')
}

/** 读整卷大纲，返回 basename → 设定 的映射（一次 IO，看板按卷调用） */
export async function readVolumeOutlineMap(
  app: App,
  volumeFolderPath: string
): Promise<Map<string, ChapterOutlineData>> {
  const map = new Map<string, ChapterOutlineData>()
  const path = volumeOutlinePath(volumeFolderPath)
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return map
  try {
    const content = await app.vault.read(file)
    for (const sec of parseVolumeSections(content).sections) {
      map.set(sec.basename, parseSectionBody(sec.bodyLines))
    }
  } catch (err) {
    console.warn('[mazi] 读取卷大纲失败', path, err)
  }
  return map
}

/** 确保卷大纲文件存在（含大纲目录下的卷子目录），返回该文件 */
export async function ensureVolumeOutline(
  app: App,
  volumeFolderPath: string
): Promise<TFile> {
  const path = volumeOutlinePath(volumeFolderPath)
  const existing = app.vault.getAbstractFileByPath(path)
  if (existing instanceof TFile) return existing
  if (existing) throw new Error(`大纲路径被非文件占用：${path}`)
  // 大纲目录下的卷子目录可能不存在（如正文章节已建、大纲目录还没对应目录），先补齐
  const parentDir = path.slice(0, path.lastIndexOf('/'))
  if (!app.vault.getAbstractFileByPath(parentDir)) {
    await app.vault.createFolder(parentDir)
  }
  const volumeName = volumeNameOf(volumeFolderPath)
  return await app.vault.create(path, buildVolumeHeader(volumeName))
}

/** 读单章设定：只看本卷大纲里 basename 相同的段落 */
export async function readChapterOutlineFromVolume(
  app: App,
  chapter: TFile
): Promise<ChapterOutlineData | null> {
  const path = volumeOutlinePathForChapter(chapter)
  if (!path) return null
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  try {
    const content = await app.vault.read(file)
    const sec = parseVolumeSections(content).sections.find(
      (s) => s.basename === chapter.basename
    )
    return sec ? parseSectionBody(sec.bodyLines) : null
  } catch (err) {
    console.warn('[mazi] 读取章节设定失败', chapter.path, err)
    return null
  }
}

/**
 * 写单章设定到本卷大纲：
 * - 已有该章段落 → 只替换这一段内容，其他章节原样保留
 * - 没有 → 追加一段（标题行用 `## [[章节文件名]]`）
 * - 卷大纲文件不存在 → 先创建
 * 顺带保证章节正文 frontmatter 的卷级路标链接存在。
 */
export async function writeChapterOutlineToVolume(
  app: App,
  chapter: TFile,
  data: ChapterOutlineData
): Promise<void> {
  const path = volumeOutlinePathForChapter(chapter)
  if (!path) throw new Error(`章节不在卷目录下：${chapter.path}`)
  const file = await ensureVolumeOutline(app, chapter.parent!.path)
  const content = await app.vault.read(file)
  const { lines, sections } = parseVolumeSections(content)
  const body = buildSectionBody(data)

  const hit = sections.find((s) => s.basename === chapter.basename)
  let next: string[]
  if (hit) {
    next = [
      ...lines.slice(0, hit.headingIndex + 1),
      ...body,
      ...lines.slice(hit.endIndex)
    ]
  } else {
    const tail = lines.slice()
    while (tail.length && tail[tail.length - 1].trim() === '') tail.pop()
    next = [...tail, '', `## [[${chapter.basename}]]`, ...body]
  }
  const result = next.join('\n').replace(/\n{3,}/g, '\n\n')
  if (result !== content) await app.vault.modify(file, result)
  await ensureOutlineLink(app, chapter)
}

/** 删除章节时，从卷大纲里移除对应段落（不影响其他章） */
export async function removeChapterFromVolume(
  app: App,
  chapter: TFile
): Promise<void> {
  const path = volumeOutlinePathForChapter(chapter)
  if (!path) return
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return
  const content = await app.vault.read(file)
  const { lines, sections } = parseVolumeSections(content)
  const hit = sections.find((s) => s.basename === chapter.basename)
  if (!hit) return
  const next = [...lines.slice(0, hit.headingIndex), ...lines.slice(hit.endIndex)]
  const result = next.join('\n').replace(/\n{3,}/g, '\n\n')
  if (result !== content) await app.vault.modify(file, result)
}

/**
 * 章节改名 / 重排后，把卷大纲里旧的标题行换成新的 basename。
 * 依赖 Obsidian 自动更新 wiki 链接，这里只是兜底：若链接文本没跟上，
 * 按「旧 basename 精确匹配」修正一次，不做任何跨文件映射表。
 */
export async function renameChapterInVolume(
  app: App,
  chapterFolderPath: string,
  oldBasename: string,
  newBasename: string
): Promise<void> {
  if (oldBasename === newBasename) return
  const file = app.vault.getAbstractFileByPath(volumeOutlinePath(chapterFolderPath))
  if (!(file instanceof TFile)) return
  const content = await app.vault.read(file)
  const { lines, sections } = parseVolumeSections(content)
  const hit = sections.find((s) => s.basename === oldBasename)
  if (!hit) return
  lines[hit.headingIndex] = `## [[${newBasename}]]`
  const result = lines.join('\n')
  if (result !== content) await app.vault.modify(file, result)
}

/**
 * 重排 / 批量改名后按「旧名 → 新名」映射整篇重建卷大纲的章节段落。
 * 不依赖 Obsidian 是否自动更新了 wiki 链接，避免两阶段重命名中间态把标题改乱。
 * 保留文件头部，以及映射之外的段落（防止误删用户内容）。
 */
export async function reorderVolumeOutline(
  app: App,
  volumeFolderPath: string,
  pairs: { oldBasename: string; newBasename: string }[],
  /** 重排前预读的旧数据（Obsidian 会自动改链接，重排后再读可能已对不上旧名） */
  preloaded?: Map<string, ChapterOutlineData>
): Promise<void> {
  if (!pairs.length) return
  const file = app.vault.getAbstractFileByPath(volumeOutlinePath(volumeFolderPath))
  if (!(file instanceof TFile)) return
  const content = await app.vault.read(file)
  const { lines, sections, firstSectionIndex } = parseVolumeSections(content)
  const byName = preloaded ? new Map(preloaded) : new Map<string, ChapterOutlineData>()
  if (!preloaded) {
    for (const sec of sections) {
      byName.set(sec.basename, parseSectionBody(sec.bodyLines))
    }
  }
  // 重排后 Obsidian 可能已把卷大纲标题从 oldBasename 自动改成了 newBasename。
  // 旧名、新名都要从「映射之外段落」里排除，否则会与新名重建的段落重复。
  const mapped = new Set(pairs.flatMap((p) => [p.oldBasename, p.newBasename]))
  const head = lines.slice(0, firstSectionIndex)
  const rebuilt: string[] = []
  for (const p of pairs) {
    const data = byName.get(p.oldBasename) || byName.get(p.newBasename) || EMPTY_OUTLINE
    rebuilt.push(`## [[${p.newBasename}]]`, ...buildSectionBody(data), '')
  }
  // 映射之外的段落：可能是用户手写的补充，也可能是两阶段重排留下的
  // `_tmp_NNN-标题` 临时名残留。前者保留，后者丢弃（避免重复章节段）。
  for (const sec of sections) {
    if (mapped.has(sec.basename)) continue
    if (/^_tmp_\d+-/.test(sec.basename)) continue
    rebuilt.push(lines[sec.headingIndex], ...sec.bodyLines, '')
  }
  const result = [...head, ...rebuilt].join('\n').replace(/\n{3,}/g, '\n\n')
  if (result !== content) await app.vault.modify(file, result)
}

/** 把若干章节按当前顺序补进卷大纲（缺段落的追加空段，已存在的保留内容） */
export async function syncVolumeChapters(
  app: App,
  volumeFolderPath: string,
  chapterBasenames: string[]
): Promise<void> {
  if (!chapterBasenames.length) return
  const file = await ensureVolumeOutline(app, volumeFolderPath)
  const content = await app.vault.read(file)
  const { sections } = parseVolumeSections(content)
  const missing = chapterBasenames.filter(
    (b) => !sections.some((s) => s.basename === b)
  )
  if (!missing.length) return
  const tail = content.replace(/\n+$/, '')
  const extra = missing
    .map((b) => `\n## [[${b}]]\n${buildSectionBody(EMPTY_OUTLINE).join('\n')}\n`)
    .join('\n')
  await app.vault.modify(file, `${tail}\n${extra}`.replace(/\n{3,}/g, '\n\n'))
}

/** 章节正文 frontmatter 里的卷级路标（只放链接，不含任何设定内容） */
export async function ensureOutlineLink(app: App, chapter: TFile): Promise<void> {
  const parent = chapter.parent?.path
  if (!parent) return
  const link = `[[${volumeOutlinePath(parent).replace(/\.md$/i, '')}]]`
  try {
    await app.fileManager.processFrontMatter(chapter, (fm) => {
      if (fm[OUTLINE_LINK_FIELD] === link) return
      fm[OUTLINE_LINK_FIELD] = link
    })
  } catch (err) {
    console.warn('[mazi] 写入卷大纲路标失败', chapter.path, err)
  }
}

/** 从正文里移除旧的「章节设定」区块（迁移用；写回卷大纲成功后才调用） */
export function stripOutlineBlock(content: string): string {
  const s = content.indexOf(OUTLINE_BLOCK_START)
  const e = content.indexOf(OUTLINE_BLOCK_END)
  if (s < 0 || e <= s) return content
  const before = content.slice(0, s)
  const after = content.slice(e + OUTLINE_BLOCK_END.length)
  return `${before}${after}`.replace(/\n{3,}/g, '\n\n')
}

/** 正文里是否还残留旧的章节设定区块 */
export function hasLegacyOutlineBlock(content: string): boolean {
  const s = content.indexOf(OUTLINE_BLOCK_START)
  const e = content.indexOf(OUTLINE_BLOCK_END)
  return s >= 0 && e > s
}

/** 从旧正文区块解析设定（迁移用） */
export function parseLegacyBodyOutline(content: string): ChapterOutlineData | null {
  return parseOutlineBlock(content)
}

/** 打开某章所属卷的大纲文件（不存在则先创建） */
export async function openVolumeOutline(app: App, chapter: TFile): Promise<TFile> {
  const parent = chapter.parent?.path
  if (!parent) throw new Error('章节不在卷目录下')
  return await ensureVolumeOutline(app, parent)
}

/** 卷改名后，把大纲目录里的卷子目录同步改名（<outlineRoot>/旧卷 → 新卷） */
export async function renameVolumeOutlineDir(
  app: App,
  oldVolumeName: string,
  newVolumeName: string
): Promise<void> {
  if (oldVolumeName === newVolumeName) return
  const oldDir = `${configuredOutlineRootPath()}/${oldVolumeName}`
  const newDir = `${configuredOutlineRootPath()}/${newVolumeName}`
  const folder = app.vault.getAbstractFileByPath(oldDir)
  if (!folder || !('children' in folder)) return
  if (app.vault.getAbstractFileByPath(newDir)) return // 目标已存在，避免覆盖
  await app.vault.rename(folder, newDir)
}

/** 删除卷后，把大纲目录里的卷子目录一并移入回收站（含大纲.md） */
export async function removeVolumeOutlineDir(
  app: App,
  volumeName: string,
  recycle: (file: TAbstractFile) => Promise<void>
): Promise<void> {
  const dir = `${configuredOutlineRootPath()}/${volumeName}`
  const folder = app.vault.getAbstractFileByPath(dir)
  if (!folder) return
  const children = (folder as { children?: unknown[] }).children || []
  for (const child of [...children]) {
    if (child instanceof TFile) {
      await recycle(child)
    }
  }
}
