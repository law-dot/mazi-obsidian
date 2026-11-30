import { App, TFile } from 'obsidian'
import {
  readVolumeOutlineMap,
  reorderVolumeOutline
} from './volumeOutline'
import { formatChapterName, parseName } from './chapterNaming'

/**
 * 按给定顺序重排一卷内的章节（两阶段重命名，避免序号撞车）。
 * 供章节树拖动与大纲笔记双向联动共用，保证两边的重排语义完全一致。
 *
 * @param volumePath 卷文件夹路径
 * @param ordered 已排好新顺序的章节文件数组（第一个 = 第一章）
 * @returns 每个章节的新 basename（与 ordered 同序）；顺序无变化时返回 null
 */
export async function reorderChapterFiles(
  app: App,
  volumePath: string,
  ordered: TFile[]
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
    newBasename: formatChapterName(i + 1, p.title)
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
