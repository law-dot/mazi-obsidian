import { App, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'

const FILE_HEADER = `---
mazi-type: snippet
---

# 常用语补全

在正文里选中文字，右键「加入补全」，内容就会出现在这里。
正文输入前两个字时，会自动出现在补全候选里。

## 常用语

`

/** 常用语补全库：数据保存在一个 Markdown 笔记里，可直接查看和手改 */
export class SnippetStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getFilePath: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  path(): string {
    return (this.getFilePath() || '小说/补全短语.md').trim()
  }

  async load(): Promise<string[]> {
    const file = this.app.vault.getAbstractFileByPath(this.path())
    if (!(file instanceof TFile)) return []
    try {
      const raw = await this.app.vault.read(file)
      return raw
        .split('\n')
        .map((line) => line.match(/^\s*-\s+(.+)$/)?.[1]?.trim() || '')
        .filter(Boolean)
    } catch {
      return []
    }
  }

  /** 外部直接调用 saveAll 也排队，避免与事务交错 */
  saveAll(items: string[]): Promise<void> {
    return this.transact(() => this.persistAll(items))
  }

  /** 加入一条常用语，已存在则不重复写入 */
  add(text: string): Promise<boolean> {
    return this.transact(async () => {
      const clean = this.normalize(text)
      if (!clean) return false
      const list = await this.load()
      if (list.includes(clean)) return false

      const file = await this.ensureFile()
      const raw = await this.app.vault.read(file)
      const body = raw.endsWith('\n') ? raw : `${raw}\n`
      await this.app.vault.modify(file, `${body}- ${clean}\n`)
      return true
    })
  }

  remove(text: string): Promise<void> {
    return this.transact(async () => {
      const list = (await this.load()).filter((item) => item !== text)
      await this.persistAll(list)
    })
  }

  private async persistAll(items: string[]): Promise<void> {
    const file = await this.ensureFile()
    const raw = await this.app.vault.read(file)
    const list = items
      .map((item) => this.normalize(item))
      .filter(Boolean)
      .map((item) => `- ${item}`)
      .join('\n')
    await this.app.vault.modify(file, this.rebuild(raw, list))
  }

  /** 确保补全库文件存在（打开管理界面时用） */
  async ensureExists(): Promise<TFile> {
    return this.ensureFile()
  }

  private normalize(text: string): string {
    return text.replace(/\s*\n+\s*/g, ' ').trim()
  }

  /** 只替换「## 常用语」下的列表，保留文件里的其他内容 */
  private rebuild(raw: string, list: string): string {
    const marker = '## 常用语'
    const index = raw.indexOf(marker)
    if (index < 0) {
      return `${raw.trimEnd()}\n\n${marker}\n\n${list}\n`
    }
    const head = raw.slice(0, index + marker.length)
    const rest = raw.slice(index + marker.length)
    const nextHeading = rest.search(/\n#{1,6}\s/)
    const tail = nextHeading >= 0 ? rest.slice(nextHeading) : ''
    return `${head}\n\n${list}\n${tail}`
  }

  private async ensureFile(): Promise<TFile> {
    const path = this.path()
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFile) return existing

    const folder = path.replace(/\/[^/]+$/, '')
    if (folder && folder !== path) await this.ensureFolder(folder)
    return this.app.vault.create(path, FILE_HEADER)
  }

  private async ensureFolder(folder: string): Promise<void> {
    const parts = folder.split('/').filter(Boolean)
    let current = ''
    for (const part of parts) {
      current = current ? `${current}/${part}` : part
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current).catch(() => {})
      }
    }
  }
}
