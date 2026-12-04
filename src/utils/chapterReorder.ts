import { App, TFile, TFolder } from 'obsidian'
import {
  readVolumeOutlineMap,
  renameVolumeOutlineDir,
  reorderVolumeOutline
} from './volumeOutline'
import {
  formatChapterName,
  formatVolumeName,
  parseName
} from './chapterNaming'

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
    newBasename: formatChapterName(startOrder + i, p.title)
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

  const tmpVol = (i: number) => `__mazi_tmpvol_${String(i).padStart(3, '0')}`
  const plans = volumes.map((v, i) => ({
    folder: v.folder,
    parentPath: v.folder.parent?.path ?? '',
    oldName: v.folder.name,
    newName: formatVolumeName(i + 1, parseName(v.folder.name).title)
  }))

  // ---- 阶段 A：卷文件夹 + 大纲目录两阶段改名（避免卷名互换时撞车） ----
  const volChanged = plans.some((p) => p.oldName !== p.newName)
  if (volChanged) {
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
  }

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
    volumesRenamed: volChanged ? plans.length : 0,
    chaptersRenamed
  }
}
