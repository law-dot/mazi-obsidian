import { App, TFile } from 'obsidian'

export interface RecycledItem {
  /** 回收站内的相对路径 */
  path: string
  /** 原始章节相对路径（含 .md） */
  originalPath: string
  /** 原始卷名 */
  volume: string
  /** 原始章节名（不含扩展名） */
  name: string
  /** 时间戳（毫秒） */
  deletedAt: number
  /** 文件大小 */
  size: number
}

const SUFFIX_RE = /__del_(\d+)\.md$/i

export class RecycleBinStore {
  constructor(
    private app: App,
    private getBinRootFn: () => string,
    private getDaysFn: () => number,
    private getChapterRootFn: () => string,
    /** 彻底删除时绕过插件自己的「删除拦截」，避免条目被再次移回回收站 */
    private bypassDelete?: (fn: () => Promise<unknown>) => Promise<unknown>
  ) {}

  private get binRoot(): string {
    return this.getBinRootFn() || '小说/回收站'
  }

  /** 把章节移到回收站 */
  async moveToBin(file: TFile): Promise<RecycledItem> {
    const ts = Date.now()
    const path = file.path
    // 解析卷和章节名
    const parts = path.split('/')
    const volume = parts.length >= 3 ? parts[parts.length - 2] : ''
    const basename = parts[parts.length - 1].replace(/\.md$/i, '')
    // 生成回收站路径：小说/回收站/{卷}/{章节}__del_{ts}.md
    const binDir = this.binRoot + (volume ? `/${volume}` : '')
    await this.ensureDir(binDir)
    const binPath = `${binDir}/${basename}__del_${ts}.md`
    await this.app.vault.rename(file, binPath)

    const stat = await this.app.vault.adapter.stat(binPath)
    return {
      path: binPath,
      originalPath: path,
      volume,
      name: basename,
      deletedAt: ts,
      size: stat?.size ?? 0
    }
  }

  private async ensureDir(path: string): Promise<void> {
    const adapter = this.app.vault.adapter
    if (await adapter.exists(path)) return
    const parts = path.split('/')
    let cur = ''
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p
      if (!(await adapter.exists(cur))) {
        await adapter.mkdir(cur).catch(() => {})
      }
    }
  }

  /** 列出回收站所有项目 */
  async list(): Promise<RecycledItem[]> {
    const adapter = this.app.vault.adapter
    if (!(await adapter.exists(this.binRoot))) return []

    const items: RecycledItem[] = []

    const parseOne = async (fp: string, volume: string) => {
      const m = fp.match(SUFFIX_RE)
      if (!m) return
      const ts = Number(m[1])
      const stat = await adapter.stat(fp)
      const name = fp.replace(/^.*\//, '').replace(SUFFIX_RE, '')
      items.push({
        path: fp,
        originalPath: this.recoverOriginalPath(fp, volume),
        volume,
        name,
        deletedAt: Number.isFinite(ts) ? ts : 0,
        size: stat?.size ?? 0
      })
    }

    const root = await adapter.list(this.binRoot)
    for (const f of root.files) await parseOne(f, '')
    for (const folder of root.folders) {
      const vol = folder.replace(/^.*\//, '')
      const sub = await adapter.list(folder)
      for (const f of sub.files) await parseOne(f, vol)
    }

    return items.sort((a, b) => b.deletedAt - a.deletedAt)
  }

  private recoverOriginalPath(binPath: string, volume: string): string {
    const name = binPath.replace(/^.*\//, '').replace(SUFFIX_RE, '.md')
    const root = this.getChapterRootFn() || '小说/正文'
    return volume ? `${root}/${volume}/${name}` : `${root}/${name}`
  }

  /** 恢复某项 */
  async restore(item: RecycledItem): Promise<'ok' | 'exists' | 'missing'> {
    const adapter = this.app.vault.adapter
    if (!(await adapter.exists(item.path))) return 'missing'
    if (await adapter.exists(item.originalPath)) return 'exists'
    // 确保原目录存在
    const dir = item.originalPath.replace(/\/[^/]+$/, '')
    await this.ensureDir(dir)
    const file = this.app.vault.getAbstractFileByPath(item.path)
    if (!(file instanceof TFile)) return 'missing'
    await this.app.vault.rename(file, item.originalPath)
    return 'ok'
  }

  /** 彻底删除某项 */
  async remove(item: RecycledItem): Promise<boolean> {
    let ok = false
    const doDelete = async (): Promise<void> => {
      const file = this.app.vault.getAbstractFileByPath(item.path)
      if (file) {
        await this.app.vault.delete(file)
        ok = true
        return
      }
      try {
        await this.app.vault.adapter.remove(item.path)
        ok = true
      } catch {
        ok = false
      }
    }
    // 绕过删除拦截：否则「清空/自动清理」会把条目重新移回回收站，永远删不掉
    if (this.bypassDelete) await this.bypassDelete(doDelete)
    else await doDelete()
    return ok
  }

  /** 清空回收站（全部彻底删除） */
  async empty(): Promise<number> {
    const items = await this.list()
    let count = 0
    for (const it of items) {
      if (await this.remove(it)) count++
    }
    return count
  }

  /** 自动清理过期项目。返回清理数量。days=0 表示不清理 */
  async autoCleanup(): Promise<number> {
    const days = this.getDaysFn()
    if (days <= 0) return 0
    const expireMs = days * 86400000
    const now = Date.now()
    const items = await this.list()
    let count = 0
    for (const it of items) {
      if (now - it.deletedAt > expireMs) {
        if (await this.remove(it)) count++
      }
    }
    return count
  }

  /** 某项剩余多少天（负数表示已过期；days=0 返回 Infinity 表示永不清理） */
  remainingDays(item: RecycledItem): number {
    const days = this.getDaysFn()
    if (days <= 0) return Infinity
    const expireMs = days * 86400000
    const remaining = expireMs - (Date.now() - item.deletedAt)
    return Math.ceil(remaining / 86400000)
  }
}
