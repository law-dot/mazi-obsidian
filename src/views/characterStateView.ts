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
    container.style.cssText =
      'display:flex;flex-direction:column;height:100%;min-height:0;'

    // 顶栏
    const toolbar = container.createDiv()
    toolbar.style.cssText =
      'display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);align-items:center;'

    const title = toolbar.createEl('strong', { text: '📈 角色状态' })
    title.style.cssText = 'font-size:16px;margin-right:auto;'

    const addBtn = toolbar.createEl('button', { text: '＋ 记录状态' })
    addBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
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
    filterRow.style.cssText =
      'padding:8px 12px;display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--background-modifier-border);flex-wrap:wrap;'

    this.charSelect = filterRow.createEl('select')
    this.charSelect.style.cssText =
      'padding:6px 8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;min-width:140px;'
    this.charSelect.addEventListener('change', () => {
      this.selectedCharacter = this.charSelect.value
      this.refreshBody()
    })

    this.typeSelect = filterRow.createEl('select')
    this.typeSelect.style.cssText =
      'padding:6px 8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;'
    this.typeSelect.addEventListener('change', () => {
      this.typeFilter = (this.typeSelect.value as StateType) || ''
      this.refreshBody()
    })

    this.searchInput = filterRow.createEl('input', {
      type: 'search',
      placeholder: '🔍 搜索状态/章节'
    })
    this.searchInput.style.cssText =
      'flex:1;min-width:140px;padding:6px 10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;font-size:13px;'
    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase()
      this.refreshBody()
    })

    // 主体
    this.bodyEl = container.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;'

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
      empty.style.cssText =
        'text-align:center;color:var(--text-muted);padding:40px 20px;font-size:14px;white-space:pre-line;'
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
    grid.style.cssText =
      'display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;padding:12px;'

    for (const [name, arr] of sorted) {
      const card = grid.createDiv()
      card.style.cssText =
        'padding:12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);cursor:pointer;transition:border-color 120ms;'
      card.addEventListener('mouseenter', () => {
        card.style.borderColor = 'var(--interactive-accent)'
      })
      card.addEventListener('mouseleave', () => {
        card.style.borderColor = 'var(--background-modifier-border)'
      })
      card.addEventListener('click', () => {
        this.selectedCharacter = name
        this.charSelect.value = name
        this.refreshBody()
      })

      const head = card.createDiv()
      head.style.cssText =
        'display:flex;align-items:center;gap:6px;margin-bottom:8px;'
      head.createEl('strong', { text: `👤 ${name}` }).style.cssText =
        'font-size:14px;'
      const spacer = head.createDiv()
      spacer.style.cssText = 'flex:1;'
      spacer.createEl('span', { text: `${arr.length} 条` }).style.cssText =
        'font-size:11px;color:var(--text-faint);'

      // 最新 3 条
      for (const e of arr.slice(0, 3)) {
        const row = card.createDiv()
        row.style.cssText =
          'display:flex;gap:6px;align-items:center;font-size:12px;margin-top:4px;'
        const color = STATE_TYPE_COLORS[e.type]
        row.createDiv().style.cssText = `width:6px;height:6px;border-radius:50%;background:${color};flex-shrink:0;`
        row.createEl('span', { text: e.type }).style.cssText = `color:${color};font-size:11px;flex-shrink:0;`
        row.createEl('span', { text: e.value }).style.cssText =
          'color:var(--text-muted);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
      }
      if (arr.length > 3) {
        card.createEl('div', { text: `查看全部 ${arr.length} 条 →` }).style.cssText =
          'font-size:11px;color:var(--text-faint);margin-top:6px;text-align:right;'
      }
    }
  }

  /** 单角色：垂直时间轴 */
  private renderTimeline(list: CharacterState[]): void {
    const sorted = [...list].sort((a, b) => a.chapterOrder - b.chapterOrder)

    const wrapper = this.bodyEl.createDiv()
    wrapper.style.cssText = 'padding:16px 20px;position:relative;'

    // 中轴线
    const line = wrapper.createDiv()
    line.style.cssText =
      'position:absolute;left:24px;top:0;bottom:0;width:2px;background:var(--background-modifier-border-hover);'

    for (const e of sorted) {
      const item = wrapper.createDiv()
      item.style.cssText = 'position:relative;margin-bottom:14px;padding-left:40px;'

      // 圆点
      const color = STATE_TYPE_COLORS[e.type]
      const dot = item.createDiv()
      dot.style.cssText = `position:absolute;left:18px;top:6px;width:14px;height:14px;border-radius:50%;background:${color};border:3px solid var(--background-primary);box-shadow:0 0 0 2px ${color};`

      // 卡片
      const card = item.createDiv()
      card.style.cssText =
        'padding:10px 12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);'
      card.addEventListener('contextmenu', (ev) => {
        ev.preventDefault()
        this.showContext(e, ev)
      })

      const head = card.createDiv()
      head.style.cssText =
        'display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;'
      head.createEl('span', { text: e.chapter || `顺序 ${e.chapterOrder}` }).style.cssText =
        'font-size:11px;color:var(--text-faint);'
      const typeTag = head.createEl('span', { text: e.type })
      typeTag.style.cssText = `font-size:11px;color:${color};padding:0 5px;background:${color}22;border-radius:3px;`
      const spacer = head.createDiv()
      spacer.style.cssText = 'flex:1;'

      // 操作按钮
      const editBtn = spacer.createEl('button', { text: '✎' })
      editBtn.style.cssText =
        'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;padding:0 4px;'
      editBtn.addEventListener('click', () => this.openModal(e))
      const delBtn = spacer.createEl('button', { text: '🗑' })
      delBtn.style.cssText =
        'border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;padding:0 4px;margin-left:4px;'
      delBtn.addEventListener('click', () => this.confirmDelete(e))

      card.createEl('div', { text: e.value }).style.cssText =
        'font-size:13px;color:var(--text-normal);'
      if (e.note) {
        card.createEl('div', { text: e.note }).style.cssText =
          'font-size:12px;color:var(--text-muted);margin-top:4px;white-space:pre-wrap;'
      }
    }

    // 末尾：当前状态汇总
    const summaryCard = wrapper.createDiv()
    summaryCard.style.cssText =
      'margin-left:40px;margin-top:20px;padding:12px;border:1px dashed var(--background-modifier-border-hover);border-radius:6px;background:var(--background-primary-alt);'
    summaryCard.createEl('div', { text: '📌 最新状态汇总（按类型各取一条）' }).style.cssText =
      'font-size:12px;color:var(--text-muted);margin-bottom:8px;'

    const latestByType = new Map<StateType, CharacterState>()
    for (const e of sorted) latestByType.set(e.type, e)

    for (const type of STATE_TYPES) {
      const e = latestByType.get(type)
      if (!e) continue
      const color = STATE_TYPE_COLORS[type]
      const row = summaryCard.createDiv()
      row.style.cssText = 'display:flex;gap:8px;font-size:12px;margin-top:4px;'
      row.createEl('span', { text: type }).style.cssText = `color:${color};min-width:36px;`
      row.createEl('span', { text: e.value }).style.cssText =
        'color:var(--text-normal);flex:1;'
      row.createEl('span', { text: e.chapter }).style.cssText =
        'color:var(--text-faint);font-size:11px;'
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
