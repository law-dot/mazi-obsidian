import { ItemView as ObsidianItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { ItemEntry } from '../sceneItemStore'
import { ItemModal } from '../ui/itemModal'
import { buildReverseIndex, chaptersForItem, type ReverseIndex } from '../utils/reverseIndex'
import { renderChapterLinks } from '../utils/chapterLinks'
import { renderEmptyGuide } from '../utils/emptyGuide'

export const VIEW_TYPE_ITEM = 'mazi-item-view'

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

export class ItemView extends ObsidianItemView {
  plugin: MaziPlugin
  entries: ItemEntry[] = []
  private searchInput!: HTMLInputElement
  private catFilter!: HTMLSelectElement
  private timer: number | null = null
  private reverseIndex: ReverseIndex = { byCharacter: new Map(), byScene: new Map(), byItem: new Map() }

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
    this.timer = window.setTimeout(async () => { await this.scan(); this.renderAll() }, 400)
  }

  render(): void {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;'

    const toolbar = container.createDiv()
    toolbar.style.cssText = 'display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);align-items:center;flex-wrap:wrap;'

    const title = toolbar.createEl('strong', { text: '💎 物品' })
    title.style.cssText = 'font-size:16px;margin-right:auto;'

    const addBtn = toolbar.createEl('button', { text: '＋ 新建物品' })
    addBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    addBtn.addEventListener('click', () => new ItemModal(this.app, this.plugin, null, () => this.debouncedScan()).open())

    // 搜索 + 分类筛选
    const filterRow = container.createDiv()
    filterRow.style.cssText = 'padding:8px 12px;display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--background-modifier-border);'

    this.searchInput = filterRow.createEl('input', { type: 'search', placeholder: '🔍 搜索物品名/持有者/能力' })
    this.searchInput.style.cssText = 'flex:1;padding:6px 10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:14px;'
    this.searchInput.addEventListener('input', () => this.renderEntries())

    this.catFilter = filterRow.createEl('select')
    this.catFilter.style.cssText = 'padding:6px 8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;'
    this.catFilter.createEl('option', { value: '', text: `全部 (${this.entries.length})` })
    const counts: Record<string, number> = {}
    for (const e of this.entries) counts[e.category] = (counts[e.category] || 0) + 1
    const cats = this.plugin.itemStore?.categories || []
    for (const c of cats) {
      const n = counts[c] || 0
      if (n > 0) this.catFilter.createEl('option', { value: c, text: `${c} (${n})` })
    }
    this.catFilter.addEventListener('change', () => this.renderEntries())

    const gridContainer = container.createDiv()
    gridContainer.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

    // vault 监听
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.itemStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('create', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.itemStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('delete', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.itemStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('rename', () => this.debouncedScan()))

    ;(this as any).gridContainer = gridContainer
    this.renderAll()
  }

  renderAll() { this.renderEntries() }

  private filter(): ItemEntry[] {
    const q = this.searchInput?.value.trim().toLowerCase() || ''
    const c = this.catFilter?.value || ''
    return this.entries.filter((e) => {
      if (c && e.category !== c) return false
      if (q) {
        const hay = `${e.name} ${e.category} ${e.owner} ${e.appearance} ${e.ability} ${e.relatedCharacters.join(' ')} ${e.summary}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }

  renderEntries(): void {
    const container = (this as any).gridContainer as HTMLElement
    if (!container) return
    container.empty()

    const list = this.filter()

    if (list.length === 0) {
      if (this.entries.length === 0) {
        renderEmptyGuide(container, {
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
        container.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有匹配的物品，试试换个筛选条件'
        })
      }
      return
    }

    const grid = container.createDiv({ cls: 'mazi-card-grid' })
    for (const e of list) this.renderCard(grid, e)
  }

  private renderCard(parent: HTMLElement, entry: ItemEntry): void {
    const color = CAT_COLORS[entry.category] || '#999'

    const card = parent.createDiv({ cls: 'mazi-card' })
    card.style.setProperty('--mazi-accent', color)
    card.addEventListener('click', (ev) => {
      if (!(ev.target as HTMLElement).dataset.action) this.app.workspace.openLinkText(entry.file.path, '', false)
    })
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      this.showContext(entry, ev)
    })

    // 与角色卡片一致的头像区 + 分类强调色带
    const media = card.createDiv({ cls: 'mazi-card-media' })
    const avatarFile = this.avatarFile(entry.avatar, entry.file.path)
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
    head.createEl('span', { cls: 'mazi-badge', text: entry.category })

    if (entry.owner) {
      body.createEl('div', { cls: 'mazi-card-meta', text: `👤 持有者：${entry.owner}` })
    }
    if (entry.ability) {
      body.createEl('div', { cls: 'mazi-card-summary', text: `✨ ${entry.ability}` })
    }
    if (entry.summary) {
      body.createEl('div', { cls: 'mazi-card-summary', text: entry.summary })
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

    // 反查：这个物品出现在哪些章节
    const chapters = chaptersForItem(this.reverseIndex, entry.name)
    if (chapters.length > 0) {
      renderChapterLinks(body, chapters, this.app, { maxShow: 3 })
    }

    // 悬停操作
    const actions = card.createDiv()
    actions.style.cssText = 'position:absolute;top:6px;right:6px;display:none;gap:4px;background:var(--background-primary);border-radius:4px;padding:2px;'
    const addAct = (txt: string, cb: () => void) => {
      const b = actions.createEl('button', { text: txt })
      b.dataset.action = 'act'
      b.style.cssText = 'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;'
      b.addEventListener('click', (ev) => { ev.stopPropagation(); cb() })
    }
    addAct('✎', () => new ItemModal(this.app, this.plugin, entry, () => this.debouncedScan()).open())
    addAct('🗑', () => this.confirmDelete(entry))
    card.addEventListener('mouseenter', () => { actions.style.display = 'flex' })
    card.addEventListener('mouseleave', () => { actions.style.display = 'none' })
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

  private showContext(entry: ItemEntry, ev: MouseEvent) {
    const m = new Menu()
    m.addItem((mi) => mi.setTitle('打开文件').onClick(() => this.app.workspace.openLinkText(entry.file.path, '', false)))
    m.addItem((mi) => mi.setTitle('编辑').onClick(() => new ItemModal(this.app, this.plugin, entry, () => this.debouncedScan()).open()))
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
