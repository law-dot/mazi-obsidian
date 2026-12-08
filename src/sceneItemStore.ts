import { App, TFile } from 'obsidian'
import { isMaziBlockCorrupt, warnMaziCorrupt, warnMaziSaveBlocked } from './utils/maziBlock'
import {
  ItemEvent,
  ITEM_TIMELINE_PATTERN,
  normalizeEvents,
  parseItemTimeline,
  upsertTimelineBlock
} from './utils/itemTimeline'

export interface SceneEntry {
  file: TFile
  name: string
  category: string
  timeOfDay: string
  environment: string
  atmosphere: string
  relatedCharacters: string[]
  relatedChapters: string[]
  /** 关联地图的文件路径（空=未关联） */
  map: string
  summary: string
  body: string
  aliases: string[]
  avatar: string
  /** 标记色/强调色（空=按分类回退） */
  color: string
}

export interface SceneDraft {
  name: string
  category: string
  timeOfDay: string
  environment: string
  atmosphere: string
  relatedCharacters: string[]
  relatedChapters: string[]
  map: string
  summary: string
  aliases: string[]
  avatar: string
  color: string
}

export interface ItemEntry {
  file: TFile
  name: string
  category: string
  owner: string
  appearance: string
  ability: string
  relatedCharacters: string[]
  summary: string
  body: string
  aliases: string[]
  avatar: string
  /** v1.17.0：标记色（强调色），空=未设置，展示时回退到分类色 */
  color: string
  /** v1.17.0：热度星级 0–5，0=未设置 */
  heat: number
  /** v1.17.0：标签（用于卡片标签行与筛选栏） */
  tags: string[]
  /** v1.19.0：能力边界与使用代价——防战力崩坏，AI 据此核对正文是否越界 */
  boundary: string
  /** v1.18.0：流转/状态轨迹事件流（存正文 mazi-item-timeline 块） */
  events: ItemEvent[]
}

export interface ItemDraft {
  name: string
  category: string
  owner: string
  appearance: string
  ability: string
  relatedCharacters: string[]
  summary: string
  aliases: string[]
  avatar: string
  color: string
  heat: number
  tags: string[]
  /** v1.19.0：能力边界与使用代价 */
  boundary: string
  /** v1.18.0：流转/状态轨迹事件流 */
  events: ItemEvent[]
}

/** v1.17.0：热度钳制到 0–5，与角色卡 clampHeat 同口径 */
export function clampItemHeat(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(5, Math.round(n)))
}

const SCENE_CATS = ['自然景观', '城镇村落', '建筑内景', '修炼场所', '战场', '秘境', '其他']
const ITEM_CATS = ['武器', '防具', '功法', '丹药', '信物', '法宝', '灵石', '其他']

export class SceneStore {
  constructor(private app: App, private getRoot: () => string) {}
  get categories() { return SCENE_CATS }
  root() { return this.getRoot() || '小说/场景' }

  async ensureFolder(p: string) {
    const parts = p.split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part
      if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur)
    }
  }

  async scan(): Promise<SceneEntry[]> {
    const root = this.root()
    const out: SceneEntry[] = []
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(`${root}/`)) continue
      let fm = this.app.metadataCache.getFileCache(f)?.frontmatter
      let body = ''
      if (!fm) {
        try {
          const raw = await this.app.vault.read(f)
          fm = parseFM(raw) || {}
          body = raw
        } catch { continue }
      } else {
        try { body = await this.app.vault.read(f) } catch { body = '' }
      }
      out.push({
        file: f,
        name: (fm['name'] as string) || f.basename,
        category: (fm['category'] as string) || '其他',
        timeOfDay: (fm['timeOfDay'] as string) || '',
        environment: (fm['environment'] as string) || '',
        atmosphere: (fm['atmosphere'] as string) || '',
        relatedCharacters: arr(fm['relatedCharacters']),
        relatedChapters: arr(fm['relatedChapters']),
        map: (fm['map'] as string) || '',
        summary: (fm['summary'] as string) || extractBody(body),
        body,
        aliases: arr(fm['aliases']),
        avatar: (fm['avatar'] as string) || '',
        color: (fm['color'] as string) || ''
      })
    }
    return out
  }

  async create(d: SceneDraft): Promise<TFile> {
    await this.ensureFolder(this.root())
    const base = sanitize(d.name)
    let path = `${this.root()}/${base}.md`
    let i = 2
    while (this.app.vault.getAbstractFileByPath(path)) { path = `${this.root()}/${base} ${i}.md`; i++ }
    const avatarRaw = (d.avatar || '').trim()
    const avatarEmbed = avatarRaw ? buildAvatarEmbed(avatarRaw) + '\n\n' : ''
    const file = await this.app.vault.create(path, avatarEmbed + '## 描述\n\n')
    await this.writeFM(file, d)
    return file
  }

  async update(e: SceneEntry, d: SceneDraft): Promise<TFile> {
    let f = e.file
    const base = sanitize(d.name)
    if (f.basename !== base) {
      const np = f.path.replace(/\/[^/]+$/, `/${base}.md`)
      if (!this.app.vault.getAbstractFileByPath(np)) {
        await this.app.vault.rename(f, np)
        const nf = this.app.vault.getAbstractFileByPath(np)
        if (nf instanceof TFile) f = nf
      }
    }
    await this.writeFM(f, d)
    return f
  }

  async delete(e: SceneEntry) { await this.app.vault.delete(e.file) }

  async writeFM(file: TFile, d: SceneDraft) {
    const make = (arr: string[]) => arr.length ? `[${arr.map((x) => `"${x}"`).join(', ')}]` : '[]'
    const fm =
`---
mazi-type: scene
name: ${ys(d.name)}
category: ${ys(d.category || '其他')}
timeOfDay: ${ys(d.timeOfDay)}
environment: ${ys(d.environment)}
atmosphere: ${ys(d.atmosphere)}
relatedCharacters: ${make(d.relatedCharacters)}
relatedChapters: ${make(d.relatedChapters)}
map: ${ys(d.map || '')}
summary: ${ys(d.summary)}
aliases: ${make(d.aliases)}
avatar: ${ys(d.avatar || '')}
color: ${ys(d.color || '')}
---
`
    let body = ''
    try {
      const raw = await this.app.vault.read(file)
      const m = raw.match(/^---\n[\s\S]*?\n---\n/)
      body = m ? raw.slice(m[0].length) : raw
    } catch { /* ignore */ }
    await this.app.vault.modify(file, fm + (body.startsWith('\n') ? body : '\n' + body))
  }
}

export class ItemStore {
  constructor(private app: App, private getRoot: () => string) {}
  get categories() { return ITEM_CATS }
  root() { return this.getRoot() || '小说/物品' }

  async ensureFolder(p: string) {
    const parts = p.split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part
      if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur)
    }
  }

  async scan(): Promise<ItemEntry[]> {
    const root = this.root()
    const out: ItemEntry[] = []
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(`${root}/`)) continue
      let fm = this.app.metadataCache.getFileCache(f)?.frontmatter
      let body = ''
      if (!fm) {
        try {
          const raw = await this.app.vault.read(f)
          fm = parseFM(raw) || {}
          body = raw
        } catch { continue }
      } else {
        try { body = await this.app.vault.read(f) } catch { body = '' }
      }
      out.push({
        file: f,
        name: (fm['name'] as string) || f.basename,
        category: (fm['category'] as string) || '其他',
        owner: (fm['owner'] as string) || '',
        appearance: (fm['appearance'] as string) || '',
        ability: (fm['ability'] as string) || '',
        relatedCharacters: arr(fm['relatedCharacters']),
        summary: (fm['summary'] as string) || extractBody(body),
        body,
        aliases: arr(fm['aliases']),
        avatar: (fm['avatar'] as string) || '',
        color: (fm['color'] as string) || '',
        heat: clampItemHeat(fm['heat']),
        tags: arr(fm['tags']),
        boundary: (fm['boundary'] as string) || '',
        events: isMaziBlockCorrupt(body, ITEM_TIMELINE_PATTERN)
          ? (warnMaziCorrupt(`物品「${(fm['name'] as string) || f.basename}」轨迹`), [])
          : parseItemTimeline(body)
      })
    }
    return out
  }

  async create(d: ItemDraft): Promise<TFile> {
    await this.ensureFolder(this.root())
    const base = sanitize(d.name)
    let path = `${this.root()}/${base}.md`
    let i = 2
    while (this.app.vault.getAbstractFileByPath(path)) { path = `${this.root()}/${base} ${i}.md`; i++ }
    const avatarRaw = (d.avatar || '').trim()
    const avatarEmbed = avatarRaw ? buildAvatarEmbed(avatarRaw) + '\n\n' : ''
    const file = await this.app.vault.create(path, avatarEmbed + '## 描述\n\n')
    await this.writeFM(file, d)
    return file
  }

  async update(e: ItemEntry, d: ItemDraft): Promise<TFile> {
    let f = e.file
    const base = sanitize(d.name)
    if (f.basename !== base) {
      const np = f.path.replace(/\/[^/]+$/, `/${base}.md`)
      if (!this.app.vault.getAbstractFileByPath(np)) {
        await this.app.vault.rename(f, np)
        const nf = this.app.vault.getAbstractFileByPath(np)
        if (nf instanceof TFile) f = nf
      }
    }
    await this.writeFM(f, d)
    return f
  }

  async delete(e: ItemEntry) { await this.app.vault.delete(e.file) }

  async writeFM(file: TFile, d: ItemDraft) {
    const make = (arr: string[]) => arr.length ? `[${arr.map((x) => `"${x}"`).join(', ')}]` : '[]'
    const fm =
`---
mazi-type: item
name: ${ys(d.name)}
category: ${ys(d.category || '其他')}
owner: ${ys(d.owner)}
appearance: ${ys(d.appearance)}
ability: ${ys(d.ability)}
relatedCharacters: ${make(d.relatedCharacters)}
summary: ${ys(d.summary)}
aliases: ${make(d.aliases)}
avatar: ${ys(d.avatar || '')}
color: ${ys(d.color || '')}
heat: ${clampItemHeat(d.heat)}
tags: ${make(d.tags)}
boundary: ${ys(d.boundary || '')}
---
`
    let body = ''
    try {
      const raw = await this.app.vault.read(file)
      // v1.18.0：轨迹块损坏时拒绝写入，保护用户原文（与雪花板同口径）
      if (isMaziBlockCorrupt(raw, ITEM_TIMELINE_PATTERN)) {
        warnMaziSaveBlocked(`物品「${d.name || file.basename}」轨迹`)
        throw new Error('轨迹数据块 JSON 损坏，已拒绝写入以保护原文')
      }
      const m = raw.match(/^---\n[\s\S]*?\n---\n/)
      body = m ? raw.slice(m[0].length) : raw
    } catch (err) {
      if ((err as Error)?.message?.includes('轨迹数据块')) throw err
      /* ignore */
    }
    // v1.18.0：把事件流写进正文 mazi-item-timeline 块（正文唯一真源）
    const bodyWithTimeline = upsertTimelineBlock(body, normalizeEvents(d.events || []))
    await this.app.vault.modify(file, fm + (bodyWithTimeline.startsWith('\n') ? bodyWithTimeline : '\n' + bodyWithTimeline))
  }
}

/** 把头像字段统一变成 Obsidian 嵌入语法 */
function buildAvatarEmbed(raw: string): string {
  if (/\!?\[\[.+\]\]/.test(raw)) {
    return raw.startsWith('!') ? raw : `!${raw}`
  }
  return `![[${raw}]]`
}

// 共享辅助
function sanitize(n: string) {
  const c = n.trim().replace(/[\\/:*?"<>|#^[\]]/g, '_').replace(/\s+/g, ' ')
  return c || '未命名'
}
function ys(s: string) {
  if (!s) return '""'
  if (/[:#&*?|>%@`\n"'[]/.test(s)) return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return s
}
function arr(v: unknown): string[] {
  if (!v) return []
  if (Array.isArray(v)) return v.map((x: any) => String(x)).filter(Boolean)
  return String(v).split(/[,，、\s]+/).filter(Boolean)
}
function parseFM(body: string): Record<string, any> | null {
  const m = body.match(/^-{3,}\n([\s\S]*?)\n(?:-{3,}|={3,})\n/)
  if (!m) return null
  const r: Record<string, any> = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_\-]+)\s*:\s*(.*)$/)
    if (kv) {
      let val: any = kv[2].trim()
      const a = val.match(/^\[(.+)\]$/)
      if (a) val = a[1].split(',').map((s: any) => s.trim().replace(/^"|"$/g, ''))
      else val = val.replace(/^"|"$/g, '')
      r[kv[1]] = val
    }
  }
  return r
}
function extractBody(body: string): string {
  const m = body.match(/##\s*描述\s*\n([\s\S]*?)(?=\n##\s|$)/)
  if (!m) return ''
  return m[1].trim().split('\n').find((l) => l.trim()) || ''
}
