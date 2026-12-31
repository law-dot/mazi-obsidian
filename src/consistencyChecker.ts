import { t } from './i18n'
import { stateTypeLabel } from './characterStateStore'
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

/* ---------- 物品命名一致性（v1.19.0）----------
 * 场景：章节 frontmatter 声明某物品（如「青云剑」）出场，但正文一次都没用这个名字，
 * 通篇用了另一个未登记的相似名字（如「青锋剑」「玄云剑」）。
 * 与角色命名不同，物品名没有「姓」，改用「共有字」判定相似：声明名与候选至少共享一个汉字，
 * 且候选带常见器物后缀（剑/刀/印/鼎…）或长度相近。铁证阈值与角色同口径。
 */

export interface ItemNameMismatchEvidence {
  chapter: string
  filePath: string
  declaredName: string
  actualName: string
  declaredCount: number
  actualCount: number
}

/** 器物常见后缀：候选词以此结尾时更像专名，减少「青云之上」这类普通词干扰 */
const ITEM_NAME_SUFFIX = /[剑刀枪戟弓箭斧钺盾甲乙胄印玺鼎炉镜环佩玉珠钗簪扇琴笛箫钟鼓旗铃符箓丹药草石玉璧玦珮囊匣盒卷册函瓶盏壶杖鞭锤戈矛钺戟冠袍衣甲裙]/

/**
 * 纯函数：判断一章是否存在「声明物品名 vs 正文实际用名」的命名不一致。
 * registeredNames 为物品库已登记名（含别名）；未登记的替代名才算改名嫌疑。
 */
export function detectItemNameMismatch(
  body: string,
  declared: string[],
  registeredNames: Set<string>
): ItemNameMismatchEvidence[] {
  const plain = stripFrontmatter(body)
  if (plain.length < 200) return []
  const out: ItemNameMismatchEvidence[] = []
  const seen = new Set<string>()

  // 物品名 2–4 字且无「姓」可锚定，用滑动窗口：对每个位置取「以器物字结尾的最长 2–4 字片段」，
  // 避免贪婪匹配把「青锋剑」切成「他握紧青 / 锋剑」而统计不到完整专名。
  const counts = new Map<string, number>()
  const chars = Array.from(plain)
  for (let i = 0; i < chars.length; i++) {
    for (let len = 4; len >= 2; len--) {
      const seg = chars.slice(i, i + len).join('')
      if (seg.length < len || !/^[\u4e00-\u9fa5]+$/.test(seg)) continue
      if (!ITEM_NAME_SUFFIX.test(seg[seg.length - 1])) continue
      if (registeredNames.has(seg)) continue
      counts.set(seg, (counts.get(seg) || 0) + 1)
      break // 取到最长即以该片段为准，避免子串重复计数
    }
  }

  for (const raw of declared) {
    const name = (raw || '').trim()
    if (name.length < 2) continue
    if (plain.includes(name)) continue // 声明名出现过，不算矛盾
    // 候选须与声明名共享至少一个汉字（防「青云剑→烈焰刀」这种完全不同的两件物品误报）
    const chars = new Set(name.split(''))
    let ranked = Array.from(counts.entries())
      .filter(([w]) => w !== name && Array.from(w).some((c) => chars.has(c)))
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    // 去掉被更高频长词包含的短词（如「锋剑」被「青锋剑」包含）
    ranked = ranked.filter(([w, c], idx) =>
      !ranked.some(([other, oc], j) => j !== idx && oc >= c && other.includes(w) && other.length > w.length)
    )
    if (!ranked.length) continue
    const [topWord, topCount] = ranked[0]
    if (topCount < 8) continue
    if (ranked.length > 1 && topCount < ranked[1][1] * 2) continue
    const key = `${name}::${topWord}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      chapter: '', filePath: '', declaredName: name, actualName: topWord,
      declaredCount: 0, actualCount: topCount
    })
  }
  return out
}

/** 全库扫描物品命名不一致证据（确定性检查与 AI 语义分析共用） */
export async function scanItemNameMismatchEvidence(
  plugin: MaziPlugin
): Promise<ItemNameMismatchEvidence[]> {
  const chapters = await plugin.chapterMetaStore!.scan()
  const registered = new Set<string>()
  for (const it of await plugin.itemStore!.scan()) {
    registered.add(it.name)
    for (const a of it.aliases || []) registered.add(a)
  }
  const out: ItemNameMismatchEvidence[] = []
  for (const ch of chapters) {
    let body = ''
    try {
      body = await plugin.app.vault.cachedRead(ch.file)
    } catch {
      continue
    }
    const found = detectItemNameMismatch(body, ch.items || [], registered)
    for (const f of found) {
      out.push({ ...f, chapter: ch.chapter, filePath: ch.file.path })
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
    issues.push(...(await this.checkItemNameMismatch()))
    issues.push(...(await this.checkItemMissingBoundary()))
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
          message: t('m.check.unregisteredCharacter', { name }),
          filePath: ch.file.path,
          detail: t('m.check.chapter', { chapter: ch.chapter })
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
          message: t('m.check.unregisteredScene', { name }),
          filePath: ch.file.path,
          detail: t('m.check.chapter', { chapter: ch.chapter })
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
          message: t('m.check.unregisteredItem', { name }),
          filePath: ch.file.path,
          detail: t('m.check.chapter', { chapter: ch.chapter })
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
          message: t('m.check.foreshadowOverdue', { gap }),
          filePath: item.chapterPath,
          detail: t('m.check.foreshadowSetIn', { chapter: item.chapter, content: item.content?.slice(0, 40) || '' })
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
          message: t('m.check.missingPov', { chapter: ch.chapter }),
          filePath: ch.file.path
        })
      }
      if (ch.characters.length === 0) {
        issues.push({
          type: '章节缺出场角色',
          severity: 'warning',
          message: t('m.check.missingCharacters', { chapter: ch.chapter }),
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
          message: t('m.check.emptyChapter', { chapter: ch.chapter }),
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
      message: t('m.check.charNameMismatch', {
        chapter: e.chapter,
        scope: t(e.scope === 'pov' ? 'm.check.scope.pov' : 'm.check.scope.appear'),
        declared: e.declaredName,
        actual: e.actualName,
        count: e.actualCount
      }),
      filePath: e.filePath,
      detail: t('m.check.charNameDetail', {
        declared: e.declaredName,
        actual: e.actualName,
        count: e.actualCount
      })
    }))
  }

  /** v1.19.0：物品命名不一致——章节声明物品名正文 0 次、通篇用未登记相似名 */
  private async checkItemNameMismatch(): Promise<Issue[]> {
    let evidence: ItemNameMismatchEvidence[]
    try {
      evidence = await scanItemNameMismatchEvidence(this.plugin)
    } catch {
      return []
    }
    return evidence.map((e) => ({
      type: '物品命名不一致',
      severity: 'error',
      message: t('m.check.itemNameMismatch', {
        chapter: e.chapter,
        declared: e.declaredName,
        actual: e.actualName,
        count: e.actualCount
      }),
      filePath: e.filePath,
      detail: t('m.check.itemNameDetail', {
        declared: e.declaredName,
        actual: e.actualName,
        count: e.actualCount
      })
    }))
  }

  /** v1.19.0：重要物品（≥4 星或有能力效果）未写能力边界，提示补充以约束战力 */
  private async checkItemMissingBoundary(): Promise<Issue[]> {
    const items = await this.plugin.itemStore!.scan()
    const issues: Issue[] = []
    for (const it of items) {
      if (it.boundary?.trim()) continue
      const important = it.heat >= 4 || (it.ability || '').trim().length >= 10
      if (!important) continue
      issues.push({
        type: '物品缺能力边界',
        severity: 'warning',
        message: t('m.check.itemMissingBoundary', { name: it.name }),
        filePath: it.file.path,
        detail: t('m.check.itemMissingBoundaryDetail')
      })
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
            message: t('m.check.charStateConflict', { name, chapter: group[0].chapter, type: stateTypeLabel(group[0].type) }),
            detail: Array.from(values).join(' / ')
          })
        }
      }
    }
    return issues
  }
}
