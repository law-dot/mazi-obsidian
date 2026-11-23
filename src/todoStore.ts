import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import { todayKey } from './writingStatsStore'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

/** 一条待办： date 为归属日期（YYYY-MM-DD），doneAt 为完成时间戳。 */
export interface TodoItem {
  id: string
  text: string
  done: boolean
  date: string
  createdAt: number
  doneAt: number | null
}

interface TodoData {
  items: TodoItem[]
}

const BLOCK_NAME = 'mazi-todos'
const BLOCK_PATTERN = /```mazi-todos\s*\n([\s\S]*?)\n```/

/**
 * 今日待办数据层：与插件其他数据一致，存到 vault 里的一个 md 文件的
 * mazi-todos 代码块（JSON）。纯本地、纯文本，可直接 git/备份。
 * 复用 maziBlock 损坏保护：解析失败提示并暂停写入，避免坏数据覆盖原文。
 */
export class TodoStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getFilePathFn: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private getFilePath(): string {
    const raw = (this.getFilePathFn() || '小说/今日待办.md').trim()
    return normalizePath(raw.endsWith('.md') ? raw : `${raw}.md`)
  }

  private genId(): string {
    return `todo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  }

  private getFile(): TFile | null {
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
    const initial = `# 今日待办\n\n\`\`\`${BLOCK_NAME}\n{"items":[]}\n\`\`\`\n`
    return await this.app.vault.create(path, initial)
  }

  async list(): Promise<TodoItem[]> {
    const file = this.getFile()
    if (!file) return []
    const text = await this.app.vault.read(file)
    const m = text.match(BLOCK_PATTERN)
    if (!m) return []
    try {
      const parsed = JSON.parse(m[1]) as TodoData | TodoItem[]
      // 兼容早期可能是纯数组的情况
      const items = Array.isArray(parsed) ? parsed : parsed?.items
      return Array.isArray(items) ? items : []
    } catch (err) {
      warnMaziCorrupt('今日待办', err)
      return []
    }
  }

  private async persist(items: TodoItem[]): Promise<void> {
    const file = await this.ensureFile()
    const text = await this.app.vault.read(file)
    if (isMaziBlockCorrupt(text, BLOCK_PATTERN)) {
      warnMaziSaveBlocked('今日待办')
      return
    }
    const json = JSON.stringify({ items } satisfies TodoData, null, 2)
    const block = `\`\`\`${BLOCK_NAME}\n${json}\n\`\`\``
    const newText = BLOCK_PATTERN.test(text)
      ? text.replace(BLOCK_PATTERN, block)
      : `${text.trimEnd()}\n\n${block}\n`
    await this.app.vault.modify(file, newText)
  }

  add(text: string, date = todayKey()): Promise<TodoItem | null> {
    return this.transact(async () => {
      const clean = text.trim()
      if (!clean) return null
      const items = await this.list()
      const item: TodoItem = {
        id: this.genId(),
        text: clean,
        done: false,
        date,
        createdAt: Date.now(),
        doneAt: null
      }
      items.push(item)
      await this.persist(items)
      return item
    })
  }

  toggle(id: string): Promise<void> {
    return this.transact(async () => {
      const items = await this.list()
      const idx = items.findIndex((i) => i.id === id)
      if (idx < 0) return
      const it = items[idx]
      it.done = !it.done
      it.doneAt = it.done ? Date.now() : null
      await this.persist(items)
    })
  }

  remove(id: string): Promise<void> {
    return this.transact(async () => {
      const items = await this.list()
      await this.persist(items.filter((i) => i.id !== id))
    })
  }

  /** 清除已完成项（可选只清某一天） */
  clearDone(date?: string): Promise<void> {
    return this.transact(async () => {
      const items = await this.list()
      await this.persist(items.filter((i) => !(i.done && (!date || i.date === date))))
    })
  }

  /**
   * 首页「今日待办」要展示的项：今天的所有项 + 之前遗留未完成项（逾期），
   * 按未完成优先、日期升序、完成时间倒序排列。
   */
  async forToday(): Promise<{ today: TodoItem[]; overdue: TodoItem[] }> {
    const items = await this.list()
    const tk = todayKey()
    const today = items.filter((i) => i.date === tk)
    const overdue = items.filter((i) => i.date < tk && !i.done)
    const sorter = (a: TodoItem, b: TodoItem) =>
      a.done !== b.done
        ? a.done
          ? 1
          : -1
        : a.date.localeCompare(b.date) ||
          (b.doneAt ?? b.createdAt) - (a.doneAt ?? a.createdAt)
    today.sort(sorter)
    overdue.sort((a, b) => a.date.localeCompare(b.date))
    return { today, overdue }
  }

  async stats(date = todayKey()): Promise<{ total: number; done: number }> {
    const items = await this.list()
    const day = items.filter((i) => i.date === date)
    return { total: day.length, done: day.filter((i) => i.done).length }
  }
}
