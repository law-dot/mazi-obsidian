import { App, ItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import { categoryLabel, categorySearchText } from '../utils/categoryLabels'
import type MaziPlugin from '../main'
import type { DictionaryEntry } from '../dictionaryStore'
import { DictionaryModal } from '../ui/dictionaryModal'
import { renderEmptyGuide } from '../utils/emptyGuide'

export const VIEW_TYPE_DICTIONARY = 'mazi-dictionary-view'

export class DictionaryView extends ItemView {
  plugin: MaziPlugin
  entries: DictionaryEntry[] = []
  private searchInput!: HTMLInputElement
  private categoryFilter!: HTMLSelectElement
  private entriesContainer!: HTMLElement
  private categoryCounts = new Map<string, number>()

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_DICTIONARY
  }

  getDisplayText(): string {
    return t('s.head.dictionary')
  }

  getIcon(): string {
    return 'library'
  }

  async onOpen(): Promise<void> {
    await this.scan()
    this.render()
  }

  async scan(): Promise<void> {
    this.entries = await this.plugin.dictionaryStore!.scan()
    this.categoryCounts.clear()
    for (const e of this.entries) {
      this.categoryCounts.set(e.category, (this.categoryCounts.get(e.category) || 0) + 1)
    }
    // vault 改动时刷新
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile && file.path.startsWith(this.plugin.dictionaryStore!.root() + '/')) {
          this.debouncedScan()
        }
      })
    )
    this.registerEvent(
      this.app.vault.on('create', (file) => {
        if (file instanceof TFile && file.path.startsWith(this.plugin.dictionaryStore!.root() + '/')) {
          this.debouncedScan()
        }
      })
    )
    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        if (file instanceof TFile && file.path.startsWith(this.plugin.dictionaryStore!.root() + '/')) {
          this.debouncedScan()
        }
      })
    )
    this.registerEvent(
      this.app.vault.on('rename', (file) => {
        if (file instanceof TFile) this.debouncedScan()
      })
    )
  }

  private scanTimer: number | null = null
  debouncedScan(): void {
    if (this.scanTimer) clearTimeout(this.scanTimer)
    this.scanTimer = window.setTimeout(async () => {
      await this.scan()
      this.renderEntries()
    }, 400)
  }

  render(): void {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-min-height': '0' })
    container.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-min-height')

    // 工具栏
    const toolbar = container.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-align-items': 'center', '--mazi-flex-wrap': 'wrap' })
    toolbar.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-align-items', 'mazi-v-flex-wrap')

    const title = toolbar.createEl('strong', { text: t('v.dict.title') })
    title.setCssProps({ '--mazi-font-size': '16px', '--mazi-margin-right': 'auto' })
    title.addClass('mazi-v-font-size', 'mazi-v-margin-right')

    const addBtn = toolbar.createEl('button', { text: t('v.dict.new') })
    addBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    addBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    addBtn.addEventListener('click', () => this.openModal(null))

    // 搜索
    const searchBox = container.createDiv()
    searchBox.setCssProps({ '--mazi-padding': '8px 12px', '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-align-items': 'center', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    searchBox.addClass('mazi-v-padding', 'mazi-v-display', 'mazi-v-gap', 'mazi-v-align-items', 'mazi-v-border-bottom')

    this.searchInput = searchBox.createEl('input', {
      type: 'search',
      placeholder: t('v.dict.search')
    })
    this.searchInput.setCssProps({ '--mazi-flex': '1', '--mazi-padding': '6px 10px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '14px' })
    this.searchInput.addClass('mazi-v-flex', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size')
    this.searchInput.addEventListener('input', () => this.renderEntries())

    this.categoryFilter = searchBox.createEl('select')
    this.categoryFilter.setCssProps({ '--mazi-padding': '6px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '13px' })
    this.categoryFilter.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size')
    this.categoryFilter.createEl('option', { value: '', text: t('v.common.allCount', { n: this.entries.length }) })
    for (const [cat, count] of [...this.categoryCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      this.categoryFilter.createEl('option', { value: cat, text: `${categoryLabel('dictionary', cat)} (${count})` })
    }
    this.categoryFilter.addEventListener('change', () => this.renderEntries())

    // 词条列表
    this.entriesContainer = container.createDiv()
    this.entriesContainer.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow-y': 'auto', '--mazi-padding': '8px 12px' })
    this.entriesContainer.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow-y', 'mazi-v-padding')
    this.renderEntries()
  }

  renderEntries(): void {
    this.entriesContainer.empty()

    const query = this.searchInput.value.trim().toLowerCase()
    const cat = this.categoryFilter.value

    const filtered = this.entries.filter((e) => {
      if (cat && e.category !== cat) return false
      if (query) {
        const hay = `${e.name} ${categorySearchText('dictionary', e.category)} ${e.summary} ${e.tags.join(' ')} ${e.parent}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })

    if (filtered.length === 0) {
      if (this.entries.length === 0) {
        renderEmptyGuide(this.entriesContainer, {
          icon: '📖',
          title: t('v.dict.empty'),
          desc: t('v.dict.emptyDesc'),
          firstStep: t('v.dict.emptyTip'),
          action: {
            label: t('v.dict.new'),
            onClick: () => this.openModal(null)
          }
        })
      } else {
        this.entriesContainer.createEl('div', {
          cls: 'mazi-empty-filter',
          text: t('v.dict.noMatch')
        })
      }
      return
    }

    // 按 category 分组
    const groups = new Map<string, DictionaryEntry[]>()
    for (const e of filtered) {
      const arr = groups.get(e.category) || []
      arr.push(e)
      groups.set(e.category, arr)
    }

    for (const [category, list] of groups) {
      const group = this.entriesContainer.createDiv()
      group.setCssProps({ '--mazi-margin-bottom': '16px' })
      group.addClass('mazi-v-margin-bottom')

      const groupHead = group.createDiv()
      groupHead.setCssProps({ '--mazi-font-size': '13px', '--mazi-font-weight': '600', '--mazi-color': 'var(--text-faint)', '--mazi-margin-bottom': '6px', '--mazi-padding-bottom': '4px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
      groupHead.addClass('mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-color', 'mazi-v-margin-bottom', 'mazi-v-padding-bottom', 'mazi-v-border-bottom')
      groupHead.textContent = `${categoryLabel('dictionary', category)} · ${list.length}`

      for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
        this.renderEntryCard(group, e)
      }
    }
  }

  private renderEntryCard(parent: HTMLElement, entry: DictionaryEntry): void {
    const card = parent.createDiv()
    card.setCssProps({ '--mazi-padding': '8px 12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-margin-bottom': '6px', '--mazi-cursor': 'pointer', '--mazi-transition': 'border-color 120ms', '--mazi-position': 'relative' })
    card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-margin-bottom', 'mazi-v-cursor', 'mazi-v-transition', 'mazi-v-position')
    card.addEventListener('mouseenter', () => ((card.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' }), card.addClass('mazi-v-border-color'))))
    card.addEventListener('mouseleave', () => ((card.setCssProps({ '--mazi-border-color': 'var(--background-modifier-border)' }), card.addClass('mazi-v-border-color'))))
    card.addEventListener('click', (ev) => {
      // 如果点的是操作按钮，不打开文件
      if ((ev.target as HTMLElement).dataset.action) return
      this.app.workspace.openLinkText(entry.file.path, '', false)
    })

    // 右键菜单
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      this.showContextMenu(entry, ev)
    })

    const head = card.createDiv()
    head.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px' })
    head.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap')

    const name = head.createEl('strong', { text: entry.name })
    name.setCssProps({ '--mazi-font-size': '14px' })
    name.addClass('mazi-v-font-size')

    if (entry.parent) {
      const parentTag = head.createEl('span', { text: `↑ ${entry.parent}` })
      parentTag.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-padding': '0 4px', '--mazi-background': 'var(--background-modifier-hover)', '--mazi-border-radius': '3px' })
      parentTag.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius')
    }

    const spacer = head.createDiv()
    spacer.setCssProps({ '--mazi-flex': '1' })
    spacer.addClass('mazi-v-flex')

    // 操作按钮
    const editBtn = spacer.createEl('button', { text: '✎' })
    editBtn.dataset.action = 'edit'
    editBtn.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '14px', '--mazi-padding': '0 4px' })
    editBtn.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-padding')
    editBtn.title = t('v.common.edit')
    editBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      this.openModal(entry)
    })

    const delBtn = spacer.createEl('button', { text: '🗑' })
    delBtn.dataset.action = 'delete'
    delBtn.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '14px', '--mazi-padding': '0 4px', '--mazi-margin-left': '4px' })
    delBtn.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-padding', 'mazi-v-margin-left')
    delBtn.title = t('common.delete')
    delBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      this.confirmDelete(entry)
    })

    if (entry.summary) {
      const summ = card.createDiv()
      summ.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '4px', '--mazi-display': '-webkit-box', '--mazi--webkit-line-clamp': '2', '--mazi--webkit-box-orient': 'vertical', '--mazi-overflow': 'hidden' })
      summ.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-display', 'mazi-v--webkit-line-clamp', 'mazi-v--webkit-box-orient', 'mazi-v-overflow')
      summ.textContent = entry.summary
    }

    if (entry.tags.length > 0 || entry.relatedCharacters.length > 0) {
      const foot = card.createDiv()
      foot.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '4px', '--mazi-margin-top': '4px', '--mazi-flex-wrap': 'wrap' })
      foot.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-margin-top', 'mazi-v-flex-wrap')
      for (const t of entry.tags.slice(0, 4)) {
        foot.createEl('span', { cls: 'mazi-v-font-size mazi-v-color mazi-v-background mazi-v-padding mazi-v-border-radius', text: `#${t}` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-background': 'var(--background-modifier-hover)', '--mazi-padding': '0 4px', '--mazi-border-radius': '3px' })
      }
      for (const c of entry.relatedCharacters.slice(0, 3)) {
        foot.createEl('span', { cls: 'mazi-v-font-size mazi-v-color mazi-v-background mazi-v-padding mazi-v-border-radius', text: `👤 ${c}` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-on-accent)', '--mazi-background': 'var(--interactive-accent)', '--mazi-padding': '0 4px', '--mazi-border-radius': '3px' })
      }
    }
  }

  private showContextMenu(entry: DictionaryEntry, ev: MouseEvent): void {
    const menu = new Menu()
    menu.addItem((mi) =>
      mi.setTitle(t('v.dict.openFile')).onClick(() =>
        this.app.workspace.openLinkText(entry.file.path, '', false)
      )
    )
    menu.addItem((mi) => mi.setTitle(t('v.common.edit')).onClick(() => this.openModal(entry)))
    menu.addItem((mi) => mi.setTitle(t('common.delete')).onClick(() => this.confirmDelete(entry)))
    menu.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private confirmDelete(entry: DictionaryEntry): void {
    if (!confirm(t('v.dict.confirmDelete', { name: entry.name }))) return
    void this.plugin.dictionaryStore!.delete(entry).then(() => {
      new Notice(t('ui.snap.deleted'))
      this.debouncedScan()
    })
  }

  openModal(entry: DictionaryEntry | null): void {
    new DictionaryModal(this.app, this.plugin, entry, () => this.debouncedScan()).open()
  }

  async onClose(): Promise<void> {
    if (this.scanTimer !== null) window.clearTimeout(this.scanTimer)
    this.contentEl.empty()
  }
}
