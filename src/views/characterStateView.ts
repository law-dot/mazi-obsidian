import { ItemView, Menu, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import {
  STATE_TYPE_COLORS,
  STATE_TYPES,
  type CharacterState,
  type StateType
} from '../characterStateStore'
import { CharacterStateModal } from '../ui/characterStateModal'

export const VIEW_TYPE_CHARACTER_STATE = 'mazi-character-state-view'

export class CharacterStateView extends ItemView {
  plugin: MaziPlugin
  entries: CharacterState[] = []
  private selectedCharacter = '' // '' = 全部
  private typeFilter: StateType | '' = ''
  private searchQuery = ''
  private bodyEl!: HTMLElement
  private charSelect!: HTMLSelectElement
  private typeSelect!: HTMLSelectElement
  private searchInput!: HTMLInputElement
  private timer: number | null = null

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() {
    return VIEW_TYPE_CHARACTER_STATE
  }
  getDisplayText() {
    return '角色状态'
  }
  getIcon() {
    return 'activity'
  }

  async onOpen() {
    await this.scan()
    this.render()
  }

  async scan() {
    const store = this.plugin.characterStateStore!
    this.entries = await store.load()
  }

  debouncedScan() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = window.setTimeout(async () => {
      await this.scan()
      this.refreshBody()
      this.refreshSelectCounts()
    }, 300)
  }

  render(): void {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-min-height': '0' })
    container.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-min-height')

    // 顶栏
    const toolbar = container.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-align-items': 'center' })
    toolbar.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-align-items')

    const title = toolbar.createEl('strong', { text: '📈 角色状态' })
    title.setCssProps({ '--mazi-font-size': '16px', '--mazi-margin-right': 'auto' })
    title.addClass('mazi-v-font-size', 'mazi-v-margin-right')

    const addBtn = toolbar.createEl('button', { text: '＋ 记录状态' })
    addBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    addBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    addBtn.addEventListener('click', () =>
      new CharacterStateModal(
        this.app,
        this.plugin,
        null,
        this.selectedCharacter || null,
        () => this.debouncedScan()
      ).open()
    )

    // 筛选行
    const filterRow = container.createDiv()
    filterRow.setCssProps({ '--mazi-padding': '8px 12px', '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-align-items': 'center', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-flex-wrap': 'wrap' })
    filterRow.addClass('mazi-v-padding', 'mazi-v-display', 'mazi-v-gap', 'mazi-v-align-items', 'mazi-v-border-bottom', 'mazi-v-flex-wrap')

    this.charSelect = filterRow.createEl('select')
    this.charSelect.setCssProps({ '--mazi-padding': '6px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '13px', '--mazi-min-width': '140px' })
    this.charSelect.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size', 'mazi-v-min-width')
    this.charSelect.addEventListener('change', () => {
      this.selectedCharacter = this.charSelect.value
      this.refreshBody()
    })

    this.typeSelect = filterRow.createEl('select')
    this.typeSelect.setCssProps({ '--mazi-padding': '6px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '13px' })
    this.typeSelect.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size')
    this.typeSelect.addEventListener('change', () => {
      this.typeFilter = (this.typeSelect.value as StateType) || ''
      this.refreshBody()
    })

    this.searchInput = filterRow.createEl('input', {
      type: 'search',
      placeholder: '🔍 搜索状态/章节'
    })
    this.searchInput.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '140px', '--mazi-padding': '6px 10px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-font-size': '13px' })
    this.searchInput.addClass('mazi-v-flex', 'mazi-v-min-width', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size')
    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase()
      this.refreshBody()
    })

    // 主体
    this.bodyEl = container.createDiv()
    this.bodyEl.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto' })
    this.bodyEl.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow')

    // 监听角色状态文件变化
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile) {
          const target = this.plugin.data.settings.characterStateFile || '小说/角色状态.md'
          const path = target.endsWith('.md') ? target : `${target}.md`
          if (f.path === path) this.debouncedScan()
        }
      })
    )

    this.refreshSelectCounts()
    this.refreshBody()
  }

  /** 刷新两个下拉框的选项（保留选中值） */
  private refreshSelectCounts(): void {
    // 角色下拉：并集（已有状态的角色 + CharacterStore 的角色）
    const charSet = new Set<string>()
    for (const e of this.entries) charSet.add(e.character)
    for (const c of this.plugin.store?.list() || []) charSet.add(c.name)
    const characters = Array.from(charSet).sort((a, b) =>
      a.localeCompare(b, 'zh-Hans-CN')
    )

    const prevChar = this.selectedCharacter
    this.charSelect.empty()
    this.charSelect.createEl('option', {
      value: '',
      text: `全部角色 (${charSet.size})`
    })
    for (const name of characters) {
      const count = this.entries.filter((e) => e.character === name).length
      this.charSelect.createEl('option', {
        value: name,
        text: `${name} (${count})`
      })
    }
    if (prevChar && characters.includes(prevChar)) {
      this.charSelect.value = prevChar
    } else {
      this.charSelect.value = ''
      this.selectedCharacter = ''
    }

    // 类型下拉
    const prevType = this.typeFilter
    this.typeSelect.empty()
    this.typeSelect.createEl('option', { value: '', text: '全部类型' })
    for (const t of STATE_TYPES) {
      const count = this.entries.filter((e) => e.type === t).length
      this.typeSelect.createEl('option', { value: t, text: `${t} (${count})` })
    }
    this.typeSelect.value = prevType || ''
  }

  private filter(): CharacterState[] {
    return this.entries.filter((e) => {
      if (this.selectedCharacter && e.character !== this.selectedCharacter)
        return false
      if (this.typeFilter && e.type !== this.typeFilter) return false
      if (this.searchQuery) {
        const hay = `${e.character} ${e.chapter} ${e.value} ${e.note}`.toLowerCase()
        if (!hay.includes(this.searchQuery)) return false
      }
      return true
    })
  }

  private refreshBody(): void {
    if (!this.bodyEl) return
    this.bodyEl.empty()
    const list = this.filter()

    if (list.length === 0) {
      const empty = this.bodyEl.createDiv()
      empty.setCssProps({ '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)', '--mazi-padding': '40px 20px', '--mazi-font-size': '14px', '--mazi-white-space': 'pre-line' })
      empty.addClass('mazi-v-text-align', 'mazi-v-color', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-white-space')
      empty.textContent =
        this.entries.length === 0
          ? '📈 还没有状态记录\n点「＋ 记录状态」开始追踪角色的成长轨迹'
          : '没有匹配的记录'
      return
    }

    if (this.selectedCharacter) {
      this.renderTimeline(list)
    } else {
      this.renderOverview(list)
    }
  }

  /** 全部角色：按角色分组的概览卡片 */
  private renderOverview(list: CharacterState[]): void {
    const groups = new Map<string, CharacterState[]>()
    for (const e of list) {
      const arr = groups.get(e.character) || []
      arr.push(e)
      groups.set(e.character, arr)
    }
    // 每组按 chapterOrder 降序（最新在前）
    for (const arr of groups.values())
      arr.sort((a, b) => b.chapterOrder - a.chapterOrder)

    // 角色按"最新一条的 chapterOrder"降序
    const sorted = Array.from(groups.entries()).sort((a, b) => {
      const aLatest = a[1][0]?.chapterOrder ?? 0
      const bLatest = b[1][0]?.chapterOrder ?? 0
      return bLatest - aLatest
    })

    const grid = this.bodyEl.createDiv()
    grid.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'repeat(auto-fill,minmax(280px,1fr))', '--mazi-gap': '12px', '--mazi-padding': '12px' })
    grid.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap', 'mazi-v-padding')

    for (const [name, arr] of sorted) {
      const card = grid.createDiv()
      card.setCssProps({ '--mazi-padding': '12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-cursor': 'pointer', '--mazi-transition': 'border-color 120ms' })
      card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-transition')
      card.addEventListener('mouseenter', () => {
        card.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' })
        card.addClass('mazi-v-border-color')
      })
      card.addEventListener('mouseleave', () => {
        card.setCssProps({ '--mazi-border-color': 'var(--background-modifier-border)' })
        card.addClass('mazi-v-border-color')
      })
      card.addEventListener('click', () => {
        this.selectedCharacter = name
        this.charSelect.value = name
        this.refreshBody()
      })

      const head = card.createDiv()
      head.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-margin-bottom': '8px' })
      head.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom')
      head.createEl('strong', { text: `👤 ${name}` }).setCssProps({ '--mazi-font-size': '14px' })
      head.createEl('strong', { text: `👤 ${name}` }).addClass('mazi-v-font-size')
      const spacer = head.createDiv()
      spacer.setCssProps({ '--mazi-flex': '1' })
      spacer.addClass('mazi-v-flex')
      spacer.createEl('span', { text: `${arr.length} 条` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)' })
      spacer.createEl('span', { text: `${arr.length} 条` }).addClass('mazi-v-font-size', 'mazi-v-color')

      // 最新 3 条
      for (const e of arr.slice(0, 3)) {
        const row = card.createDiv()
        row.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '6px', '--mazi-align-items': 'center', '--mazi-font-size': '12px', '--mazi-margin-top': '4px' })
        row.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-align-items', 'mazi-v-font-size', 'mazi-v-margin-top')
        const color = STATE_TYPE_COLORS[e.type]
        row.createDiv().style.cssText = `width:6px;height:6px;border-radius:50%;background:${color};flex-shrink:0;`
        row.createEl('span', { text: e.type }).style.cssText = `color:${color};font-size:11px;flex-shrink:0;`
        row.createEl('span', { text: e.value }).setCssProps({ '--mazi-color': 'var(--text-muted)', '--mazi-flex': '1', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
        row.createEl('span', { text: e.value }).addClass('mazi-v-color', 'mazi-v-flex', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')
      }
      if (arr.length > 3) {
        card.createEl('div', { text: `查看全部 ${arr.length} 条 →` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '6px', '--mazi-text-align': 'right' })
        card.createEl('div', { text: `查看全部 ${arr.length} 条 →` }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-text-align')
      }
    }
  }

  /** 单角色：垂直时间轴 */
  private renderTimeline(list: CharacterState[]): void {
    const sorted = [...list].sort((a, b) => a.chapterOrder - b.chapterOrder)

    const wrapper = this.bodyEl.createDiv()
    wrapper.setCssProps({ '--mazi-padding': '16px 20px', '--mazi-position': 'relative' })
    wrapper.addClass('mazi-v-padding', 'mazi-v-position')

    // 中轴线
    const line = wrapper.createDiv()
    line.setCssProps({ '--mazi-position': 'absolute', '--mazi-left': '24px', '--mazi-top': '0', '--mazi-bottom': '0', '--mazi-width': '2px', '--mazi-background': 'var(--background-modifier-border-hover)' })
    line.addClass('mazi-v-position', 'mazi-v-left', 'mazi-v-top', 'mazi-v-bottom', 'mazi-v-width', 'mazi-v-background')

    for (const e of sorted) {
      const item = wrapper.createDiv()
      item.setCssProps({ '--mazi-position': 'relative', '--mazi-margin-bottom': '14px', '--mazi-padding-left': '40px' })
      item.addClass('mazi-v-position', 'mazi-v-margin-bottom', 'mazi-v-padding-left')

      // 圆点
      const color = STATE_TYPE_COLORS[e.type]
      const dot = item.createDiv()
      dot.style.cssText = `position:absolute;left:18px;top:6px;width:14px;height:14px;border-radius:50%;background:${color};border:3px solid var(--background-primary);box-shadow:0 0 0 2px ${color};`

      // 卡片
      const card = item.createDiv()
      card.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)' })
      card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background')
      card.addEventListener('contextmenu', (ev) => {
        ev.preventDefault()
        this.showContext(e, ev)
      })

      const head = card.createDiv()
      head.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-margin-bottom': '4px', '--mazi-flex-wrap': 'wrap' })
      head.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom', 'mazi-v-flex-wrap')
      head.createEl('span', { text: e.chapter || `顺序 ${e.chapterOrder}` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)' })
      head.createEl('span', { text: e.chapter || `顺序 ${e.chapterOrder}` }).addClass('mazi-v-font-size', 'mazi-v-color')
      const typeTag = head.createEl('span', { text: e.type })
      typeTag.style.cssText = `font-size:11px;color:${color};padding:0 5px;background:${color}22;border-radius:3px;`
      const spacer = head.createDiv()
      spacer.setCssProps({ '--mazi-flex': '1' })
      spacer.addClass('mazi-v-flex')

      // 操作按钮
      const editBtn = spacer.createEl('button', { text: '✎' })
      editBtn.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px', '--mazi-padding': '0 4px' })
      editBtn.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-padding')
      editBtn.addEventListener('click', () => this.openModal(e))
      const delBtn = spacer.createEl('button', { text: '🗑' })
      delBtn.setCssProps({ '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px', '--mazi-padding': '0 4px', '--mazi-margin-left': '4px' })
      delBtn.addClass('mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-padding', 'mazi-v-margin-left')
      delBtn.addEventListener('click', () => this.confirmDelete(e))

      card.createEl('div', { text: e.value }).setCssProps({ '--mazi-font-size': '13px', '--mazi-color': 'var(--text-normal)' })
      card.createEl('div', { text: e.value }).addClass('mazi-v-font-size', 'mazi-v-color')
      if (e.note) {
        card.createEl('div', { text: e.note }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '4px', '--mazi-white-space': 'pre-wrap' })
        card.createEl('div', { text: e.note }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-white-space')
      }
    }

    // 末尾：当前状态汇总
    const summaryCard = wrapper.createDiv()
    summaryCard.setCssProps({ '--mazi-margin-left': '40px', '--mazi-margin-top': '20px', '--mazi-padding': '12px', '--mazi-border': '1px dashed var(--background-modifier-border-hover)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-primary-alt)' })
    summaryCard.addClass('mazi-v-margin-left', 'mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background')
    summaryCard.createEl('div', { text: '📌 最新状态汇总（按类型各取一条）' }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-bottom': '8px' })
    summaryCard.createEl('div', { text: '📌 最新状态汇总（按类型各取一条）' }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-bottom')

    const latestByType = new Map<StateType, CharacterState>()
    for (const e of sorted) latestByType.set(e.type, e)

    for (const type of STATE_TYPES) {
      const e = latestByType.get(type)
      if (!e) continue
      const color = STATE_TYPE_COLORS[type]
      const row = summaryCard.createDiv()
      row.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-font-size': '12px', '--mazi-margin-top': '4px' })
      row.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-font-size', 'mazi-v-margin-top')
      row.createEl('span', { text: type }).style.cssText = `color:${color};min-width:36px;`
      row.createEl('span', { text: e.value }).setCssProps({ '--mazi-color': 'var(--text-normal)', '--mazi-flex': '1' })
      row.createEl('span', { text: e.value }).addClass('mazi-v-color', 'mazi-v-flex')
      row.createEl('span', { text: e.chapter }).setCssProps({ '--mazi-color': 'var(--text-faint)', '--mazi-font-size': '11px' })
      row.createEl('span', { text: e.chapter }).addClass('mazi-v-color', 'mazi-v-font-size')
    }
  }

  private showContext(entry: CharacterState, ev: MouseEvent): void {
    const m = new Menu()
    m.addItem((mi) => mi.setTitle('编辑').onClick(() => this.openModal(entry)))
    m.addSeparator()
    m.addItem((mi) => mi.setTitle('删除').onClick(() => this.confirmDelete(entry)))
    m.showAtPosition({ x: ev.clientX, y: ev.clientY })
  }

  private openModal(entry: CharacterState | null): void {
    new CharacterStateModal(
      this.app,
      this.plugin,
      entry,
      this.selectedCharacter || null,
      () => this.debouncedScan()
    ).open()
  }

  private confirmDelete(entry: CharacterState): void {
    if (!confirm(`确定删除「${entry.character} · ${entry.value}」这条记录吗？`))
      return
    void this.plugin.characterStateStore!.remove(entry.id).then(() => {
      new Notice('已删除')
      this.debouncedScan()
    })
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }
}
