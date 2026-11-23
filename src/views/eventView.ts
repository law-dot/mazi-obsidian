import { ItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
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
  getDisplayText() { return '事件' }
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
    container.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;'

    const toolbar = container.createDiv()
    toolbar.style.cssText = 'display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);align-items:center;flex-wrap:wrap;'

    const title = toolbar.createEl('strong', { text: '✨ 事件' })
    title.style.cssText = 'font-size:16px;margin-right:auto;'

    const addBtn = toolbar.createEl('button', { text: '＋ 新建事件' })
    addBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    addBtn.addEventListener('click', () => new EventModal(this.app, this.plugin, null, () => this.debouncedScan()).open())

    // 模式切换
    this.modeSwitch = toolbar.createDiv()
    this.modeSwitch.style.cssText = 'display:flex;border:1px solid var(--background-modifier-border);border-radius:6px;overflow:hidden;'
    const makeMode = (text: string, active: boolean, cb: () => void) => {
      const b = this.modeSwitch.createEl('button', { text })
      b.style.cssText = `padding:4px 10px;font-size:12px;border:none;background:${active ? 'var(--interactive-accent)' : 'var(--background-secondary)'};color:${active ? 'var(--text-on-accent)' : 'var(--text-normal)'};cursor:pointer;`
      b.addEventListener('click', cb)
      return b
    }
    makeMode('📅 时序', this.isTimelineMode, () => { this.isTimelineMode = true; this.renderAll() })
    makeMode('📋 列表', !this.isTimelineMode, () => { this.isTimelineMode = false; this.renderAll() })

    // 搜索 + 状态筛选
    const filterRow = container.createDiv()
    filterRow.style.cssText = 'padding:8px 12px;display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--background-modifier-border);'

    this.searchInput = filterRow.createEl('input', { type: 'search', placeholder: '🔍 搜索事件名/地点/人物' })
    this.searchInput.style.cssText = 'flex:1;padding:6px 10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:14px;'
    this.searchInput.addEventListener('input', () => this.renderEntries())

    this.statusFilter = filterRow.createEl('select')
    this.statusFilter.style.cssText = 'padding:6px 8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;'
    this.statusFilter.createEl('option', { value: '', text: `全部 (${this.entries.length})` })
    const counts = { '已发生': 0, '进行中': 0, '未开始': 0 }
    for (const e of this.entries) counts[e.status]++
    for (const [s, c] of Object.entries(counts)) {
      this.statusFilter.createEl('option', { value: s, text: `${s} (${c})` })
    }
    this.statusFilter.addEventListener('change', () => this.renderEntries())

    // 容器：时序或列表
    this.timelineContainer = container.createDiv()
    this.timelineContainer.style.cssText = 'flex:1;min-height:0;overflow:auto;'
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
          title: '还没有事件',
          desc: '这一页用来记录故事里发生的事——一场阴谋、一次相遇、一场大战，以及它们的时间、地点和涉及的人。',
          firstStep: '把大纲里最先发生的那件事记下来。',
          action: {
            label: '＋ 新建事件',
            onClick: () => new EventModal(this.app, this.plugin, null, () => this.debouncedScan()).open()
          }
        })
      } else {
        this.listContainer.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有匹配的事件，试试换个筛选条件'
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
      const d = e.date || '未标注时间'
      const arr = groups.get(d) || []
      arr.push(e)
      groups.set(d, arr)
    }
    // 每组内按 order 排序
    for (const arr of groups.values()) arr.sort((a, b) => a.order - b.order)

    const wrapper = this.listContainer.createDiv()
    wrapper.style.cssText = 'padding:16px 24px;position:relative;'

    // 中轴线
    const line = wrapper.createDiv()
    line.style.cssText = 'position:absolute;left:28px;top:0;bottom:0;width:2px;background:var(--background-modifier-border-hover);'

    for (const [date, entries] of groups) {
      const g = wrapper.createDiv()
      g.style.cssText = 'margin-bottom:24px;'

      const dateLabel = g.createDiv()
      dateLabel.style.cssText = 'position:relative;margin-bottom:8px;padding-left:48px;'
      const dot = dateLabel.createDiv()
      dot.style.cssText = 'position:absolute;left:21px;top:2px;width:16px;height:16px;border-radius:50%;background:var(--interactive-accent);border:3px solid var(--background-primary);box-shadow:0 0 0 2px var(--interactive-accent);'
      const dateText = dateLabel.createEl('strong', { text: date })
      dateText.style.cssText = 'font-size:14px;color:var(--text-normal);'

      for (const e of entries) {
        this.renderTimelineCard(g, e)
      }
    }
  }

  private renderTimelineCard(parent: HTMLElement, entry: EventEntry): void {
    const card = parent.createDiv()
    card.style.cssText = 'margin-left:48px;margin-bottom:10px;padding:10px 14px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);cursor:pointer;transition:border-color 120ms;'
    card.addEventListener('mouseenter', () => (card.style.borderColor = 'var(--interactive-accent)'))
    card.addEventListener('mouseleave', () => (card.style.borderColor = 'var(--background-modifier-border)'))
    card.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).dataset.action) return
      this.app.workspace.openLinkText(entry.file.path, '', false)
    })
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      this.showContext(entry, ev)
    })

    const head = card.createDiv()
    head.style.cssText = 'display:flex;align-items:center;gap:8px;'
    const color = STATUS_COLORS[entry.status] || '#999'
    const statusDot = head.createDiv()
    statusDot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${color};`
    const name = head.createEl('strong', { text: entry.name })
    name.style.cssText = 'font-size:14px;'
    const statusTag = head.createEl('span', { text: entry.status })
    statusTag.style.cssText = `font-size:11px;color:${color};padding:0 5px;background:${color}22;border-radius:3px;`
    const spacer = head.createDiv()
    spacer.style.cssText = 'flex:1;'

    // 操作按钮
    const editBtn = spacer.createEl('button', { text: '✎' })
    editBtn.dataset.action = 'edit'
    editBtn.style.cssText = 'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;padding:0 4px;'
    editBtn.addEventListener('click', (ev) => { ev.stopPropagation(); this.openModal(entry) })
    const delBtn = spacer.createEl('button', { text: '🗑' })
    delBtn.dataset.action = 'delete'
    delBtn.style.cssText = 'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;padding:0 4px;margin-left:4px;'
    delBtn.addEventListener('click', (ev) => { ev.stopPropagation(); this.confirmDelete(entry) })

    if (entry.location) {
      const loc = card.createEl('div', { text: `📍 ${entry.location}` })
      loc.style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:2px;'
    }
    if (entry.summary) {
      const summ = card.createEl('div', { text: entry.summary })
      summ.style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:4px;'
    }
    if (entry.involved.length > 0) {
      const inv = card.createDiv()
      inv.style.cssText = 'display:flex;gap:4px;margin-top:4px;flex-wrap:wrap;'
      for (const c of entry.involved) {
        inv.createEl('span', { text: `👤 ${c}` }).style.cssText = 'font-size:11px;color:var(--text-on-accent);background:var(--interactive-accent);padding:0 4px;border-radius:3px;'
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
        section.style.cssText = 'margin-top:5px;border-top:1px dashed var(--background-modifier-border);padding-top:4px;'
        section.createEl('div', { text: `📜 相关章节（${allChapters.size}）` }).style.cssText = 'font-size:11px;color:var(--text-faint);margin-bottom:2px;'
        for (const p of chs) {
          const name = p.split('/').pop()?.replace(/\.md$/, '') || p
          const vol = p.split('/').slice(-2)[0] || ''
          const link = section.createEl('a', { text: `${vol} / ${name}`, attr: { href: '#' } })
          link.style.cssText = 'display:block;font-size:11px;color:var(--text-accent);text-decoration:none;cursor:pointer;'
          link.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); this.app.workspace.openLinkText(p, '', false) })
        }
        if (allChapters.size > 3) {
          section.createEl('div', { text: `… 还有 ${allChapters.size - 3} 章` }).style.cssText = 'font-size:10px;color:var(--text-faint);margin-top:2px;'
        }
      }
    }
  }

  /** 列表模式：扁平卡片 */
  renderList(list: EventEntry[]): void {
    const grid = this.listContainer.createDiv()
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;padding:12px;'
    for (const e of list.sort((a, b) => (a.date + a.order).localeCompare(b.date + b.order))) {
      this.renderListCard(grid, e)
    }
  }

  private renderListCard(parent: HTMLElement, entry: EventEntry): void {
    const card = parent.createDiv()
    card.style.cssText = 'padding:10px 12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);cursor:pointer;position:relative;'
    card.addEventListener('click', (ev) => { if (!(ev.target as HTMLElement).dataset.action) this.app.workspace.openLinkText(entry.file.path, '', false) })
    card.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.showContext(entry, ev) })

    const color = STATUS_COLORS[entry.status] || '#999'
    const dateBar = card.createDiv()
    dateBar.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:4px;'
    dateBar.createDiv().style.cssText = `width:8px;height:8px;border-radius:50%;background:${color};`
    dateBar.createEl('span', { text: entry.date || '未标注' }).style.cssText = 'font-size:12px;color:var(--text-faint);'
    dateBar.createEl('span', { text: entry.status }).style.cssText = `font-size:11px;color:${color};margin-left:auto;`

    card.createEl('strong', { text: entry.name }).style.cssText = 'font-size:14px;'
    if (entry.summary) {
      const s = card.createEl('div', { text: entry.summary })
      s.style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;'
    }
    if (entry.location) {
      card.createEl('div', { text: `📍 ${entry.location}` }).style.cssText = 'font-size:11px;color:var(--text-faint);margin-top:2px;'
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
        section.style.cssText = 'margin-top:5px;border-top:1px dashed var(--background-modifier-border);padding-top:4px;'
        section.createEl('div', { text: `📜 相关章节（${allChapters.size}）` }).style.cssText = 'font-size:11px;color:var(--text-faint);margin-bottom:2px;'
        const chs = Array.from(allChapters).slice(0, 3)
        for (const p of chs) {
          const name = p.split('/').pop()?.replace(/\.md$/, '') || p
          const vol = p.split('/').slice(-2)[0] || ''
          const link = section.createEl('a', { text: `${vol} / ${name}`, attr: { href: '#' } })
          link.style.cssText = 'display:block;font-size:11px;color:var(--text-accent);text-decoration:none;cursor:pointer;'
          link.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); this.app.workspace.openLinkText(p, '', false) })
        }
      }
    }

    // 悬停操作
    const actions = card.createDiv()
    actions.style.cssText = 'position:absolute;top:6px;right:6px;display:none;gap:4px;'
    const addAct = (txt: string, cb: () => void) => {
      const b = actions.createEl('button', { text: txt })
      b.dataset.action = 'act'
      b.style.cssText = 'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;'
      b.addEventListener('click', (ev) => { ev.stopPropagation(); cb() })
    }
    addAct('✎', () => this.openModal(entry))
    addAct('🗑', () => this.confirmDelete(entry))
    card.addEventListener('mouseenter', () => { actions.style.display = 'flex' })
    card.addEventListener('mouseleave', () => { actions.style.display = 'none' })
  }

  private showContext(entry: EventEntry, ev: MouseEvent): void {
    const m = new Menu()
    m.addItem((mi) => mi.setTitle('打开文件').onClick(() => this.app.workspace.openLinkText(entry.file.path, '', false)))
    m.addItem((mi) => mi.setTitle('编辑').onClick(() => this.openModal(entry)))
    m.addSeparator()
    m.addItem((mi) => mi.setTitle('标记为已发生').onClick(() => this.updateStatus(entry, '已发生')))
    m.addItem((mi) => mi.setTitle('标记为进行中').onClick(() => this.updateStatus(entry, '进行中')))
    m.addItem((mi) => mi.setTitle('标记为未开始').onClick(() => this.updateStatus(entry, '未开始')))
    m.addSeparator()
    m.addItem((mi) => mi.setTitle('删除').onClick(() => this.confirmDelete(entry)))
    m.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private async updateStatus(entry: EventEntry, status: EventEntry['status']): Promise<void> {
    try {
      // 直接改 frontmatter 里的 status
      const raw = await this.app.vault.read(entry.file)
      const newRaw = raw.replace(/^status:\s*"?[^"]*"?$/m, `status: ${status}`)
      if (newRaw !== raw) await this.app.vault.modify(entry.file, newRaw)
      new Notice('已更新状态')
      this.debouncedScan()
    } catch (err) { new Notice(`失败：${(err as Error).message}`) }
  }

  private confirmDelete(entry: EventEntry): void {
    if (!confirm(`确定删除事件「${entry.name}」吗？`)) return
    void this.plugin.eventStore!.delete(entry).then(() => {
      new Notice('已删除')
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
