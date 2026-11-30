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
  /**
   * 当天发生过章节结构变化（新建 / 删除 / 批量导入 / 批量转章节）的日期。
   * 用于在「今日新增」旁标注「含导入」，避免把外部建章的字数误当成手写。
   */
  structuralDates?: string[]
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
        goal, // goal 以 settings 为准，不读文件
        structuralDates: Array.isArray(parsed.structuralDates)
          ? parsed.structuralDates.filter((d) => typeof d === 'string')
          : []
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

  /**
   * 记录一次"当前总字数"快照（覆盖当日）。
   * structural=true 表示这次快照由章节结构变化（新建 / 删除 / 批量导入）触发，
   * 会在当日打上标记，「今日新增」据此显示「含导入」，与真实手写区分开。
   */
  recordSnapshot(totalWords: number, structural = false): Promise<void> {
    return this.transact(async () => {
      const stats = await this.load()
      const key = todayKey()
      stats.daily[key] = totalWords
      if (structural) {
        const list = stats.structuralDates || []
        if (!list.includes(key)) {
          // 只保留最近 90 天，避免文件无限增长
          stats.structuralDates = [...list, key].slice(-90)
        }
      }
      await this.persist(stats)
    })
  }

  /** 指定日期是否发生过章节结构变化（默认今天），用于「今日新增」的导入标注 */
  async hasStructuralChange(dateKey = todayKey()): Promise<boolean> {
    const stats = await this.load()
    return (stats.structuralDates || []).includes(dateKey)
  }

  /**
   * 按「实际存在的快照」求每日新增（date -> delta）。
   * 只用相邻的两条真实快照做差，首条以当日累计为基准；
   * 无快照的日期不产生条目，因此空洞日期既不会冒充新增、也不会打断打卡。
   */
  private async snapshotDeltas(): Promise<Map<string, number>> {
    const stats = await this.load()
    const daily = stats.daily
    const keys = Object.keys(daily)
      .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
      .sort()
    const map = new Map<string, number>()
    let prev: number | null = null
    for (const k of keys) {
      const cur = daily[k] ?? 0
      map.set(k, prev == null ? cur : Math.max(0, cur - prev))
      prev = cur
    }
    return map
  }

  /**
   * 近 N 天的每日新增字数。
   * 口径：没有快照的日期 delta=0，只用真实快照序列求差，
   * 绝不用全书累计冒充当日新增（否则删档/缺日期后本周新增会虚高）。
   */
  async recentDaily(days = 30): Promise<{ date: string; delta: number; total: number }[]> {
    const stats = await this.load()
    const deltas = await this.snapshotDeltas()
    const result: { date: string; delta: number; total: number }[] = []
    const today = new Date()
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today)
      d.setDate(d.getDate() - i)
      const key = todayKey(d)
      const total = stats.daily[key]
      result.push({
        date: key,
        delta: total == null ? 0 : deltas.get(key) ?? 0,
        total: total ?? 0
      })
    }
    return result
  }

  /** 连续打卡天数：从最近一条快照往前数连续新增天数，空洞日期不打断 */
  async currentStreak(): Promise<number> {
    const deltas = await this.snapshotDeltas()
    const keys = Array.from(deltas.keys()).sort().reverse() // 最近的在前
    if (keys.length === 0) return 0
    const todayKeyStr = todayKey()
    // 今天有快照但尚未新增（delta=0）→ 不算断签，从昨天那条继续数
    let idx = keys[0] === todayKeyStr && (deltas.get(keys[0]) ?? 0) === 0 ? 1 : 0
    let streak = 0
    for (; idx < keys.length; idx++) {
      if ((deltas.get(keys[idx]) ?? 0) > 0) streak++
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
