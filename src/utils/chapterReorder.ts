import { App, TFile, TFolder } from 'obsidian'
import {
  readVolumeOutlineMap,
  removeChapterFromVolume,
  renameVolumeOutlineDir,
  reorderVolumeOutline,
  writeChapterOutlineToVolume
} from './volumeOutline'
import {
  formatChapterName,
  formatVolumeName,
  nextOrder,
  parseName
} from './chapterNaming'
import { EMPTY_OUTLINE } from './chapterOutlineBlock'
import { getLanguage } from '../i18n'

/**
 * 按给定顺序重排一卷内的章节（两阶段重命名，避免序号撞车）。
 * 供章节树拖动与大纲笔记双向联动共用，保证两边的重排语义完全一致。
 *
 * @param volumePath 卷文件夹路径
 * @param ordered 已排好新顺序的章节文件数组（第一个 = 第一章）
 * @param startOrder 起始序号（默认 1；全书连续编号时传跨卷累计值）
 * @returns 每个章节的新 basename（与 ordered 同序）；顺序无变化时返回 null
 */
export async function reorderChapterFiles(
  app: App,
  volumePath: string,
  ordered: TFile[],
  startOrder = 1
): Promise<string[] | null> {
  // 用改名前的 basename 解析纯标题（阶段二不能从临时名再解析）
  const plans = ordered.map((f) => ({
    file: f,
    title: parseName(f.basename).title,
    oldBasename: f.basename,
    parent: f.parent?.path ?? volumePath
  }))
  const pairs = plans.map((p, i) => ({
    oldBasename: p.oldBasename,
    newBasename: formatChapterName(startOrder + i, p.title, getLanguage())
  }))
  // 真正需要改名才动手（顺序没变 = 所有 old==new）
  if (pairs.every((p) => p.oldBasename === p.newBasename)) return null

  // 重排前预读本卷大纲数据，避免 Obsidian 自动改写链接后对不上旧名
  const preloaded = await readVolumeOutlineMap(app, volumePath)
  const tmpBase = (i: number) => `_tmp_${String(i).padStart(3, '0')}`
  for (let i = 0; i < plans.length; i++) {
    const p = plans[i]
    const tmp = `${p.parent}/${tmpBase(i)}-${p.title}.md`.replace(/^\/+/, '')
    if (p.file.path !== tmp) await app.vault.rename(p.file, tmp)
  }
  for (let i = 0; i < plans.length; i++) {
    const p = plans[i]
    const tmp = `${p.parent}/${tmpBase(i)}-${p.title}.md`.replace(/^\/+/, '')
    const file = app.vault.getAbstractFileByPath(tmp) as TFile | null
    const target = `${p.parent}/${pairs[i].newBasename}.md`.replace(/^\/+/, '')
    if (file && file.path !== target) await app.vault.rename(file, target)
  }
  await reorderVolumeOutline(app, volumePath, pairs, preloaded)
  return pairs.map((p) => p.newBasename)
}

/** 全书重编号模式：全书连续（跨卷累加） / 每卷独立（每卷从 001 重起） */
export type RenumberMode = 'global' | 'perVolume'

export interface RenumberBookInput {
  app: App
  /** 按当前显示顺序排列的卷（每个卷的 chapters 也已按当前顺序排好） */
  volumes: { folder: TFolder; chapters: TFile[] }[]
  mode: RenumberMode
}

export interface RenumberBookResult {
  volumesRenamed: number
  chaptersRenamed: number
}

/**
 * 按给定顺序重排卷文件夹为连续的 001-第一卷、002-第二卷…（两阶段改名，
 * 同时同步大纲卷目录，避免卷名互换时撞车）。供卷拖动与全书重编号共用。
 * @returns 是否有卷被改名
 */
export async function reorderVolumeFolders(
  app: App,
  orderedFolders: TFolder[]
): Promise<boolean> {
  if (!orderedFolders.length) return false
  const tmpVol = (i: number) => `__mazi_tmpvol_${String(i).padStart(3, '0')}`
  const plans = orderedFolders.map((folder, i) => ({
    folder,
    parentPath: folder.parent?.path ?? '',
    oldName: folder.name,
    newName: formatVolumeName(i + 1, parseName(folder.name).title, getLanguage())
  }))
  const changed = plans.some((p) => p.oldName !== p.newName)
  if (!changed) return false

  for (let i = 0; i < plans.length; i++) {
    const p = plans[i]
    const tmpPath = `${p.parentPath}/${tmpVol(i)}`.replace(/^\/+/, '')
    if (p.folder.path !== tmpPath) await app.vault.rename(p.folder, tmpPath)
    await renameVolumeOutlineDir(app, p.oldName, tmpVol(i))
  }
  for (let i = 0; i < plans.length; i++) {
    const p = plans[i]
    const target = `${p.parentPath}/${p.newName}`.replace(/^\/+/, '')
    if (p.folder.path !== target) await app.vault.rename(p.folder, target)
    await renameVolumeOutlineDir(app, tmpVol(i), p.newName)
  }
  return true
}

/**
 * 全书重新编号：先把卷文件夹重排为连续的 001-第一卷、002-第二卷…（两阶段改名，
 * 同时同步大纲卷目录），再按 mode 重排每卷章节。
 * - perVolume：每卷章节都从 001 起（= 对每卷跑一次卷内重排）。
 * - global：章节序号跨卷累加，全书唯一（第一卷 1..N，第二卷 N+1..，…）。
 */
export async function renumberWholeBook(
  input: RenumberBookInput
): Promise<RenumberBookResult> {
  const { app, volumes, mode } = input
  if (!volumes.length) return { volumesRenamed: 0, chaptersRenamed: 0 }

  // ---- 阶段 A：卷文件夹 + 大纲目录两阶段改名（避免卷名互换时撞车） ----
  const volChanged = await reorderVolumeFolders(app, volumes.map((v) => v.folder))

  // ---- 阶段 B：章节重排。改名后 folder.parent.path 已更新，大纲路径按新卷名解析 ----
  let cursor = 1
  let chaptersRenamed = 0
  for (let i = 0; i < volumes.length; i++) {
    const v = volumes[i]
    const startOrder = mode === 'global' ? cursor : 1
    const ordered = [...v.chapters]
    const result = await reorderChapterFiles(app, v.folder.path, ordered, startOrder)
    if (result) chaptersRenamed += result.length
    cursor += ordered.length
  }

  return {
    volumesRenamed: volChanged ? volumes.length : 0,
    chaptersRenamed
  }
}

/**
 * 跨卷移动章节：把 file 从源卷移到目标卷的指定位置。
 * 顺序：①读源卷该章设定 → ②从源卷大纲移除该章段落 → ③移动文件到目标卷目录 →
 * ④把设定写入目标卷大纲 → ⑤目标卷按插入位置重排 → ⑥源卷剩余章节重排消跳号。
 * 全程只用 vault API，不直接碰正文内容；章节标题由 parseName 保留。
 */
export async function moveChapterToVolume(input: {
  app: App
  file: TFile
  sourceFolder: TFolder
  targetFolder: TFolder
  /** 目标卷按当前顺序、已把 file 插入到目标位置的章节数组 */
  targetOrdered: TFile[]
  /** 目标卷起始序号（全书连续模式传累计值，否则 1） */
  targetStartOrder: number
  /** 源卷剩余章节（按当前顺序） */
  sourceRemaining: TFile[]
  /** 源卷起始序号 */
  sourceStartOrder: number
}): Promise<void> {
  const {
    app,
    file,
    sourceFolder,
    targetFolder,
    targetOrdered,
    targetStartOrder,
    sourceRemaining,
    sourceStartOrder
  } = input

  // ① 读源卷该章设定（移动前用旧路径读）
  const srcMap = await readVolumeOutlineMap(app, sourceFolder.path)
  const data = srcMap.get(file.basename) ?? EMPTY_OUTLINE

  // ② 从源卷大纲移除该章段落（移动前，file 仍在源卷目录）
  await removeChapterFromVolume(app, file)

  // ③ 移动文件到目标卷目录。用「大序号 + 原标题」的临时名：既不撞车，
  // 又能让后续 reorderChapterFiles 通过 parseName 取回原标题（纯 `_mv_` 前缀会丢标题）。
  const title = parseName(file.basename).title
  const targetNames = targetOrdered.map((f) => f.basename)
  const tmpOrder = nextOrder(targetNames) + 1000
  const tmpName = formatChapterName(tmpOrder, title, getLanguage())
  const tmpPath = `${targetFolder.path}/${tmpName}.md`.replace(/^\/+/, '')
  await app.vault.rename(file, tmpPath)

  // ④ 设定写入目标卷大纲（此时 file.parent 已是目标卷目录）
  await writeChapterOutlineToVolume(app, file, data)

  // ⑤ 目标卷按插入位置重排（会被两阶段改名成正确的连续编号）
  await reorderChapterFiles(app, targetFolder.path, targetOrdered, targetStartOrder)

  // ⑥ 源卷剩余章节重排，消除移走后留下的跳号
  if (sourceRemaining.length) {
    await reorderChapterFiles(app, sourceFolder.path, sourceRemaining, sourceStartOrder)
  }
}
