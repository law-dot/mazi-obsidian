import { App, normalizePath, TFile, TFolder } from 'obsidian'

/**
 * 章节 ↔ 大纲 名称联动工具。
 *
 * 关联锚点是大纲 frontmatter 的 chapterPath（精确指向章节文件路径）；
 * 老数据没有该字段时，回退到「同卷同名」匹配。
 * 只同步名称（文件名）与 chapterPath 关联，不动其他字段。
 */

/** 读大纲的 chapterPath（无则空串） */
export function chapterPathOf(app: App, outline: TFile): string {
  const fm = app.metadataCache.getFileCache(outline)?.frontmatter
  const v = fm?.['chapterPath']
  return typeof v === 'string' ? v : ''
}

/** 由章节找大纲：优先 chapterPath 精确命中，回退同卷同名 */
export function findOutlineForChapter(
  app: App,
  chapter: TFile,
  outlineRoot: string
): TFile | null {
  const candidates = app.vault
    .getMarkdownFiles()
    .filter((f) => f.path.startsWith(outlineRoot.replace(/\/$/, '') + '/'))

  for (const f of candidates) {
    if (chapterPathOf(app, f) === chapter.path) return f
  }
  const volume = chapter.parent?.name ?? ''
  for (const f of candidates) {
    if (f.basename === chapter.basename && f.parent?.name === volume) return f
  }
  return null
}

/** 由大纲找章节：优先 chapterPath，回退同卷同名 */
export function findChapterForOutline(
  app: App,
  outline: TFile,
  chapterRoot: string
): TFile | null {
  const root = chapterRoot.replace(/\/$/, '')
  const cp = chapterPathOf(app, outline)
  if (cp) {
    const t = app.vault.getAbstractFileByPath(cp)
    if (t instanceof TFile) return t
  }
  const volume = outline.parent?.name ?? ''
  const t = app.vault.getAbstractFileByPath(
    normalizePath(`${root}/${volume}/${outline.basename}.md`)
  )
  return t instanceof TFile ? t : null
}

/** 更新大纲的 chapterPath */
export async function setChapterPath(
  app: App,
  outline: TFile,
  chapterPath: string
): Promise<void> {
  await app.fileManager.processFrontMatter(outline, (fm) => {
    fm['chapterPath'] = chapterPath
  })
}

/** 确保目录存在 */
export async function ensureDir(app: App, dir: string): Promise<void> {
  const p = normalizePath(dir)
  let cur = ''
  for (const seg of p.split('/').filter(Boolean)) {
    cur = cur ? `${cur}/${seg}` : seg
    if (!app.vault.getAbstractFileByPath(cur)) {
      try {
        await app.vault.createFolder(cur)
      } catch {
        if (!app.vault.getAbstractFileByPath(cur)) throw new Error(`无法创建目录 ${cur}`)
      }
    }
  }
}

/** 去掉章节名前缀序号，用于正文 H1 标题 */
function stripPrefix(name: string): string {
  return name.replace(/^\d+[-–]\s*/, '')
}

export interface CreateOutlineResult {
  outline: TFile
  chapter: TFile
}

/**
 * 从大纲侧新建：创建大纲文件 + 同名章节文件，并写好双向关联。
 * 调用方需保证 name 在同卷内未与现有大纲/章节重名。
 */
export async function createOutlineAndChapter(
  app: App,
  outlineRoot: string,
  chapterRoot: string,
  volumeName: string,
  name: string
): Promise<CreateOutlineResult> {
  const oRoot = outlineRoot.replace(/\/$/, '')
  const cRoot = chapterRoot.replace(/\/$/, '')
  const outlineFolder = `${oRoot}/${volumeName}`
  const chapterFolder = `${cRoot}/${volumeName}`
  await ensureDir(app, outlineFolder)
  await ensureDir(app, chapterFolder)

  const chapterPath = normalizePath(`${chapterFolder}/${name}.md`)
  const outlinePath = normalizePath(`${outlineFolder}/${name}.md`)

  const chapter = await app.vault.create(chapterPath, `# ${stripPrefix(name)}\n\n`)
  const title = stripPrefix(name)
  const outline = await app.vault.create(
    outlinePath,
    `---\nmazi-type: outline\nchapterPath: "${chapterPath}"\nstatus: 未开始\nwordCount: 0\n---\n\n` +
      `# ${title} 大纲\n\n## 概要\n（一句话概括这一章）\n\n## 情节\n- \n\n## 伏笔\n- \n`
  )
  return { outline, chapter }
}

/**
 * 章节改名后联动大纲：把大纲文件改成与新章节同名，并更新 chapterPath。
 * outline 传改名【前】找到的大纲（此时 chapterPath 仍是旧章节路径）。
 */
export async function syncOutlineAfterChapterRename(
  app: App,
  outline: TFile | null,
  outlineRoot: string,
  newChapterPath: string
): Promise<void> {
  if (!outline) return
  const parts = newChapterPath.split('/')
  const volumeName = parts[parts.length - 2] ?? ''
  const newBase = parts[parts.length - 1].replace(/\.md$/i, '')
  const newOutlinePath = normalizePath(
    `${outlineRoot.replace(/\/$/, '')}/${volumeName}/${newBase}.md`
  )
  if (outline.path !== newOutlinePath && !app.vault.getAbstractFileByPath(newOutlinePath)) {
    await app.vault.rename(outline, newOutlinePath)
  }
  await setChapterPath(app, outline, newChapterPath)
}

/**
 * 大纲改名后联动章节：把章节文件改成与新大纲同名，并更新大纲的 chapterPath。
 * chapter 传改名【前】找到的章节。
 */
export async function syncChapterAfterOutlineRename(
  app: App,
  chapter: TFile | null,
  newOutlinePath: string
): Promise<void> {
  if (!chapter) return
  const parts = newOutlinePath.split('/')
  const newBase = parts[parts.length - 1].replace(/\.md$/i, '')
  const newChapterPath = normalizePath(`${chapter.parent?.path ?? ''}/${newBase}.md`)
  if (
    chapter.path !== newChapterPath &&
    !app.vault.getAbstractFileByPath(newChapterPath)
  ) {
    await app.vault.rename(chapter, newChapterPath)
  }
  const outline = app.vault.getAbstractFileByPath(newOutlinePath)
  if (outline instanceof TFile) await setChapterPath(app, outline, newChapterPath)
}

/** 取章节根目录下的所有卷文件夹 */
export function listVolumes(app: App, chapterRoot: string): TFolder[] {
  const root = app.vault.getAbstractFileByPath(chapterRoot.replace(/\/$/, ''))
  if (!(root instanceof TFolder)) return []
  return root.children.filter((c): c is TFolder => c instanceof TFolder)
}
