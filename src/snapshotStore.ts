import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'

export interface SnapshotMeta {
  /** 快照文件名（含 .md） */
  name: string
  /** 完整路径（相对 vault 根） */
  path: string
  /** 时间戳（毫秒） */
  ts: number
  /** 文件大小（字节） */
  size: number
}

const DEFAULT_ROOT = '小说/快照'
const MAX_PER_CHAPTER = 20

/** FNV-1a 短哈希：给章节目录名加后缀，避免不同路径压缩成同一个名字 */
function shortHash(input: string): string {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36).padStart(7, '0')
}

/**
 * 章节版本快照。
 *
 * 数据存放在 vault 内（默认「小说/快照」），可被 Obsidian Sync / git 同步，
 * 卸载或重装插件不会丢失。旧版数据放在插件配置目录里，这里做只读兼容并
 * 在启动时复制迁移；旧文件不会被删除，由用户确认后自行清理。
 */
export class SnapshotStore {
  private readonly queue = new SerialQueue()

  constructor(
    private app: App,
    /** 快照根目录（vault 内相对路径，可在设置里改） */
    private getRoot: () => string,
    /** 旧版目录，如 .obsidian/plugins/mazi-novel/snapshots */
    private legacyDir: string
  ) {}

  private get root(): string {
    const raw = (this.getRoot() || '').trim().replace(/^\/+|\/+$/g, '')
    return normalizePath(raw || DEFAULT_ROOT)
  }

  private isLegacy(snapshotPath: string): boolean {
    return !!this.legacyDir && snapshotPath.startsWith(`${this.legacyDir}/`)
  }

  /** 旧版目录名：整条路径压成单层，可能过长或重名，仅用于兼容读取 */
  private legacyEncode(filePath: string): string {
    return filePath.replace(/\//g, '__').replace(/\.md$/i, '')
  }

  /**
   * 旧版目录名（0.0.73 及以前）：未清洗 wiki 符号。
   * 保留它只为读取历史快照目录，新写入一律走 encode()。
   */
  private encodeLegacy(filePath: string): string {
    const base = filePath.replace(/\.md$/i, '').replace(/[\\/]/g, '__').slice(0, 80)
    return `${base}__${shortHash(filePath)}`
  }

  /**
   * 新版目录名：截断 + 路径哈希，既避开长文件名又不会重名。
   * 额外清洗文件名非法 / 易混淆字符 —— 转链接后章节标题可能残留
   * `[[阿槿]]`、`|`、`#`、`^` 等 wiki 符号，落在目录名里既难看又可能触发同步问题。
   */
  private encode(filePath: string): string {
    const base =
      filePath
        .replace(/\.md$/i, '')
        .replace(/[\\/]/g, '__')
        .replace(/[\[\]{}|#^:*?"<>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80) || 'snapshot'
    return `${base}__${shortHash(filePath)}`
  }

  /** 写快照只用带哈希的目录；读快照同时认迁移过来的旧编码目录 */
  private chapterDir(filePath: string): string {
    return `${this.root}/${this.encode(filePath)}`
  }

  private legacyChapterDir(filePath: string): string {
    return this.legacyDir ? `${this.legacyDir}/${this.legacyEncode(filePath)}` : ''
  }

  /** 用 Vault API 逐级建目录，保证文件进索引、能被同步 */
  private async ensureVaultFolder(path: string): Promise<void> {
    const parts = path.split('/').filter(Boolean)
    let cur = ''
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p
      if (!this.app.vault.getAbstractFileByPath(cur)) {
        await this.app.vault.createFolder(cur).catch(() => {})
      }
    }
  }

  /** 给章节打快照。内容跟最新一次相同则跳过。返回是否实际写入。 */
  snapshot(file: TFile): Promise<boolean> {
    return this.queue.run(async () => {
      const content = await this.app.vault.read(file)
      const list = await this.list(file.path)
      if (list.length > 0) {
        const latest = await this.read(list[0].path)
        if (latest === content) return false
      }
      const dir = this.chapterDir(file.path)
      await this.ensureVaultFolder(dir)
      // 同一毫秒内重复写入时递增时间戳，避免 create 抛「文件已存在」
      const base = Date.now()
      let path = `${dir}/${base}.md`
      let offset = 0
      while (this.app.vault.getAbstractFileByPath(path) && offset < 20) {
        offset++
        path = `${dir}/${base + offset}.md`
      }
      await this.app.vault.create(path, content)
      await this.prune(file.path)
      return true
    })
  }

  /** 列出某章的所有快照，按时间倒序（含旧目录兼容） */
  async list(filePath: string): Promise<SnapshotMeta[]> {
    const found: SnapshotMeta[] = []
    // 1) 新版（已清洗）目录 + 旧版（含 wiki 符号）目录 + 更早的无哈希编码目录
    found.push(...(await this.listDir(this.chapterDir(filePath))))
    found.push(...(await this.listDir(`${this.root}/${this.encodeLegacy(filePath)}`)))
    found.push(...(await this.listDir(`${this.root}/${this.legacyEncode(filePath)}`)))
    // 2) 旧插件目录始终参与读取：即使库内已有新快照、旧目录里还有未迁移的
    //    历史版本，也不能让它们「凭空消失」。迁移副本与原件时间戳相同，按 ts 去重。
    const legacy = this.legacyChapterDir(filePath)
    if (legacy) {
      const existingTs = new Set(found.map((m) => m.ts))
      for (const m of await this.listDir(legacy)) {
        if (!existingTs.has(m.ts)) found.push(m)
      }
    }
    // 去重（同一路径可能被两个编码目录同时命中）
    const seen = new Set<string>()
    const unique: SnapshotMeta[] = []
    for (const m of found) {
      if (seen.has(m.path)) continue
      seen.add(m.path)
      unique.push(m)
    }
    return unique.sort((a, b) => b.ts - a.ts)
  }

  private async listDir(dir: string): Promise<SnapshotMeta[]> {
    if (!dir) return []
    const adapter = this.app.vault.adapter
    if (!(await adapter.exists(dir))) return []
    const { files } = await adapter.list(dir)
    const metas: SnapshotMeta[] = []
    for (const f of files) {
      const name = f.split('/').pop()!
      if (!/^\d+\.md$/.test(name)) continue
      const ts = Number(name.replace(/\.md$/, ''))
      if (!Number.isFinite(ts)) continue
      const stat = await adapter.stat(f)
      metas.push({ name, path: f, ts, size: stat?.size ?? 0 })
    }
    return metas
  }

  /** 兼容 vault 内文件与旧插件目录里的文件 */
  async read(snapshotPath: string): Promise<string> {
    const f = this.app.vault.getAbstractFileByPath(snapshotPath)
    if (f instanceof TFile) return await this.app.vault.read(f)
    return await this.app.vault.adapter.read(snapshotPath)
  }

  /** 删除某次快照 */
  remove(snapshotPath: string): Promise<void> {
    return this.queue.run(() => this.removeNow(snapshotPath))
  }

  private async removeNow(snapshotPath: string): Promise<void> {
    const f = this.app.vault.getAbstractFileByPath(snapshotPath)
    if (f instanceof TFile) {
      await this.app.vault.delete(f)
      return
    }
    await this.app.vault.adapter.remove(snapshotPath).catch(() => {})
  }

  /** 回滚：把某次快照内容写回章节文件 */
  restore(file: TFile, snapshotPath: string): Promise<void> {
    return this.queue.run(async () => {
      const content = await this.read(snapshotPath)
      await this.app.vault.modify(file, content)
    })
  }

  /** 超出保留数量自动删旧；不动插件配置目录里的原始数据 */
  private async prune(filePath: string): Promise<void> {
    const list = (await this.list(filePath)).filter((m) => !this.isLegacy(m.path))
    if (list.length <= MAX_PER_CHAPTER) return
    for (const m of list.slice(MAX_PER_CHAPTER)) {
      await this.removeNow(m.path)
    }
  }

  /** 统计某章的快照数量 */
  async count(filePath: string): Promise<number> {
    const list = await this.list(filePath)
    return list.length
  }

  /**
   * 章节重命名 / 移动后，把对应快照目录跟着改名。
   * 目标目录已存在时把旧目录里的文件并入（同名时间戳跳过），避免同一章出现两份历史；
   * 不跟随改名的话，旧目录会变成「找不到章节的孤儿」，长篇下会不断堆积。
   */
  renameChapterDir(oldPath: string, newPath: string): Promise<void> {
    return this.queue.run(async () => {
      const adapter = this.app.vault.adapter
      const to = `${this.root}/${this.encode(newPath)}`
      const froms = [
        `${this.root}/${this.encodeLegacy(oldPath)}`,
        `${this.root}/${this.legacyEncode(oldPath)}`
      ]
      for (const from of froms) {
        if (from === to) continue
        if (!(await adapter.exists(from))) continue
        if (!(await adapter.exists(to))) {
          await adapter.rename(from, to).catch(() => {})
          continue
        }
        const { files } = await adapter.list(from)
        for (const f of files) {
          const name = f.split('/').pop()!
          if (!/^\d+\.md$/.test(name)) continue
          try {
            if (await adapter.exists(`${to}/${name}`)) continue
            await adapter.rename(f, `${to}/${name}`)
          } catch (err) {
            console.warn('[mazi] 合并快照文件失败', f, err)
          }
        }
        await adapter.rmdir(from, true).catch(() => {})
      }
    })
  }

  /**
   * 找出快照根目录下「找不到对应章节」的文件夹：
   * 章节删除、改名未跟随、历史脏名残留都会留下这种孤儿目录。
   * 只读扫描，绝不删除；是否清理由用户在「清理孤儿快照」命令里确认。
   */
  async findOrphanDirs(chapterFiles: TFile[]): Promise<string[]> {
    const adapter = this.app.vault.adapter
    if (!(await adapter.exists(this.root))) return []
    const { folders } = await adapter.list(this.root)
    const known = new Set<string>()
    for (const f of chapterFiles) {
      known.add(`${this.root}/${this.encode(f.path)}`)
      known.add(`${this.root}/${this.encodeLegacy(f.path)}`)
      known.add(`${this.root}/${this.legacyEncode(f.path)}`)
    }
    return folders.filter((dir) => !known.has(dir))
  }

  /** 递归删除一个快照文件夹；只允许删快照根目录下的子目录，防止误删 */
  async removeSnapshotDir(dir: string): Promise<void> {
    const root = this.root
    if (dir === root || !dir.startsWith(`${root}/`)) return
    await this.app.vault.adapter.rmdir(dir, true).catch(() => {})
  }

  /**
   * 把旧插件目录里的快照复制到新根目录（只复制、不删除原件）。
   * 启动时调用一次，返回复制的文件数。
   */
  migrateLegacy(): Promise<number> {
    return this.queue.run(async () => {
      if (!this.legacyDir) return 0
      const adapter = this.app.vault.adapter
      if (!(await adapter.exists(this.legacyDir))) return 0
      const { folders } = await adapter.list(this.legacyDir)
      let copied = 0
      for (const folder of folders) {
        const name = folder.split('/').pop()!
        if (!name) continue
        const target = `${this.root}/${name}`
        const { files } = await adapter.list(folder)
        const snapshots = files.filter((f) => /^\d+\.md$/.test(f.split('/').pop()!))
        if (snapshots.length === 0) continue
        await this.ensureVaultFolder(target)
        for (const f of snapshots) {
          const fileName = f.split('/').pop()!
          try {
            if (await adapter.exists(`${target}/${fileName}`)) continue
            const content = await adapter.read(f)
            await this.app.vault.create(`${target}/${fileName}`, content)
            copied++
          } catch (err) {
            // 单个文件失败不影响其余快照；原件一直保留，下次可重试
            console.warn('[mazi] 迁移单个历史快照失败', f, err)
          }
        }
      }
      return copied
    })
  }
}
