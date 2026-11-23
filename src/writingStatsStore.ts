import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

export interface WritingStats {
  /** key: YYYY-MM-DD，value: 当日结束时的总字数（累计） */
  daily: Record<string, number>
  /** 每日目标字数 */
  goal: number
}

const BLOCK_NAME = 'mazi-writing-stats'
const BLOCK_PATTERN = new RegExp('```' + BLOCK_NAME + '\\s*\\n([\\s\\S]*?)```')

/** 今天的 YYYY-MM-DD（本地时区） */
export function todayKey(d = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * 码字统计数据：存到单独一个 md 文件的代码块里。
 * 每次章节保存后调用 recordSnapshot() 更新当日累计字数。
 */
export class WritingStatsStore {
  constructor(
    private app: App,
    private getPath: () => string,
    private getGoal: () => number
  ) {}

  private readonly queue = new SerialQueue()

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private resolvePath(): string {
    const raw = this.getPath().trim() || '小说/码字统计.md'
    return normalizePath(raw.endsWith('.md') ? raw : `${raw}.md`)
  }

  async load(): Promise<WritingStats> {
    const file = this.app.vault.getAbstractFileByPath(this.resolvePath())
    const goal = this.getGoal() || 1000
    if (!(file instanceof TFile)) return { daily: {}, goal }
    const text = await this.app.vault.read(file)
    const match = text.match(BLOCK_PATTERN)
    if (!match) return { daily: {}, goal }
    try {
      const parsed = JSON.parse(match[1]) as WritingStats
      return {
        daily: parsed.daily || {},
        goal // goal 以 settings 为准，不读文件
      }
    } catch (err) {
      warnMaziCorrupt('码字统计', err)
      return { daily: {}, goal }
    }
  }

  private async persist(stats: WritingStats): Promise<void> {
    const path = this.resolvePath()
    const block =
      '```' + BLOCK_NAME + '\n' + JSON.stringify(stats, null, 2) + '\n```'
    const existing = this.app.vault.getAbstractFileByPath(path)

    if (existing instanceof TFile) {
      const text = await this.app.vault.read(existing)
      if (isMaziBlockCorrupt(text, BLOCK_PATTERN)) {
        warnMaziSaveBlocked('码字统计')
        return
      }
      const next = BLOCK_PATTERN.test(text)
        ? text.replace(BLOCK_PATTERN, () => block)
        : `${text.replace(/\s+$/, '')}\n\n${block}\n`
      // 内容未变就不写：避免每次编辑停顿都触发 vault.modify → 全局 metadataCache 变动
      if (next === text) return
      await this.app.vault.modify(existing, next)
      return
    }

    await this.ensureFolder(path)
    await this.app.vault.create(path, `# 码字统计\n\n${block}\n`)
  }

  /** 记录一次"当前总字数"快照（覆盖当日） */
  recordSnapshot(totalWords: number): Promise<void> {
    return this.transact(async () => {
      const stats = await this.load()
      stats.daily[todayKey()] = totalWords
      await this.persist(stats)
    })
  }

  /** 近 N 天的每日新增字数（按相邻快照差值估算，首日以当日累计值代替） */
  async recentDaily(days = 30): Promise<{ date: string; delta: number; total: number }[]> {
    const stats = await this.load()
    const result: { date: string; delta: number; total: number }[] = []
    const today = new Date()
    // 找最近一次快照的总字数作为基准
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today)
      d.setDate(d.getDate() - i)
      const key = todayKey(d)
      const total = stats.daily[key]
      // 前一天的累计
      const prev = new Date(d)
      prev.setDate(prev.getDate() - 1)
      const prevTotal = stats.daily[todayKey(prev)]
      const delta =
        total != null
          ? prevTotal != null
            ? Math.max(0, total - prevTotal)
            : total // 找不到前一天就用当日总量（可能是首日）
          : 0
      result.push({ date: key, delta, total: total ?? 0 })
    }
    return result
  }

  /** 连续打卡天数（今日新增 > 0 算一天；今日还没写不算断签，看昨日） */
  async currentStreak(): Promise<number> {
    const stats = await this.load()
    const recent = await this.recentDaily(365)
    // 从最后一天（今天）往前数；今天可能 delta=0 还没写，先跳过
    let streak = 0
    let startIdx = recent.length - 1
    if (recent[startIdx]?.delta === 0) startIdx-- // 今天还没写，从昨天看
    for (let i = startIdx; i >= 0; i--) {
      if (recent[i].delta > 0) streak++
      else break
    }
    return streak
  }

  /** 本周（周一起）新增总字数 */
  async thisWeekTotal(): Promise<number> {
    const recent = await this.recentDaily(7)
    const today = new Date()
    const mondayOffset = (today.getDay() + 6) % 7 // 周一=0
    let sum = 0
    for (let i = recent.length - 1 - mondayOffset; i < recent.length; i++) {
      if (i >= 0) sum += recent[i].delta
    }
    return sum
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
