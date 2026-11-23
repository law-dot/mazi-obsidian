import { App, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

export interface Inspiration {
  id: string
  content: string
  tags: string[]
  createdAt: number
  pinned: boolean
}

const BLOCK_RE = /```mazi-inspirations\s*\n([\s\S]*?)\n```/

export class InspirationStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getFilePathFn: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private getFilePath(): string {
    return this.getFilePathFn() || '小说/灵感速记.md'
  }

  private genId(): string {
    return `ins-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  }

  private getStatsFile(): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(this.getFilePath())
    return f instanceof TFile ? f : null
  }

  private async ensureFile(): Promise<TFile> {
    const path = this.getFilePath()
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFile) return existing
    const dir = path.split('/').slice(0, -1).join('/')
    if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
      await this.app.vault.createFolder(dir).catch(() => {})
    }
    const initial = `# 灵感速记\n\n\`\`\`mazi-inspirations\n[]\n\`\`\`\n`
    return await this.app.vault.create(path, initial)
  }

  async list(): Promise<Inspiration[]> {
    const file = this.getStatsFile()
    if (!file) return []
    const text = await this.app.vault.read(file)
    const m = text.match(BLOCK_RE)
    if (!m) return []
    try {
      const arr = JSON.parse(m[1])
      return Array.isArray(arr) ? arr : []
    } catch (err) {
      warnMaziCorrupt('灵感速记', err)
      return []
    }
  }

  private async persist(items: Inspiration[]): Promise<void> {
    const file = await this.ensureFile()
    const text = await this.app.vault.read(file)
    if (isMaziBlockCorrupt(text, BLOCK_RE)) {
      warnMaziSaveBlocked('灵感速记')
      return
    }
    const json = JSON.stringify(items, null, 2)
    const block = `\`\`\`mazi-inspirations\n${json}\n\`\`\``
    const newText = BLOCK_RE.test(text)
      ? text.replace(BLOCK_RE, block)
      : `${text.trim()}\n\n${block}\n`
    await this.app.vault.modify(file, newText)
  }

  /** 外部直接调用 save 也排队，避免与事务交错 */
  save(items: Inspiration[]): Promise<void> {
    return this.transact(() => this.persist(items))
  }

  add(content: string, tags: string[] = []): Promise<Inspiration> {
    return this.transact(async () => {
      const items = await this.list()
      const item: Inspiration = {
        id: this.genId(),
        content: content.trim(),
        tags,
        createdAt: Date.now(),
        pinned: false
      }
      items.push(item)
      await this.persist(items)
      return item
    })
  }

  update(id: string, patch: Partial<Inspiration>): Promise<void> {
    return this.transact(async () => {
      const items = await this.list()
      const idx = items.findIndex((i) => i.id === id)
      if (idx < 0) return
      items[idx] = { ...items[idx], ...patch, id }
      await this.persist(items)
    })
  }

  remove(id: string): Promise<void> {
    return this.transact(async () => {
      const items = await this.list()
      await this.persist(items.filter((i) => i.id !== id))
    })
  }

  togglePin(id: string): Promise<void> {
    return this.transact(async () => {
      const items = await this.list()
      const idx = items.findIndex((i) => i.id === id)
      if (idx < 0) return
      items[idx].pinned = !items[idx].pinned
      await this.persist(items)
    })
  }

  async allTags(): Promise<string[]> {
    const items = await this.list()
    const set = new Set<string>()
    items.forEach((i) => i.tags.forEach((t) => set.add(t)))
    return Array.from(set).sort()
  }
}
