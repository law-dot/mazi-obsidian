import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { countWords } from '../utils/wordCount'
import { isVolumeOutlinePath } from '../utils/volumeOutline'
import { todayKey } from '../writingStatsStore'
import type { TodoItem } from '../todoStore'
import { VIEW_TYPE_CHAPTER_TREE } from './chapterTreeView'
import { VIEW_TYPE_FORESHADOWING } from './foreshadowingView'
import { VIEW_TYPE_AI_CHAT } from './aiChatView'
import { TextPromptModal } from '../ui/textPromptModal'
import { ResetProjectModal } from '../ui/resetProjectModal'
import { CharacterModal } from '../ui/characterModal'
import { ChapterMetaModal } from '../ui/chapterMetaModal'
import { SceneModal } from '../ui/sceneModal'
import { ItemModal } from '../ui/itemModal'
import { EventModal } from '../ui/eventModal'
import {
  scanCompletionTasks,
  CompletionTask,
  CompletionAction
} from '../utils/completionTaskScan'

export const VIEW_TYPE_HOME = 'mazi-home-view'

/**
 * 写作首页（制作中）。
 * 理念：用户 90% 的时间只待在这一页——打开就是「上次停在这里」，
 * 当前章节相关的角色 / 场景 / 物品 / 伏笔全部聚合过来，不必再去 19 个抽屉里翻。
 */
export class HomeView extends ItemView {
  plugin: MaziPlugin
  private bodyEl!: HTMLElement
  private renderTimer: number | null = null

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() {
    return VIEW_TYPE_HOME
  }
  getDisplayText() {
    return t('h.title')
  }
  getIcon() {
    return 'home'
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.addClass('mazi-home')

    // 顶栏
    const toolbar = container.createDiv({ cls: 'mazi-home-toolbar' })
    toolbar.createEl('span', { cls: 'mazi-home-logo', text: t('h.brand') })
    toolbar.createEl('span', { cls: 'mazi-home-toolbar-spacer' })

    const refreshBtn = toolbar.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: t('common.refresh')
    })
    refreshBtn.addEventListener('click', () => void this.renderBody())

    // 导出全书：直接可见的按钮，不必去命令面板翻找
    const exportBtn = toolbar.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: t('h.exportBook')
    })
    exportBtn.title = t('h.exportBook.desc')
    exportBtn.addEventListener('click', () => void this.plugin.exportWholeBook())

    const menuBtn = toolbar.createEl('button', {
      cls: 'mazi-home-tool-btn mod-cta',
      text: t('h.allFeatures')
    })
    menuBtn.addEventListener('click', () => this.plugin.openMenu())

    this.bodyEl = container.createDiv({ cls: 'mazi-home-body' })

    // 切换文件 / 章节内容变化时，延迟刷新首页
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => this.debouncedRender())
    )
    const root = this.plugin.chapterRootPath()
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile && f.path.startsWith(root + '/')) this.debouncedRender()
      })
    )

    await this.renderBody()
  }

  debouncedRender(): void {
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
    this.renderTimer = window.setTimeout(() => void this.renderBody(), 400)
  }

  /**
   * 单个面板出错时只跳过它，不让整个首页变空白。
   * 例如一键清空后码字统计文件还没重建，热力图不应把后面的卡片一起带崩。
   */
  private async safePanel(label: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn()
    } catch (err) {
      console.warn(`[mazi] 写作首页「${label}」渲染失败，已跳过`, err)
    }
  }

  /** 找出当前章节：优先光标所在文件，否则退回最近记录的章节 */
  private currentChapter(): TFile | null {
    const root = this.plugin.chapterRootPath()
    const isChapter = (f: TFile | null): f is TFile =>
      !!f &&
      f.path.startsWith(root + '/') &&
      f.extension === 'md' &&
      !isVolumeOutlinePath(f.path, root)

    const active = this.app.workspace.getActiveFile()
    if (isChapter(active)) {
      this.plugin.data.lastChapterPath = active.path
      void this.plugin.savePluginData()
      return active
    }
    const last = this.plugin.data.lastChapterPath
    if (last) {
      const cached = this.app.vault.getAbstractFileByPath(last)
      if (cached instanceof TFile) return cached
    }
    return null
  }

  /** 体验模式常驻提示条：说明当前是试用态，附「一键清空」入口 */
  private renderTrialBanner(): void {
    const banner = this.bodyEl.createDiv({ cls: 'mazi-trial-banner' })
    banner.createEl('span', {
      cls: 'mazi-trial-banner-icon',
      text: '🧪'
    })
    const text = banner.createDiv({ cls: 'mazi-trial-banner-text' })
    text.createEl('strong', { text: t('h.trial.title') })
    text.createEl('span', {
      text: t('h.trial.desc')
    })
    const btn = banner.createEl('button', {
      cls: 'mod-cta mazi-trial-banner-btn',
      text: t('h.trial.clear')
    })
    btn.addEventListener('click', () => {
      new ResetProjectModal(this.app, this.plugin).open()
    })
  }

  /** AI 助手入口卡片：整块可点击，打开右栏对话面板；未启用时给出引导 */
  private renderAiEntry(): void {
    const enabled = this.plugin.data.settings.aiEnabled === true
    const card = this.bodyEl.createDiv({ cls: 'mazi-home-ai-entry' })
    card.setAttribute('role', 'button')
    card.tabIndex = 0
    card.title = enabled
      ? t('h.ai.open')
      : t('h.ai.disabledTitle')

    const icon = card.createEl('div', { cls: 'mazi-home-ai-entry-icon', text: '🤖' })
    icon.setAttribute('aria-hidden', 'true')

    const text = card.createDiv({ cls: 'mazi-home-ai-entry-text' })
    text.createEl('div', {
      cls: 'mazi-home-ai-entry-title',
      text: enabled ? t('h.ai.title') : t('h.ai.titleOff')
    })
    text.createEl('div', {
      cls: 'mazi-home-ai-entry-sub',
      text: enabled
        ? t('h.ai.sub')
        : t('h.ai.subOff')
    })

    card.createEl('span', { cls: 'mazi-home-ai-entry-arrow', text: '›' })

    const open = () => void this.plugin.activateView(VIEW_TYPE_AI_CHAT, 'right')
    card.addEventListener('click', open)
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault()
        open()
      }
    })
  }

  private async renderBody(): Promise<void> {
    if (!this.bodyEl) return
    this.bodyEl.empty()
    // 首页与文件树共用同一份统计；刷新时标脏一次，后续各处 get() 命中同一缓存
    this.plugin.chapterStats.invalidate()

    // ===== 体验模式常驻提示条：显性告知当前是试用态，并提供「一键清空」入口 =====
    // 正式写作模式不显示——进入正式写作后引导转为不打扰的轻提示。
    if (this.plugin.data.settings.projectMode !== 'formal') {
      this.renderTrialBanner()
    }

    // ===== AI 助手入口（常驻，全书级）：点此打开右栏对话面板 =====
    this.renderAiEntry()

    const chapter = this.currentChapter()

    // ===== 顶部：正在写（尚未打开章节时跳过，但下面的全书级面板照常显示）=====
    if (chapter) {
      const head = this.bodyEl.createDiv({ cls: 'mazi-home-head' })
      const headIcon = head.createEl('div', { cls: 'mazi-home-head-icon', text: '✍' })
      headIcon.title = t('h.currentChapter')
      const headMain = head.createDiv({ cls: 'mazi-home-head-main' })
      headMain.createEl('div', { cls: 'mazi-home-head-eyebrow', text: t('h.writingNow') })
      const title = headMain.createEl('div', {
        cls: 'mazi-home-title',
        text: chapter.basename
      })
      title.addEventListener('click', () => {
        void this.app.workspace.getLeaf(false).openFile(chapter)
      })
      title.title = t('h.backToChapter')
    }

    // ===== 全书级面板：每块独占一栏，与当前是否打开章节无关 =====
    // 新项目、刚清空、或只是打开了一篇设定笔记时也必须显示。
    const topRow = this.bodyEl.createDiv({ cls: 'mazi-home-top-row' })
    // ① 热力图单独一栏
    await this.safePanel(t('h.heatmap'), () => this.renderCalendar(topRow))
    // ② 今日概览（以原「码字进度」宽卡为主体，已并入日期 / 项目天数 / 打卡信息）
    await this.safePanel(t('h.today'), () => this.renderTodayCard(topRow))
    // ③ 今日待办
    await this.safePanel(t('h.todo'), () => this.renderTodoCard(topRow))

    // ④ 待补全清单：自动检测章节元数据 / 设定库里没填全的地方
    await this.safePanel(t('h.completion'), () => this.renderCompletionCard())

    // ===== 全书规划完成度 + 章节字数分布（复用同一份章节统计，不再读第二遍全库）=====
    await this.safePanel(t('h.plan'), () => this.renderProjectPlan())

    if (!chapter) {
      this.renderEmpty()
      return
    }

    // ===== 三张数据卡 =====
    const metas = await this.plugin.chapterMetaStore.scan()
    const meta = metas.find((m) => m.file.path === chapter.path)
    const chapterWords = countWords(await this.app.vault.read(chapter))

    const allForeshadowing = await this.plugin.foreshadowingStore.load()
    const chapterForeshadowing = allForeshadowing.filter(
      (f) => f.chapterPath === chapter.path && f.status === 'pending'
    )

    const cards = this.bodyEl.createDiv({ cls: 'mazi-home-cards' })
    this.makeCard(cards, t('h.card.words'), chapterWords.toLocaleString(), t('h.card.live'), 'accent', '📝')
    this.makeCard(
      cards,
      t('h.card.foreshadow'),
      String(chapterForeshadowing.length),
      chapterForeshadowing.length ? t('h.card.openItems') : t('common.none'),
      chapterForeshadowing.length ? 'warn' : 'purple',
      '◇'
    )
    this.makeCard(
      cards,
      t('common.characters'),
      String(meta?.characters.length ?? 0),
      meta?.pov ? t('h.card.pov', { pov: meta.pov }) : t('h.card.charUnit'),
      'teal',
      '👥'
    )

    // ===== 本章相关信息 =====
    const related = this.bodyEl.createDiv({ cls: 'mazi-home-section' })
    const relatedTitle = related.createDiv({ cls: 'mazi-home-section-title' })
    relatedTitle.createEl('span', { cls: 'mazi-home-section-icon', text: '🔗' })
    relatedTitle.createEl('span', { text: t('h.related') })
    const chips = related.createDiv({ cls: 'mazi-home-chips' })

    const addChips = (label: string, names: string[], icon: string, tone: string) => {
      for (const name of names) {
        const chip = chips.createEl('button', {
          cls: `mazi-home-chip tone-${tone}`,
          text: `${icon} ${name}`
        })
        chip.title = label
        chip.addEventListener('click', () => this.openByName(name))
      }
    }
    addChips(t('common.characters'), meta?.characters ?? [], '👤', 'teal')
    addChips(t('common.scenes'), meta?.scenes ?? [], '📍', 'accent')
    addChips(t('common.items'), meta?.items ?? [], '💠', 'purple')

    for (const f of chapterForeshadowing) {
      const chip = chips.createEl('button', {
        cls: 'mazi-home-chip tone-warn',
        text: `◇ ${f.content.slice(0, 12)}${f.content.length > 12 ? '…' : ''}`
      })
      chip.title = t('h.foreshadow.tip', { content: f.content })
      chip.addEventListener('click', () => {
        void this.plugin.activateView(VIEW_TYPE_FORESHADOWING, 'right')
      })
    }

    if (!chips.children.length) {
      related.createEl('div', {
        cls: 'mazi-home-hint',
        text: t('h.noRelated')
      })
    }

    // ===== 想到什么就记 =====
    const capture = this.bodyEl.createDiv({ cls: 'mazi-home-capture' })
    const captureTitle = capture.createDiv({ cls: 'mazi-home-capture-title' })
    captureTitle.createEl('span', { cls: 'mazi-home-section-icon', text: '💡' })
    captureTitle.createEl('span', { text: t('h.capture.title') })
    capture.createEl('div', {
      cls: 'mazi-home-capture-sub',
      text: t('h.capture.sub')
    })
    const input = capture.createEl('input', {
      cls: 'mazi-home-capture-input',
      type: 'text',
      placeholder: t('h.capture.placeholder')
    })
    const save = () => {
      const value = input.value.trim()
      if (!value) return
      void this.plugin.inspirationStore.add(value).then(() => {
        input.value = ''
        new Notice(t('h.capture.saved'))
      })
    }
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        save()
      }
    })
  }

  /** 从累计快照推导每日新增（date -> delta），供热力日历与今日概览复用 */
  private async dailyDeltaMap(): Promise<Map<string, number>> {
    const map = new Map<string, number>()
    const store = this.plugin.writingStatsStore
    if (!store) return map
    const daily = (await store.load()).daily
    let prev: number | null = null
    for (const key of Object.keys(daily).sort()) {
      const cur = daily[key] ?? 0
      map.set(key, prev == null ? cur : Math.max(0, cur - prev))
      prev = cur
    }
    return map
  }

  /** 两个 YYYY-MM-DD 之间相差的天数（按本地日历日） */
  private daysSince(start: string, end: string): number {
    const parse = (s: string) => {
      const [y, m, d] = s.split('-').map(Number)
      return new Date(y, (m || 1) - 1, d || 1).getTime()
    }
    const a = parse(start)
    const b = parse(end)
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 1
    return Math.round((b - a) / 86400000) + 1
  }

  /** 依据每日目标把新增字数映射成 0-4 级热力色阶 */
  private heatLevel(delta: number, goal: number): number {
    if (delta <= 0) return 0
    const g = goal > 0 ? goal : 1000
    if (delta < g * 0.5) return 1
    if (delta < g) return 2
    if (delta < g * 1.5) return 3
    return 4
  }

  /**
   * 顶部热力图：GitHub 贡献图布局，近 53 周（最后一列就是本周，不画未来周）。
   * 列 = 周（53 列），行 = 星期（周一起，7 行）；格子内不写日期，
   * 靠左侧星期坐标定位，悬停看具体日期与字数。
   * 摘要按自然年统计「今年 1/1 至今天」；跨到去年的格子照常着色但不计入今年汇总。
   * 格宽不写死：由 CSS 网格按容器宽度分配，页面变宽/变窄时自动缩放并铺满整栏。
   */
  private async renderCalendar(parent: HTMLElement): Promise<void> {
    const deltas = await this.dailyDeltaMap()
    const stats = await this.plugin.writingStatsStore!.load()
    // 每日目标只用于计算色阶，不再在热力图里重复展示（今日概览已有）
    const goal = stats.goal || this.plugin.data.settings.dailyGoal || 1000

    const card = parent.createDiv({ cls: 'mazi-home-cal' })

    // 头部：标题 + 今年统计
    const head = card.createDiv({ cls: 'mazi-home-cal-head' })
    const title = head.createDiv({ cls: 'mazi-home-section-title' })
    title.createEl('span', { cls: 'mazi-home-section-icon', text: '📊' })
    title.createEl('span', { text: t('h.heatmap') })

    const WEEKS = 53
    const DAYS = 7
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const year = today.getFullYear()
    const todayIdx = (today.getDay() + 6) % 7 // 周一=0
    const thisMonday = new Date(today)
    thisMonday.setDate(today.getDate() - todayIdx)
    // 最后一列 = 本周：右侧不预留未来周，格子一直画到栏右边缘
    const start = new Date(thisMonday)
    start.setDate(thisMonday.getDate() - (WEEKS - 1) * DAYS)

    const tk = todayKey()
    let yearTotal = 0
    let activeDays = 0

    const graphWrap = card.createDiv({ cls: 'mazi-year-scroll' })
    const graph = graphWrap.createDiv({ cls: 'mazi-year-graph' })

    // 左侧星期坐标列 + 格子区（日期靠悬停查看，不标月份）
    const wdCol = graph.createDiv({ cls: 'mazi-year-wd' })
    for (const w of [t('h.wd.mon'), t('h.wd.tue'), t('h.wd.wed'), t('h.wd.thu'), t('h.wd.fri'), t('h.wd.sat'), t('h.wd.sun')]) {
      const lab = wdCol.createDiv({ cls: 'mazi-year-wd-cell' })
      lab.textContent = w
    }
    const cells = graph.createDiv({ cls: 'mazi-year-cells' })
    // 列数交给 CSS：repeat(var(--mazi-weeks), minmax(0, 1fr))
    cells.style.setProperty('--mazi-weeks', String(WEEKS))

    for (let w = 0; w < WEEKS; w++) {
      for (let d = 0; d < DAYS; d++) {
        const date = new Date(start)
        date.setDate(start.getDate() + w * DAYS + d)
        const cell = cells.createDiv({ cls: 'mazi-year-cell' })
        if (date > today) {
          cell.addClass('is-future')
          continue
        }
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        const delta = deltas.get(key) ?? 0
        const level = this.heatLevel(delta, goal)
        cell.addClass(`lvl-${level}`)
        if (key === tk) cell.addClass('is-today')
        // 年度统计只算今年 1/1 至今天：图里跨到去年的格子不计入
        if (date.getFullYear() === year && delta > 0) {
          yearTotal += delta
          activeDays++
        }
        cell.title = `${key}\n${delta > 0 ? t('h.cal.added', { n: delta.toLocaleString() }) : t('h.cal.noWords')}${
          level >= 3 ? t('h.cal.goalMet') : ''
        }`
      }
    }

    head.createEl('span', {
      cls: 'mazi-home-cal-summary',
      text: t('h.cal.yearSummary', { days: activeDays, words: yearTotal.toLocaleString() })
    })

    // 图例：色块固定尺寸（不随热力格缩放），图例行窄栏可换行
    const legend = card.createDiv({ cls: 'mazi-home-cal-legend' })
    legend.createEl('span', { cls: 'mazi-home-cal-legend-label', text: t('h.cal.less') })
    for (let i = 0; i <= 4; i++) {
      legend.createEl('span', { cls: `mazi-year-cell lvl-${i} is-legend` })
    }
    legend.createEl('span', { cls: 'mazi-home-cal-legend-label', text: t('h.cal.more') })
    legend.createEl('span', {
      cls: 'mazi-home-cal-legend-note',
      text: t('h.cal.hover')
    })
  }

  /**
   * 今日概览：以原「码字进度」的宽卡为主体，并入了日期 / 星期 / 项目第 X 天。
   * 栏目名保持「今日概览」，热力图单独占上面一栏，这里不再重复显示进度条。
   */
  private async renderTodayCard(parent: HTMLElement): Promise<void> {
    const store = this.plugin.writingStatsStore
    const card = parent.createDiv({ cls: 'mazi-home-overview' })

    // 标题行 + 操作（设置目标 / 重算全书字数）
    const head = card.createDiv({ cls: 'mazi-home-overview-head' })
    const title = head.createDiv({ cls: 'mazi-home-section-title' })
    title.createEl('span', { cls: 'mazi-home-section-icon', text: '📅' })
    title.createEl('span', { text: t('h.today') })
    const actions = head.createDiv({ cls: 'mazi-home-overview-actions' })
    const goalBtn = actions.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: t('h.today.goalBtn')
    })
    goalBtn.title = t('h.goal.set')
    goalBtn.addEventListener('click', () => this.editGoal())
    const recalcBtn = actions.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: t('h.today.recalc')
    })
    recalcBtn.title = t('h.today.recalcDesc')
    recalcBtn.addEventListener('click', () => {
      void (async () => {
        new Notice(t('h.today.recalculating'))
        await this.plugin.recordSnapshot(undefined, true)
        await this.renderBody()
        new Notice(t('h.today.refreshed'))
      })()
    })

    // 数据：与热力图、文件树共用同一份统计
    const deltas = await this.dailyDeltaMap()
    const tk = todayKey()
    const todayDelta = deltas.get(tk) ?? 0
    // 今天是否有建章 / 批量导入：用于在「今日新增」旁标注，避免把导入字数当成手写
    const structuralToday = store ? await store.hasStructuralChange(tk) : false
    const goal = this.plugin.data.settings.dailyGoal || 1000
    const snap = await this.plugin.chapterStats.get()
    const weekTotal = store ? await store.thisWeekTotal() : 0
    const streak = store ? await store.currentStreak() : 0
    const recent90 = store ? await store.recentDaily(90) : []
    const now = new Date()
    const week = [t('h.week.sun'), t('h.week.mon'), t('h.week.tue'), t('h.week.wed'), t('h.week.thu'), t('h.week.fri'), t('h.week.sat')][now.getDay()]

    // 身份行：大字日期 + 项目第 X 天
    const identity = card.createDiv({ cls: 'mazi-home-overview-identity' })
    const hero = identity.createDiv({ cls: 'mazi-home-today-hero' })
    hero.createEl('div', { cls: 'mazi-home-today-day', text: String(now.getDate()) })
    const meta = hero.createDiv({ cls: 'mazi-home-today-meta' })
    meta.createEl('div', {
      cls: 'mazi-home-today-ym',
      text: t('h.today.ym', { year: now.getFullYear(), month: now.getMonth() + 1 })
    })
    meta.createEl('div', { cls: 'mazi-home-today-week', text: t('h.today.weekday', { week }) })

    const projectName =
      this.plugin.data.settings.projectName?.trim() || t('h.sampleProject')
    let start = this.plugin.data.settings.projectStartDate?.trim() || ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) {
      if (!this.plugin.data.projectStartAuto) {
        this.plugin.data.projectStartAuto = tk
        void this.plugin.savePluginData()
      }
      start = this.plugin.data.projectStartAuto
    }
    const dayIndex = this.daysSince(start, tk)
    const banner = identity.createDiv({ cls: 'mazi-home-today-project' })
    banner.createEl('span', { cls: 'mazi-home-today-project-icon', text: '🌱' })
    const ptext = banner.createEl('span', { cls: 'mazi-home-today-project-text' })
    ptext.appendText(t('h.day.prefix'))
    ptext.createEl('strong', { text: projectName })
    ptext.appendText(t('h.day.mid'))
    ptext.createEl('strong', {
      cls: 'mazi-home-today-project-days',
      text: String(Math.max(1, dayIndex))
    })
    ptext.appendText(t('h.day.suffix'))

    // 四张统计卡（原「码字进度」主体）
    const row = card.createDiv({ cls: 'mazi-home-stats-cards' })
    const statCard = (
      label: string,
      value: string,
      sub: string,
      tone: 'accent' | 'success' | 'teal' | 'warn',
      icon: string
    ) => {
      this.makeCard(row, label, value, sub, tone, icon)
    }
    statCard(t('h.stat.total'), snap.words.toLocaleString(), t('common.chapterCount', { n: snap.chapters }), 'accent', '📚')
    statCard(
      t('h.stat.today'),
      `+${todayDelta.toLocaleString()}`,
      structuralToday ? t('h.stat.imported', { date: tk }) : tk,
      'success',
      '✍️'
    )
    statCard(t('h.stat.week'), `+${weekTotal.toLocaleString()}`, t('h.stat.weekSub'), 'teal', '📅')
    statCard(
      t('h.stat.streak'),
      t('common.dayCount', { n: streak }),
      streak > 0 ? t('h.stat.keepUp') : t('h.stat.startToday'),
      'warn',
      '🔥'
    )

    // 口径说明：今日/本周新增来自每日快照的净增长，删稿不自动回冲，可点「重算」修正
    const deltaHint = card.createDiv({ cls: 'mazi-home-delta-hint' })
    deltaHint.setText(
      t('h.today.deltaHint', { note: structuralToday ? t('h.today.structuralNote') : '' })
    )

    // 今日目标进度条（全页只保留这一条）
    const pct = goal > 0 ? Math.min(100, (todayDelta / goal) * 100) : 0
    const goalSection = card.createDiv({ cls: 'mazi-home-goal' })
    const goalHead = goalSection.createDiv({ cls: 'mazi-home-goal-head' })
    goalHead.createEl('span', { text: t('h.goal.today', { goal: goal.toLocaleString() }) })
    goalHead.createEl('span', {
      cls: 'mazi-home-goal-num',
      text: `${todayDelta.toLocaleString()} / ${goal.toLocaleString()} (${pct.toFixed(0)}%) · ${
        pct >= 100 ? t('h.goal.reached') : t('h.goal.remaining', { n: Math.max(0, goal - todayDelta).toLocaleString() })
      }`
    })
    const bar = goalSection.createDiv({ cls: 'mazi-home-goal-bar' })
    const fill = bar.createDiv({ cls: 'mazi-home-goal-fill' })
    fill.style.width = `${pct}%`
    if (pct >= 100) fill.addClass('is-done')
    else if (pct < 50) fill.addClass('is-low')

    // 按周汇总（近 8 周），默认折叠，避免把整栏撑得过长
    const weeks = new Map<string, number>()
    for (const r of recent90) {
      const d = new Date(r.date)
      const monday = new Date(d)
      monday.setDate(d.getDate() - ((d.getDay() + 6) % 7))
      const wk = todayKey(monday)
      weeks.set(wk, (weeks.get(wk) || 0) + r.delta)
    }
    const weekArr = Array.from(weeks.entries())
      .filter(([, sum]) => sum > 0)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 8)
    const details = card.createEl('details', {
      cls: 'mazi-home-weeks mazi-home-overview-weeks'
    })
    details.createEl('summary', {
      cls: 'mazi-home-chart-title',
      text: t('h.weeks.title')
    })
    if (weekArr.length === 0) {
      details.createEl('div', {
        cls: 'mazi-home-hint',
        text: t('h.weeks.empty')
      })
    } else {
      for (const [wk, sum] of weekArr) {
        const r = details.createDiv({ cls: 'mazi-home-week-row' })
        r.createEl('span', { text: t('h.weeks.from', { date: wk }) })
        r.createEl('span', {
          cls: 'mazi-home-week-sum',
          text: t('h.weeks.sum', { n: sum.toLocaleString() })
        })
      }
    }

    card.createEl('div', {
      cls: 'mazi-home-hint mazi-home-overview-tip',
      text: t('h.weeks.tip')
    })
  }

  /**
   * 待补全清单：自动扫描章节元数据四项必填 + 角色/场景/物品/事件库空白与关联字段，
   * 点任务直接弹出对应输入面板。忽略的任务按 id 记入 plugin.data，补齐后自动消失。
   */
  private async renderCompletionCard(): Promise<void> {
    const chapters = await this.plugin.chapterMetaStore.scan()
    const input = {
      chapters,
      characters: this.plugin.store.list(),
      scenes: await this.plugin.sceneStore.scan(),
      items: await this.plugin.itemStore.scan(),
      events: await this.plugin.eventStore.scan()
    }
    const ignored = new Set(this.plugin.data.dismissedCompletionTasks ?? [])
    const tasks = scanCompletionTasks(input, ignored)

    const card = this.bodyEl.createDiv({ cls: 'mazi-home-completion-card' })
    const head = card.createDiv({ cls: 'mazi-home-completion-head' })
    const title = head.createDiv({ cls: 'mazi-home-section-title' })
    title.createEl('span', { cls: 'mazi-home-section-icon', text: '🔧' })
    title.createEl('span', { text: t('h.completion') })
    if (tasks.length) {
      head.createEl('span', {
        cls: 'mazi-home-completion-count',
        text: t('h.completion.count', { n: tasks.length })
      })
    }

    const listEl = card.createDiv({ cls: 'mazi-home-completion-list' })
    if (!tasks.length) {
      listEl.createEl('div', {
        cls: 'mazi-home-hint',
        text: t('h.completion.allDone')
      })
      return
    }

    for (const task of tasks) {
      const row = listEl.createDiv({ cls: 'mazi-home-completion-item' })
      const btn = row.createEl('button', { cls: 'mazi-home-completion-task' })
      btn.createEl('span', { cls: 'mazi-home-completion-icon', text: task.icon })
      const text = btn.createEl('span', { cls: 'mazi-home-completion-text' })
      text.createEl('span', { cls: 'mazi-home-completion-title', text: task.title })
      text.createEl('span', { cls: 'mazi-home-completion-detail', text: task.detail })
      btn.title = t('h.completion.taskTitle', { title: task.title, detail: task.detail })
      btn.addEventListener('click', () => void this.openCompletionTask(task))

      const cancel = row.createEl('button', {
        cls: 'mazi-home-completion-dismiss',
        text: '×'
      })
      cancel.title = t('h.completion.dismiss')
      cancel.addEventListener('click', () => void this.dismissCompletionTask(task.id))
    }

    card.createEl('div', {
      cls: 'mazi-home-hint mazi-home-completion-tip',
      text: t('h.completion.tip')
    })
  }

  /** 点击任务：按动作类型弹出对应输入面板 */
  private async openCompletionTask(task: CompletionTask): Promise<void> {
    const action: CompletionAction = task.action
    const refresh = () => void this.renderBody()
    try {
      switch (action.type) {
        case 'chapter-meta': {
          const file = this.app.vault.getAbstractFileByPath(action.chapterPath)
          if (!(file instanceof TFile)) {
            new Notice(t('h.err.chapterNotFound'))
            return
          }
          new ChapterMetaModal(this.app, this.plugin, file, refresh).open()
          return
        }
        case 'new-character':
          new CharacterModal(this.app, this.plugin, null, refresh).open()
          return
        case 'new-scene':
          new SceneModal(this.app, this.plugin, null, refresh).open()
          return
        case 'new-item':
          new ItemModal(this.app, this.plugin, null, refresh).open()
          return
        case 'new-event':
          new EventModal(this.app, this.plugin, null, refresh).open()
          return
        case 'edit-character': {
          const c = this.plugin.store.list().find((x) => x.name === action.characterName)
          if (!c) { new Notice(t('h.err.noCharacter', { name: action.characterName })); return }
          new CharacterModal(this.app, this.plugin, c, refresh).open()
          return
        }
        case 'edit-scene': {
          const s = (await this.plugin.sceneStore.scan()).find((x) => x.name === action.sceneName)
          if (!s) { new Notice(t('h.err.noScene', { name: action.sceneName })); return }
          new SceneModal(this.app, this.plugin, s, refresh).open()
          return
        }
        case 'edit-item': {
          const i = (await this.plugin.itemStore.scan()).find((x) => x.name === action.itemName)
          if (!i) { new Notice(t('h.err.noItem', { name: action.itemName })); return }
          new ItemModal(this.app, this.plugin, i, refresh).open()
          return
        }
        case 'edit-event': {
          const e = (await this.plugin.eventStore.scan()).find((x) => x.name === action.eventName)
          if (!e) { new Notice(t('h.err.noEvent', { name: action.eventName })); return }
          new EventModal(this.app, this.plugin, e, refresh).open()
          return
        }
      }
    } catch (err) {
      new Notice(t('h.err.openFailed', { msg: (err as Error).message }))
    }
  }

  /** 忽略某条提醒：只写 plugin.data，不碰任何正文 / 设定笔记 */
  private async dismissCompletionTask(id: string): Promise<void> {
    const list = this.plugin.data.dismissedCompletionTasks ?? []
    if (!list.includes(id)) {
      this.plugin.data.dismissedCompletionTasks = [...list, id]
      await this.plugin.savePluginData()
    }
    await this.renderBody()
  }

  /** 今日待办：手动增删勾选，数据落 vault md 文件 */
  private async renderTodoCard(parent: HTMLElement): Promise<void> {
    const card = parent.createDiv({ cls: 'mazi-home-todo-card' })
    const title = card.createDiv({ cls: 'mazi-home-todo-head' })
    const titleDiv = title.createDiv({ cls: 'mazi-home-section-title' })
    titleDiv.createEl('span', { cls: 'mazi-home-section-icon', text: '✅' })
    titleDiv.createEl('span', { text: t('h.todo') })
    const clear = title.createEl('button', {
      cls: 'mazi-home-todo-clear',
      text: t('h.todo.clear')
    })
    clear.addEventListener('click', () => {
      void this.plugin.todoStore!.clearDone().then(() => void this.renderBody())
    })

    const inputRow = card.createDiv({ cls: 'mazi-home-todo-input-row' })
    const input = inputRow.createEl('input', {
      cls: 'mazi-home-todo-input',
      type: 'text',
      placeholder: t('h.todo.placeholder')
    })
    const addBtn = inputRow.createEl('button', {
      cls: 'mazi-home-todo-add',
      text: t('h.todo.add')
    })
    const add = () => {
      const value = input.value.trim()
      if (!value) return
      void this.plugin.todoStore!.add(value).then(() => {
        input.value = ''
        void this.renderBody()
      })
    }
    addBtn.addEventListener('click', add)
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        add()
      }
    })

    const listEl = card.createDiv({ cls: 'mazi-home-todo-list' })
    await this.fillTodoList(listEl)
  }

  private async fillTodoList(listEl: HTMLElement): Promise<void> {
    listEl.empty()
    const { today, overdue } = await this.plugin.todoStore!.forToday()
    if (!today.length && !overdue.length) {
      listEl.createEl('div', {
        cls: 'mazi-home-hint',
        text: t('h.todo.empty')
      })
      return
    }
    const renderItem = (it: TodoItem, isOverdue: boolean) => {
      const row = listEl.createDiv({
        cls: `mazi-home-todo-item${it.done ? ' is-done' : ''}${isOverdue ? ' is-overdue' : ''}`
      })
      const cb = row.createEl('input', {
        cls: 'mazi-home-todo-check',
        type: 'checkbox'
      }) as HTMLInputElement
      cb.checked = it.done
      cb.addEventListener('change', () => {
        void this.plugin.todoStore!.toggle(it.id).then(() => void this.renderBody())
      })
      row.createEl('span', { cls: 'mazi-home-todo-text', text: it.text })
      if (isOverdue) {
        row.createEl('span', {
          cls: 'mazi-home-todo-overdue',
          text: it.date.slice(5)
        })
      }
      const del = row.createEl('button', { cls: 'mazi-home-todo-del', text: '×' })
      del.title = t('common.delete')
      del.addEventListener('click', () => {
        void this.plugin.todoStore!.remove(it.id).then(() => void this.renderBody())
      })
    }
    for (const it of overdue) renderItem(it, true)
    for (const it of today) renderItem(it, false)
    const { total, done } = await this.plugin.todoStore!.stats()
    if (total) {
      listEl.createEl('div', {
        cls: 'mazi-home-todo-progress',
        text: t('h.todo.progress', { done, total })
      })
    }
  }

  /** 全书规划完成度 + 章节字数分布：全部复用 chapterStats 的一次遍历结果 */
  private async renderProjectPlan(): Promise<void> {
    const s = this.plugin.data.settings
    const snap = await this.plugin.chapterStats.get()
    const goal = Math.max(0, s.totalWordGoal ?? 0)
    const planned = Math.max(0, s.plannedChapters ?? 0)
    const pct = goal > 0 ? Math.min(100, (snap.words / goal) * 100) : 0
    const chapterGoal =
      goal > 0 && planned > 0 ? Math.round(goal / planned) : 0

    const section = this.bodyEl.createDiv({ cls: 'mazi-home-plan' })
    const head = section.createDiv({ cls: 'mazi-home-section-title' })
    head.createEl('span', { cls: 'mazi-home-section-icon', text: '🎯' })
    head.createEl('span', { text: t('h.plan') })

    const grid = section.createDiv({ cls: 'mazi-home-plan-grid' })
    const metric = (label: string, value: string, sub = ''): void => {
      const cell = grid.createDiv({ cls: 'mazi-home-plan-metric' })
      cell.createEl('div', { cls: 'mazi-home-plan-label', text: label })
      cell.createEl('div', { cls: 'mazi-home-plan-value', text: value })
      if (sub) cell.createEl('div', { cls: 'mazi-home-plan-sub', text: sub })
    }
    metric(t('h.plan.completed'), t('h.plan.words', { n: snap.words.toLocaleString() }), goal > 0 ? t('h.plan.goal', { n: goal.toLocaleString() }) : t('h.plan.noGoal'))
    metric(t('h.plan.chapterProgress'), planned > 0 ? `${snap.chapters} / ${planned}` : t('common.chapterCount', { n: snap.chapters }), planned > 0 ? t('h.plan.writtenPlanned') : t('h.plan.noPlan'))
    metric(t('h.plan.avg'), t('h.plan.words', { n: snap.avg.toLocaleString() }), t('h.plan.minmax', { max: snap.max.toLocaleString(), min: snap.min.toLocaleString() }))
    // 只把「已动笔但没写够」的章节算作未达标；字数仍为 0 的章节视为「未开始」，
    // 避免新书开局 8/8 全红，给新用户过大负反馈。
    const allChapterWords = Array.from(snap.perFile.values())
    const startedWords = allChapterWords.filter((w) => w > 0)
    const belowCount = chapterGoal > 0 ? startedWords.filter((w) => w < chapterGoal).length : 0
    const notStartedCount = allChapterWords.length - startedWords.length
    metric(
      t('h.plan.below'),
      chapterGoal > 0 ? t('common.chapterCount', { n: belowCount }) : '—',
      chapterGoal > 0
        ? t('h.plan.chapterGoal', { n: chapterGoal.toLocaleString(), more: notStartedCount > 0 ? t('h.plan.notStarted', { n: notStartedCount }) : '' })
        : t('h.plan.needGoal')
    )

    if (goal > 0) {
      const goalRow = section.createDiv({ cls: 'mazi-home-goal' })
      const gh = goalRow.createDiv({ cls: 'mazi-home-goal-head' })
      gh.createEl('span', { text: t('h.plan.bookGoal', { n: goal.toLocaleString() }) })
      gh.createEl('span', {
        cls: 'mazi-home-goal-num',
        text: `${pct.toFixed(1)}%`
      })
      const bar = goalRow.createDiv({ cls: 'mazi-home-goal-bar' })
      const fill = bar.createDiv({ cls: 'mazi-home-goal-fill' })
      fill.style.width = `${pct}%`
      if (pct >= 100) fill.addClass('is-done')
      else if (pct < 50) fill.addClass('is-low')

      // 按近 30 天日均推算完稿日。样本太少 / 日均过低 / 剩余量过大时不给荒谬日期，
      // 改为提示「数据不足」，避免示例数据下出现「2200 年完稿」这类误导。
      try {
        const recent = await this.plugin.writingStatsStore!.recentDaily(30)
        const activeDays = recent.filter((r) => r.delta > 0).length
        const dailyAvg = recent.reduce((sum, r) => sum + r.delta, 0) / 30
        const remain = Math.max(0, goal - snap.words)
        const hint = (text: string) =>
          section.createEl('div', { cls: 'mazi-home-hint', text })
        if (remain <= 0) {
          hint(t('h.plan.reached'))
        } else if (activeDays < 3 || dailyAvg < 50) {
          hint(t('h.plan.insufficient'))
        } else {
          const daysLeft = remain / dailyAvg
          if (daysLeft > 365 * 5) {
            hint(
              t('h.plan.etaYears', { avg: Math.round(dailyAvg).toLocaleString(), remain: remain.toLocaleString(), years: Math.round(daysLeft / 365) })
            )
          } else {
            const eta = new Date(Date.now() + daysLeft * 86400000)
            const d = `${eta.getFullYear()}-${String(eta.getMonth() + 1).padStart(2, '0')}-${String(eta.getDate()).padStart(2, '0')}`
            hint(
              t('h.plan.etaDate', { avg: Math.round(dailyAvg).toLocaleString(), date: d })
            )
          }
        }
      } catch {
        /* 统计文件尚未创建时忽略 */
      }
    }

    // 章节字数分布：默认折叠，展开后逐章列出并可点击跳转
    const details = section.createEl('details', { cls: 'mazi-home-plan-details' })
    details.createEl('summary', {
      text: t('h.plan.distribution', { n: snap.chapters })
    })
    if (snap.chapters === 0) {
      details.createEl('div', {
        cls: 'mazi-home-hint',
        text: t('h.plan.noChapters')
      })
      return
    }
    const rows = details.createDiv({ cls: 'mazi-home-plan-rows' })
    const maxWords = Math.max(1, snap.max)
    for (const [path, words] of snap.perFile) {
      const row = rows.createDiv({ cls: 'mazi-home-plan-row' })
      const name = row.createEl('button', {
        cls: 'mazi-home-plan-name',
        text: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
      })
      name.title = path
      name.addEventListener('click', () => {
        const f = this.app.vault.getAbstractFileByPath(path)
        if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f)
      })
      const bar = row.createDiv({ cls: 'mazi-home-plan-bar' })
      const fill = bar.createDiv({ cls: 'mazi-home-plan-bar-fill' })
      fill.style.width = `${Math.max(2, (words / maxWords) * 100)}%`
      // 未开始的 0 字章节不标红；只有写了但没到目标才用警示色
      if (chapterGoal > 0 && words > 0 && words < chapterGoal) fill.addClass('is-below')
      row.createEl('span', {
        cls: 'mazi-home-plan-words',
        text: t('h.plan.words', { n: words.toLocaleString() })
      })
    }
  }

  /** 设置每日目标字数（从原面板迁入） */
  private editGoal(): void {
    const current = this.plugin.data.settings.dailyGoal || 1000
    new TextPromptModal(this.app, {
      title: t('h.goal.set'),
      label: t('h.goal.daily'),
      inputType: 'number',
      defaultValue: String(current),
      placeholder: '1000',
      submitText: t('common.save'),
      validate: (v) => {
        const n = Number(v)
        if (!v || !Number.isFinite(n) || n <= 0) return t('h.goal.validate')
        return null
      },
      onSubmit: (v) => {
        this.plugin.data.settings.dailyGoal = Number(v)
        void this.plugin.savePluginData().then(() => {
          new Notice(t('h.goal.saved', { n: Number(v).toLocaleString() }))
          void this.renderBody()
        })
      }
    }).open()
  }

  private renderEmpty(): void {
    const e = this.bodyEl.createDiv({ cls: 'mazi-home-empty' })
    e.createEl('div', { cls: 'mazi-home-empty-icon', text: '✍' })
    e.createEl('div', {
      cls: 'mazi-home-empty-title',
      text: t('h.empty.title')
    })
    e.createEl('div', {
      cls: 'mazi-home-empty-sub',
      text: t('h.empty.sub')
    })
    e.createEl('div', {
      cls: 'mazi-home-hint',
      text: t('h.empty.hint')
    })
    const btnRow = e.createDiv({ cls: 'mazi-home-empty-actions' })
    const treeBtn = btnRow.createEl('button', { text: t('h.empty.openTree') })
    treeBtn.addEventListener('click', () => {
      void this.plugin.activateView(VIEW_TYPE_CHAPTER_TREE)
    })
  }

  private makeCard(
    parent: HTMLElement,
    label: string,
    value: string,
    sub: string,
    tone: 'accent' | 'success' | 'warn' | 'purple' | 'teal' = 'accent',
    icon = '•'
  ): void {
    const card = parent.createDiv({ cls: `mazi-home-card tone-${tone}` })
    const top = card.createDiv({ cls: 'mazi-home-card-top' })
    top.createEl('span', { cls: 'mazi-home-card-icon', text: icon })
    top.createEl('span', { cls: 'mazi-home-card-label', text: label })
    const v = card.createEl('div', { cls: 'mazi-home-card-value', text: value })
    v.title = sub
    card.createEl('div', { cls: 'mazi-home-card-sub', text: sub })
  }

  /** 按名字找到角色 / 场景 / 物品笔记并打开 */
  private openByName(name: string): void {
    const target = this.app.metadataCache.getFirstLinkpathDest(name, '')
    if (target instanceof TFile) {
      void this.app.workspace.getLeaf(false).openFile(target)
      return
    }
    // 退而求其次：在角色库里按登记名匹配
    const character = this.plugin.store.list().find((c) => c.name === name)
    if (character) {
      void this.app.workspace.getLeaf(false).openFile(character.file)
      return
    }
    new Notice(t('h.err.noNote', { name }))
  }

  async onClose(): Promise<void> {
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
  }
}
