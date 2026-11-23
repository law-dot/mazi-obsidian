import { App, ItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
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
    return '设定/词条'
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
    container.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;'

    // 工具栏
    const toolbar = container.createDiv()
    toolbar.style.cssText = 'display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);align-items:center;flex-wrap:wrap;'

    const title = toolbar.createEl('strong', { text: '📚 设定/词条' })
    title.style.cssText = 'font-size:16px;margin-right:auto;'

    const addBtn = toolbar.createEl('button', { text: '＋ 新建词条' })
    addBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    addBtn.addEventListener('click', () => this.openModal(null))

    // 搜索
    const searchBox = container.createDiv()
    searchBox.style.cssText = 'padding:8px 12px;display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--background-modifier-border);'

    this.searchInput = searchBox.createEl('input', {
      type: 'search',
      placeholder: '🔍 搜索名称/标签/简介'
    })
    this.searchInput.style.cssText = 'flex:1;padding:6px 10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:14px;'
    this.searchInput.addEventListener('input', () => this.renderEntries())

    this.categoryFilter = searchBox.createEl('select')
    this.categoryFilter.style.cssText = 'padding:6px 8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;'
    this.categoryFilter.createEl('option', { value: '', text: `全部 (${this.entries.length})` })
    for (const [cat, count] of [...this.categoryCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      this.categoryFilter.createEl('option', { value: cat, text: `${cat} (${count})` })
    }
    this.categoryFilter.addEventListener('change', () => this.renderEntries())

    // 词条列表
    this.entriesContainer = container.createDiv()
    this.entriesContainer.style.cssText = 'flex:1;min-height:0;overflow-y:auto;padding:8px 12px;'
    this.renderEntries()
  }

  renderEntries(): void {
    this.entriesContainer.empty()

    const query = this.searchInput.value.trim().toLowerCase()
    const cat = this.categoryFilter.value

    const filtered = this.entries.filter((e) => {
      if (cat && e.category !== cat) return false
      if (query) {
        const hay = `${e.name} ${e.summary} ${e.tags.join(' ')} ${e.parent}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })

    if (filtered.length === 0) {
      if (this.entries.length === 0) {
        renderEmptyGuide(this.entriesContainer, {
          icon: '📖',
          title: '还没有词条',
          desc: '这一页用来放你的世界观设定——势力、功法、地理、制度、专有名词，都能记在这里。',
          firstStep: '从最重要的一条设定开始，比如故事里的主要势力。',
          action: {
            label: '＋ 新建词条',
            onClick: () => this.openModal(null)
          }
        })
      } else {
        this.entriesContainer.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有匹配的词条，试试换个关键词'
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
      group.style.cssText = 'margin-bottom:16px;'

      const groupHead = group.createDiv()
      groupHead.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-faint);margin-bottom:6px;padding-bottom:4px;border-bottom:1px solid var(--background-modifier-border);'
      groupHead.textContent = `${category} · ${list.length}`

      for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
        this.renderEntryCard(group, e)
      }
    }
  }

  private renderEntryCard(parent: HTMLElement, entry: DictionaryEntry): void {
    const card = parent.createDiv()
    card.style.cssText = 'padding:8px 12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);margin-bottom:6px;cursor:pointer;transition:border-color 120ms;position:relative;'
    card.addEventListener('mouseenter', () => (card.style.borderColor = 'var(--interactive-accent)'))
    card.addEventListener('mouseleave', () => (card.style.borderColor = 'var(--background-modifier-border)'))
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
    head.style.cssText = 'display:flex;align-items:center;gap:8px;'

    const name = head.createEl('strong', { text: entry.name })
    name.style.cssText = 'font-size:14px;'

    if (entry.parent) {
      const parentTag = head.createEl('span', { text: `↑ ${entry.parent}` })
      parentTag.style.cssText = 'font-size:11px;color:var(--text-faint);padding:0 4px;background:var(--background-modifier-hover);border-radius:3px;'
    }

    const spacer = head.createDiv()
    spacer.style.cssText = 'flex:1;'

    // 操作按钮
    const editBtn = spacer.createEl('button', { text: '✎' })
    editBtn.dataset.action = 'edit'
    editBtn.style.cssText = 'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:14px;padding:0 4px;'
    editBtn.title = '编辑'
    editBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      this.openModal(entry)
    })

    const delBtn = spacer.createEl('button', { text: '🗑' })
    delBtn.dataset.action = 'delete'
    delBtn.style.cssText = 'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:14px;padding:0 4px;margin-left:4px;'
    delBtn.title = '删除'
    delBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      this.confirmDelete(entry)
    })

    if (entry.summary) {
      const summ = card.createDiv()
      summ.style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;'
      summ.textContent = entry.summary
    }

    if (entry.tags.length > 0 || entry.relatedCharacters.length > 0) {
      const foot = card.createDiv()
      foot.style.cssText = 'display:flex;gap:4px;margin-top:4px;flex-wrap:wrap;'
      for (const t of entry.tags.slice(0, 4)) {
        foot.createEl('span', { text: `#${t}` }).style.cssText = 'font-size:11px;color:var(--text-faint);background:var(--background-modifier-hover);padding:0 4px;border-radius:3px;'
      }
      for (const c of entry.relatedCharacters.slice(0, 3)) {
        foot.createEl('span', { text: `👤 ${c}` }).style.cssText = 'font-size:11px;color:var(--text-on-accent);background:var(--interactive-accent);padding:0 4px;border-radius:3px;'
      }
    }
  }

  private showContextMenu(entry: DictionaryEntry, ev: MouseEvent): void {
    const menu = new Menu()
    menu.addItem((mi) =>
      mi.setTitle('打开词条文件').onClick(() =>
        this.app.workspace.openLinkText(entry.file.path, '', false)
      )
    )
    menu.addItem((mi) => mi.setTitle('编辑').onClick(() => this.openModal(entry)))
    menu.addItem((mi) => mi.setTitle('删除').onClick(() => this.confirmDelete(entry)))
    menu.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private confirmDelete(entry: DictionaryEntry): void {
    if (!confirm(`确定删除词条「${entry.name}」吗？\n此操作会删除对应的 md 文件。`)) return
    void this.plugin.dictionaryStore!.delete(entry).then(() => {
      new Notice('已删除')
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
