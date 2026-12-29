import { App, normalizePath, TFile } from 'obsidian'
import type { Character, CharacterDraft, Relation } from './types'
import type { MaziSettings } from './settings'
import { SerialQueue } from './utils/serialQueue'
import { listFilesUnder } from './utils/vaultScope'
import { t } from './i18n'

const TYPE_KEY = 'mazi-type'
const TYPE_VALUE = 'character'
const DEFAULT_COLOR = '#5B8FF9'
/** v1.10.0：角色卡新建/补充与手工保存共用一条队列，避免读改写互相覆盖 */
const characterWriteQueue = new SerialQueue()

/** 角色笔记读写层：所有数据都落在 Markdown 的 frontmatter 上 */
export class CharacterStore {
  constructor(
    private app: App,
    private getSettings: () => MaziSettings
  ) {}

  private folder(): string {
    return this.getSettings().characterFolder.trim().replace(/^\/+|\/+$/g, '')
  }

  /** 扫描角色笔记。frontmatter 有 mazi-type: character 即视为角色 */
  list(): Character[] {
    const folder = this.folder()
    const result: Character[] = []
    for (const file of listFilesUnder(this.app, folder, { markdownOnly: true })) {
      const character = this.parse(file)
      if (character) result.push(character)
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  }

  parse(file: TFile): Character | null {
    const cache = this.app.metadataCache.getFileCache(file)
    const fm = cache?.frontmatter
    if (!fm || fm[TYPE_KEY] !== TYPE_VALUE) return null

    return {
      file,
      name: asString(fm.name) || file.basename,
      gender: asString(fm.gender),
      age: asString(fm.age),
      role: asString(fm.role),
      tags: asStringArray(fm.tags),
      avatar: asString(fm.avatar),
      color: asString(fm.color) || DEFAULT_COLOR,
      summary: asString(fm.summary),
      relations: asRelations(fm.relations),
      aliases: asStringArray(fm.aliases),
      want: asString(fm.want),
      need: asString(fm.need),
      // v1.15.0 扩展字段：旧卡缺失时给安全默认值
      personality: asString(fm.personality),
      ability: asString(fm.ability),
      faction: asString(fm.faction),
      weight: asStringArray(fm.weight),
      heat: clampHeat(fm.heat),
      appearance: asString(fm.appearance),
      voice: asString(fm.voice),
      secret: asString(fm.secret),
      weakness: asString(fm.weakness),
      allegiance: asString(fm.allegiance),
      gear: asString(fm.gear)
    }
  }

  async readBody(character: Character): Promise<string> {
    return this.app.vault.cachedRead(character.file)
  }

  /** 把 frontmatter 里的头像字段解析成真实文件 */
  resolveAvatar(character: Character): TFile | null {
    const raw = character.avatar.replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
    if (!raw) return null
    const direct = this.app.vault.getAbstractFileByPath(normalizePath(raw))
    if (direct instanceof TFile) return direct
    return this.app.metadataCache.getFirstLinkpathDest(raw, character.file.path)
  }

  async create(draft: CharacterDraft): Promise<TFile> {
    return characterWriteQueue.run(() => this.createNow(draft))
  }

  private async createNow(draft: CharacterDraft): Promise<TFile> {
    const folder = this.folder()
    await this.ensureFolder(folder)

    const base = sanitizeFileName(draft.name)
    let path = folder ? `${folder}/${base}.md` : `${base}.md`
    let index = 2
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = folder ? `${folder}/${base} ${index}.md` : `${base} ${index}.md`
      index += 1
    }

    // 正文开头：头像嵌入（如果有） + 正文小标题
    // 默认「生平」视为未自定义，按界面语言写；自定义值始终保留。
    // 角色字段全在 frontmatter，读取不依赖该标题，天然兼容「生平」与「Biography」。
    const avatarRaw = draft.avatar.trim()
    const avatarEmbed = avatarRaw ? buildAvatarEmbed(avatarRaw) + '\n\n' : ''
    const configured = (this.getSettings().bodyHeading || '').trim()
    const heading = !configured || configured === '生平' ? t('s.bodyHeading.default') : configured
    const body = `${avatarEmbed}## ${heading}\n\n`
    const file = await this.app.vault.create(path, body)
    await this.writeFrontmatter(file, draft)
    return file
  }

  async update(existing: Character, draft: CharacterDraft): Promise<TFile> {
    return characterWriteQueue.run(async () => {
      const fresh = this.parse(existing.file) ?? existing
      return this.updateNow(fresh, draft)
    })
  }

  private async updateNow(existing: Character, draft: CharacterDraft): Promise<TFile> {
    let file = existing.file

    if (draft.name.trim() && draft.name !== existing.name) {
      const folder = existing.file.parent?.path ?? ''
      const target = normalizePath(
        folder ? `${folder}/${sanitizeFileName(draft.name)}.md` : `${sanitizeFileName(draft.name)}.md`
      )
      if (target !== existing.file.path) {
        const occupied = this.app.vault.getAbstractFileByPath(target)
        if (occupied) throw new Error(`已存在同名笔记：${target}`)
        await this.app.vault.rename(existing.file, target)
        const renamed = this.app.vault.getAbstractFileByPath(target)
        if (renamed instanceof TFile) file = renamed
      }
    }

    await this.writeFrontmatter(file, draft)
    return file
  }

  private async writeFrontmatter(file: TFile, draft: CharacterDraft): Promise<void> {
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm[TYPE_KEY] = TYPE_VALUE
      fm.name = draft.name.trim()
      fm.gender = draft.gender.trim()
      fm.age = draft.age.trim()
      fm.role = draft.role.trim()
      fm.tags = draft.tags
      fm.avatar = draft.avatar.trim()
      fm.color = draft.color || DEFAULT_COLOR
      fm.summary = draft.summary.trim()
      fm.aliases = draft.aliases
        .map((item) => item.trim())
        .filter(Boolean)
      fm.want = draft.want.trim()
      fm.need = draft.need.trim()
      // v1.15.0 扩展字段
      fm.personality = draft.personality.trim()
      fm.ability = draft.ability.trim()
      fm.faction = draft.faction.trim()
      fm.weight = draft.weight
        .map((item) => item.trim())
        .filter(Boolean)
      fm.heat = clampHeat(draft.heat)
      fm.appearance = draft.appearance.trim()
      fm.voice = draft.voice.trim()
      fm.secret = draft.secret.trim()
      fm.weakness = draft.weakness.trim()
      fm.allegiance = draft.allegiance.trim()
      fm.gear = draft.gear.trim()
      fm.relations = draft.relations
        .filter((item) => item.target.trim())
        .map((item) => ({
          target: item.target.trim(),
          type: item.type.trim(),
          ...(item.note?.trim() ? { note: item.note.trim() } : {})
        }))
    })
  }

  private async ensureFolder(folder: string): Promise<void> {
    if (!folder) return
    const segments = folder.split('/')
    let current = ''
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      if (!this.app.vault.getAbstractFileByPath(current)) {
        try {
          await this.app.vault.createFolder(current)
        } catch (error) {
          // 并发创建时可能已被别处建好，忽略
          if (!this.app.vault.getAbstractFileByPath(current)) throw error
        }
      }
    }
  }
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|#^[\]]/g, '_')
    .replace(/\s+/g, ' ')
  return cleaned || '未命名角色'
}

/** 把角色面板里填的各种头像格式统一变成 Obsidian 嵌入语法 */
function buildAvatarEmbed(raw: string): string {
  // 已经是 [[xxx]] 或 ![[xxx]]
  if (/\!?\[\[.+\]\]/.test(raw)) {
    return raw.startsWith('!') ? raw : `!${raw}`
  }
  // 是一个文件路径（比如 "素材/头像.png"）
  return `![[${raw}]]`
}

/** 热度星级：钳制到 0–5 整数，非法值归零 */
function clampHeat(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(5, Math.round(n)))
}

function asString(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.join('、')
  return String(value)
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[,，、]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function asRelations(value: unknown): Relation[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      const target = asString(record.target).trim()
      if (!target) return null
      return {
        target,
        type: asString(record.type).trim(),
        ...(asString(record.note).trim() ? { note: asString(record.note).trim() } : {})
      }
    })
    .filter((item): item is Relation => item !== null)
}
