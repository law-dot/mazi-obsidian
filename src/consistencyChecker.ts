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

/* ---------- 角色命名一致性（v1.7.1）----------
 * 场景：frontmatter 声明某角色（尤其 POV）出场，但正文里一次都没用这个名字，
 * 通篇用了另一个同姓的未登记名字（如声明「沈砚」、正文全写「沈方」）。
 * 这类矛盾用确定性比对最准：声明名正文 0 次 + 同姓高频候选显著突出。
 * 同时把结构化证据喂给 AI 语义分析，让它也能独立核对。
 */

export interface NameMismatchEvidence {
  chapter: string
  filePath: string
  declaredName: string
  actualName: string
  declaredCount: number
  actualCount: number
  scope: 'pov' | 'character'
}

/** 去掉 frontmatter，只留正文（frontmatter 里的名字不算「正文出现」） */
export function stripFrontmatter(text: string): string {
  return text.replace(/^\s*---\s*\n[\s\S]*?\n---\s*/, '')
}

/**
 * 纯函数：判断一章是否存在「声明角色名 vs 正文实际用名」的命名不一致。
 * registeredNames 为角色库已登记名（含别名）；未登记的替代名才算改名嫌疑，避免误报。
 */
export function detectNameMismatch(
  body: string,
  declared: { name: string; scope: 'pov' | 'character' }[],
  registeredNames: Set<string>
): NameMismatchEvidence[] {
  const plain = stripFrontmatter(body)
  if (plain.length < 200) return [] // 正文太短，不足以判断
  const out: NameMismatchEvidence[] = []
  const seen = new Set<string>()

  for (const d of declared) {
    const name = (d.name || '').trim()
    if (name.length < 2) continue
    // 声明名在正文出现过 → 不算矛盾（可能只是别名并用）
    if (plain.includes(name)) continue
    const surname = name[0]
    const counts = new Map<string, number>()
    const re = new RegExp(`${surname}[\\u4e00-\\u9fa5]`, 'g')
    for (const m of plain.match(re) || []) counts.set(m, (counts.get(m) || 0) + 1)
    const ranked = Array.from(counts.entries())
      .filter(([w]) => w !== name && !registeredNames.has(w))
      .sort((a, b) => b[1] - a[1])
    if (!ranked.length) continue
    const [topWord, topCount] = ranked[0]
    // 铁证阈值：替代名至少出现 8 次，且是第二名的 2 倍以上（排除「沈家/沈老」等干扰）
    if (topCount < 8) continue
    if (ranked.length > 1 && topCount < ranked[1][1] * 2) continue
    const key = `${d.scope}::${name}::${topWord}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      chapter: '', filePath: '', declaredName: name, actualName: topWord,
      declaredCount: 0, actualCount: topCount, scope: d.scope
    })
  }
  return out
}

/** 全库扫描命名不一致证据（确定性检查与 AI 语义分析共用） */
export async function scanNameMismatchEvidence(
  plugin: MaziPlugin
): Promise<NameMismatchEvidence[]> {
  const chapters = await plugin.chapterMetaStore!.scan()
  const registered = new Set<string>()
  for (const c of plugin.store!.list()) {
    registered.add(c.name)
    for (const a of c.aliases || []) registered.add(a)
  }
  const out: NameMismatchEvidence[] = []
  for (const ch of chapters) {
    let body = ''
    try {
      body = await plugin.app.vault.cachedRead(ch.file)
    } catch {
      continue
    }
    const declared: { name: string; scope: 'pov' | 'character' }[] = []
    if (ch.pov) declared.push({ name: ch.pov, scope: 'pov' })
    for (const n of ch.characters) declared.push({ name: n, scope: 'character' })
    const found = detectNameMismatch(body, declared, registered)
    for (const f of found) {
      out.push({
        ...f,
        chapter: ch.chapter,
        filePath: ch.file.path
      })
    }
  }
  return out
}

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
    issues.push(...(await this.checkCharacterNameMismatch()))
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

  /** 角色命名不一致：frontmatter 声明的角色在正文从未出现，通篇用了同姓未登记名 */
  private async checkCharacterNameMismatch(): Promise<Issue[]> {
    let evidence: NameMismatchEvidence[]
    try {
      evidence = await scanNameMismatchEvidence(this.plugin)
    } catch {
      return []
    }
    return evidence.map((e) => ({
      type: '角色命名不一致',
      severity: 'error',
      message:
        `「${e.chapter}」${e.scope === 'pov' ? '视角' : '出场'}角色标注为「${e.declaredName}」，` +
        `但正文 0 次使用该名，通篇写作「${e.actualName}」（${e.actualCount} 次），疑似改名或笔误`,
      filePath: e.filePath,
      detail: `已登记角色名：${e.declaredName} · 正文实际用名：${e.actualName}（出现 ${e.actualCount} 次）`
    }))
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
