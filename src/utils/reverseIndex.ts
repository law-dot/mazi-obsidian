import type { ChapterMeta } from '../chapterMetaStore'

/**
 * 反查索引：从章节 frontmatter 反查"某个角色/场景/物品出现在哪些章节"。
 * 数据来自 ChapterMetaStore.scan() 的结果，每次调用时重建。
 */
export interface ReverseIndex {
  byCharacter: Map<string, ChapterMeta[]>
  byScene: Map<string, ChapterMeta[]>
  byItem: Map<string, ChapterMeta[]>
}

export function buildReverseIndex(metas: ChapterMeta[]): ReverseIndex {
  const byCharacter = new Map<string, ChapterMeta[]>()
  const byScene = new Map<string, ChapterMeta[]>()
  const byItem = new Map<string, ChapterMeta[]>()

  for (const meta of metas) {
    for (const c of meta.characters) {
      if (!byCharacter.has(c)) byCharacter.set(c, [])
      byCharacter.get(c)!.push(meta)
    }
    for (const s of meta.scenes) {
      if (!byScene.has(s)) byScene.set(s, [])
      byScene.get(s)!.push(meta)
    }
    for (const it of meta.items) {
      if (!byItem.has(it)) byItem.set(it, [])
      byItem.get(it)!.push(meta)
    }
  }

  return { byCharacter, byScene, byItem }
}

/** 查询某个角色出现在哪些章节 */
export function chaptersForCharacter(index: ReverseIndex, name: string): ChapterMeta[] {
  return index.byCharacter.get(name) || []
}

/** 查询某个场景出现在哪些章节 */
export function chaptersForScene(index: ReverseIndex, name: string): ChapterMeta[] {
  return index.byScene.get(name) || []
}

/** 查询某个物品出现在哪些章节 */
export function chaptersForItem(index: ReverseIndex, name: string): ChapterMeta[] {
  return index.byItem.get(name) || []
}

/** 统计某个角色被多少章引用 */
export function characterChapterCount(index: ReverseIndex, name: string): number {
  return chaptersForCharacter(index, name).length
}
