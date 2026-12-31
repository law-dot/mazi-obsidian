import { effectiveWordCountField } from '../utils/wordCount'
import {
  App,
  ItemView,
  Notice,
  setIcon,
  TFile,
  TFolder,
  WorkspaceLeaf
} from 'obsidian'
import { getLanguage, t } from '../i18n'
import type MaziPlugin from '../main'
import { TextPromptModal } from '../ui/textPromptModal'
import { PickVolumeForChapterModal } from '../ui/snowflakeVolumePicker'
import { listVolumes } from '../utils/chapterOutlineSync'
import { formatVolumeName, parseName } from '../utils/chapterNaming'
import { listFilesUnder } from '../utils/vaultScope'
import { expandChapterFromCard } from '../utils/snowflakeChapterExpand'
import {
  OutlineNoteLine,
  computeVisibleLineIds,
  makeOutlineBlockId,
  moveLineSubtree,
  outlineLineHasChildren,
  outlineLinesToTree,
  splitBlockTitle,
  wikiTargetBasename
} from '../utils/outlineNoteModel'
import {
  computeTreeLayout,
  computeFitTransform,
  zoomPanAt
} from '../utils/snowflakeTreeLayout'

export const VIEW_TYPE_OUTLINE_NOTE = 'mazi-outline-note'

type Mode = 'list' | 'graph'

/**
 * P7 大纲笔记视图：一篇笔记 = 一个 md，列表树是唯一真源。
 * 两种模式共享同一份行模型：
 *   - 幕布模式：逐行 contenteditable，Tab/Shift+Tab 缩进、Enter 换行、Backspace 合并；
 *   - 导图模式：只读，复用 computeTreeLayout 把缩进树画成思维导图（含缩放/平移）。
 * 编辑走内存 → 防抖写盘；外部改动经自写抑制后重载，不打断正在编辑的行。
 */
export class OutlineNoteView extends ItemView {
  private store() { return this.plugin.outlineNoteStore }

  private currentFile: TFile | null = null
  private lines: OutlineNoteLine[] = []
  private mode: Mode = 'list'
  /** v1.16.0：幕布视图折叠状态（行 id 集合）——纯 UI 状态，不写盘、不入笔记 */
  private collapsedIds = new Set<string>()
  private suppressModifyUntil = 0
  private saveTimer = 0
  private reloadTimer = 0
  private unbindModify: (() => void) | null = null

  // 导图模式状态
  private scale = 1
  private panX = 0
  private panY = 0
  private drag: { x: number; y: number; panX: number; panY: number } | null = null
  private readonly onDragMove = (e: MouseEvent): void => {
    if (!this.drag) return
    this.panX = this.drag.panX + (e.clientX - this.drag.x)
    this.panY = this.drag.panY + (e.clientY - this.drag.y)
    this.applyTransform()
  }
  private readonly onDragEnd = (): void => {
    if (!this.drag) return
    this.drag = null
    this.boardEl?.removeClass('is-panning')
  }
  private boardEl: HTMLDivElement | null = null
  private canvasEl: HTMLDivElement | null = null
  private zoomLabel: HTMLSpanElement | null = null
  /** P7d：记住上次选的卷，连续转块时不用每次重选 */
  private lastVolumePath: string | null = null

  // 拖动排序状态
  private dragLineId: string | null = null
  private dropHint: HTMLDivElement | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string { return VIEW_TYPE_OUTLINE_NOTE }
  getDisplayText(): string { return t('v.label.outlineNote') }
  getIcon(): string { return 'outline' }

  async onOpen(): Promise<void> {
    const handler = (file: TFile) => {
      if (file.extension !== 'md') return
      if (Date.now() < this.suppressModifyUntil) return
      if (file.path !== this.currentFile?.path) return
      window.clearTimeout(this.reloadTimer)
      this.reloadTimer = window.setTimeout(() => void this.reload(), 300)
    }
    this.app.vault.on('modify', handler)
    this.unbindModify = () => this.app.vault.off('modify', handler)
    await this.reload(true)
  }

  async onClose(): Promise<void> {
    window.clearTimeout(this.saveTimer)
    window.clearTimeout(this.reloadTimer)
    if (this.unbindModify) { this.unbindModify(); this.unbindModify = null }
    window.removeEventListener('mousemove', this.onDragMove)
    window.removeEventListener('mouseup', this.onDragEnd)
    this.contentEl.empty()
  }

  /** 加载笔记列表与当前笔记；首次进入选第一个 */
  private async reload(pickFirst = false): Promise<void> {
    const notes = await this.store().listNotes()
    this.notesCache = notes
    if (pickFirst || !this.currentFile || !notes.some((f) => f.path === this.currentFile?.path)) {
      this.currentFile = notes[0] ?? null
    }
    if (this.currentFile) this.lines = await this.store().readLines(this.currentFile)
    else this.lines = []
    this.render()
  }

  private scheduleSave(): void {
    window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => void this.flush(), 400)
  }

  /** 立即写盘（切笔记/切模式/关闭前调用），带自写抑制避免触发重载 */
  private async flush(): Promise<void> {
    window.clearTimeout(this.saveTimer)
    if (!this.currentFile) return
    try {
      this.suppressModifyUntil = Date.now() + 1500
      await this.store().saveLines(this.currentFile, this.lines)
    } catch (err) {
      new Notice(t('v.onote.saveFailed', { msg: (err as Error).message }))
    }
  }

  /**
   * 刷新按钮：先把当前编辑落盘（不丢用户改动），再从磁盘重载显示。
   * 单向方案下这里没有任何数据同步语义，只是让视图与 .md 文件重新对齐。
   */
  async refreshFromDisk(): Promise<void> {
    await this.flush()
    window.clearTimeout(this.reloadTimer)
    this.suppressModifyUntil = 0
    await this.reload()
    new Notice(t('v.onote.reloaded'))
  }

  private render(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-onote-view')

    // ---- 工具栏 ----
    const top = root.createDiv({ cls: 'mazi-onote-top' })
    top.createEl('span', { cls: 'mazi-onote-title', text: t('v.label.outlineNote') })

    const actions = top.createDiv({ cls: 'mazi-onote-actions' })
    const newBtn = actions.createEl('button', { cls: 'mod-cta', text: t('v.onote.newShort') })
    newBtn.addEventListener('click', () => void this.createNote())
    const renameBtn = actions.createEl('button', { text: t('common.rename') })
    renameBtn.disabled = !this.currentFile
    renameBtn.addEventListener('click', () => this.renameNote())
    const delBtn = actions.createEl('button', { text: t('common.delete') })
    delBtn.disabled = !this.currentFile
    delBtn.addEventListener('click', () => void this.deleteNote())

    const refreshBtn = actions.createEl('button', { text: t('v.common.refreshPlain') })
    refreshBtn.disabled = !this.currentFile
    refreshBtn.title = t('v.onote.reloadTip')
    refreshBtn.addEventListener('click', () => void this.refreshFromDisk())

    if (this.mode === 'list' && this.currentFile) {
      const foldBtn = actions.createEl('button', { text: t('ct.btn.collapseAll') })
      foldBtn.title = t('v.onote.collapseAllTip')
      foldBtn.addEventListener('click', () => this.toggleFoldAll())
      const unfoldBtn = actions.createEl('button', { text: t('ct.btn.expandAll') })
      unfoldBtn.title = t('v.onote.expandAllTip')
      unfoldBtn.addEventListener('click', () => { this.collapsedIds.clear(); this.render() })
    }

    actions.createEl('span', { cls: 'mazi-onote-sep', text: '│' })

    const batchBtn = actions.createEl('button', { text: t('v.onote.batchConvert') })
    batchBtn.disabled = !this.currentFile
    batchBtn.title = t('v.onote.batchConvertTip')
    batchBtn.addEventListener('click', () => void this.batchConvertToChapters())

    const listBtn = actions.createEl('button', { text: t('v.onote.mubu') })
    listBtn.toggleClass('mod-cta', this.mode === 'list')
    listBtn.addEventListener('click', () => void this.switchMode('list'))
    const graphBtn = actions.createEl('button', { text: t('v.onote.mindmap') })
    graphBtn.toggleClass('mod-cta', this.mode === 'graph')
    graphBtn.addEventListener('click', () => void this.switchMode('graph'))

    const openBtn = actions.createEl('button', { text: t('v.onote.openMd') })
    openBtn.disabled = !this.currentFile
    openBtn.title = t('v.onote.openMdTip')
    openBtn.addEventListener('click', () => {
      if (this.currentFile) void this.app.workspace.getLeaf(false).openFile(this.currentFile)
    })

    // ---- 笔记选择行 ----
    if (this.currentFile) {
      const bar = root.createDiv({ cls: 'mazi-onote-notebar' })
      const sel = bar.createEl('select', { cls: 'mazi-onote-select' }) as HTMLSelectElement
      const options = this.notesCache ?? []
      for (const f of options) {
        const opt = sel.createEl('option', { value: f.path, text: f.basename })
        if (f.path === this.currentFile?.path) opt.selected = true
      }
      sel.addEventListener('change', () => {
        const target = (this.notesCache ?? []).find((f) => f.path === sel.value)
        if (target) void this.openNote(target)
      })
      const hint = bar.createEl('span', { cls: 'mazi-onote-hint' })
      hint.textContent = this.currentFile.path
    }

    if (!this.currentFile) {
      const empty = root.createDiv({ cls: 'mazi-onote-empty' })
      empty.createEl('div', { text: t('v.onote.empty') })
      empty.createEl('div', {
        cls: 'mazi-onote-empty-sub',
        text: t('v.onote.emptyTip')
      })
      return
    }

    if (this.mode === 'list') this.renderList(root)
    else this.renderGraph(root)
  }

  /** 缓存的笔记列表，供下拉框渲染（reload 时更新） */
  private notesCache: TFile[] = []

  private async switchMode(next: Mode): Promise<void> {
    if (next === this.mode) return
    await this.flush()
    this.mode = next
    this.render()
  }

  private async openNote(file: TFile): Promise<void> {
    await this.flush()
    this.currentFile = file
    this.lines = await this.store().readLines(file)
    this.render()
  }

  // ==================== 幕布编辑模式 ====================

  private renderList(root: HTMLElement): void {
    const hint = root.createDiv({ cls: 'mazi-onote-tip' })
    hint.textContent = t('v.onote.shortcuts')

    const board = root.createDiv({ cls: 'mazi-onote-list' })
    if (this.lines.length === 0) {
      const emptyLine: OutlineNoteLine = {
        id: makeOutlineBlockId(), text: '', depth: 0, chapterLink: null
      }
      this.lines = [emptyLine]
    }
    const visible = computeVisibleLineIds(this.lines, this.collapsedIds)
    for (const line of this.lines) {
      if (visible.has(line.id)) this.renderLine(board, line)
    }
  }

  /** 一键收拢：折叠所有有子块的块；若当前已有折叠则全部展开（ toggled ） */
  private toggleFoldAll(): void {
    if (this.collapsedIds.size > 0) {
      this.collapsedIds.clear()
    } else {
      for (const line of this.lines) {
        if (outlineLineHasChildren(this.lines, line.id)) this.collapsedIds.add(line.id)
      }
    }
    this.render()
  }

  private renderLine(parent: HTMLElement, line: OutlineNoteLine): void {
    const row = parent.createDiv({ cls: 'mazi-onote-line' })
    row.dataset.id = line.id
    row.style.paddingLeft = `${line.depth * 22}px`
    row.draggable = true

    // v1.15.5：层级连接线——左侧缩进区按层级画主题强调色的竖线（整行贯穿、首尾相接）。
    // 绝对定位、不参与 flex、不挡交互；用户不想要拐角横线，故只保留竖线。
    if (line.depth > 0) {
      const guidesLayer = row.createDiv({ cls: 'mazi-onote-guides' })
      for (let level = 0; level < line.depth; level++) {
        const stem = guidesLayer.createDiv({ cls: 'mazi-onote-guide' })
        stem.style.left = `${level * 22 + 11}px`
      }
    }

    // 拖动手柄：只有从这里按下才启动拖拽，避免与正文 contenteditable 冲突
    const grip = row.createEl('span', { cls: 'mazi-onote-grip' })
    setIcon(grip, 'grip-vertical')
    grip.setAttribute('title', t('v.onote.dragSort'))
    grip.addEventListener('mousedown', () => { row.dataset.draggable = '1' })
    row.addEventListener('dragstart', (e) => {
      if (row.dataset.draggable !== '1') { e.preventDefault(); return }
      this.dragLineId = line.id
      e.dataTransfer?.setData('text/plain', line.id)
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
      row.addClass('is-dragging')
    })
    row.addEventListener('dragend', () => {
      this.dragLineId = null
      delete row.dataset.draggable
      this.clearDropHint()
      row.removeClass('is-dragging')
    })
    row.addEventListener('dragover', (e) => {
      if (!this.dragLineId || this.dragLineId === line.id) return
      e.preventDefault()
      const rect = row.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      this.showDropHint(row, before)
    })
    row.addEventListener('dragleave', (e) => {
      if (!row.contains(e.relatedTarget as Node)) this.clearDropHint()
    })
    row.addEventListener('drop', (e) => {
      e.preventDefault()
      const dragId = this.dragLineId || e.dataTransfer?.getData('text/plain')
      if (!dragId || dragId === line.id) { this.clearDropHint(); return }
      const rect = row.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      this.clearDropHint()
      void this.moveAndSync(dragId, line.id, before)
    })

    // 整篇标题块（首行、depth=0、且下面有子块）在批量转章节时会被跳过，
    // 但外观与普通块一样容易让人困惑「为什么第一块没转」，这里加个浅色「标题」徽标。
    const isTitleRoot =
      line.depth === 0 &&
      this.lines[0]?.id === line.id &&
      this.lines.some((l) => l.depth > 0)
    if (isTitleRoot) {
      const tag = row.createEl('span', { cls: 'mazi-onote-title-tag', text: t('v.common.title') })
      tag.setAttribute('title', t('v.onote.titleBlockTip'))
    }

    // v1.16.0：有子块的块显示折叠箭头（▶ 折叠 / ▼ 展开），无子块仍是圆点。
    // 箭头与圆点占同一位置，点击箭头只切换 UI 折叠状态，不改数据、不写盘。
    if (outlineLineHasChildren(this.lines, line.id)) {
      const collapsed = this.collapsedIds.has(line.id)
      const fold = row.createEl('button', { cls: 'mazi-onote-fold' })
      setIcon(fold, collapsed ? 'chevron-right' : 'chevron-down')
      fold.setAttribute('title', t('v.onote.toggleChildren', { action: collapsed ? t('v.common.expand') : t('v.common.collapse'), n: line.depth + 1 }))
      fold.addEventListener('click', (e) => {
        e.stopPropagation()
        if (this.collapsedIds.has(line.id)) this.collapsedIds.delete(line.id)
        else this.collapsedIds.add(line.id)
        this.scheduleSave()
        this.render()
      })
    } else {
      const bullet = row.createEl('span', { cls: 'mazi-onote-bullet', text: '•' })
      bullet.setAttribute('title', t('v.common.levelN', { n: line.depth + 1 }))
    }

    // 已转章节：用 link 图标替代裸字符，悬浮显示目标章节（不再显示 ^o-xxx 串）
    if (line.chapterLink) {
      const badge = row.createEl('span', { cls: 'mazi-onote-converted-icon' })
      setIcon(badge, 'check')
      badge.setAttribute('title', t('v.onote.convertedWiki', { title: wikiTargetBasename(line.chapterLink) }))
    }

    const text = row.createEl('div', {
      cls: 'mazi-onote-text',
      text: line.text
    })
    text.contentEditable = 'true'
    text.spellcheck = false
    text.setAttribute('role', 'textbox')

    if (line.chapterLink) text.addClass('is-converted')

    text.addEventListener('input', () => {
      line.text = (text.textContent ?? '').replace(/\n/g, '')
    })
    text.addEventListener('keydown', (e) => this.onLineKey(e, line, text))
    text.addEventListener('paste', (e) => {
      // 纯文本粘贴：避免带进富文本/换行
      e.preventDefault()
      const plain = (e.clipboardData?.getData('text/plain') ?? '').replace(/\s*\n\s*/g, ' ')
      document.execCommand('insertText', false, plain)
    })

    const actions = row.createDiv({ cls: 'mazi-onote-line-actions' })
    const convertBtn = actions.createEl('button', { cls: 'mazi-onote-icon' })
    setIcon(convertBtn, line.chapterLink ? 'external-link' : 'plus')
    if (line.chapterLink) {
      convertBtn.title = t('v.onote.convertedLink', { link: line.chapterLink })
      convertBtn.addEventListener('click', (e) => { e.stopPropagation(); void this.openLinkedChapter(line) })
    } else {
      convertBtn.title = t('v.onote.convertBlockTip')
      convertBtn.addEventListener('click', (e) => { e.stopPropagation(); void this.convertLineToChapter(line) })
    }
    const delBtn = actions.createEl('button', { cls: 'mazi-onote-icon' })
    setIcon(delBtn, 'x')
    delBtn.title = t('v.onote.deleteBlockTip')
    delBtn.addEventListener('click', (e) => { e.stopPropagation(); void this.deleteLine(line) })
  }

  /** 拖动时显示插入位置提示线 */
  private showDropHint(row: HTMLElement, before: boolean): void {
    if (!this.dropHint) {
      this.dropHint = document.createElement('div')
      this.dropHint.addClass('mazi-onote-drop-hint')
    }
    const rect = row.getBoundingClientRect()
    const parent = row.parentElement
    if (!parent) return
    this.dropHint.setCssProps({ '--mazi-position': 'fixed' })
    this.dropHint.addClass('mazi-v-position')
    this.dropHint.style.left = `${rect.left}px`
    this.dropHint.style.width = `${rect.width}px`
    this.dropHint.style.top = `${before ? rect.top : rect.bottom}px`
    document.body.appendChild(this.dropHint)
  }

  private clearDropHint(): void {
    this.dropHint?.remove()
  }

  /**
   * 移动块（连同子树）并写盘。单向方案下这里只改笔记自身：
   * 大纲笔记是设计期工具，章节大纲是转换后的唯一维护真源，笔记拖动不再触发章节重排。
   */
  private async moveAndSync(dragId: string, targetId: string, before: boolean): Promise<void> {
    const next = moveLineSubtree(this.lines, dragId, targetId, before)
    if (next.every((l, i) => l.id === this.lines[i].id)) return
    this.lines = next
    this.render()
    await this.flush()
  }

  private onLineKey(e: KeyboardEvent, line: OutlineNoteLine, el: HTMLElement): void {
    const idx = this.lines.findIndex((l) => l.id === line.id)
    if (idx < 0) return

    if (e.key === 'Tab') {
      e.preventDefault()
      const prev = idx > 0 ? this.lines[idx - 1].depth : -1
      if (e.shiftKey) {
        line.depth = Math.max(0, line.depth - 1)
      } else {
        line.depth = Math.min(line.depth + 1, prev + 1 < 0 ? 0 : prev + 1)
      }
      this.rerenderAndFocus(line.id, 'end')
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      line.text = (el.textContent ?? '').replace(/\n/g, '')
      const fresh: OutlineNoteLine = {
        id: makeOutlineBlockId(),
        text: '',
        depth: line.depth,
        chapterLink: null
      }
      this.lines.splice(idx + 1, 0, fresh)
      this.rerenderAndFocus(fresh.id, 'end')
      return
    }

    if (e.key === 'Backspace' && (el.textContent ?? '') === '') {
      e.preventDefault()
      if (this.lines.length <= 1) return
      this.lines.splice(idx, 1)
      const focusId = idx > 0 ? this.lines[idx - 1].id : this.lines[0].id
      this.rerenderAndFocus(focusId, 'end')
      return
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // 仅当光标在首/末行时移动焦点到相邻可见块（v1.16.0：跳过被折叠隐藏的行）
      const sel = window.getSelection()
      const caretAtStart = sel?.anchorOffset === 0
      const caretAtEnd = sel?.anchorOffset === (el.textContent ?? '').length
      if ((e.key === 'ArrowUp' && caretAtStart) || (e.key === 'ArrowDown' && caretAtEnd)) {
        const dir = e.key === 'ArrowUp' ? -1 : 1
        const visible = computeVisibleLineIds(this.lines, this.collapsedIds)
        for (let j = idx + dir; j >= 0 && j < this.lines.length; j += dir) {
          if (!visible.has(this.lines[j].id)) continue
          e.preventDefault()
          this.focusLine(this.lines[j].id, dir < 0 ? 'end' : 'start')
          break
        }
      }
    }
  }

  /** 删除某块：连同所有比它深的连续子块一起删（幕布式子树） */
  private async deleteLine(line: OutlineNoteLine): Promise<void> {
    const idx = this.lines.findIndex((l) => l.id === line.id)
    if (idx < 0) return
    let end = idx + 1
    while (end < this.lines.length && this.lines[end].depth > line.depth) end++
    const removed = this.lines.splice(idx, end - idx)
    if (removed.length > 1) {
      new Notice(t('v.onote.removedBlocks', { n: removed.length }))
    }
    this.rerenderAndFocus(this.lines[Math.min(idx, this.lines.length - 1)]?.id ?? '', 'end')
  }

  /** 重渲染列表并把光标放到指定块 */
  private rerenderAndFocus(id: string, pos: 'start' | 'end'): void {
    this.render()
    if (id) this.focusLine(id, pos)
    this.scheduleSave()
  }

  private focusLine(id: string, pos: 'start' | 'end'): void {
    requestAnimationFrame(() => {
      const el = this.contentEl.querySelector(
        `.mazi-onote-line[data-id="${CSS.escape(id)}"] .mazi-onote-text`
      ) as HTMLElement | null
      if (!el) return
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(pos === 'start')
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    })
  }

  // ==================== 导图模式 ====================

  private renderGraph(root: HTMLElement): void {
    const tip = root.createDiv({ cls: 'mazi-onote-tip' })
    tip.textContent = t('v.onote.mapHint')

    const toolbar = root.createDiv({ cls: 'mazi-onote-zoombar' })
    const zoomOut = toolbar.createEl('button', { text: '−' })
    zoomOut.title = t('v.common.zoomOut')
    zoomOut.addEventListener('click', () => this.zoomAt(-1))
    this.zoomLabel = toolbar.createEl('span', { cls: 'mazi-onote-zoom-label', text: '100%' })
    const zoomIn = toolbar.createEl('button', { text: '+' })
    zoomIn.title = t('v.common.zoomIn')
    zoomIn.addEventListener('click', () => this.zoomAt(1))
    const fit = toolbar.createEl('button', { text: t('v.common.fit') })
    fit.title = t('v.onote.fitTip')
    fit.addEventListener('click', () => this.fitView())

    const board = root.createDiv({ cls: 'mazi-onote-board' })
    this.boardEl = board
    const canvas = board.createDiv({ cls: 'mazi-onote-canvas' })
    this.canvasEl = canvas

    const { nodes, present } = outlineLinesToTree(this.lines)
    const layout = computeTreeLayout(nodes, present)
    canvas.style.width = `${layout.width}px`
    canvas.style.height = `${layout.height}px`

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', 'mazi-onote-links')
    svg.setAttribute('width', String(layout.width))
    svg.setAttribute('height', String(layout.height))
    canvas.appendChild(svg)
    for (const edge of layout.edges) {
      const from = layout.items.find((i) => i.id === edge.from)
      const to = layout.items.find((i) => i.id === edge.to)
      if (!from || !to) continue
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      const x1 = from.x + 104
      const y1 = from.y + 46
      const x2 = to.x + 104
      const y2 = to.y
      path.setAttribute('d', `M ${x1} ${y1} C ${x1} ${y1 + 20}, ${x2} ${y2 - 20}, ${x2} ${y2}`)
      svg.appendChild(path)
    }

    const byId = new Map(this.lines.map((l) => [l.id, l]))
    for (const item of layout.items) {
      const line = byId.get(item.id)
      if (!line) continue
      const card = canvas.createDiv({ cls: 'mazi-onote-node' })
      card.style.left = `${item.x}px`
      card.style.top = `${item.y}px`
      if (line.chapterLink) card.addClass('is-converted')
      const label = card.createDiv({ cls: 'mazi-onote-node-text', text: line.text || t('v.onote.emptyBlock') })
      label.title = line.text
      if (line.chapterLink) {
        card.createEl('span', {
          cls: 'mazi-onote-node-chapter',
          text: `→ ${wikiTargetBasename(line.chapterLink)}`
        })
      }
      card.addEventListener('dblclick', () => {
        void this.switchMode('list').then(() => this.focusLine(line.id, 'end'))
      })
    }

    board.addEventListener('mousedown', (e) => {
      if ((e.target as Element)?.closest('.mazi-onote-node')) return
      e.preventDefault()
      this.drag = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY }
      board.addClass('is-panning')
    })
    window.addEventListener('mousemove', this.onDragMove)
    window.addEventListener('mouseup', this.onDragEnd)
    board.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY)
    }, { passive: false })

    this.fitView()
  }

  private applyTransform(): void {
    if (!this.canvasEl) return
    this.canvasEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.scale * 100)}%`
  }

  private zoomAt(dir: number, mx?: number, my?: number): void {
    const old = this.scale
    const next = Math.min(2, Math.max(0.3, +(old * (dir > 0 ? 1.15 : 1 / 1.15)).toFixed(3)))
    if (next === old) return
    if (mx !== undefined && my !== undefined && this.boardEl) {
      const rect = this.boardEl.getBoundingClientRect()
      const p = zoomPanAt(this.panX, this.panY, old, next, mx - rect.left, my - rect.top)
      this.panX = p.panX
      this.panY = p.panY
    }
    this.scale = next
    this.applyTransform()
  }

  private fitView(): void {
    if (!this.boardEl || !this.canvasEl) return
    const vw = this.boardEl.clientWidth || 800
    const vh = this.boardEl.clientHeight || 600
    const cw = parseFloat(this.canvasEl.style.width) || 720
    const ch = parseFloat(this.canvasEl.style.height) || 480
    const fit = computeFitTransform(vw, vh, cw, ch, 0.3, 1.4)
    this.scale = fit.scale
    this.panX = fit.panX
    this.panY = fit.panY
    this.applyTransform()
  }

  // ==================== 笔记管理 ====================

  private async createNote(): Promise<void> {
    new TextPromptModal(this.app, {
      title: t('v.onote.create'),
      label: t('v.onote.noteName'),
      placeholder: t('v.onote.noteNamePh'),
      defaultValue: t('v.onote.defaultName'),
      submitText: t('common.create'),
      validate: (v) => (v.trim() ? null : t('v.onote.nameRequired')),
      onSubmit: async (name) => {
        try {
          const file = await this.store().createNote(name.trim())
          new Notice(t('v.onote.created'))
          await this.reload(true)
          this.currentFile = file
          this.lines = await this.store().readLines(file)
          this.render()
          this.focusFirstLine()
        } catch (err) {
          new Notice(t('v.common.errCreate', { msg: (err as Error).message }))
        }
      }
    }).open()
  }

  private focusFirstLine(): void {
    const first = this.lines[0]
    if (first) this.focusLine(first.id, 'end')
  }

  private renameNote(): void {
    if (!this.currentFile) return
    const file = this.currentFile
    new TextPromptModal(this.app, {
      title: t('v.onote.rename'),
      label: t('v.onote.noteName'),
      defaultValue: file.basename,
      submitText: t('common.rename'),
      validate: (v) => (v.trim() ? null : t('v.onote.nameRequired')),
      onSubmit: async (name) => {
        try {
          await this.store().renameNote(file, name.trim())
          new Notice(t('v.common.renamed'))
          await this.reload()
        } catch (err) {
          new Notice(t('v.common.errRename', { msg: (err as Error).message }))
        }
      }
    }).open()
  }

  private async deleteNote(): Promise<void> {
    if (!this.currentFile) return
    const file = this.currentFile
    if (!confirm(t('v.onote.confirmDelete', { name: file.basename }))) return
    try {
      await this.store().deleteNote(file)
      new Notice(t('v.onote.deleted'))
      this.currentFile = null
      await this.reload(true)
    } catch (err) {
      new Notice(t('v.common.errDelete', { msg: (err as Error).message }))
    }
  }

  // ==================== P7d：块 → 章节卡片闭环 ====================

  /** 收集某块及其子块的正文（子块降一级作为要点），作为新章开篇草稿与概要来源 */
  private collectBlockBody(line: OutlineNoteLine): string {
    const idx = this.lines.findIndex((l) => l.id === line.id)
    if (idx < 0) return line.text
    const parts: string[] = [line.text]
    let i = idx + 1
    while (i < this.lines.length && this.lines[i].depth > line.depth) {
      const child = this.lines[i]
      parts.push(`${'  '.repeat(child.depth - line.depth)}- ${child.text}`)
      i += 1
    }
    return parts.join('\n')
  }

  /**
   * 选目标卷：列 chapterRoot 下的直接子文件夹；记住上次选择。
   * 弹窗内支持「＋ 新建卷…」，长篇分卷时不必先退出到章节树建卷。
   */
  private pickVolume(): Promise<import('obsidian').TFolder | null> {
    const chapterRoot = this.plugin.chapterRootPath()
    const volumes = listVolumes(this.app, chapterRoot)
    // 上次选过的卷排到最前，仍可重新选
    if (this.lastVolumePath) {
      volumes.sort((a, b) => {
        if (a.path === this.lastVolumePath) return -1
        if (b.path === this.lastVolumePath) return 1
        return 0
      })
    }
    return new Promise((resolve) => {
      new PickVolumeForChapterModal(
        this.app,
        volumes,
        (volume) => {
          this.lastVolumePath = volume.path
          resolve(volume)
        },
        async (title) => {
          const order =
            volumes.reduce((max, v) => Math.max(max, parseName(v.name).order), 0) + 1
          const name = formatVolumeName(order, title, getLanguage())
          try {
            const folder = await this.app.vault.createFolder(`${chapterRoot}/${name}`)
            new Notice(t('v.onote.volumeCreated', { name }))
            return folder instanceof TFolder ? folder : null
          } catch (err) {
            new Notice(t('v.onote.volumeCreateFailed', { msg: (err as Error).message }))
            return null
          }
        }
      ).open()
    })
  }

  /** 建章的公共动作：建正文 + frontmatter 溯源 + 卷大纲 + 块尾标记；不 reload、不打开 */
  private async createChapterFromLine(
    line: OutlineNoteLine,
    volume: import('obsidian').TFolder,
    wordCountField: string
  ): Promise<TFile> {
    // 块文字若是「章名：概要」写法，自动拆成纯标题 + 概要，避免整段（含：。）进文件名
    const { title: rawTitle, summary } = splitBlockTitle(line.text || '')
    const title = rawTitle || t('ct.newChapter.default')
    const body = this.collectBlockBody(line)
    // collectBlockBody 首行就是块文字（= 标题），从正文草稿里去掉，避免与 H1 重复；
    // 拆出概要时用「本章概要：…」占首行，卷大纲会据此取概要。
    const rest = body.split('\n').slice(1).join('\n').trim()
    const bodyForChapter = summary
      ? [t('v.onote.chapterSummaryPrefix', { summary }), rest].filter(Boolean).join('\n')
      : rest
    const noteName = this.currentFile!.basename
    const backlink = `[[${noteName}#^${line.id}]]`
    const result = await expandChapterFromCard({
      app: this.app,
      cardId: line.id,
      cardTitle: title,
      cardBody: bodyForChapter,
      volumeFolder: volume,
      chapterRoot: this.plugin.chapterRootPath(),
      wordCountField,
      snowflakePath: '',
      backlinkField: t('v.onote.block'),
      backlinkTarget: backlink
    })
    // 块尾写 → [[章节名]] 溯源标记（幂等，按 block id 定位）
    await this.store().markConverted(this.currentFile!, line.id, result.file.basename)
    return result.file
  }

  private async convertLineToChapter(line: OutlineNoteLine): Promise<void> {
    if (line.chapterLink) { await this.openLinkedChapter(line); return }
    if (!this.currentFile) return
    await this.flush() // 先把正在编辑的文字落盘，避免建章后旧文本覆盖

    const volume = await this.pickVolume()
    if (!volume) return
    const wordCountField = effectiveWordCountField(this.plugin.data.settings.wordCountField)

    try {
      const file = await this.createChapterFromLine(line, volume, wordCountField)
      new Notice(t('v.onote.convertedChapter', { name: file.basename }))
      await this.reload()
      // 打开新章正文，并把章节大纲主面板刷新（vault create 事件已触发，无需手动）
      void this.app.workspace.getLeaf(false).openFile(file)
    } catch (err) {
      new Notice(t('v.onote.convertFailed', { msg: (err as Error).message }))
    }
  }

  /**
   * 批量转换：把本篇所有未转换的块，按笔记里的先后顺序一次性转成章节。
   * 一次性选卷；建章逐块进行，序号由 expandChapterFromCard 按卷内最大值递增，
   * 因此笔记顺序 = 转换后的章节编号顺序。转换后两处分叉独立维护。
   */
  private async batchConvertToChapters(): Promise<void> {
    if (!this.currentFile) return
    await this.flush()
    // 首行若是带子块的根块，视为整篇的标题（如「第一卷 想法」），不作为章节候选
    const first = this.lines[0]
    const titleRootId = first && first.depth === 0 && this.lines.some((l) => l.depth > 0)
      ? first.id
      : null
    const candidates = this.lines.filter(
      (l) => !l.chapterLink && (l.text || '').trim() && l.id !== titleRootId
    )
    // 父块被转换时，其子块已作为开篇草稿写入父章正文，不再单独建章，避免重复
    const candidateIds = new Set(candidates.map((l) => l.id))
    const targets: OutlineNoteLine[] = []
    const ancestorStack: OutlineNoteLine[] = []
    for (const line of this.lines) {
      while (ancestorStack.length && ancestorStack[ancestorStack.length - 1].depth >= line.depth) {
        ancestorStack.pop()
      }
      const hasConvertedAncestor = ancestorStack.some((a) => candidateIds.has(a.id))
      if (candidateIds.has(line.id) && !hasConvertedAncestor) targets.push(line)
      ancestorStack.push(line)
    }
    if (targets.length === 0) {
      new Notice(t('v.onote.noTargets'))
      return
    }
    const preview = targets.slice(0, 5).map((l) => l.text.trim()).join('、')
    const splitCount = targets.filter((l) => splitBlockTitle(l.text || '').summary).length
    const splitTip =
      splitCount > 0
        ? t('v.onote.splitTip', { n: splitCount })
        : ''
    // 没有分隔符、又超过 30 字的整段文字会被原样当作标题，提前说明，避免生成超长文件名
    const longTitleCount = targets.filter((l) => {
      const r = splitBlockTitle(l.text || '')
      return !r.summary && r.title.length > 30
    }).length
    const longTip =
      longTitleCount > 0
        ? t('v.onote.longTip', { n: longTitleCount })
        : ''
    if (
      !confirm(
        t('v.onote.confirmBatch', { n: targets.length, preview, more: targets.length > 5 ? '…' : '', splitTip, longTip })
      )
    )
      return

    const volume = await this.pickVolume()
    if (!volume) return
    const wordCountField = effectiveWordCountField(this.plugin.data.settings.wordCountField)
    let done = 0
    const created: string[] = []
    try {
      for (const line of targets) {
        try {
          const file = await this.createChapterFromLine(line, volume, wordCountField)
          created.push(file.basename)
          done += 1
        } catch (err) {
          console.warn('[outline-note] 单块转章节失败', line.id, err)
        }
      }
      await this.reload()
      new Notice(t('v.onote.batchDone', { done, total: targets.length, names: created.slice(0, 5).join(t('common.listSep')), more: created.length > 5 ? '…' : '' }))
    } catch (err) {
      new Notice(t('v.onote.batchFailed', { msg: (err as Error).message }))
    }
  }

  private async openLinkedChapter(line: OutlineNoteLine): Promise<void> {
    if (!line.chapterLink) return
    const target = wikiTargetBasename(line.chapterLink)
    // 全库按 basename 找章节正文（章节名全局唯一，命名规范已保证卷内序号）
    const files = listFilesUnder(
      this.app,
      this.plugin.data.settings.projectRoot || '',
      { markdownOnly: true }
    ).filter((f) => f.basename === target)
    if (files.length === 0) {
      new Notice(t('v.onote.chapterMissing', { target }))
      return
    }
    await this.app.workspace.getLeaf(false).openFile(files[0])
  }
}
