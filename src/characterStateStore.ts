import { t } from './i18n'
import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

export type StateType =
  | '修为'
  | '伤势'
  | '物品'
  | '关系'
  | '位置'
  | '心理'
  | '其他'

export const STATE_TYPES: StateType[] = [
  '修为',
  '伤势',
  '物品',
  '关系',
  '位置',
  '心理',
  '其他'
]

export const STATE_TYPE_I18N: Record<StateType, string> = {
  修为: 'ui.stateType.cultivation',
  伤势: 'ui.stateType.injury',
  物品: 'ui.stateType.item',
  关系: 'ui.stateType.relation',
  位置: 'ui.stateType.location',
  心理: 'ui.stateType.psyche',
  其他: 'ui.stateType.other'
}

/** 显示名按界面语言取；落盘与筛选值仍使用中文 StateType */
export const stateTypeLabel = (type: StateType): string => t(STATE_TYPE_I18N[type])

export const STATE_TYPE_COLORS: Record<StateType, string> = {
  修为: '#945FB9',
  伤势: '#E8684A',
  物品: '#F6BD16',
  关系: '#5AD8A6',
  位置: '#36CFC9',
  心理: '#5B8FF9',
  其他: '#999999'
}

export interface CharacterState {
  id: string
  /** 角色名（对应 Character.name） */
  character: string
  /** 章节标识，如「第一卷 · 第30章」 */
  chapter: string
  /** 同章节内的顺序，也用于跨章节排序（数字越大越靠后） */
  chapterOrder: number
  type: StateType
  /** 状态值：如「突破到筑基期」「左臂骨折」「获得青云剑」 */
  value: string
  /** 备注/详情 */
  note: string
  createdAt: string
}

const BLOCK_NAME = 'mazi-character-state'
const BLOCK_PATTERN = new RegExp('```' + BLOCK_NAME + '\\s*\\n([\\s\\S]*?)```')

/**
 * 角色状态时间线数据：统一存进一个 Markdown 文件的代码块。
 * 每条记录代表某角色在某章节的一次状态变化。
 */
export class CharacterStateStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getPath: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private resolvePath(): string {
    const raw = this.getPath().trim() || '小说/角色状态.md'
    return normalizePath(raw.endsWith('.md') ? raw : `${raw}.md`)
  }

  async load(): Promise<CharacterState[]> {
    const file = this.app.vault.getAbstractFileByPath(this.resolvePath())
    if (!(file instanceof TFile)) return []
    const text = await this.app.vault.read(file)
    const match = text.match(BLOCK_PATTERN)
    if (!match) return []
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!Array.isArray(parsed)) return []
      return (parsed as CharacterState[])
        .filter((it) => it && it.id && it.character)
        .map((it) => ({
          ...it,
          chapterOrder: Number(it.chapterOrder) || 0,
          note: it.note || '',
          chapter: it.chapter || '',
          type: (it.type as StateType) || '其他'
        }))
    } catch (err) {
      warnMaziCorrupt('角色状态', err)
      return []
    }
  }

  private async persist(items: CharacterState[]): Promise<void> {
    const path = this.resolvePath()
    const block =
      '```' + BLOCK_NAME + '\n' + JSON.stringify(items, null, 2) + '\n```'
    const existing = this.app.vault.getAbstractFileByPath(path)

    if (existing instanceof TFile) {
      const text = await this.app.vault.read(existing)
      if (isMaziBlockCorrupt(text, BLOCK_PATTERN)) {
        warnMaziSaveBlocked('角色状态')
        return
      }
      const next = BLOCK_PATTERN.test(text)
        ? text.replace(BLOCK_PATTERN, () => block)
        : `${text.replace(/\s+$/, '')}\n\n${block}\n`
      await this.app.vault.modify(existing, next)
      return
    }

    await this.ensureFolder(path)
    await this.app.vault.create(path, `# 角色状态时间线\n\n${block}\n`)
  }

  /** 外部直接调用 save 也排队，避免与事务交错 */
  save(items: CharacterState[]): Promise<void> {
    return this.transact(() => this.persist(items))
  }

  upsert(item: CharacterState): Promise<void> {
    return this.transact(async () => {
      const all = await this.load()
      const idx = all.findIndex((it) => it.id === item.id)
      if (idx >= 0) all[idx] = item
      else all.push(item)
      await this.persist(all)
    })
  }

  remove(id: string): Promise<void> {
    return this.transact(async () => {
      const all = await this.load()
      await this.persist(all.filter((it) => it.id !== id))
    })
  }

  /** 取某角色的所有状态，按 chapterOrder 升序（最早 → 最新） */
  async listByCharacter(character: string): Promise<CharacterState[]> {
    const all = await this.load()
    return all
      .filter((it) => it.character === character)
      .sort((a, b) => a.chapterOrder - b.chapterOrder)
  }

  /** 某角色在某章节（含）之前的最新状态——按 type 各取一条 */
  async snapshotAt(
    character: string,
    chapterOrder: number
  ): Promise<Record<StateType, CharacterState | undefined>> {
    const list = await this.listByCharacter(character)
    const result = {} as Record<StateType, CharacterState | undefined>
    for (const type of STATE_TYPES) result[type] = undefined
    for (const entry of list) {
      if (entry.chapterOrder <= chapterOrder) {
        result[entry.type] = entry
      } else {
        break
      }
    }
    return result
  }

  /** 出现过状态记录的所有角色名 */
  async listCharacters(): Promise<string[]> {
    const all = await this.load()
    const set = new Set<string>()
    for (const it of all) set.add(it.character)
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  }

  private async ensureFolder(path: string): Promise<void> {
    const segments = path.split('/').slice(0, -1)
    let current = ''
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      if (!this.app.vault.getAbstractFileByPath(current)) {
        try {
          await this.app.vault.createFolder(current)
        } catch (err) {
          if (!this.app.vault.getAbstractFileByPath(current)) throw err
        }
      }
    }
  }
}

export function genStateId(): string {
  return Math.random().toString(36).slice(2, 10)
}
