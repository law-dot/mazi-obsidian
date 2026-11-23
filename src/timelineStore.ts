import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

export interface TimelineNode {
  id: string
  title: string
  desc: string
}

export interface Timeline {
  id: string
  title: string
  nodes: TimelineNode[]
}

const BLOCK_NAME = 'mazi-timeline'
const BLOCK_PATTERN = new RegExp('```' + BLOCK_NAME + '\\s*\\n([\\s\\S]*?)```')

/**
 * 时间线数据落在单个 Markdown 笔记里的代码块中，
 * 笔记其余部分可以照常写说明文字。
 */
export class TimelineStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getPath: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private resolvePath(): string {
    const raw = this.getPath().trim() || '小说/时间线.md'
    return normalizePath(raw.endsWith('.md') ? raw : `${raw}.md`)
  }

  async load(): Promise<Timeline[]> {
    const file = this.app.vault.getAbstractFileByPath(this.resolvePath())
    if (!(file instanceof TFile)) return []
    const text = await this.app.vault.read(file)
    const match = text.match(BLOCK_PATTERN)
    if (!match) return []
    try {
      const parsed = JSON.parse(match[1]) as unknown
      return Array.isArray(parsed) ? (parsed as Timeline[]) : []
    } catch (err) {
      warnMaziCorrupt('时间线', err)
      return []
    }
  }

  /** 外部（视图）直接 save 也排队，避免多个保存任务交错 */
  save(timelines: Timeline[]): Promise<void> {
    return this.transact(() => this.persist(timelines))
  }

  private async persist(timelines: Timeline[]): Promise<void> {
    const path = this.resolvePath()
    const block = '```' + BLOCK_NAME + '\n' + JSON.stringify(timelines, null, 2) + '\n```'
    const existing = this.app.vault.getAbstractFileByPath(path)

    if (existing instanceof TFile) {
      const text = await this.app.vault.read(existing)
      if (isMaziBlockCorrupt(text, BLOCK_PATTERN)) {
        warnMaziSaveBlocked('时间线')
        return
      }
      const next = BLOCK_PATTERN.test(text)
        ? text.replace(BLOCK_PATTERN, () => block)
        : `${text.replace(/\s+$/, '')}\n\n${block}\n`
      await this.app.vault.modify(existing, next)
      return
    }

    await this.ensureFolder(path)
    await this.app.vault.create(path, `# 时间线\n\n${block}\n`)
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
