import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

export type ForeshadowingStatus = 'pending' | 'resolved'

export interface Foreshadowing {
  id: string
  /** 正文里选中的原文片段 */
  content: string
  /** 用户补充的备注 */
  note: string
  /** 来源章节的 basename */
  chapter: string
  /** 来源章节的 vault path */
  chapterPath: string
  createdAt: string
  status: ForeshadowingStatus
  /** 完成章节的 basename */
  resolvedChapter: string
  /** 完成章节的 vault path */
  resolvedChapterPath: string
  resolvedAt: string
}

const BLOCK_NAME = 'mazi-foreshadowing'
const BLOCK_PATTERN = new RegExp('```' + BLOCK_NAME + '\\s*\\n([\\s\\S]*?)```')

/**
 * 伏笔统一存进一个 Markdown 文件的代码块，和时间线同构。
 */
export class ForeshadowingStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getPath: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private resolvePath(): string {
    const raw = this.getPath().trim() || '小说/伏笔.md'
    return normalizePath(raw.endsWith('.md') ? raw : `${raw}.md`)
  }

  async load(): Promise<Foreshadowing[]> {
    const file = this.app.vault.getAbstractFileByPath(this.resolvePath())
    if (!(file instanceof TFile)) return []
    const text = await this.app.vault.read(file)
    const match = text.match(BLOCK_PATTERN)
    if (!match) return []
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!Array.isArray(parsed)) return []
      return (parsed as Foreshadowing[])
        .filter((item) => item && item.id && item.chapterPath)
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
    } catch (err) {
      warnMaziCorrupt('伏笔', err)
      return []
    }
  }

  private async persist(items: Foreshadowing[]): Promise<void> {
    const path = this.resolvePath()
    const block =
      '```' + BLOCK_NAME + '\n' + JSON.stringify(items, null, 2) + '\n```'
    const existing = this.app.vault.getAbstractFileByPath(path)

    if (existing instanceof TFile) {
      const text = await this.app.vault.read(existing)
      if (isMaziBlockCorrupt(text, BLOCK_PATTERN)) {
        warnMaziSaveBlocked('伏笔')
        return
      }
      const next = BLOCK_PATTERN.test(text)
        ? text.replace(BLOCK_PATTERN, () => block)
        : `${text.replace(/\s+$/, '')}\n\n${block}\n`
      await this.app.vault.modify(existing, next)
      return
    }

    await this.ensureFolder(path)
    await this.app.vault.create(path, `# 伏笔\n\n${block}\n`)
  }

  /** 外部直接调用 save 也排队，避免与事务交错 */
  save(items: Foreshadowing[]): Promise<void> {
    return this.transact(() => this.persist(items))
  }

  upsert(item: Foreshadowing): Promise<void> {
    return this.transact(async () => {
      const all = await this.load()
      const index = all.findIndex((entry) => entry.id === item.id)
      if (index >= 0) all[index] = item
      else all.push(item)
      await this.persist(all)
    })
  }

  remove(id: string): Promise<void> {
    return this.transact(async () => {
      const all = await this.load()
      await this.persist(all.filter((item) => item.id !== id))
    })
  }

  private async ensureFolder(path: string): Promise<void> {
    const segments = path.split('/').slice(0, -1)
    let current = ''
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current)
      }
    }
  }
}

export function genId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function formatDate(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
