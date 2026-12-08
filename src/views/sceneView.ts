import { ItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { SceneEntry } from '../sceneItemStore'
import type { MapMeta } from '../mapStore'
import { SceneModal } from '../ui/sceneModal'
import { buildReverseIndex, chaptersForScene, type ReverseIndex } from '../utils/reverseIndex'
import { renderChapterLinks } from '../utils/chapterLinks'
import { renderEmptyGuide } from '../utils/emptyGuide'

export const VIEW_TYPE_SCENE = 'mazi-scene-view'

const CAT_COLORS: Record<string, string> = {
  自然景观: '#5AD8A6',
  城镇村落: '#5D7092',
  建筑内景: '#F6BD16',
  修炼场所: '#945FB9',
  战场: '#E8684A',
  秘境: '#36CFC9',
  其他: '#999999'
}

export class SceneView extends ItemView {
  plugin: MaziPlugin
  entries: SceneEntry[] = []
  private searchInput!: HTMLInputElement
  private catFilter!: HTMLSelectElement
  private timer: number | null = null
  private maps: MapMeta[] = []
  private reverseIndex: ReverseIndex = { byCharacter: new Map(), byScene: new Map(), byItem: new Map() }

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() { return VIEW_TYPE_SCENE }
  getDisplayText() { return '场景' }
  getIcon() { return 'map' }

  async onOpen() {
    await this.scan()
    this.render()
  }

  async scan() {
    const store = this.plugin.sceneStore!
    this.entries = await store.scan()
    const metas = await this.plugin.chapterMetaStore.scan()
    this.reverseIndex = buildReverseIndex(metas)
    try { this.maps = await this.plugin.mapStore!.listAllForPicker() } catch { this.maps = [] }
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

    const title = toolbar.createEl('strong', { text: '🏞 场景' })
    title.style.cssText = 'font-size:16px;margin-right:auto;'

    const addBtn = toolbar.createEl('button', { text: '＋ 新建场景' })
    addBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    addBtn.addEventListener('click', () => new SceneModal(this.app, this.plugin, null, () => this.debouncedScan()).open())

    // 搜索 + 分类筛选
    const filterRow = container.createDiv()
    filterRow.style.cssText = 'padding:8px 12px;display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--background-modifier-border);'

    this.searchInput = filterRow.createEl('input', { type: 'search', placeholder: '🔍 搜索场景名/氛围/环境' })
    this.searchInput.style.cssText = 'flex:1;padding:6px 10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:14px;'
    this.searchInput.addEventListener('input', () => this.renderEntries())

    this.catFilter = filterRow.createEl('select')
    this.catFilter.style.cssText = 'padding:6px 8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;'
    this.catFilter.createEl('option', { value: '', text: `全部 (${this.entries.length})` })
    const counts: Record<string, number> = {}
    for (const e of this.entries) counts[e.category] = (counts[e.category] || 0) + 1
    const cats = this.plugin.sceneStore?.categories || []
    for (const c of cats) {
      const n = counts[c] || 0
      if (n > 0) this.catFilter.createEl('option', { value: c, text: `${c} (${n})` })
    }
    this.catFilter.addEventListener('change', () => this.renderEntries())

    const gridContainer = container.createDiv()
    gridContainer.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

    // vault 监听
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.sceneStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('create', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.sceneStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('delete', (f) => {
      if (f instanceof TFile && f.path.startsWith(this.plugin.sceneStore!.root() + '/')) this.debouncedScan()
    }))
    this.registerEvent(this.app.vault.on('rename', () => this.debouncedScan()))

    // 存引用
    ;(this as any).gridContainer = gridContainer
    this.renderAll()
  }

  renderAll() { this.renderEntries() }

  private filter(): SceneEntry[] {
    const q = this.searchInput?.value.trim().toLowerCase() || ''
    const c = this.catFilter?.value || ''
    return this.entries.filter((e) => {
      if (c && e.category !== c) return false
      if (q) {
        const hay = `${e.name} ${e.category} ${e.timeOfDay} ${e.environment} ${e.atmosphere} ${e.relatedCharacters.join(' ')} ${e.summary}`.toLowerCase()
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
          icon: '🏞',
          title: '还没有场景',
          desc: '这一页用来登记故事发生的地方——茶楼、皇宫、荒寺、密林，以及它们的氛围和位置。',
          firstStep: '先建一个主角最常出现的场景。',
          action: {
            label: '＋ 新建场景',
            onClick: () => new SceneModal(this.app, this.plugin, null, () => this.debouncedScan()).open()
          }
        })
      } else {
        container.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有匹配的场景，试试换个筛选条件'
        })
      }
      return
    }

    const grid = container.createDiv()
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;'
    for (const e of list) this.renderCard(grid, e)
  }

  private renderCard(parent: HTMLElement, entry: SceneEntry): void {
    // v1.25.0：用户标记色优先，未设置则按分类回退
    const color = (entry.color || '').trim() || CAT_COLORS[entry.category] || '#999'

    const card = parent.createDiv()
    card.style.cssText = 'padding:12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);cursor:pointer;position:relative;transition:border-color 120ms;'
    card.addEventListener('mouseenter', () => (card.style.borderColor = 'var(--interactive-accent)'))
    card.addEventListener('mouseleave', () => (card.style.borderColor = 'var(--background-modifier-border)'))
    card.addEventListener('click', (ev) => {
      if (!(ev.target as HTMLElement).dataset.action) this.app.workspace.openLinkText(entry.file.path, '', false)
    })
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      this.showContext(entry, ev)
    })

    // v1.24.0：与角色卡/物品卡一致的头像区（读 frontmatter avatar，支持库内路径与 wiki 链接）
    const avatarFile = this.avatarFile(entry.avatar, entry.file.path)
    const media = card.createDiv()
    media.style.cssText = 'position:relative;overflow:hidden;height:var(--mazi-media-h,150px);border-radius:4px 4px 0 0;margin:-12px -12px 8px;background:var(--background-secondary-alt);'
    if (avatarFile instanceof TFile) {
      media.style.border = `3px solid ${color}`
      media.style.boxSizing = 'border-box'
      media.createEl('img', {
        attr: { src: this.app.vault.getResourcePath(avatarFile), alt: entry.name }
      }).style.cssText = 'width:100%;height:100%;object-fit:cover;object-position:center center;display:block;'
    } else {
      const initial = media.createDiv()
      initial.style.cssText = `display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:52px;font-weight:600;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,0.45);background:${color};`
      initial.setText(entry.name.slice(0, 1))
    }

    const header = card.createDiv()
    header.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:4px;'
    header.createDiv().style.cssText = `width:10px;height:10px;border-radius:50%;background:${color};flex-shrink:0;`
    header.createEl('strong', { text: entry.name }).style.cssText = 'font-size:14px;'
    const spacer = header.createDiv()
    spacer.style.cssText = 'flex:1;'

    // 右上角分类 tag
    const catTag = spacer.createEl('span', { text: entry.category })
    catTag.dataset.action = 'act'
    catTag.style.cssText = `font-size:11px;color:${color};padding:0 5px;background:${color}22;border-radius:3px;cursor:default;`

    // v1.24.1：地图关联行移到名称下方，并明确标注「地图链接」，避免用户不知道这行是什么
    if (entry.map) {
      const map = this.maps.find((m) => m.path === entry.map)
      const mapName = map?.displayName || entry.map.split('/').pop()?.replace(/\.excalidraw\.md$/, '') || entry.map
      const mapRow = card.createEl('div')
      mapRow.style.cssText = 'font-size:11px;margin-top:3px;'
      mapRow.dataset.action = 'act'
      const link = mapRow.createEl('span', { text: `🗺 地图链接：${mapName}` })
      link.style.cssText = 'color:var(--text-accent);cursor:pointer;'
      link.addEventListener('click', (ev) => {
        ev.stopPropagation()
        void this.plugin.mapStore!.openMap(entry.map)
      })
    }

    if (entry.timeOfDay) {
      card.createEl('div', { text: `🕐 ${entry.timeOfDay}` }).style.cssText = 'font-size:11px;color:var(--text-faint);margin-top:2px;'
    }
    if (entry.atmosphere) {
      card.createEl('div', { text: `💨 ${entry.atmosphere}` }).style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:3px;'
    }
    if (entry.summary) {
      const s = card.createEl('div', { text: entry.summary })
      s.style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;'
    }
    if (entry.relatedCharacters.length > 0) {
      const row = card.createDiv()
      row.style.cssText = 'display:flex;gap:4px;margin-top:6px;flex-wrap:wrap;'
      for (const c of entry.relatedCharacters.slice(0, 4)) {
        row.createEl('span', { text: `👤 ${c}` }).style.cssText = 'font-size:11px;color:var(--text-on-accent);background:var(--interactive-accent);padding:0 4px;border-radius:3px;'
      }
      if (entry.relatedCharacters.length > 4) {
        row.createEl('span', { text: `+${entry.relatedCharacters.length - 4}` }).style.cssText = 'font-size:11px;color:var(--text-faint);'
      }
    }
    // 反查：这个场景出现在哪些章节
    const chapters = chaptersForScene(this.reverseIndex, entry.name)
    if (chapters.length > 0) {
      renderChapterLinks(card, chapters, this.app, { maxShow: 3 })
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
    addAct('✎', () => new SceneModal(this.app, this.plugin, entry, () => this.debouncedScan()).open())
    addAct('🗑', () => this.confirmDelete(entry))
    card.addEventListener('mouseenter', () => { actions.style.display = 'flex' })
    card.addEventListener('mouseleave', () => { actions.style.display = 'none' })
  }

  /** 解析头像字段（库内路径 / wiki 链接），与 itemView 保持一致 */
  private avatarFile(raw: string, sourcePath: string): TFile | null {
    const clean = (raw || '').replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
    if (!clean) return null
    const direct = this.app.vault.getAbstractFileByPath(clean)
    if (direct instanceof TFile) return direct
    const file = this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath)
    return file instanceof TFile ? file : null
  }

  private showContext(entry: SceneEntry, ev: MouseEvent) {
    const m = new Menu()
    m.addItem((mi) => mi.setTitle('打开文件').onClick(() => this.app.workspace.openLinkText(entry.file.path, '', false)))
    m.addItem((mi) => mi.setTitle('编辑').onClick(() => new SceneModal(this.app, this.plugin, entry, () => this.debouncedScan()).open()))
    m.addSeparator()
    m.addItem((mi) => mi.setTitle('删除').onClick(() => this.confirmDelete(entry)))
    m.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private confirmDelete(entry: SceneEntry) {
    if (!confirm(`确定删除场景「${entry.name}」吗？`)) return
    void this.plugin.sceneStore!.delete(entry).then(() => {
      new Notice('已删除')
      this.debouncedScan()
    })
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }
}
