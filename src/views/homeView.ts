import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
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
    return '写作首页'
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
    toolbar.createEl('span', { cls: 'mazi-home-logo', text: '码字助手' })
    toolbar.createEl('span', { cls: 'mazi-home-toolbar-spacer' })

    const refreshBtn = toolbar.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: '↻ 刷新'
    })
    refreshBtn.addEventListener('click', () => void this.renderBody())

    // 导出全书：直接可见的按钮，不必去命令面板翻找
    const exportBtn = toolbar.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: '📦 导出全书'
    })
    exportBtn.title = '把全书导出为单个 txt，保存到导出目录'
    exportBtn.addEventListener('click', () => void this.plugin.exportWholeBook())

    const menuBtn = toolbar.createEl('button', {
      cls: 'mazi-home-tool-btn mod-cta',
      text: '全部功能'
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
    text.createEl('strong', { text: '当前是体验模式' })
    text.createEl('span', {
      text: ' · 里面是供试用的示例内容，随便写、随便点。熟悉后一键清空，换成你自己的正式项目。'
    })
    const btn = banner.createEl('button', {
      cls: 'mod-cta mazi-trial-banner-btn',
      text: '清空并重来'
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
      ? '打开 AI 助手对话面板'
      : '尚未启用 AI 接入；点此仍可打开对话面板，启用请到 设置 → 码字助手 → AI 接入'

    const icon = card.createEl('div', { cls: 'mazi-home-ai-entry-icon', text: '🤖' })
    icon.setAttribute('aria-hidden', 'true')

    const text = card.createDiv({ cls: 'mazi-home-ai-entry-text' })
    text.createEl('div', {
      cls: 'mazi-home-ai-entry-title',
      text: enabled ? 'AI 助手' : 'AI 助手（未启用）'
    })
    text.createEl('div', {
      cls: 'mazi-home-ai-entry-sub',
      text: enabled
        ? '聊天问答 · 检索资料 · 排查写作闭环 —— 点此打开对话面板'
        : '请到 设置 → 码字助手 → AI 接入 填地址、模型与 Key 并启用'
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
      headIcon.title = '当前章节'
      const headMain = head.createDiv({ cls: 'mazi-home-head-main' })
      headMain.createEl('div', { cls: 'mazi-home-head-eyebrow', text: '正在写 · 点击标题继续' })
      const title = headMain.createEl('div', {
        cls: 'mazi-home-title',
        text: chapter.basename
      })
      title.addEventListener('click', () => {
        void this.app.workspace.getLeaf(false).openFile(chapter)
      })
      title.title = '点击回到这一章继续写'
    }

    // ===== 全书级面板：每块独占一栏，与当前是否打开章节无关 =====
    // 新项目、刚清空、或只是打开了一篇设定笔记时也必须显示。
    const topRow = this.bodyEl.createDiv({ cls: 'mazi-home-top-row' })
    // ① 热力图单独一栏
    await this.safePanel('码字热力图', () => this.renderCalendar(topRow))
    // ② 今日概览（以原「码字进度」宽卡为主体，已并入日期 / 项目天数 / 打卡信息）
    await this.safePanel('今日概览', () => this.renderTodayCard(topRow))
    // ③ 今日待办
    await this.safePanel('今日待办', () => this.renderTodoCard(topRow))

    // ④ 待补全清单：自动检测章节元数据 / 设定库里没填全的地方
    await this.safePanel('待补全清单', () => this.renderCompletionCard())

    // ===== 全书规划完成度 + 章节字数分布（复用同一份章节统计，不再读第二遍全库）=====
    await this.safePanel('全书规划', () => this.renderProjectPlan())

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
    this.makeCard(cards, '本章字数', chapterWords.toLocaleString(), '实时统计', 'accent', '📝')
    this.makeCard(
      cards,
      '本章伏笔',
      String(chapterForeshadowing.length),
      chapterForeshadowing.length ? '个待回收' : '暂无',
      chapterForeshadowing.length ? 'warn' : 'purple',
      '◇'
    )
    this.makeCard(
      cards,
      '出场角色',
      String(meta?.characters.length ?? 0),
      meta?.pov ? `视角 · ${meta.pov}` : '位',
      'teal',
      '👥'
    )

    // ===== 本章相关信息 =====
    const related = this.bodyEl.createDiv({ cls: 'mazi-home-section' })
    const relatedTitle = related.createDiv({ cls: 'mazi-home-section-title' })
    relatedTitle.createEl('span', { cls: 'mazi-home-section-icon', text: '🔗' })
    relatedTitle.createEl('span', { text: '这一章的相关信息' })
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
    addChips('出场角色', meta?.characters ?? [], '👤', 'teal')
    addChips('涉及场景', meta?.scenes ?? [], '📍', 'accent')
    addChips('涉及物品', meta?.items ?? [], '💠', 'purple')

    for (const f of chapterForeshadowing) {
      const chip = chips.createEl('button', {
        cls: 'mazi-home-chip tone-warn',
        text: `◇ ${f.content.slice(0, 12)}${f.content.length > 12 ? '…' : ''}`
      })
      chip.title = `伏笔（待回收）：${f.content}`
      chip.addEventListener('click', () => {
        void this.plugin.activateView(VIEW_TYPE_FORESHADOWING, 'right')
      })
    }

    if (!chips.children.length) {
      related.createEl('div', {
        cls: 'mazi-home-hint',
        text: '这一章还没登记角色 / 场景 / 物品。写到相关人物时，用「编辑当前章节元数据」随手记一下即可（选填）。'
      })
    }

    // ===== 想到什么就记 =====
    const capture = this.bodyEl.createDiv({ cls: 'mazi-home-capture' })
    const captureTitle = capture.createDiv({ cls: 'mazi-home-capture-title' })
    captureTitle.createEl('span', { cls: 'mazi-home-section-icon', text: '💡' })
    captureTitle.createEl('span', { text: '想到什么就记' })
    capture.createEl('div', {
      cls: 'mazi-home-capture-sub',
      text: '一句话灵感，回车即存 · 不用找入口'
    })
    const input = capture.createEl('input', {
      cls: 'mazi-home-capture-input',
      type: 'text',
      placeholder: '例如：她其实早就认出了那枚玉蝉…'
    })
    const save = () => {
      const value = input.value.trim()
      if (!value) return
      void this.plugin.inspirationStore.add(value).then(() => {
        input.value = ''
        new Notice('灵感已记下')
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
    title.createEl('span', { text: '码字热力图' })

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
    for (const w of ['一', '二', '三', '四', '五', '六', '日']) {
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
        cell.title = `${key}\n${delta > 0 ? `新增 ${delta.toLocaleString()} 字` : '当天未码字'}${
          level >= 3 ? ' · 已达标' : ''
        }`
      }
    }

    head.createEl('span', {
      cls: 'mazi-home-cal-summary',
      text: `今年已码字 ${activeDays} 天共 ${yearTotal.toLocaleString()} 字`
    })

    // 图例：色块固定尺寸（不随热力格缩放），图例行窄栏可换行
    const legend = card.createDiv({ cls: 'mazi-home-cal-legend' })
    legend.createEl('span', { cls: 'mazi-home-cal-legend-label', text: '少' })
    for (let i = 0; i <= 4; i++) {
      legend.createEl('span', { cls: `mazi-year-cell lvl-${i} is-legend` })
    }
    legend.createEl('span', { cls: 'mazi-home-cal-legend-label', text: '多' })
    legend.createEl('span', {
      cls: 'mazi-home-cal-legend-note',
      text: '悬停查看当日字数'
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
    title.createEl('span', { text: '今日概览' })
    const actions = head.createDiv({ cls: 'mazi-home-overview-actions' })
    const goalBtn = actions.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: '⚙ 目标'
    })
    goalBtn.title = '设置每日目标字数'
    goalBtn.addEventListener('click', () => this.editGoal())
    const recalcBtn = actions.createEl('button', {
      cls: 'mazi-home-tool-btn',
      text: '↻ 重算'
    })
    recalcBtn.title = '重新统计全书字数并刷新今日快照（删稿后点此修正今日新增；只影响今日，不改写历史快照）'
    recalcBtn.addEventListener('click', () => {
      void (async () => {
        new Notice('正在重算...')
        await this.plugin.recordSnapshot(undefined, true)
        await this.renderBody()
        new Notice('已刷新')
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
    const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()]

    // 身份行：大字日期 + 项目第 X 天
    const identity = card.createDiv({ cls: 'mazi-home-overview-identity' })
    const hero = identity.createDiv({ cls: 'mazi-home-today-hero' })
    hero.createEl('div', { cls: 'mazi-home-today-day', text: String(now.getDate()) })
    const meta = hero.createDiv({ cls: 'mazi-home-today-meta' })
    meta.createEl('div', {
      cls: 'mazi-home-today-ym',
      text: `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`
    })
    meta.createEl('div', { cls: 'mazi-home-today-week', text: `星期${week}` })

    const projectName =
      this.plugin.data.settings.projectName?.trim() || '示例项目'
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
    ptext.appendText('开始《')
    ptext.createEl('strong', { text: projectName })
    ptext.appendText('》第 ')
    ptext.createEl('strong', {
      cls: 'mazi-home-today-project-days',
      text: String(Math.max(1, dayIndex))
    })
    ptext.appendText(' 天')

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
    statCard('全书总字数', snap.words.toLocaleString(), `${snap.chapters} 章`, 'accent', '📚')
    statCard(
      '今日新增',
      `+${todayDelta.toLocaleString()}`,
      structuralToday ? `${tk} · 含导入/建章` : tk,
      'success',
      '✍️'
    )
    statCard('本周新增', `+${weekTotal.toLocaleString()}`, '周一到今天', 'teal', '📅')
    statCard(
      '连续打卡',
      `${streak} 天`,
      streak > 0 ? '继续保持！' : '今天开始吧',
      'warn',
      '🔥'
    )

    // 口径说明：今日/本周新增来自每日快照的净增长，删稿不自动回冲，可点「重算」修正
    const deltaHint = card.createDiv({ cls: 'mazi-home-delta-hint' })
    deltaHint.setText(
      `新增字数按每日快照的净增长估算，首次启用以当前累计为首日基准；删稿不会回冲历史数字，点「↻ 重算」可刷新今日。${
        structuralToday ? '今天有新建 / 批量导入章节，这部分字数也计入了今日新增（已标注「含导入」）。' : ''
      }`
    )

    // 今日目标进度条（全页只保留这一条）
    const pct = goal > 0 ? Math.min(100, (todayDelta / goal) * 100) : 0
    const goalSection = card.createDiv({ cls: 'mazi-home-goal' })
    const goalHead = goalSection.createDiv({ cls: 'mazi-home-goal-head' })
    goalHead.createEl('span', { text: `今日目标 · ${goal.toLocaleString()} 字` })
    goalHead.createEl('span', {
      cls: 'mazi-home-goal-num',
      text: `${todayDelta.toLocaleString()} / ${goal.toLocaleString()} (${pct.toFixed(0)}%) · ${
        pct >= 100 ? '已达成 🎉' : `还差 ${Math.max(0, goal - todayDelta).toLocaleString()} 字`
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
      text: '🗓️ 按周汇总 · 近 8 周（点击展开）'
    })
    if (weekArr.length === 0) {
      details.createEl('div', {
        cls: 'mazi-home-hint',
        text: '暂无历史数据。从今天开始写，插件会自动记录。'
      })
    } else {
      for (const [wk, sum] of weekArr) {
        const r = details.createDiv({ cls: 'mazi-home-week-row' })
        r.createEl('span', { text: `${wk} 起` })
        r.createEl('span', {
          cls: 'mazi-home-week-sum',
          text: `+${sum.toLocaleString()} 字`
        })
      }
    }

    card.createEl('div', {
      cls: 'mazi-home-hint mazi-home-overview-tip',
      text: '每次章节保存时自动记录当日累计字数，每日新增 = 今日累计 − 昨日累计。'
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
    title.createEl('span', { text: '待补全清单' })
    if (tasks.length) {
      head.createEl('span', {
        cls: 'mazi-home-completion-count',
        text: `${tasks.length} 项待补全`
      })
    }

    const listEl = card.createDiv({ cls: 'mazi-home-completion-list' })
    if (!tasks.length) {
      listEl.createEl('div', {
        cls: 'mazi-home-hint',
        text: '章节信息、角色 / 场景 / 物品 / 事件都已填齐。这块保持空着，就是最好的状态。'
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
      btn.title = `${task.title}（${task.detail}）— 点击去补全`
      btn.addEventListener('click', () => void this.openCompletionTask(task))

      const cancel = row.createEl('button', {
        cls: 'mazi-home-completion-dismiss',
        text: '×'
      })
      cancel.title = '不再提醒这一项（补齐后即使忽略也不影响使用）'
      cancel.addEventListener('click', () => void this.dismissCompletionTask(task.id))
    }

    card.createEl('div', {
      cls: 'mazi-home-hint mazi-home-completion-tip',
      text: '补全后本清单自动更新；「×」只隐藏提醒，不改变任何章节或设定内容。'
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
            new Notice('找不到这一章，可能已删除或改名')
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
          if (!c) { new Notice(`找不到角色「${action.characterName}」`); return }
          new CharacterModal(this.app, this.plugin, c, refresh).open()
          return
        }
        case 'edit-scene': {
          const s = (await this.plugin.sceneStore.scan()).find((x) => x.name === action.sceneName)
          if (!s) { new Notice(`找不到场景「${action.sceneName}」`); return }
          new SceneModal(this.app, this.plugin, s, refresh).open()
          return
        }
        case 'edit-item': {
          const i = (await this.plugin.itemStore.scan()).find((x) => x.name === action.itemName)
          if (!i) { new Notice(`找不到物品「${action.itemName}」`); return }
          new ItemModal(this.app, this.plugin, i, refresh).open()
          return
        }
        case 'edit-event': {
          const e = (await this.plugin.eventStore.scan()).find((x) => x.name === action.eventName)
          if (!e) { new Notice(`找不到事件「${action.eventName}」`); return }
          new EventModal(this.app, this.plugin, e, refresh).open()
          return
        }
      }
    } catch (err) {
      new Notice(`打开面板失败：${(err as Error).message}`)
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
    const t = title.createDiv({ cls: 'mazi-home-section-title' })
    t.createEl('span', { cls: 'mazi-home-section-icon', text: '✅' })
    t.createEl('span', { text: '今日待办' })
    const clear = title.createEl('button', {
      cls: 'mazi-home-todo-clear',
      text: '清除已完成'
    })
    clear.addEventListener('click', () => {
      void this.plugin.todoStore!.clearDone().then(() => void this.renderBody())
    })

    const inputRow = card.createDiv({ cls: 'mazi-home-todo-input-row' })
    const input = inputRow.createEl('input', {
      cls: 'mazi-home-todo-input',
      type: 'text',
      placeholder: '添加一件今天要做的事，回车即可'
    })
    const addBtn = inputRow.createEl('button', {
      cls: 'mazi-home-todo-add',
      text: '添加'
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
        text: '还没有待办。写下一件今天想完成的事——比如「写完第 3 章」或「回收玉蝉伏笔」。'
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
      del.title = '删除'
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
        text: `今日完成 ${done}/${total}`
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
    head.createEl('span', { text: '全书规划' })

    const grid = section.createDiv({ cls: 'mazi-home-plan-grid' })
    const metric = (label: string, value: string, sub = ''): void => {
      const cell = grid.createDiv({ cls: 'mazi-home-plan-metric' })
      cell.createEl('div', { cls: 'mazi-home-plan-label', text: label })
      cell.createEl('div', { cls: 'mazi-home-plan-value', text: value })
      if (sub) cell.createEl('div', { cls: 'mazi-home-plan-sub', text: sub })
    }
    metric('已完成', `${snap.words.toLocaleString()} 字`, goal > 0 ? `目标 ${goal.toLocaleString()} 字` : '未设总目标')
    metric('章节进度', planned > 0 ? `${snap.chapters} / ${planned}` : `${snap.chapters} 章`, planned > 0 ? '已写 / 计划' : '未设计划')
    metric('平均每章', `${snap.avg.toLocaleString()} 字`, `最长 ${snap.max.toLocaleString()} · 最短 ${snap.min.toLocaleString()}`)
    // 只把「已动笔但没写够」的章节算作未达标；字数仍为 0 的章节视为「未开始」，
    // 避免新书开局 8/8 全红，给新用户过大负反馈。
    const allChapterWords = Array.from(snap.perFile.values())
    const startedWords = allChapterWords.filter((w) => w > 0)
    const belowCount = chapterGoal > 0 ? startedWords.filter((w) => w < chapterGoal).length : 0
    const notStartedCount = allChapterWords.length - startedWords.length
    metric(
      '未达标章节',
      chapterGoal > 0 ? `${belowCount} 章` : '—',
      chapterGoal > 0
        ? `单章目标 ${chapterGoal.toLocaleString()} 字${notStartedCount > 0 ? ` · ${notStartedCount} 章未开始` : ''}`
        : '设置总目标后显示'
    )

    if (goal > 0) {
      const goalRow = section.createDiv({ cls: 'mazi-home-goal' })
      const gh = goalRow.createDiv({ cls: 'mazi-home-goal-head' })
      gh.createEl('span', { text: `全书目标 · ${goal.toLocaleString()} 字` })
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
          hint('全书字数已达目标，可以准备收尾啦。')
        } else if (activeDays < 3 || dailyAvg < 50) {
          hint('近期写作样本不足（有效写作日少于 3 天或日均不足 50 字），暂无法可靠预测完稿日；连续写几天后再来看看。')
        } else {
          const daysLeft = remain / dailyAvg
          if (daysLeft > 365 * 5) {
            hint(
              `按近 30 天日均 ${Math.round(dailyAvg).toLocaleString()} 字估算，剩余 ${remain.toLocaleString()} 字约需 ${Math.round(
                daysLeft / 365
              )} 年；先把日均提上来，进度才看得见。`
            )
          } else {
            const eta = new Date(Date.now() + daysLeft * 86400000)
            const d = `${eta.getFullYear()}-${String(eta.getMonth() + 1).padStart(2, '0')}-${String(eta.getDate()).padStart(2, '0')}`
            hint(
              `按近 30 天日均 ${Math.round(dailyAvg).toLocaleString()} 字估算，预计 ${d} 完稿。`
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
      text: `章节字数分布 · ${snap.chapters} 章（点击展开逐章）`
    })
    if (snap.chapters === 0) {
      details.createEl('div', {
        cls: 'mazi-home-hint',
        text: '还没有章节。在章节树里新建一卷、一章后，这里会自动列出每章字数。'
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
        text: `${words.toLocaleString()} 字`
      })
    }
  }

  /** 设置每日目标字数（从原面板迁入） */
  private editGoal(): void {
    const current = this.plugin.data.settings.dailyGoal || 1000
    new TextPromptModal(this.app, {
      title: '设置每日目标字数',
      label: '每日目标',
      inputType: 'number',
      defaultValue: String(current),
      placeholder: '1000',
      submitText: '保存',
      validate: (v) => {
        const n = Number(v)
        if (!v || !Number.isFinite(n) || n <= 0) return '请输入正整数'
        return null
      },
      onSubmit: (v) => {
        this.plugin.data.settings.dailyGoal = Number(v)
        void this.plugin.savePluginData().then(() => {
          new Notice(`每日目标已设为 ${Number(v).toLocaleString()} 字`)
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
      text: '打开一篇正文，就能开始了'
    })
    e.createEl('div', {
      cls: 'mazi-home-empty-sub',
      text: '写作首页会自动显示当前章节的进度、人物和伏笔。'
    })
    e.createEl('div', {
      cls: 'mazi-home-hint',
      text: '需要初始化项目或清空试用数据，请到「设置 → 第三方插件 → 码字助手 → 项目与初始化」操作。'
    })
    const btnRow = e.createDiv({ cls: 'mazi-home-empty-actions' })
    const treeBtn = btnRow.createEl('button', { text: '打开章节树' })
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
    new Notice(`找不到「${name}」的笔记`)
  }

  async onClose(): Promise<void> {
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
  }
}
