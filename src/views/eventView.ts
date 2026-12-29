import { ItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import type { EventEntry } from '../eventStore'
import { EventModal } from '../ui/eventModal'
import { buildReverseIndex, chaptersForCharacter, type ReverseIndex } from '../utils/reverseIndex'
import { renderChapterLinks } from '../utils/chapterLinks'
import { renderEmptyGuide } from '../utils/emptyGuide'

export const VIEW_TYPE_EVENT = 'mazi-event-view'

const STATUS_COLORS: Record<string, string> = {
  已发生: '#5AD8A6',
  进行中: '#F6BD16',
  未开始: '#E8684A'
}
/** 状态值落库固定中文，仅显示层随界面语言切换 */
const STATUS_LABEL_KEYS: Record<string, string> = {
  已发生: 'ui.event.status.happened',
  进行中: 'ui.event.status.ongoing',
  未开始: 'ui.event.status.notStarted'
}
const statusLabel = (s: string): string => t(STATUS_LABEL_KEYS[s] ?? s)

export class EventView extends ItemView {
  plugin: MaziPlugin
  entries: EventEntry[] = []
  private searchInput!: HTMLInputElement
  private statusFilter!: HTMLSelectElement
  private modeSwitch!: HTMLDivElement
  private listContainer!: HTMLElement
  private timelineContainer!: HTMLElement
  private isTimelineMode = true  // 默认时序视图
  private reverseIndex: ReverseIndex = { byCharacter: new Map(), byScene: new Map(), byItem: new Map() }

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() { return VIEW_TYPE_EVENT }
  getDisplayText() { return t('v.label.event') }
  getIcon() { return 'sparkle' }

  async onOpen() {
    await this.scan()
    this.render()
  }

  private timer: number | null = null
  async scan() {
    const store = this.plugin.eventStore!
    this.entries = await store.scan()
    const metas = await this.plugin.chapterMetaStore.scan()
    this.reverseIndex = buildReverseIndex(metas)
  }
  debouncedScan() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = window.setTimeout(async () => { await this.scan(); this.renderAll() }, 400)
  }

  render(): void {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-min-height': '0' })
    container.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-min-height')

    const toolbar = container.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-align-items': 'center', '--mazi-flex-wrap': 'wrap' })
    toolbar.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-align-items', 'mazi-v-flex-wrap')

    const title = toolbar.createEl('strong', { text: t('v.event.title') })
    title.setCssProps({ '--mazi-font-size': '16px', '--mazi-margin-right': 'auto' })
    title.addClass('mazi-v-font-size', 'mazi-v-margin-right')

    const addBtn = toolbar.createEl('button', { text: t('v.event.new') })
    addBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    addBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    addBtn.addEventListener('click', () => new EventModal(this.app, this.plugin, null, () => this.debouncedScan()).open())

    // 模式切换
    this.modeSwitch = toolbar.createDiv()
    this.modeSwitch.setCssProps({ '--mazi-display': 'flex', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-overflow': 'hidden' })
    this.modeSwitch.addClass('mazi-v-display', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-overflow')
    const makeMode = (text: string, active: boolean, cb: () => void) => {
      const b = this.modeSwitch.createEl('button', { text })
      b.style.cssText = `padding:4px 10px;font-size:12px;border:none;background:${active ? 'var(--interactive-accent)' : 'var(--background-secondary)'};color:${active ? 'var(--text-on-accent)' : 'var(--text-normal)'};cursor:pointer;`
      b.addEventListener('click', cb)
      return b
    }
    makeMode(t('v.event.timeline'), this.isTimelineMode, () => { this.isTimelineMode = true; this.renderAll() })
    makeMode(t('v.event.list'), !this.isTimelineMode, () => { this.isTimelineMode = false; this.renderAll() })

    // 搜索 + 状态筛选
    const filterRow = container.createDiv()
    filterRow.setCssProps({ '--mazi-padding': '8px 12px', '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-align-items': 'center', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    filterRow.addClass('mazi-v-padding', 'mazi-v-display', 'mazi-v-gap', 'mazi-v-align-items', 'mazi-v-border-bottom')

    this.searchInput = filterRow.createEl('input', { type: 'search', placeholder: t('v.event.search') })
    this.searchInput.setCssProps({ '--mazi-flex': '1', '--mazi-padding': '6px 10px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '14px' })
    this.searchInput.addClass('mazi-v-flex', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size')
    this.searchInput.addEventListener('input', () => this.renderEntries())

    this.statusFilter = filterRow.createEl('select')
    this.statusFilter.setCssProps({ '--mazi-padding': '6px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '13px' })
    this.statusFilter.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size')
    this.statusFilter.createEl('option', { value: '', text: t('v.common.allCount', { n: this.entries.length }) })
    const counts = { '已发生': 0, '进行中': 0, '未开始': 0 }
    for (const e of this.entries) counts[e.status]++
    for (const [s, c] of Object.entries(counts)) {
      this.statusFilter.createEl('option', { value: s, text: `${statusLabel(s)} (${c})` })
    }
    this.statusFilter.addEventListener('change', () => this.renderEntries())

    // 容器：时序或列表
    this.timelineContainer = container.createDiv()
    this.timelineContainer.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto' })
    this.timelineContainer.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow')
    this.listContainer = this.timelineContainer  // 同一容器，两种模式切换内容

    // vault 监听
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.eventStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('create', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.eventStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('delete', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.eventStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('rename', () => this.debouncedScan()))

    this.renderAll()
  }

  renderAll(): void {
    // 更新模式按钮样式
    this.modeSwitch.querySelectorAll('button').forEach((b, i) => {
      const active = (this.isTimelineMode && i === 0) || (!this.isTimelineMode && i === 1)
      b.style.background = active ? 'var(--interactive-accent)' : 'var(--background-secondary)'
      b.style.color = active ? 'var(--text-on-accent)' : 'var(--text-normal)'
    })
    this.renderEntries()
  }

  private filter(): EventEntry[] {
    const q = this.searchInput?.value.trim().toLowerCase() || ''
    const s = this.statusFilter?.value || ''
    return this.entries.filter((e) => {
      if (s && e.status !== s) return false
      if (q) {
        const hay = `${e.name} ${e.date} ${e.location} ${e.involved.join(' ')} ${e.summary}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }

  renderEntries(): void {
    const list = this.filter()
    this.listContainer.empty()

    if (list.length === 0) {
      if (this.entries.length === 0) {
        renderEmptyGuide(this.listContainer, {
          icon: '✨',
          title: t('v.event.empty'),
          desc: t('v.event.emptyDesc'),
          firstStep: t('v.event.emptyTip'),
          action: {
            label: t('v.event.new'),
            onClick: () => new EventModal(this.app, this.plugin, null, () => this.debouncedScan()).open()
          }
        })
      } else {
        this.listContainer.createEl('div', {
          cls: 'mazi-empty-filter',
          text: t('v.event.noMatch')
        })
      }
      return
    }

    if (this.isTimelineMode) {
      this.renderTimeline(list)
    } else {
      this.renderList(list)
    }
  }

  /** 时序模式：垂直时间轴 */
  renderTimeline(list: EventEntry[]): void {
    // 按 date 分组
    const groups = new Map<string, EventEntry[]>()
    for (const e of list) {
      const d = e.date || t('v.event.noTime')
      const arr = groups.get(d) || []
      arr.push(e)
      groups.set(d, arr)
    }
    // 每组内按 order 排序
    for (const arr of groups.values()) arr.sort((a, b) => a.order - b.order)

    const wrapper = this.listContainer.createDiv()
    wrapper.setCssProps({ '--mazi-padding': '16px 24px', '--mazi-position': 'relative' })
    wrapper.addClass('mazi-v-padding', 'mazi-v-position')

    // 中轴线
    const line = wrapper.createDiv()
    line.setCssProps({ '--mazi-position': 'absolute', '--mazi-left': '28px', '--mazi-top': '0', '--mazi-bottom': '0', '--mazi-width': '2px', '--mazi-background': 'var(--background-modifier-border-hover)' })
    line.addClass('mazi-v-position', 'mazi-v-left', 'mazi-v-top', 'mazi-v-bottom', 'mazi-v-width', 'mazi-v-background')

    for (const [date, entries] of groups) {
      const g = wrapper.createDiv()
      g.setCssProps({ '--mazi-margin-bottom': '24px' })
      g.addClass('mazi-v-margin-bottom')

      const dateLabel = g.createDiv()
      dateLabel.setCssProps({ '--mazi-position': 'relative', '--mazi-margin-bottom': '8px', '--mazi-padding-left': '48px' })
      dateLabel.addClass('mazi-v-position', 'mazi-v-margin-bottom', 'mazi-v-padding-left')
      const dot = dateLabel.createDiv()
      dot.setCssProps({ '--mazi-position': 'absolute', '--mazi-left': '21px', '--mazi-top': '2px', '--mazi-width': '16px', '--mazi-height': '16px', '--mazi-border-radius': '50%', '--mazi-background': 'var(--interactive-accent)', '--mazi-border': '3px solid var(--background-primary)', '--mazi-box-shadow': '0 0 0 2px var(--interactive-accent)' })
      dot.addClass('mazi-v-position', 'mazi-v-left', 'mazi-v-top', 'mazi-v-width', 'mazi-v-height', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-border', 'mazi-v-box-shadow')
      const dateText = dateLabel.createEl('strong', { text: date })
      dateText.setCssProps({ '--mazi-font-size': '14px', '--mazi-color': 'var(--text-normal)' })
      dateText.addClass('mazi-v-font-size', 'mazi-v-color')

      for (const e of entries) {
        this.renderTimelineCard(g, e)
      }
    }
  }

  private renderTimelineCard(parent: HTMLElement, entry: EventEntry): void {
    const card = parent.createDiv()
    card.setCssProps({ '--mazi-margin-left': '48px', '--mazi-margin-bottom': '10px', '--mazi-padding': '10px 14px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-cursor': 'pointer', '--mazi-transition': 'border-color 120ms' })
    card.addClass('mazi-v-margin-left', 'mazi-v-margin-bottom', 'mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-transition')
    card.addEventListener('mouseenter', () => ((card.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' }), card.addClass('mazi-v-border-color'))))
    card.addEventListener('mouseleave', () => ((card.setCssProps({ '--mazi-border-color': 'var(--background-modifier-border)' }), card.addClass('mazi-v-border-color'))))
    card.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).dataset.action) return
      this.app.workspace.openLinkText(entry.file.path, '', false)
    })
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      this.showContext(entry, ev)
    })

    const head = card.createDiv()
    head.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px' })
    head.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap')
    const color = STATUS_COLORS[entry.status] || '#999'
    const statusDot = head.createDiv()
    statusDot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${color};`
    const name = head.createEl('strong', { text: entry.name })
    name.setCssProps({ '--mazi-font-size': '14px' })
    name.addClass('mazi-v-font-size')
    const statusTag = head.createEl('span', { text: statusLabel(entry.status) })
    statusTag.style.cssText = `font-size:11px;color:${color};padding:0 5px;background:${color}22;border-radius:3px;`
    const spacer = head.createDiv()
    spacer.setCssProps({ '--mazi-flex': '1' })
    spacer.addClass('mazi-v-flex')

    // 操作按钮
    const editBtn = spacer.createEl('button', { text: '✎' })
    editBtn.dataset.action = 'edit'
    editBtn.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px', '--mazi-padding': '0 4px' })
    editBtn.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-padding')
    editBtn.addEventListener('click', (ev) => { ev.stopPropagation(); this.openModal(entry) })
    const delBtn = spacer.createEl('button', { text: '🗑' })
    delBtn.dataset.action = 'delete'
    delBtn.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px', '--mazi-padding': '0 4px', '--mazi-margin-left': '4px' })
    delBtn.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-padding', 'mazi-v-margin-left')
    delBtn.addEventListener('click', (ev) => { ev.stopPropagation(); this.confirmDelete(entry) })

    if (entry.location) {
      const loc = card.createEl('div', { text: `📍 ${entry.location}` })
      loc.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px' })
      loc.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    }
    if (entry.summary) {
      const summ = card.createEl('div', { text: entry.summary })
      summ.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '4px' })
      summ.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    }
    if (entry.involved.length > 0) {
      const inv = card.createDiv()
      inv.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '4px', '--mazi-margin-top': '4px', '--mazi-flex-wrap': 'wrap' })
      inv.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-margin-top', 'mazi-v-flex-wrap')
      for (const c of entry.involved) {
        inv.createEl('span', { cls: 'mazi-v-font-size mazi-v-color mazi-v-background mazi-v-padding mazi-v-border-radius', text: `👤 ${c}` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-on-accent)', '--mazi-background': 'var(--interactive-accent)', '--mazi-padding': '0 4px', '--mazi-border-radius': '3px' })
      }

      // 反查：涉及人物出场过的章节
      const allChapters = new Set<string>()
      for (const person of entry.involved) {
        for (const ch of chaptersForCharacter(this.reverseIndex, person)) {
          allChapters.add(ch.file.path)
        }
      }
      if (allChapters.size > 0) {
        const chs = Array.from(allChapters).slice(0, 3)
        const section = card.createDiv()
        section.setCssProps({ '--mazi-margin-top': '5px', '--mazi-border-top': '1px dashed var(--background-modifier-border)', '--mazi-padding-top': '4px' })
        section.addClass('mazi-v-margin-top', 'mazi-v-border-top', 'mazi-v-padding-top')
        section.createEl('div', { cls: 'mazi-v-font-size mazi-v-color mazi-v-margin-bottom', text: t('v.event.relatedChapters', { n: allChapters.size }) }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-bottom': '2px' })
        for (const p of chs) {
          const name = p.split('/').pop()?.replace(/\.md$/, '') || p
          const vol = p.split('/').slice(-2)[0] || ''
          const link = section.createEl('a', { text: `${vol} / ${name}`, attr: { href: '#' } })
          link.setCssProps({ '--mazi-display': 'block', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-accent)', '--mazi-text-decoration': 'none', '--mazi-cursor': 'pointer' })
          link.addClass('mazi-v-display', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-text-decoration', 'mazi-v-cursor')
          link.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); this.app.workspace.openLinkText(p, '', false) })
        }
        if (allChapters.size > 3) {
          section.createEl('div', { cls: 'mazi-v-font-size mazi-v-color mazi-v-margin-top', text: t('v.event.moreChapters', { n: allChapters.size - 3 }) }).setCssProps({ '--mazi-font-size': '10px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '2px' })
        }
      }
    }
  }

  /** 列表模式：扁平卡片 */
  renderList(list: EventEntry[]): void {
    const grid = this.listContainer.createDiv()
    grid.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'repeat(auto-fill,minmax(280px,1fr))', '--mazi-gap': '10px', '--mazi-padding': '12px' })
    grid.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap', 'mazi-v-padding')
    for (const e of list.sort((a, b) => (a.date + a.order).localeCompare(b.date + b.order))) {
      this.renderListCard(grid, e)
    }
  }

  private renderListCard(parent: HTMLElement, entry: EventEntry): void {
    const card = parent.createDiv()
    card.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-cursor': 'pointer', '--mazi-position': 'relative' })
    card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-position')
    card.addEventListener('click', (ev) => { if (!(ev.target as HTMLElement).dataset.action) this.app.workspace.openLinkText(entry.file.path, '', false) })
    card.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.showContext(entry, ev) })

    const color = STATUS_COLORS[entry.status] || '#999'
    const dateBar = card.createDiv()
    dateBar.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-margin-bottom': '4px' })
    dateBar.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom')
    dateBar.createDiv().style.cssText = `width:8px;height:8px;border-radius:50%;background:${color};`
    dateBar.createEl('span', { cls: 'mazi-v-font-size mazi-v-color', text: entry.date || t('v.common.unmarked') }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-faint)' })
    dateBar.createEl('span', { text: statusLabel(entry.status) }).style.cssText = `font-size:11px;color:${color};margin-left:auto;`

    card.createEl('strong', { cls: 'mazi-v-font-size', text: entry.name }).setCssProps({ '--mazi-font-size': '14px' })
    if (entry.summary) {
      const s = card.createEl('div', { text: entry.summary })
      s.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '3px', '--mazi-display': '-webkit-box', '--mazi--webkit-line-clamp': '2', '--mazi--webkit-box-orient': 'vertical', '--mazi-overflow': 'hidden' })
      s.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-display', 'mazi-v--webkit-line-clamp', 'mazi-v--webkit-box-orient', 'mazi-v-overflow')
    }
    if (entry.location) {
      card.createEl('div', { cls: 'mazi-v-font-size mazi-v-color mazi-v-margin-top', text: `📍 ${entry.location}` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '2px' })
    }

    // 反查：涉及人物出场过的章节
    if (entry.involved.length > 0) {
      const allChapters = new Set<string>()
      for (const person of entry.involved) {
        for (const ch of chaptersForCharacter(this.reverseIndex, person)) {
          allChapters.add(ch.file.path)
        }
      }
      if (allChapters.size > 0) {
        const section = card.createDiv()
        section.setCssProps({ '--mazi-margin-top': '5px', '--mazi-border-top': '1px dashed var(--background-modifier-border)', '--mazi-padding-top': '4px' })
        section.addClass('mazi-v-margin-top', 'mazi-v-border-top', 'mazi-v-padding-top')
        section.createEl('div', { cls: 'mazi-v-font-size mazi-v-color mazi-v-margin-bottom', text: t('v.event.relatedChapters', { n: allChapters.size }) }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-bottom': '2px' })
        const chs = Array.from(allChapters).slice(0, 3)
        for (const p of chs) {
          const name = p.split('/').pop()?.replace(/\.md$/, '') || p
          const vol = p.split('/').slice(-2)[0] || ''
          const link = section.createEl('a', { text: `${vol} / ${name}`, attr: { href: '#' } })
          link.setCssProps({ '--mazi-display': 'block', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-accent)', '--mazi-text-decoration': 'none', '--mazi-cursor': 'pointer' })
          link.addClass('mazi-v-display', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-text-decoration', 'mazi-v-cursor')
          link.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); this.app.workspace.openLinkText(p, '', false) })
        }
      }
    }

    // 悬停操作
    const actions = card.createDiv()
    actions.setCssProps({ '--mazi-position': 'absolute', '--mazi-top': '6px', '--mazi-right': '6px', '--mazi-display': 'none', '--mazi-gap': '4px' })
    actions.addClass('mazi-v-position', 'mazi-v-top', 'mazi-v-right', 'mazi-v-display', 'mazi-v-gap')
    const addAct = (txt: string, cb: () => void) => {
      const b = actions.createEl('button', { text: txt })
      b.dataset.action = 'act'
      b.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px' })
      b.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size')
      b.addEventListener('click', (ev) => { ev.stopPropagation(); cb() })
    }
    addAct('✎', () => this.openModal(entry))
    addAct('🗑', () => this.confirmDelete(entry))
    card.addEventListener('mouseenter', () => { actions.setCssProps({ '--mazi-display': 'flex' })
    actions.addClass('mazi-v-display') })
    card.addEventListener('mouseleave', () => { actions.setCssProps({ '--mazi-display': 'none' })
    actions.addClass('mazi-v-display') })
  }

  private showContext(entry: EventEntry, ev: MouseEvent): void {
    const m = new Menu()
    m.addItem((mi) => mi.setTitle(t('v.common.openFile')).onClick(() => this.app.workspace.openLinkText(entry.file.path, '', false)))
    m.addItem((mi) => mi.setTitle(t('v.common.edit')).onClick(() => this.openModal(entry)))
    m.addSeparator()
    m.addItem((mi) => mi.setTitle(t('v.event.markHappened')).onClick(() => this.updateStatus(entry, '已发生')))
    m.addItem((mi) => mi.setTitle(t('v.event.markOngoing')).onClick(() => this.updateStatus(entry, '进行中')))
    m.addItem((mi) => mi.setTitle(t('v.event.markNotStarted')).onClick(() => this.updateStatus(entry, '未开始')))
    m.addSeparator()
    m.addItem((mi) => mi.setTitle(t('common.delete')).onClick(() => this.confirmDelete(entry)))
    m.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private async updateStatus(entry: EventEntry, status: EventEntry['status']): Promise<void> {
    try {
      // 直接改 frontmatter 里的 status
      const raw = await this.app.vault.read(entry.file)
      const newRaw = raw.replace(/^status:\s*"?[^"]*"?$/m, `status: ${status}`)
      if (newRaw !== raw) await this.app.vault.modify(entry.file, newRaw)
      new Notice(t('v.event.statusUpdated'))
      this.debouncedScan()
    } catch (err) { new Notice(t('v.common.failedWithMsg', { msg: (err as Error).message })) }
  }

  private confirmDelete(entry: EventEntry): void {
    if (!confirm(t('v.event.confirmDelete', { name: entry.name }))) return
    void this.plugin.eventStore!.delete(entry).then(() => {
      new Notice(t('ui.snap.deleted'))
      this.debouncedScan()
    })
  }

  openModal(entry: EventEntry | null) {
    new EventModal(this.app, this.plugin, entry, () => this.debouncedScan()).open()
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }
}
