import { ItemView as ObsidianItemView, Menu, Notice, setIcon, TAbstractFile, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import { categoryLabel, categorySearchText } from '../utils/categoryLabels'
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
  getDisplayText() { return t('v.label.item') }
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
          title: t('v.item.empty'),
          desc: t('v.item.emptyDesc'),
          firstStep: t('v.item.emptyTip'),
          action: {
            label: t('v.item.new'),
            onClick: () => new ItemModal(this.app, this.plugin, null, () => this.debouncedScan()).open()
          }
        })
      } else {
        root.createEl('div', {
          cls: 'mazi-empty-filter',
          text: t('v.item.noMatch')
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
      attr: { type: 'search', placeholder: t('v.item.search') }
    })
    this.searchInput.value = this.filters.query
    this.searchInput.addEventListener('input', () => {
      this.filters.query = this.searchInput.value
      this.renderCardsOnly()
    })

    // 分类筛选
    this.catFilter = bar.createEl('select', { cls: 'dropdown' })
    this.catFilter.createEl('option', { value: '', text: t('v.item.allCategories', { n: this.entries.length }) })
    const counts: Record<string, number> = {}
    for (const e of this.entries) counts[e.category] = (counts[e.category] || 0) + 1
    for (const c of this.plugin.itemStore?.categories || []) {
      const n = counts[c] || 0
      if (n > 0) this.catFilter.createEl('option', { value: c, text: `${categoryLabel('item', c)} (${n})` })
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
      text: t('v.common.allTags')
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
        text: this.tagsExpanded ? t('v.common.collapseTagsCount', { n: tags.length }) : t('v.common.tagsCount', { n: tags.length })
      })
      toggle.setAttribute('aria-label', this.tagsExpanded ? t('v.common.collapseTags') : t('v.common.expandTags'))
      toggle.addEventListener('click', () => { this.tagsExpanded = !this.tagsExpanded; this.render() })
    }

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })
    actions.createEl('span', { cls: 'mazi-count', text: t('v.common.itemsCount', { n: this.entries.length }) })

    // 视图模式：卡片 / 列表
    const viewSwitch = actions.createDiv({ cls: 'mazi-card-size-switch' })
    for (const [mode, label] of [['grid', t('v.common.cards')], ['list', t('v.common.list')]] as const) {
      const btn = viewSwitch.createEl('button', {
        cls: `mazi-chip${this.viewMode === mode ? ' is-active' : ''}`,
        text: label
      })
      btn.setAttribute('aria-label', mode === 'grid' ? t('v.common.cardsAria') : t('v.common.listAria'))
      btn.addEventListener('click', () => {
        if (this.viewMode === mode) return
        this.viewMode = mode
        this.render()
      })
    }

    // 卡片大小两档（仅卡片视图）
    if (this.viewMode === 'grid') {
      const sizeSwitch = actions.createDiv({ cls: 'mazi-card-size-switch' })
      for (const [mode, label] of [['small', t('v.common.small')], ['large', t('v.common.large')]] as const) {
        const btn = sizeSwitch.createEl('button', {
          cls: `mazi-chip${this.cardSize === mode ? ' is-active' : ''}`,
          text: label
        })
        btn.setAttribute('aria-label', mode === 'small' ? t('v.common.smallAria') : t('v.common.largeAria'))
        btn.addEventListener('click', () => {
          if (this.cardSize === mode) return
          this.cardSize = mode
          this.render()
        })
      }
    }

    // 原生 Bases 数据库入口
    const dbBtn = actions.createEl('button', { cls: 'mazi-chip', text: t('v.common.database') })
    dbBtn.setAttribute('aria-label', t('v.item.openBase'))
    dbBtn.setAttribute('title', t('v.item.openBaseDesc'))
    dbBtn.addEventListener('click', () => void this.openItemBase())

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', t('v.common.refreshPlain'))
    refresh.addEventListener('click', () => { void this.scan().then(() => this.render()) })

    const create = actions.createEl('button', { cls: 'mod-cta', text: t('ui.item.new') })
    create.addEventListener('click', () => new ItemModal(this.app, this.plugin, null, () => this.debouncedScan()).open())
  }

  private async openItemBase(): Promise<void> {
    try {
      const folder = this.plugin.data.settings.itemRoot
      const file = await ensureItemBase(this.app, folder)
      await this.app.workspace.getLeaf('tab').openFile(file)
    } catch (err) {
      new Notice(t('v.item.openBaseFailed', { msg: (err as Error).message }))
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
      const hay = `${e.name} ${categorySearchText('item', e.category)} ${e.owner} ${e.appearance} ${e.ability} ${e.boundary} ${e.relatedCharacters.join(' ')} ${e.summary} ${(e.tags || []).join(' ')} ${e.aliases.join(' ')} ${eventText}`.toLowerCase()
      return hay.includes(q)
    })
  }

  /** 表格列表视图，列头可排序，行点击打开笔记 */
  private renderList(parent: HTMLElement, entries: ItemEntry[]): void {
    const host = parent.createDiv({ cls: 'mazi-list-view' })
    const table = host.createEl('table', { cls: 'mazi-char-table' })
    const columns: { key: string; label: string }[] = [
      { key: 'name', label: t('ui.item.name') },
      { key: 'category', label: t('common.category') },
      { key: 'heat', label: t('common.heat') },
      { key: 'owner', label: t('ui.item.owner') },
      { key: 'currentOwner', label: t('ui.itemTl.owner') },
      { key: 'currentState', label: t('ui.itemTl.state') },
      { key: 'ability', label: t('v.item.abilityEffect') },
      { key: 'boundary', label: t('ui.item.boundary') },
      { key: 'appearance', label: t('ui.item.appearance') },
      { key: 'tags', label: t('common.tags') },
      { key: 'relatedCharacters', label: t('ctask.f.related') },
      { key: 'aliases', label: t('common.aliases') },
      { key: 'summary', label: t('ctask.f.summary') },
      { key: 'chapters', label: t('v.cards.appearances') }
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
      th.setAttribute('aria-label', t('v.common.sortBy', { label: col.label }))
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
    const badge = head.createEl('span', { cls: 'mazi-badge', text: categoryLabel('item', entry.category) })
    badge.setAttribute('title', t('v.item.categoryLabel', { category: categoryLabel('item', entry.category) }))
    if (entry.heat > 0) {
      const heat = head.createDiv({ cls: 'mazi-card-heat' })
      heat.setAttribute('aria-label', t('v.common.heatStars', { n: entry.heat }))
      heat.createSpan({ text: '★'.repeat(entry.heat) })
      heat.createSpan({ cls: 'mazi-heat-off', text: '★'.repeat(5 - entry.heat) })
    }

    if (entry.aliases.length > 0) {
      body.createEl('div', { cls: 'mazi-card-alias', text: t('v.common.aka', { names: entry.aliases.join(t('common.listSep')) }) })
    }
    // v1.18.0：当前持有者/状态优先取轨迹末值，回退到静态字段
    const owner = currentOwner(entry.events || []) || entry.owner
    const state = currentState(entry.events || [])
    if (owner) {
      body.createEl('div', { cls: 'mazi-card-meta', text: t('v.item.ownerLabel', { owner }) })
    }
    if (state) {
      body.createEl('div', { cls: 'mazi-card-meta mazi-card-state', text: t('v.item.stateLabel', { state }) })
    }
    if (entry.ability) {
      const row = body.createDiv({ cls: 'mazi-card-field' })
      row.createEl('span', { cls: 'mazi-field-label', text: t('v.item.abilityLabel') })
      row.createSpan({ text: entry.ability })
    }
    if (entry.appearance) {
      const row = body.createDiv({ cls: 'mazi-card-field' })
      row.createEl('span', { cls: 'mazi-field-label', text: t('v.item.appearanceLabel') })
      row.createSpan({ text: entry.appearance })
    }
    // v1.19.0：能力边界/代价（防战力崩坏的关键约束，单独一行突出）
    if (entry.boundary) {
      const row = body.createDiv({ cls: 'mazi-card-field mazi-card-boundary' })
      row.createEl('span', { cls: 'mazi-field-label', text: t('v.item.boundaryLabel') })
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
      sum.createEl('span', { cls: 'mazi-card-timeline-tag', text: last.type === 'transfer' ? t('v.item.transfers') : t('ui.event.status') })
      sum.createSpan({ text: describeEvent(last) + t('v.item.entriesCount', { n: entry.events.length }) })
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
    m.addItem((mi) => mi.setTitle(t('v.common.openFile')).onClick(() => this.app.workspace.openLinkText(entry.file.path, '', false)))
    m.addItem((mi) => mi.setTitle(t('v.common.edit')).onClick(() => new ItemModal(this.app, this.plugin, entry, () => this.debouncedScan()).open()))
    if ((entry.events || []).length > 0) {
      m.addItem((mi) => mi.setTitle(t('v.item.viewTimeline')).onClick(() => this.showTimeline(entry)))
    }
    m.addSeparator()
    m.addItem((mi) => mi.setTitle(t('common.delete')).onClick(() => this.confirmDelete(entry)))
    m.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private confirmDelete(entry: ItemEntry) {
    if (!confirm(t('v.item.confirmDelete', { name: entry.name }))) return
    void this.plugin.itemStore!.delete(entry).then(() => {
      new Notice(t('ui.snap.deleted'))
      this.debouncedScan()
    })
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }
}
