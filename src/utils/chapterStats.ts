import { effectiveWordCountField } from './wordCount'
import { App, TFile } from 'obsidian'
import { computeChapterWordCount } from './wordCount'
import { listFilesUnder } from './vaultScope'

/**
 * 章节统计：文件树标注 / 章节树 / 写作首页共用同一份结果。
 *
 * 设计要点：
 * - 优先读章节 frontmatter 的「字数」字段（metadataCache，零文件 IO）。
 *   插件本来就会在停止输入 1.5 秒后把字数写回 frontmatter，所以绝大多数章节不读全文。
 * - 只有缺少该字段的章节才实时算一次，并按 mtime + size 缓存，避免每次刷新重复读全文。
 * - 一次遍历同时产出：逐章字数、任意层级文件夹汇总、全书章节数/总字数、最大/最小/平均，
 *   后续首页加「章节字数分布」不需要再读第二遍全库。
 */

export interface FolderStat {
  path: string
  chapters: number
  words: number
}

export interface ChapterStatsSnapshot {
  root: string
  generatedAt: number
  /** 章节总数（只统计章节根目录下的 .md，且排除插件内部数据目录） */
  chapters: number
  /** 全书总字数 */
  words: number
  /** 逐章字数 */
  perFile: Map<string, number>
  /** 文件夹汇总：章节根本身 + 其下每一层文件夹 */
  folders: Map<string, FolderStat>
  max: number
  min: number
  avg: number
  /** 缺少 frontmatter 字数字段、靠读全文算出来的章节数 */
  estimated: number
}

interface FallbackEntry {
  mtime: number
  size: number
  words: number
}

const MAX_CONCURRENCY = 6

function normalizePath(path: string): string {
  return (path || '').trim().replace(/^\/+|\/+$/g, '')
}

export class ChapterStatsService {
  private cache: ChapterStatsSnapshot | null = null
  private dirty = true
  private inflight: Promise<ChapterStatsSnapshot> | null = null
  private readonly fallbacks = new Map<string, FallbackEntry>()

  constructor(
    private readonly app: App,
    private readonly getRoot: () => string,
    private readonly getField: () => string,
    /** 排除插件内部数据目录（快照/回收站/导出），即使它们被配置到正文目录下 */
    private readonly isExcluded: (path: string) => boolean = () => false
  ) {}

  /** 结构或元数据变化后调用；保留旧结果供即时渲染，下次 get() 重算 */
  invalidate(): void {
    this.dirty = true
  }

  /** 同步取最近一次结果，可能略旧；仅用于不求精确的高频渲染 */
  peek(): ChapterStatsSnapshot | null {
    return this.cache
  }

  async get(): Promise<ChapterStatsSnapshot> {
    if (!this.dirty && this.cache) return this.cache
    if (this.inflight) return this.inflight
    this.inflight = this.compute()
      .then((snap) => {
        this.cache = snap
        this.dirty = false
        this.inflight = null
        return snap
      })
      .catch((err) => {
        this.inflight = null
        throw err
      })
    return this.inflight
  }

  private async compute(): Promise<ChapterStatsSnapshot> {
    const root = normalizePath(this.getRoot())
    const field = effectiveWordCountField(this.getField())
    const files = listFilesUnder(this.app, root, { markdownOnly: true })
      .filter((f) => !this.isExcluded(f.path))
      .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
    const prefix = `${root}/`

    const perFile = new Map<string, number>()
    const missing: TFile[] = []
    let estimated = 0

    for (const file of files) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
      const raw = fm?.[field] ?? fm?.['字数'] ?? fm?.wordCount
      const parsed = typeof raw === 'number' ? raw : Number(raw)
      if (
        raw !== undefined &&
        raw !== null &&
        raw !== '' &&
        Number.isFinite(parsed) &&
        parsed >= 0
      ) {
        perFile.set(file.path, Math.round(parsed))
      } else {
        missing.push(file)
      }
    }

    // 命中缓存的缺失章节：文件未变就复用上次实时计算的结果
    for (const file of missing) {
      const hit = this.fallbacks.get(file.path)
      if (hit && hit.mtime === file.stat.mtime && hit.size === file.stat.size) {
        perFile.set(file.path, hit.words)
        estimated++
      }
    }

    const toRead = missing.filter((f) => !perFile.has(f.path))
    for (let i = 0; i < toRead.length; i += MAX_CONCURRENCY) {
      const batch = toRead.slice(i, i + MAX_CONCURRENCY)
      const results = await Promise.all(
        batch.map(async (file) => ({
          file,
          words: await computeChapterWordCount(this.app, file)
        }))
      )
      for (const { file, words } of results) {
        this.fallbacks.set(file.path, {
          mtime: file.stat.mtime,
          size: file.stat.size,
          words
        })
        perFile.set(file.path, words)
        estimated++
      }
    }

    // 清掉已被删除/移走的章节，避免缓存无限增长
    const live = new Set(files.map((f) => f.path))
    for (const path of this.fallbacks.keys()) {
      if (!live.has(path)) this.fallbacks.delete(path)
    }

    const folders = new Map<string, FolderStat>()
    const bump = (path: string, words: number): void => {
      let stat = folders.get(path)
      if (!stat) {
        stat = { path, chapters: 0, words: 0 }
        folders.set(path, stat)
      }
      stat.chapters += 1
      stat.words += words
    }

    let totalWords = 0
    let max = 0
    let min = Number.POSITIVE_INFINITY
    for (const [path, words] of perFile) {
      totalWords += words
      if (words > max) max = words
      if (words < min) min = words
      // 章节根本身 + 从根到该章的每一层文件夹都累加，
      // 这样文件树里任意层级的文件夹节点都能显示子树汇总
      bump(root, words)
      const parts = path.slice(prefix.length).split('/')
      for (let depth = 1; depth < parts.length; depth++) {
        bump(`${root}/${parts.slice(0, depth).join('/')}`, words)
      }
    }
    if (!Number.isFinite(min)) min = 0

    return {
      root,
      generatedAt: Date.now(),
      chapters: files.length,
      words: totalWords,
      perFile,
      folders,
      max,
      min,
      avg: files.length ? Math.round(totalWords / files.length) : 0,
      estimated
    }
  }
}
