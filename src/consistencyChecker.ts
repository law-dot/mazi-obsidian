import { App } from 'obsidian'
import type MaziPlugin from './main'

export type Severity = 'error' | 'warning' | 'info'

export interface Issue {
  type: string
  severity: Severity
  message: string
  /** 点击跳转的文件路径 */
  filePath?: string
  /** 补充说明 */
  detail?: string
}

const LONG_PENDING_CHAPTER_GAP = 30

export class ConsistencyChecker {
  constructor(private app: App, private plugin: MaziPlugin) {}

  async scan(): Promise<Issue[]> {
    const issues: Issue[] = []
    issues.push(...(await this.checkUnknownCharacters()))
    issues.push(...(await this.checkUnknownScenesAndItems()))
    issues.push(...(await this.checkLongPendingForeshadowing()))
    issues.push(...(await this.checkIncompleteChapterMeta()))
    issues.push(...(await this.checkEmptyChapters()))
    issues.push(...(await this.checkCharacterStateConflict()))
    return issues
  }

  /** 出场角色未登记 */
  private async checkUnknownCharacters(): Promise<Issue[]> {
    const chapters = await this.plugin.chapterMetaStore!.scan()
    const registered = new Set(this.plugin.store!.list().map((c) => c.name))
    const issues: Issue[] = []
    const reported = new Set<string>()

    for (const ch of chapters) {
      for (const name of ch.characters) {
        if (!name || registered.has(name)) continue
        const key = `${name}|${ch.file.path}`
        if (reported.has(key)) continue
        reported.add(key)
        issues.push({
          type: '出场角色未登记',
          severity: 'error',
          message: `「${name}」在章节中出现，但角色库未登记`,
          filePath: ch.file.path,
          detail: `章节：${ch.chapter}`
        })
      }
    }
    return issues
  }

  /** 场景/物品未登记 */
  private async checkUnknownScenesAndItems(): Promise<Issue[]> {
    const chapters = await this.plugin.chapterMetaStore!.scan()
    const sceneEntries = await this.plugin.sceneStore!.scan()
    const itemEntries = await this.plugin.itemStore!.scan()
    const registeredScenes = new Set(sceneEntries.map((s) => s.name))
    const registeredItems = new Set(itemEntries.map((i) => i.name))
    const issues: Issue[] = []
    const reported = new Set<string>()

    for (const ch of chapters) {
      for (const name of ch.scenes) {
        if (!name || registeredScenes.has(name)) continue
        const key = `s:${name}|${ch.file.path}`
        if (reported.has(key)) continue
        reported.add(key)
        issues.push({
          type: '场景未登记',
          severity: 'error',
          message: `场景「${name}」未登记`,
          filePath: ch.file.path,
          detail: `章节：${ch.chapter}`
        })
      }
      for (const name of ch.items) {
        if (!name || registeredItems.has(name)) continue
        const key = `i:${name}|${ch.file.path}`
        if (reported.has(key)) continue
        reported.add(key)
        issues.push({
          type: '物品未登记',
          severity: 'error',
          message: `物品「${name}」未登记`,
          filePath: ch.file.path,
          detail: `章节：${ch.chapter}`
        })
      }
    }
    return issues
  }

  /** 伏笔超期未回收 */
  private async checkLongPendingForeshadowing(): Promise<Issue[]> {
    const chapters = await this.plugin.chapterMetaStore!.scan()
    if (chapters.length === 0) return []
    const latestOrder = Math.max(...chapters.map((c) => c.order))
    const chapterOrderByName = new Map<string, number>()
    for (const c of chapters) {
      chapterOrderByName.set(c.chapter, c.order)
      chapterOrderByName.set(c.file.path, c.order)
    }

    const fs = this.plugin.foreshadowingStore!
    const items = await fs.load()
    const issues: Issue[] = []

    for (const item of items) {
      if (item.status !== 'pending') continue
      // 优先用 chapterPath 匹配，否则用 chapter basename
      const plantedOrder =
        chapterOrderByName.get(item.chapterPath) ??
        chapterOrderByName.get(item.chapter)
      if (plantedOrder == null) continue
      const gap = latestOrder - plantedOrder
      if (gap >= LONG_PENDING_CHAPTER_GAP) {
        issues.push({
          type: '伏笔超期未回收',
          severity: 'warning',
          message: `伏笔已埋下 ${gap} 章未回收`,
          filePath: item.chapterPath,
          detail: `埋设章节：${item.chapter} · 原文：${item.content?.slice(0, 40) || ''}`
        })
      }
    }
    return issues
  }

  /** 章节信息不完整 */
  private async checkIncompleteChapterMeta(): Promise<Issue[]> {
    const chapters = await this.plugin.chapterMetaStore!.scan()
    const issues: Issue[] = []
    for (const ch of chapters) {
      if (!ch.pov) {
        issues.push({
          type: '章节缺 POV',
          severity: 'warning',
          message: `「${ch.chapter}」未标注 POV 视角`,
          filePath: ch.file.path
        })
      }
      if (ch.characters.length === 0) {
        issues.push({
          type: '章节缺出场角色',
          severity: 'warning',
          message: `「${ch.chapter}」未填写出场角色`,
          filePath: ch.file.path
        })
      }
    }
    return issues
  }

  /** 空章节 */
  private async checkEmptyChapters(): Promise<Issue[]> {
    const chapters = await this.plugin.chapterMetaStore!.scan()
    const issues: Issue[] = []
    for (const ch of chapters) {
      if (ch.wordCount === 0) {
        issues.push({
          type: '空章节',
          severity: 'info',
          message: `「${ch.chapter}」正文为空`,
          filePath: ch.file.path
        })
      }
    }
    return issues
  }

  /** 角色状态冲突：同章同类型多条记录且值不同 */
  private async checkCharacterStateConflict(): Promise<Issue[]> {
    const store = this.plugin.characterStateStore!
    const characters = await store.listCharacters()
    const issues: Issue[] = []

    for (const name of characters) {
      const states = await store.listByCharacter(name)
      const byKey = new Map<string, typeof states>()
      for (const s of states) {
        const key = `${s.chapterOrder}|${s.type}`
        if (!byKey.has(key)) byKey.set(key, [])
        byKey.get(key)!.push(s)
      }
      for (const [key, group] of byKey) {
        if (group.length < 2) continue
        const values = new Set(group.map((g) => g.value))
        if (values.size > 1) {
          issues.push({
            type: '角色状态冲突',
            severity: 'error',
            message: `「${name}」在「${group[0].chapter}」的 ${group[0].type} 有多种取值`,
            detail: Array.from(values).join(' / ')
          })
        }
      }
    }
    return issues
  }
}
