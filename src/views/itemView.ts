import { ItemView as ObsidianItemView, Menu, Notice, setIcon, TAbstractFile, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { ItemEntry } from '../sceneItemStore'
import { ItemModal } from '../ui/itemModal'
import { ItemTimelineModal } from '../ui/itemTimelineModal'
import { buildReverseIndex, chaptersForItem, type ReverseIndex } from '../utils/reverseIndex'
import { renderChapterLinks } from '../utils/chapterLinks'
import { renderEmptyGuide } from '../utils/emptyGuide'
import { ensureItemBase } from '../utils/itemBase'
import { currentOwner, currentState, describeEvent, ItemEvent } from '../utils/itemTimeline'

export const VIEW_TYPE_ITEM = 'mazi-item-view'

interface ItemFilters {
  query: string
  category: string
  tag: string
}

const CAT_COLORS: Record<string, string> = {
  武器: '#E8684A',
  防具: '#5D7092',
  功法: '#945FB9',
  丹药: '#5AD8A6',
  信物: '#F6BD16',
  法宝: '#36CFC9',
  灵石: '#F6BD16',
  其他: '#999999'
}

/** v1.17.0：物品面板整套 UI 对齐角色卡——大小两档/列表视图/标签筛选/热度/数据库 */
export class ItemView extends ObsidianItemView {
  plugin: MaziPlugin
  entries: ItemEntry[] = []
  private searchInput!: HTMLInputElement
  private catFilter!: HTMLSelectElement
  private timer: number | null = null
  private reverseIndex: ReverseIndex = { byCharacter: new Map(), byScene: new Map(), byItem: new Map() }

  /** 视图状态（纯 UI，不写盘） */
  private filters: ItemFilters = { query: '', category: '', tag: '' }
  private tagsExpanded = false
  private cardSize: 'small' | 'large' = 'small'
  private viewMode: 'grid' | 'list' = 'grid'
  private listSort: { key: string; asc: boolean } = { key: 'name', asc: true }

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() { return VIEW_TYPE_ITEM }
  getDisplayText() { return '物品' }
  getIcon() { return 'gem' }

  async onOpen() {
    await this.scan()
    this.render()
  }

  async scan() {
    const store = this.plugin.itemStore!
    this.entries = await store.scan()
    const metas = await this.plugin.chapterMetaStore.scan()
    this.reverseIndex = buildReverseIndex(metas)
  }

  debouncedScan() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = window.setTimeout(async () => { await this.scan(); this.render() }, 400)
  }

  render(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-cards-view')

    const tags = this.allTags()
    this.renderToolbar(root, tags)

    const visible = this.applyFilters()
    if (visible.length === 0) {
      if (this.entries.length === 0) {
        renderEmptyGuide(root, {
          icon: '💎',
          title: '还没有物品',
          desc: '这一页用来登记书里的武器、丹药、法宝、信物等物件，以及它们的持有者和能力。',
          firstStep: '建一件与主角相关的物品，比如一件随身兵器。',
          action: {
            label: '＋ 新建物品',
            onClick: () => new ItemModal(this.app, this.plugin, null, () => this.debouncedScan()).open()
          }
        })
      } else {
        root.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有匹配的物品，试试换个筛选条件'
        })
      }
      return
    }

    if (this.viewMode === 'list') {
      this.renderList(root, visible)
    } else {
      const grid = root.createDiv({ cls: `mazi-card-grid is-${this.cardSize}` })
      for (const e of visible) this.renderCard(grid, e)
    }
  }

  /** 工具栏：搜索 + 分类 + 标签（可收放）+ 视图/大小切换 + 数据库 + 新建 */
  private renderToolbar(parent: HTMLElement, tags: string[]): void {
    const bar = parent.createDiv({ cls: 'mazi-toolbar' })

    this.searchInput = bar.createEl('input', {
      cls: 'mazi-search',
      attr: { type: 'search', placeholder: '搜索物品名/持有者/能力/标签…' }
    })
    this.searchInput.value = this.filters.query
    this.searchInput.addEventListener('input', () => {
      this.filters.query = this.searchInput.value
      this.renderCardsOnly()
    })

    // 分类筛选
    this.catFilter = bar.createEl('select', { cls: 'dropdown' })
    this.catFilter.createEl('option', { value: '', text: `全部分类 (${this.entries.length})` })
    const counts: Record<string, number> = {}
    for (const e of this.entries) counts[e.category] = (counts[e.category] || 0) + 1
    for (const c of this.plugin.itemStore?.categories || []) {
      const n = counts[c] || 0
      if (n > 0) this.catFilter.createEl('option', { value: c, text: `${c} (${n})` })
    }
    this.catFilter.value = this.filters.category
    this.catFilter.addEventListener('change', () => {
      this.filters.category = this.catFilter.value
      this.renderCardsOnly()
    })

    // 标签筛选栏（默认收起，选中的 chip 仍显示）
    const tagBar = bar.createDiv({
      cls: `mazi-tag-filter${this.tagsExpanded ? ' is-expanded' : ''}`
    })
    const allChip = tagBar.createEl('button', {
      cls: `mazi-chip${this.filters.tag ? '' : ' is-active'}`,
      text: '全部标签'
    })
    allChip.addEventListener('click', () => { this.filters.tag = ''; this.render() })
    const shownTags = this.tagsExpanded ? tags : tags.filter((t) => t === this.filters.tag)
    for (const tag of shownTags) {
      const chip = tagBar.createEl('button', {
        cls: `mazi-chip${this.filters.tag === tag ? ' is-active' : ''}`,
        text: tag
      })
      chip.addEventListener('click', () => {
        this.filters.tag = this.filters.tag === tag ? '' : tag
        this.render()
      })
    }
    if (tags.length > 0) {
      const toggle = tagBar.createEl('button', {
        cls: 'mazi-chip mazi-tag-toggle',
        text: this.tagsExpanded ? `▴ 收起（${tags.length}）` : `▾ 标签（${tags.length}）`
      })
      toggle.setAttribute('aria-label', this.tagsExpanded ? '收起标签筛选' : '展开标签筛选')
      toggle.addEventListener('click', () => { this.tagsExpanded = !this.tagsExpanded; this.render() })
    }

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })
    actions.createEl('span', { cls: 'mazi-count', text: `${this.entries.length} 个物品` })

    // 视图模式：卡片 / 列表
    const viewSwitch = actions.createDiv({ cls: 'mazi-card-size-switch' })
    for (const [mode, label] of [['grid', '▦ 卡片'], ['list', '☰ 列表']] as const) {
      const btn = viewSwitch.createEl('button', {
        cls: `mazi-chip${this.viewMode === mode ? ' is-active' : ''}`,
        text: label
      })
      btn.setAttribute('aria-label', mode === 'grid' ? '卡片视图' : '列表视图')
      btn.addEventListener('click', () => {
        if (this.viewMode === mode) return
        this.viewMode = mode
        this.render()
      })
    }

    // 卡片大小两档（仅卡片视图）
    if (this.viewMode === 'grid') {
      const sizeSwitch = actions.createDiv({ cls: 'mazi-card-size-switch' })
      for (const [mode, label] of [['small', '▦ 小'], ['large', '▤ 大']] as const) {
        const btn = sizeSwitch.createEl('button', {
          cls: `mazi-chip${this.cardSize === mode ? ' is-active' : ''}`,
          text: label
        })
        btn.setAttribute('aria-label', mode === 'small' ? '小卡片视图' : '大卡片视图')
        btn.addEventListener('click', () => {
          if (this.cardSize === mode) return
          this.cardSize = mode
          this.render()
        })
      }
    }

    // 原生 Bases 数据库入口
    const dbBtn = actions.createEl('button', { cls: 'mazi-chip', text: '🗄 数据库' })
    dbBtn.setAttribute('aria-label', '用 Obsidian Bases 打开物品库')
    dbBtn.setAttribute('title', '生成并用 Obsidian 原生 Bases 打开物品库.base（可在表内排序/筛选/编辑）')
    dbBtn.addEventListener('click', () => void this.openItemBase())

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', '刷新')
    refresh.addEventListener('click', () => { void this.scan().then(() => this.render()) })

    const create = actions.createEl('button', { cls: 'mod-cta', text: '新建物品' })
    create.addEventListener('click', () => new ItemModal(this.app, this.plugin, null, () => this.debouncedScan()).open())
  }

  private async openItemBase(): Promise<void> {
    try {
      const folder = this.plugin.data.settings.itemRoot
      const file = await ensureItemBase(this.app, folder)
      await this.app.workspace.getLeaf('tab').openFile(file)
    } catch (err) {
      new Notice(`打开物品数据库失败：${(err as Error).message}`)
    }
  }

  /** 只重绘结果区，避免搜索时输入框失焦 */
  private renderCardsOnly(): void {
    const visible = this.applyFilters()
    if (this.viewMode === 'list') {
      const old = this.contentEl.querySelector('.mazi-list-view')
      if (!(old instanceof HTMLElement)) { this.render(); return }
      const host = old.parentElement
      old.remove()
      if (host instanceof HTMLElement && visible.length > 0) this.renderList(host, visible)
      return
    }
    const grid = this.contentEl.querySelector('.mazi-card-grid')
    if (!(grid instanceof HTMLElement)) { this.render(); return }
    grid.empty()
    for (const e of visible) this.renderCard(grid, e)
  }

  private allTags(): string[] {
    const set = new Set<string>()
    for (const e of this.entries) for (const t of e.tags || []) set.add(t)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  }

  private applyFilters(): ItemEntry[] {
    const q = this.filters.query.trim().toLowerCase()
    return this.entries.filter((e) => {
      if (this.filters.category && e.category !== this.filters.category) return false
      if (this.filters.tag && !(e.tags || []).includes(this.filters.tag)) return false
      if (!q) return true
      const eventText = (e.events || []).map((ev) => `${ev.from} ${ev.to} ${ev.reason} ${ev.chapter}`).join(' ')
      const hay = `${e.name} ${e.category} ${e.owner} ${e.appearance} ${e.ability} ${e.boundary} ${e.relatedCharacters.join(' ')} ${e.summary} ${(e.tags || []).join(' ')} ${e.aliases.join(' ')} ${eventText}`.toLowerCase()
      return hay.includes(q)
    })
  }

  /** 表格列表视图，列头可排序，行点击打开笔记 */
  private renderList(parent: HTMLElement, entries: ItemEntry[]): void {
    const host = parent.createDiv({ cls: 'mazi-list-view' })
    const table = host.createEl('table', { cls: 'mazi-char-table' })
    const columns: { key: string; label: string }[] = [
      { key: 'name', label: '物品名' },
      { key: 'category', label: '分类' },
      { key: 'heat', label: '热度' },
      { key: 'owner', label: '持有者' },
      { key: 'currentOwner', label: '当前持有者' },
      { key: 'currentState', label: '当前状态' },
      { key: 'ability', label: '能力效果' },
      { key: 'boundary', label: '能力边界/代价' },
      { key: 'appearance', label: '外观' },
      { key: 'tags', label: '标签' },
      { key: 'relatedCharacters', label: '关联角色' },
      { key: 'aliases', label: '别称' },
      { key: 'summary', label: '简介' },
      { key: 'chapters', label: '出场' }
    ]

    const thead = table.createEl('thead')
    const headRow = thead.createEl('tr')
    for (const col of columns) {
      const th = headRow.createEl('th', { text: col.label })
      const active = this.listSort.key === col.key
      if (active) th.addClass('is-sorted')
      th.createSpan({
        cls: `mazi-sort-arrow${active ? '' : ' is-hidden'}`,
        text: this.listSort.asc ? '▲' : '▼'
      })
      th.setAttribute('aria-label', `按${col.label}排序`)
      th.addEventListener('click', () => {
        if (this.listSort.key === col.key) this.listSort.asc = !this.listSort.asc
        else this.listSort = { key: col.key, asc: true }
        this.render()
      })
    }

    const rows = entries.map((e) => ({
      entry: e,
      chapters: chaptersForItem(this.reverseIndex, e.name).length
    }))
    const key = this.listSort.key
    const dir = this.listSort.asc ? 1 : -1
    rows.sort((a, b) => {
      const av = this.sortValue(a, key)
      const bv = this.sortValue(b, key)
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
      return String(av).localeCompare(String(bv), 'zh-Hans-CN') * dir
    })

    const tbody = table.createEl('tbody')
    for (const row of rows) {
      const e = row.entry
      const tr = tbody.createEl('tr')
      tr.addEventListener('click', () => this.app.workspace.openLinkText(e.file.path, '', false))
      for (const col of columns) {
        const td = tr.createEl('td')
        switch (col.key) {
          case 'name':
            td.addClass('mazi-col-name')
            td.setText(e.name)
            break
          case 'heat':
            if (e.heat > 0) {
              td.addClass('mazi-cell-heat')
              td.setText('★'.repeat(e.heat) + '☆'.repeat(5 - e.heat))
            }
            break
          case 'chapters':
            td.setText(String(row.chapters))
            break
          case 'currentOwner':
            td.setText(currentOwner(e.events || []) || e.owner)
            break
          case 'currentState':
            td.setText(currentState(e.events || []))
            break
          case 'tags':
            td.addClass('mazi-col-tags')
            for (const tag of (e.tags || []).slice(0, 5)) td.createEl('span', { cls: 'mazi-tag', text: tag })
            if ((e.tags || []).length > 5) td.createSpan({ text: ` +${(e.tags || []).length - 5}` })
            break
          case 'summary':
            td.addClass('mazi-col-summary')
            td.setText(e.summary)
            break
          default:
            td.setText((e as unknown as Record<string, string>)[col.key] ?? '')
        }
      }
    }
  }

  private sortValue(row: { entry: ItemEntry; chapters: number }, key: string): string | number {
    const e = row.entry
    switch (key) {
      case 'chapters': return row.chapters
      case 'heat': return e.heat
      case 'tags': return (e.tags || []).join(' ')
      case 'aliases': return (e.aliases || []).join(' ')
      case 'relatedCharacters': return (e.relatedCharacters || []).join(' ')
      case 'currentOwner': return currentOwner(e.events || [])
      case 'currentState': return currentState(e.events || [])
      default: return (e as unknown as Record<string, string>)[key] ?? ''
    }
  }

  private accent(e: ItemEntry): string {
    return (e.color || '').trim() || CAT_COLORS[e.category] || '#999999'
  }

  renderEntries(): void { this.render() }

  renderAll(): void { this.renderEntries() }

  private renderCard(parent: HTMLElement, entry: ItemEntry): void {
    const card = parent.createDiv({ cls: 'mazi-card' })
    card.style.setProperty('--mazi-accent', this.accent(entry))
    card.addEventListener('click', (ev) => {
      if (!(ev.target as HTMLElement).dataset.action) this.app.workspace.openLinkText(entry.file.path, '', false)
    })
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      this.showContext(entry, ev)
    })

    const avatarFile = this.avatarFile(entry.avatar, entry.file.path)
    const media = card.createDiv({
      cls: `mazi-card-media${avatarFile instanceof TFile ? ' has-avatar' : ''}`
    })
    if (avatarFile instanceof TFile) {
      media.createEl('img', {
        attr: { src: this.app.vault.getResourcePath(avatarFile), alt: entry.name }
      })
    } else {
      media.createEl('div', { cls: 'mazi-card-initial', text: entry.name.slice(0, 1) })
    }

    const body = card.createDiv({ cls: 'mazi-card-body' })
    const head = body.createDiv({ cls: 'mazi-card-head' })
    head.createEl('div', { cls: 'mazi-card-name', text: entry.name })
    const badge = head.createEl('span', { cls: 'mazi-badge', text: entry.category })
    badge.setAttribute('title', `分类：${entry.category}`)
    if (entry.heat > 0) {
      const heat = head.createDiv({ cls: 'mazi-card-heat' })
      heat.setAttribute('aria-label', `热度 ${entry.heat} 星`)
      heat.createSpan({ text: '★'.repeat(entry.heat) })
      heat.createSpan({ cls: 'mazi-heat-off', text: '★'.repeat(5 - entry.heat) })
    }

    if (entry.aliases.length > 0) {
      body.createEl('div', { cls: 'mazi-card-alias', text: `又名 ${entry.aliases.join('、')}` })
    }
    // v1.18.0：当前持有者/状态优先取轨迹末值，回退到静态字段
    const owner = currentOwner(entry.events || []) || entry.owner
    const state = currentState(entry.events || [])
    if (owner) {
      body.createEl('div', { cls: 'mazi-card-meta', text: `持有者：${owner}` })
    }
    if (state) {
      body.createEl('div', { cls: 'mazi-card-meta mazi-card-state', text: `状态：${state}` })
    }
    if (entry.ability) {
      const row = body.createDiv({ cls: 'mazi-card-field' })
      row.createEl('span', { cls: 'mazi-field-label', text: '能力：' })
      row.createSpan({ text: entry.ability })
    }
    if (entry.appearance) {
      const row = body.createDiv({ cls: 'mazi-card-field' })
      row.createEl('span', { cls: 'mazi-field-label', text: '外观：' })
      row.createSpan({ text: entry.appearance })
    }
    // v1.19.0：能力边界/代价（防战力崩坏的关键约束，单独一行突出）
    if (entry.boundary) {
      const row = body.createDiv({ cls: 'mazi-card-field mazi-card-boundary' })
      row.createEl('span', { cls: 'mazi-field-label', text: '边界：' })
      row.createSpan({ text: entry.boundary })
    }
    if (entry.summary) body.createEl('div', { cls: 'mazi-card-summary', text: entry.summary })

    if ((entry.tags || []).length > 0) {
      const tags = body.createDiv({ cls: 'mazi-card-tags' })
      for (const t of (entry.tags || []).slice(0, 6)) tags.createEl('span', { cls: 'mazi-tag', text: t })
    }
    if (entry.relatedCharacters.length > 0) {
      const tags = body.createDiv({ cls: 'mazi-card-tags' })
      for (const c of entry.relatedCharacters.slice(0, 4)) {
        tags.createEl('span', { cls: 'mazi-tag', text: `👤 ${c}` })
      }
      if (entry.relatedCharacters.length > 4) {
        tags.createEl('span', { cls: 'mazi-tag', text: `+${entry.relatedCharacters.length - 4}` })
      }
    }

    const chapters = chaptersForItem(this.reverseIndex, entry.name)
    if (chapters.length > 0) renderChapterLinks(body, chapters, this.app, { maxShow: 3 })

    // v1.18.0：轨迹摘要（最近一笔），点开完整时间线
    if ((entry.events || []).length > 0) {
      const last = entry.events[entry.events.length - 1]
      const sum = body.createEl('div', { cls: 'mazi-card-timeline-summary' })
      sum.createEl('span', { cls: 'mazi-card-timeline-tag', text: last.type === 'transfer' ? '流转' : '状态' })
      sum.createSpan({ text: describeEvent(last) + `（共 ${entry.events.length} 笔）` })
    }

    const actions = card.createDiv({ cls: 'mazi-card-actions' })
    const addAct = (txt: string, cb: () => void) => {
      const b = actions.createEl('button', { text: txt })
      b.dataset.action = 'act'
      b.addEventListener('click', (ev) => { ev.stopPropagation(); cb() })
    }
    if ((entry.events || []).length > 0) {
      addAct('⏱', () => this.showTimeline(entry))
    }
    addAct('✎', () => new ItemModal(this.app, this.plugin, entry, () => this.debouncedScan()).open())
    addAct('🗑', () => this.confirmDelete(entry))
  }

  /** 把头像字段解析成库内图片文件（兼容 [[embed]] 与纯路径） */
  private avatarFile(raw: string, sourcePath: string): TFile | null {
    const clean = (raw || '').replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
    if (!clean) return null
    const direct = this.app.vault.getAbstractFileByPath(clean)
    if (direct instanceof TFile) return direct
    const file = this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath)
    return file instanceof TFile ? file : null
  }

  private showTimeline(entry: ItemEntry): void {
    new ItemTimelineModal(this.app, entry).open()
  }

  private showContext(entry: ItemEntry, ev: MouseEvent) {
    const m = new Menu()
    m.addItem((mi) => mi.setTitle('打开文件').onClick(() => this.app.workspace.openLinkText(entry.file.path, '', false)))
    m.addItem((mi) => mi.setTitle('编辑').onClick(() => new ItemModal(this.app, this.plugin, entry, () => this.debouncedScan()).open()))
    if ((entry.events || []).length > 0) {
      m.addItem((mi) => mi.setTitle('查看轨迹').onClick(() => this.showTimeline(entry)))
    }
    m.addSeparator()
    m.addItem((mi) => mi.setTitle('删除').onClick(() => this.confirmDelete(entry)))
    m.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private confirmDelete(entry: ItemEntry) {
    if (!confirm(`确定删除物品「${entry.name}」吗？`)) return
    void this.plugin.itemStore!.delete(entry).then(() => {
      new Notice('已删除')
      this.debouncedScan()
    })
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }
}
