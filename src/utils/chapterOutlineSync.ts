import { App, normalizePath, TFile, TFolder } from 'obsidian'
import { chapterTitle, parseName } from './chapterNaming'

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

/**
 * 由章节找大纲。匹配优先级（越靠前越可靠）：
 *   1) chapterPath 精确命中；
 *   2) 同卷 + 同序号（章节 / 大纲文件名开头的三位数字）——序号稳定，能修复失联；
 *   3) 同卷 + 同名（老数据兜底）。
 */
export function findOutlineForChapter(
  app: App,
  chapter: TFile,
  outlineRoot: string
): TFile | null {
  const root = outlineRoot.replace(/\/$/, '')
  const candidates = app.vault
    .getMarkdownFiles()
    .filter((f) => f.path.startsWith(root + '/'))

  // 1) chapterPath 精确命中
  for (const f of candidates) {
    if (chapterPathOf(app, f) === chapter.path) return f
  }
  const volume = chapter.parent?.name ?? ''
  const order = parseName(chapter.basename).order
  // 2) 同卷 + 同序号（关键：chapterPath 失联、标题不同步时仍能重新关联）
  if (order > 0) {
    for (const f of candidates) {
      if (f.parent?.name === volume && parseName(f.basename).order === order) return f
    }
  }
  // 3) 同卷 + 同名（老数据兜底）
  for (const f of candidates) {
    if (f.basename === chapter.basename && f.parent?.name === volume) return f
  }
  return null
}

/**
 * 由大纲找章节。匹配优先级同 findOutlineForChapter：
 *   chapterPath → 同卷同序号 → 同卷同名。
 */
export function findChapterForOutline(
  app: App,
  outline: TFile,
  chapterRoot: string
): TFile | null {
  const root = chapterRoot.replace(/\/$/, '')
  // 1) chapterPath 精确命中
  const cp = chapterPathOf(app, outline)
  if (cp) {
    const t = app.vault.getAbstractFileByPath(cp)
    if (t instanceof TFile) return t
  }
  const volume = outline.parent?.name ?? ''
  const order = parseName(outline.basename).order
  const volFolder = app.vault.getAbstractFileByPath(normalizePath(`${root}/${volume}`))
  if (volFolder instanceof TFolder) {
    // 2) 同卷 + 同序号
    if (order > 0) {
      for (const child of volFolder.children) {
        if (child instanceof TFile && parseName(child.basename).order === order) return child
      }
    }
    // 3) 同卷 + 同名
    const same = app.vault.getAbstractFileByPath(
      normalizePath(`${root}/${volume}/${outline.basename}.md`)
    )
    if (same instanceof TFile) return same
  }
  return null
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

  const title = chapterTitle(name)
  const chapter = await app.vault.create(chapterPath, `# ${title}\n\n`)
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

/**
 * 统一入口：章节改名（章节树 ✎ / 正文 H1 改动都走这里）。
 * 改名【前】先解析关联大纲，改名后同步大纲文件名 + chapterPath。
 * newChapterName 为完整文件名（含三位序号），不含 .md。
 */
export async function renameChapterEverywhere(
  app: App,
  chapter: TFile,
  newChapterName: string,
  outlineRoot: string
): Promise<boolean> {
  if (!newChapterName || newChapterName === chapter.basename) return false
  const newPath = normalizePath(`${chapter.parent?.path ?? ''}/${newChapterName}.md`)
  if (app.vault.getAbstractFileByPath(newPath)) return false // 目标已存在，放弃
  const outline = findOutlineForChapter(app, chapter, outlineRoot) // 改名前锚点仍有效
  await app.vault.rename(chapter, newPath)
  await syncOutlineAfterChapterRename(app, outline, outlineRoot, newPath)
  return true
}

/**
 * 统一入口：大纲改名（大纲总览 ✎）。
 * 改名【前】先解析关联章节，改名后同步章节文件名 + chapterPath。
 */
export async function renameOutlineEverywhere(
  app: App,
  outline: TFile,
  newOutlineName: string,
  chapterRoot: string
): Promise<boolean> {
  if (!newOutlineName || newOutlineName === outline.basename) return false
  const newPath = normalizePath(`${outline.parent?.path ?? ''}/${newOutlineName}.md`)
  if (app.vault.getAbstractFileByPath(newPath)) return false
  const chapter = findChapterForOutline(app, outline, chapterRoot) // 改名前锚点仍有效
  await app.vault.rename(outline, newPath)
  await syncChapterAfterOutlineRename(app, chapter, newPath)
  return true
}

/**
 * 统一入口：在章节树改卷名 → 同步大纲卷文件夹 + 批量修正各大纲的 chapterPath 前缀。
 */
export async function renameVolumeEverywhere(
  app: App,
  chapterFolder: TFolder,
  newVolumeName: string,
  outlineRoot: string
): Promise<boolean> {
  if (!newVolumeName || newVolumeName === chapterFolder.name) return false
  const oRoot = outlineRoot.replace(/\/$/, '')
  const newChapterFolderPath = normalizePath(
    `${chapterFolder.parent?.path ?? ''}/${newVolumeName}`
  )
  if (app.vault.getAbstractFileByPath(newChapterFolderPath)) return false
  const oldChapterFolderPath = chapterFolder.path
  const outlineVolFolder = app.vault.getAbstractFileByPath(
    normalizePath(`${oRoot}/${chapterFolder.name}`)
  )
  const newOutlineFolderPath = normalizePath(`${oRoot}/${newVolumeName}`)

  await app.vault.rename(chapterFolder, newChapterFolderPath)

  // 大纲卷文件夹同步改名
  if (
    outlineVolFolder instanceof TFolder &&
    outlineVolFolder.path !== newOutlineFolderPath &&
    !app.vault.getAbstractFileByPath(newOutlineFolderPath)
  ) {
    await app.vault.rename(outlineVolFolder, newOutlineFolderPath)
  }

  // 批量修正受影响大纲的 chapterPath（旧卷路径前缀 → 新卷路径前缀）
  await fixChapterPathsUnderFolder(app, newOutlineFolderPath, oldChapterFolderPath, newChapterFolderPath)
  return true
}

/**
 * 统一入口：在大纲总览改卷名 → 同步章节卷文件夹 + 批量修正 chapterPath 前缀。
 */
export async function renameOutlineVolumeEverywhere(
  app: App,
  outlineFolder: TFolder,
  newVolumeName: string,
  chapterRoot: string
): Promise<boolean> {
  if (!newVolumeName || newVolumeName === outlineFolder.name) return false
  const cRoot = chapterRoot.replace(/\/$/, '')
  const newOutlineFolderPath = normalizePath(
    `${outlineFolder.parent?.path ?? ''}/${newVolumeName}`
  )
  if (app.vault.getAbstractFileByPath(newOutlineFolderPath)) return false
  const oldVolumeName = outlineFolder.name
  const oldChapterFolderPath = normalizePath(`${cRoot}/${oldVolumeName}`)
  const newChapterFolderPath = normalizePath(`${cRoot}/${newVolumeName}`)
  const chapterVolFolder = app.vault.getAbstractFileByPath(oldChapterFolderPath)

  await app.vault.rename(outlineFolder, newOutlineFolderPath)

  if (
    chapterVolFolder instanceof TFolder &&
    chapterVolFolder.path !== newChapterFolderPath &&
    !app.vault.getAbstractFileByPath(newChapterFolderPath)
  ) {
    await app.vault.rename(chapterVolFolder, newChapterFolderPath)
  }

  await fixChapterPathsUnderFolder(app, newOutlineFolderPath, oldChapterFolderPath, newChapterFolderPath)
  return true
}

/** 把某大纲目录（含子层）下所有大纲的 chapterPath 旧前缀替换为新前缀 */
async function fixChapterPathsUnderFolder(
  app: App,
  outlineFolderPath: string,
  oldChapterFolderPath: string,
  newChapterFolderPath: string
): Promise<void> {
  const files = app.vault
    .getMarkdownFiles()
    .filter((f) => f.path.startsWith(outlineFolderPath.replace(/\/$/, '') + '/'))
  for (const f of files) {
    const cp = chapterPathOf(app, f)
    if (cp && cp.startsWith(oldChapterFolderPath + '/')) {
      const newCp = newChapterFolderPath + cp.slice(oldChapterFolderPath.length)
      await setChapterPath(app, f, newCp)
    }
  }
}
