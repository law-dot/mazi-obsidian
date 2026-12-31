import { effectiveWordCountField } from '../utils/wordCount'
import { ItemView, Notice, setIcon, TFile, TFolder, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { SnowflakeCard } from '../snowflakeBoardStore'
import { typeColor, typeMeta } from '../utils/snowflakeCardTypes'
import { CardEditModal } from './snowflakeBoardView'
import { PickVolumeForChapterModal } from '../ui/snowflakeVolumePicker'
import {
  expandChapterFromCard,
  resolveChapterWordCount
} from '../utils/snowflakeChapterExpand'
import {
  computeTreeLayout,
  computeFitTransform,
  zoomPanAt,
  visibleFoldedNodes,
  TREE_CARD_W,
  TREE_CARD_H
} from '../utils/snowflakeTreeLayout'

export const VIEW_TYPE_SNOWFLAKE_TREE = 'mazi-snowflake-tree'
const TREE_MIN_SCALE = 0.3
const TREE_MAX_SCALE = 2
const TREE_ZOOM_STEP = 1.15

/**
 * 雪花四向树视图：上父 / 下子 / 左右同级。
 * 布局完全由 parentId + siblingOrder 实时算出，折叠读 tree.collapsed；
 * 不读也不写 board.x/y（那是软木板的坐标），两套视图共享同一份 md 块数据。
 */
export class SnowflakeTreeView extends ItemView {
  private boardEl!: HTMLDivElement
  /** 变换层：卡片与 SVG 连线都在里面，缩放/平移只改它的 transform */
  private canvasEl!: HTMLDivElement
  private svg!: SVGSVGElement
  private orphanBar!: HTMLDivElement
  private hint!: HTMLSpanElement
  private linkBtn!: HTMLButtonElement
  private panBtn!: HTMLButtonElement
  private zoomLabel!: HTMLSpanElement
  private linkMode = false
  private panMode = false
  private scale = 1
  private panX = 0
  private panY = 0
  private drag: { x: number; y: number; panX: number; panY: number } | null = null
  private suppressModifyUntil = 0
  private modifyTimer = 0
  /** 网状关联：点第一张卡设为源，再点第二张卡建立/取消关联 */
  private linkSource: string | null = null
  /** 当前板数据缓存，供工具栏切换关联模式时原地重渲染（避免多读一次盘） */
  private currentBoard: import('../snowflakeBoardStore').SnowflakeBoard = {
    cards: [], nodes: {}, orphans: []
  }
  /** P6c：章节卡的已关联章节字数缓存（cardId → 字数），reload 时批量算一次 */
  private chapterWordCounts = new Map<string, number>()

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  private get store() { return this.plugin.snowflakeBoardStore }

  getViewType(): string { return VIEW_TYPE_SNOWFLAKE_TREE }
  getDisplayText(): string { return t('v.label.snowflakeTree') }
  getIcon(): string { return 'git-fork' }

  async onOpen(): Promise<void> {
    this.mount()
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (!(file instanceof TFile) || file.path !== this.store.resolvePath()) return
        if (Date.now() < this.suppressModifyUntil) return
        window.clearTimeout(this.modifyTimer)
        this.modifyTimer = window.setTimeout(() => void this.reload(), 250)
      })
    )
    await this.reload()
  }

  async onClose(): Promise<void> {
    window.clearTimeout(this.modifyTimer)
    window.removeEventListener('mousemove', this.onDragMove)
    window.removeEventListener('mouseup', this.onDragEnd)
    window.removeEventListener('keydown', this.onKeyDown)
    this.contentEl.empty()
  }

  /**
   * 空格键切换抓手（toggle）：按一下开、再按一下关。
   * 只在本视图为激活面板、且焦点不在输入控件/可编辑区时响应，
   * 避免在卡片编辑弹窗或搜索框里打字时被劫持；同时忽略长按 repeat。
   */
  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.code !== 'Space' || e.repeat) return
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    if (this.app.workspace.activeLeaf !== this.leaf) return
    const active = document.activeElement as HTMLElement | null
    if (active) {
      const tag = active.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) return
    }
    e.preventDefault()
    this.togglePanMode()
  }

  /** 抓手开关：工具栏按钮与空格键共用，保证状态一致 */
  private togglePanMode(): void {
    this.panMode = !this.panMode
    this.syncToolbar()
  }

  /** 抓手/中键拖拽：以按下瞬间的 pan 为基准，位移直接叠加 */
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

  private mount(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-tree-view')

    const top = root.createDiv({ cls: 'mazi-tree-top' })
    top.createEl('div', { cls: 'mazi-tree-title', text: t('v.label.snowflakeTree') })
    const actions = top.createDiv({ cls: 'mazi-tree-actions' })

    const addRoot = actions.createEl('button', { cls: 'mod-cta', text: t('v.snow.plusRoot') })
    addRoot.addEventListener('click', () => this.addCard(null, null))

    this.linkBtn = actions.createEl('button', { text: t('v.snow.linkMode') })
    this.linkBtn.setAttribute('aria-label', t('v.snow.linkHint'))
    this.linkBtn.addEventListener('click', () => {
      this.linkMode = !this.linkMode
      this.linkSource = null
      this.syncToolbar()
      this.renderFromCache()
    })

    const skeleton = actions.createEl('button', { text: t('v.snow.tenStep') })
    skeleton.setAttribute('aria-label', t('v.snow.tenStepDesc'))
    skeleton.addEventListener('click', () => void this.plugin.generateSnowflakeSkeleton())

    const expandOne = actions.createEl('button', { text: t('v.snow.expandOne') })
    expandOne.setAttribute('aria-label', t('v.snow.expandOneDesc'))
    expandOne.addEventListener('click', () => void this.expandOneLevel())
    const expand = actions.createEl('button', { text: t('v.common.expandAll') })
    expand.addEventListener('click', () => void this.setAllCollapsed(false))
    const collapse = actions.createEl('button', { text: t('v.common.collapseAll') })
    collapse.addEventListener('click', () => void this.setAllCollapsed(true))

    this.panBtn = actions.createEl('button', { text: t('v.snow.grab') })
    this.panBtn.setAttribute('aria-label', t('v.snow.grabDesc'))
    this.panBtn.addEventListener('click', () => this.togglePanMode())

    const zoom = actions.createSpan({ cls: 'mazi-tree-zoom' })
    const zoomOut = zoom.createEl('button', { text: '−' })
    zoomOut.setAttribute('aria-label', t('v.common.zoomOut'))
    zoomOut.addEventListener('click', () => this.zoomAt(-1))
    this.zoomLabel = zoom.createEl('span', { cls: 'mazi-tree-zoom-label', text: '100%' })
    const zoomIn = zoom.createEl('button', { text: '+' })
    zoomIn.setAttribute('aria-label', t('v.common.zoomIn'))
    zoomIn.addEventListener('click', () => this.zoomAt(1))
    const fit = zoom.createEl('button', { text: t('v.common.fit') })
    fit.setAttribute('aria-label', t('v.snow.fitTree'))
    fit.addEventListener('click', () => this.fitView())

    const openFile = actions.createEl('button', { text: t('v.snow.openMd') })
    openFile.addEventListener('click', () => void this.openSource())

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', t('v.snow.reload'))
    refresh.addEventListener('click', () => void this.reload())

    this.hint = top.createEl('span', { cls: 'mazi-tree-hint' })

    this.orphanBar = root.createDiv({ cls: 'mazi-tree-orphanbar' })
    this.orphanBar.hide()
    this.boardEl = root.createDiv({ cls: 'mazi-tree-board' })
    this.canvasEl = this.boardEl.createDiv({ cls: 'mazi-tree-canvas' })

    this.boardEl.addEventListener('mousedown', (e) => {
      const target = e.target as Element | null
      if (target?.closest('button')) return
      if (e.button !== 1 && !(this.panMode && e.button === 0)) return
      e.preventDefault()
      this.drag = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY }
      this.boardEl.addClass('is-panning')
    })
    window.addEventListener('mousemove', this.onDragMove)
    window.addEventListener('mouseup', this.onDragEnd)
    window.addEventListener('keydown', this.onKeyDown)
    this.boardEl.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY)
    }, { passive: false })
  }

  private async reload(): Promise<void> {
    const board = await this.store.load()
    this.currentBoard = board
    this.currentNodes = board.nodes
    this.syncOrphanBar(board.orphans.length)
    await this.refreshChapterWordCounts(board)
    this.render(board)
    this.syncToolbar()
  }

  /** 批量读取章节卡关联章节的字数；章节被删则去掉关联缓存，卡片上不再显示 */
  private async refreshChapterWordCounts(
    board: import('../snowflakeBoardStore').SnowflakeBoard
  ): Promise<void> {
    this.chapterWordCounts.clear()
    const field = effectiveWordCountField(this.plugin.data.settings.wordCountField)
    await Promise.all(
      board.cards.map(async (c) => {
        const path = board.nodes[c.id]?.chapterPath ?? null
        if (!path) return
        const r = await resolveChapterWordCount(this.app, path, field)
        if (r) this.chapterWordCounts.set(c.id, r.wordCount)
      })
    )
  }

  /** 工具栏状态：关联模式高亮按钮，并按是否选源更新提示 */
  private syncToolbar(): void {
    this.linkBtn?.toggleClass('mod-cta', this.linkMode)
    this.panBtn?.toggleClass('mod-cta', this.panMode)
    this.boardEl?.toggleClass('is-pan-ready', this.panMode)
    if (!this.hint) return
    if (!this.linkMode) {
      this.hint.textContent = t('v.snow.treeHint')
    } else if (!this.linkSource) {
      this.hint.textContent = t('v.snow.linkPickFirst')
    } else {
      const src = this.currentBoard.cards.find((c) => c.id === this.linkSource)
      this.hint.textContent = t('v.snow.linkPickFirstTree', { title: src?.title ?? '?' })
    }
  }

  /** 用缓存板数据原地重绘（关联模式切换时调用，不读盘、不重置缩放视角） */
  private renderFromCache(): void {
    this.render(this.currentBoard, true)
  }

  private syncOrphanBar(n: number): void {
    if (n === 0) { this.orphanBar.hide(); return }
    this.orphanBar.show()
    this.orphanBar.empty()
    this.orphanBar.createSpan({ text: t('v.snow.idsLostTree', { n }) })
    const fix = this.orphanBar.createEl('button', { text: t('v.snow.reattach') })
    fix.addEventListener('click', () => void this.repair())
  }

  private async repair(): Promise<void> {
    try {
      const r = await this.store.repairOrphans()
      new Notice(t('v.snow.reattachDone', { reattached: r.reattached, dropped: r.dropped }))
      this.suppressModifyUntil = Date.now() + 2000
      await this.reload()
    } catch (err) { new Notice(t('v.common.errFix', { msg: (err as Error).message })) }
  }

  // ---------- 渲染 ----------

  private render(
    board: import('../snowflakeBoardStore').SnowflakeBoard,
    preserveView = false
  ): void {
    const present = board.cards.map((c) => c.id)
    this.currentNodes = board.nodes
    const cardsById = new Map(board.cards.map((c) => [c.id, c]))
    const layout = computeTreeLayout(board.nodes, present)
    this.currentLayout = layout

    const host = this.canvasEl
    host.empty()
    host.style.width = `${layout.width}px`
    host.style.height = `${layout.height}px`

    if (present.length === 0) {
      host.setCssProps({ '--mazi-width': '100%' })
      host.addClass('mazi-v-width')
      host.setCssProps({ '--mazi-height': '100%' })
      host.addClass('mazi-v-height')
      this.scale = 1
      this.panX = 0
      this.panY = 0
      this.applyTransform()
      const empty = host.createDiv({ cls: 'mazi-tree-empty' })
      empty.createEl('div', { text: t('v.snow.treeEmpty') })
      const gen = empty.createEl('button', { cls: 'mod-cta', text: t('v.snow.genTenStep') })
      gen.addEventListener('click', () => void this.plugin.generateSnowflakeSkeleton())
      empty.createEl('div', { cls: 'mazi-tree-empty-sub', text: t('v.snow.treeEmptyTip') })
      return
    }

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.addClass('mazi-tree-links')
    this.svg.style.width = `${layout.width}px`
    this.svg.style.height = `${layout.height}px`
    host.appendChild(this.svg)

    const pos = new Map(layout.items.map((i) => [i.id, i]))
    // 父子实线
    for (const e of layout.edges) {
      const a = pos.get(e.from)
      const b = pos.get(e.to)
      if (!a || !b) continue
      const x1 = a.x + TREE_CARD_W / 2
      const y1 = a.y + TREE_CARD_H
      const x2 = b.x + TREE_CARD_W / 2
      const y2 = b.y
      const midY = (y1 + y2) / 2
      this.addPath(`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`, 'mazi-tree-edge')
    }
    // 关联虚线（links[]，双向只画一次），仅两端都可见时画
    for (const id of present) {
      const node = board.nodes[id]
      if (!node) continue
      for (const to of node.links) {
        if (id >= to || !pos.has(to)) continue
        const a = pos.get(id)!
        const b = pos.get(to)!
        this.addPath(
          `M ${a.x + TREE_CARD_W / 2} ${a.y + TREE_CARD_H / 2} Q ${(a.x + b.x) / 2} ${(a.y + b.y) / 2 - 40} ${b.x + TREE_CARD_W / 2} ${b.y + TREE_CARD_H / 2}`,
          'mazi-tree-link'
        )
      }
    }

    for (const item of layout.items) {
      const card = cardsById.get(item.id)
      if (card) this.renderCard(host, card, item.depth, board.nodes[item.id].tree.collapsed)
    }
    // 每次重排后自动适配视口：结构/折叠变化都能一眼总揽全貌；
    // 关联模式内原地重绘时保留用户手动缩放/平移的视角。
    if (preserveView) this.applyTransform()
    else this.fitView()
  }

  // ---------- 缩放 / 平移 ----------

  private applyTransform(): void {
    this.canvasEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.scale * 100)}%`
  }

  /** 以鼠标位置（或画布中心）为锚点缩放，保证指针下的内容不漂移 */
  private zoomAt(direction: number, clientX?: number, clientY?: number): void {
    const rect = this.boardEl.getBoundingClientRect()
    const mx = clientX === undefined ? rect.width / 2 : clientX - rect.left
    const my = clientY === undefined ? rect.height / 2 : clientY - rect.top
    const old = this.scale
    const next = Math.min(TREE_MAX_SCALE, Math.max(TREE_MIN_SCALE,
      old * (direction > 0 ? TREE_ZOOM_STEP : 1 / TREE_ZOOM_STEP)))
    if (next === old) return
    const pan = zoomPanAt(this.panX, this.panY, old, next, mx, my)
    this.scale = next
    this.panX = pan.panX
    this.panY = pan.panY
    this.applyTransform()
  }

  /** 把整棵树缩放并居中到当前视口 */
  private fitView(): void {
    const vw = this.boardEl.clientWidth || 800
    const vh = this.boardEl.clientHeight || 600
    const cw = parseFloat(this.canvasEl.style.width) || 1200
    const ch = parseFloat(this.canvasEl.style.height) || 800
    const fit = computeFitTransform(vw, vh, cw, ch, TREE_MIN_SCALE, TREE_MAX_SCALE)
    this.scale = fit.scale
    this.panX = fit.panX
    this.panY = fit.panY
    this.applyTransform()
  }

  private addPath(d: string, cls: string): void {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.addClass(cls)
    path.setAttribute('d', d)
    this.svg.appendChild(path)
  }

  private renderCard(parent: HTMLElement, card: SnowflakeCard, depth: number, collapsed: boolean): void {
    const item = this.itemFor(card.id)
    if (!item) return
    const el = parent.createDiv({ cls: 'mazi-tree-card' })
    el.style.left = `${item.x}px`
    el.style.top = `${item.y}px`
    el.dataset.depth = String(depth)
    el.toggleClass('is-link-source', this.linkSource === card.id)
    el.toggleClass('is-link-mode', this.linkMode)
    const node = this.currentNodes[card.id]
    if (node) el.style.setProperty('--mazi-type-color', typeColor(node.type))
    const meta = el.createDiv({ cls: 'mazi-tree-card-meta' })
    meta.createEl('span', {
      cls: 'mazi-tree-card-type',
      text: node ? typeMeta(node.type).label : t('v.snow.freeNote')
    })
    meta.createEl('span', { cls: 'mazi-tree-card-depth', text: t('v.common.levelN', { n: depth + 1 }) })
    // P6c：章节卡显示已关联章节的字数，未展开时不显示
    const wc = this.chapterWordCounts.get(card.id)
    if (node?.type === 'chapter' && wc !== undefined) {
      const badge = meta.createEl('span', {
        cls: 'mazi-tree-card-wc',
        text: t('v.common.words', { n: wc })
      })
      badge.setAttribute('title', t('v.snow.wordCountHint'))
    }

    const head = el.createDiv({ cls: 'mazi-tree-card-head' })
    head.createEl('div', { cls: 'mazi-tree-card-title', text: card.title })
    const actions = head.createDiv({ cls: 'mazi-tree-card-actions' })

    // 折叠/展开（有子节点才显示）
    const hasChildren = !!this.currentChildren(card.id).length
    if (hasChildren) {
      const fold = actions.createEl('button', { cls: 'mazi-icon-button' })
      setIcon(fold, collapsed ? 'chevron-down' : 'chevron-up')
      fold.setAttribute('aria-label', collapsed ? t('v.snow.expandTree') : t('v.snow.collapseTree'))
      fold.addEventListener('click', (e) => { e.stopPropagation(); void this.toggleCollapse(card.id) })
    }
    const addParent = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addParent, 'arrow-up')
    addParent.setAttribute('aria-label', t('v.snow.addParent'))
    addParent.addEventListener('click', (e) => { e.stopPropagation(); this.addParent(card.id) })
    const addChild = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addChild, 'arrow-down')
    addChild.setAttribute('aria-label', t('v.snow.addChild'))
    addChild.addEventListener('click', (e) => { e.stopPropagation(); this.addCard(card.id, null) })
    const addLeft = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addLeft, 'arrow-left')
    addLeft.setAttribute('aria-label', t('v.snow.addLeftSibling'))
    addLeft.addEventListener('click', (e) => { e.stopPropagation(); this.addCard(card.id, 'left') })
    const addRight = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addRight, 'arrow-right')
    addRight.setAttribute('aria-label', t('v.snow.addRightSibling'))
    addRight.addEventListener('click', (e) => { e.stopPropagation(); this.addCard(card.id, 'right') })
    // P6c：仅章节卡显示「展开为章节」；已关联时图标变为跳转
    if (node?.type === 'chapter') {
      const linked = !!node.chapterPath && this.chapterWordCounts.has(card.id)
      const expandBtn = actions.createEl('button', { cls: 'mazi-icon-button' })
      setIcon(expandBtn, linked ? 'external-link' : 'file-plus')
      expandBtn.setAttribute('aria-label', linked ? t('v.snow.openChapter') : t('v.snow.expandToChapter'))
      expandBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        if (linked) void this.openLinkedChapter(card.id)
        else this.expandChapter(card)
      })
    }
    const edit = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(edit, 'pencil')
    edit.setAttribute('aria-label', t('v.common.edit'))
    edit.addEventListener('click', (e) => { e.stopPropagation(); this.openEdit(card) })
    const del = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(del, 'trash-2')
    del.setAttribute('aria-label', t('v.snow.deleteCard'))
    del.addEventListener('click', (e) => { e.stopPropagation(); void this.deleteCard(card.id) })

    if (card.body.trim()) {
      const body = el.createDiv({ cls: 'mazi-tree-card-body', text: card.body })
      body.setAttribute('title', card.body)
    }
    el.addEventListener('click', () => { if (this.linkMode) void this.onCardClick(card.id) })
    el.addEventListener('dblclick', () => { if (!this.linkMode) this.openEdit(card) })
  }

  /** 关联模式下的卡片点击：选源 / 建立或取消关联 */
  private async onCardClick(id: string): Promise<void> {
    if (!this.linkSource) {
      this.linkSource = id
      this.syncToolbar()
      this.renderFromCache()
      return
    }
    if (this.linkSource === id) {
      this.linkSource = null
      this.syncToolbar()
      this.renderFromCache()
      return
    }
    const from = this.linkSource
    const linked = (this.currentNodes[from]?.links ?? []).includes(id)
    this.linkSource = null
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.setLink(from, id, !linked)
      await this.reload()
      new Notice(linked ? t('v.snow.unlinked') : t('v.snow.linked'))
    } catch (err) {
      new Notice(t('v.common.errLink', { msg: (err as Error).message }))
    }
  }

  /** 渲染期缓存布局坐标：render() 内部用，避免重复计算 */
  private currentLayout: ReturnType<typeof computeTreeLayout> | null = null
  private itemFor(id: string) {
    return this.currentLayout?.items.find((i) => i.id === id)
  }
  private currentNodes: Record<string, import('../snowflakeBoardStore').SnowflakeBoardNode> = {}
  /** 取某父节点的直接子节点；传 null 表示根层。 */
  private currentChildren(parentId: string | null): string[] {
    return Object.entries(this.currentNodes)
      .filter(([, n]) => (n.parentId ?? null) === (parentId ?? null))
      .sort((a, b) => a[1].siblingOrder - b[1].siblingOrder)
      .map(([cid]) => cid)
  }

  // ---------- P6c：展开为章节 ----------

  /** 正文根目录下的卷（直接子文件夹），与章节树口径一致 */
  private listVolumes(): TFolder[] {
    const root = this.app.vault.getAbstractFileByPath(this.plugin.chapterRootPath())
    if (!(root instanceof TFolder)) return []
    return root.children
      .filter((c): c is TFolder => c instanceof TFolder)
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }

  /** 章节卡「展开为章节」：选卷 → 建章 → 回写卡片关联 → 打开新章 */
  private expandChapter(card: SnowflakeCard): void {
    const volumes = this.listVolumes()
    if (volumes.length === 0) {
      new Notice(t('v.snow.noVolume'))
      return
    }
    new PickVolumeForChapterModal(this.app, volumes, (volume) => {
      void (async () => {
        try {
          // 建章会改正文目录，抑制 modify 事件避免与雪花.md 刷新的竞态
          this.suppressModifyUntil = Date.now() + 2500
          const result = await expandChapterFromCard({
            app: this.app,
            cardId: card.id,
            cardTitle: card.title,
            cardBody: card.body,
            volumeFolder: volume,
            chapterRoot: this.plugin.chapterRootPath(),
            wordCountField: effectiveWordCountField(this.plugin.data.settings.wordCountField),
            snowflakePath: this.store.resolvePath()
          })
          await this.store.setCardChapter(card.id, result.file.path)
          await this.reload()
          new Notice(t('v.snow.expandedToChapter', { name: result.file.basename }))
          await this.app.workspace.getLeaf(false).openFile(result.file)
        } catch (err) {
          new Notice(t('v.snow.expandFailed', { msg: (err as Error).message }))
        }
      })()
    }).open()
  }

  /** 打开章节卡已关联的正文章节 */
  private async openLinkedChapter(cardId: string): Promise<void> {
    const path = this.currentNodes[cardId]?.chapterPath
    if (!path) return
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) {
      new Notice(t('v.snow.chapterGone'))
      return
    }
    await this.app.workspace.getLeaf(false).openFile(file)
  }

  // ---------- 操作 ----------

  /**
   * 新增卡片。
   * @param anchor 参照卡：非空 id=以其为父/同级；null=新建根
   * @param side null=作为 anchor 的子；'left'/'right'=作为 anchor 的同级插到左/右
   */
  private addCard(anchor: string | null, side: 'left' | 'right' | null): void {
    new CardEditModal(this.app, { title: t('v.snow.newCardShort'), body: '' }, true, async (title, body) => {
      try {
        this.suppressModifyUntil = Date.now() + 2500
        let newId: string

        if (!anchor) {
          newId = await this.store.createCard(title, body, {
            parentId: null,
            siblingOrder: this.rootCount()
          })
        } else if (side === null) {
          newId = await this.store.createCard(title, body, {
            parentId: anchor,
            siblingOrder: this.currentChildren(anchor).length
          })
        } else {
          const node = this.currentNodes[anchor]
          const siblings = this.currentChildren(node.parentId ?? null)
          const idx = siblings.indexOf(anchor)
          newId = await this.store.createCard(title, body, {
            parentId: node.parentId,
            siblingOrder: idx >= 0 ? idx : siblings.length
          })
          // createCard 追加到末尾，reorder 把它挪到同级目标位置
          await this.store.reorder(newId, side === 'left' ? Math.max(0, idx) : idx + 1)
        }
        new Notice(t('v.snow.cardCreated'))
        await this.reload()
      } catch (err) { new Notice(t('v.common.errCreate', { msg: (err as Error).message })) }
    }).open()
  }

  /** 为 anchor 插入一个父节点：新卡占用 anchor 原父的层级，anchor 挂到新卡下 */
  private addParent(anchor: string): void {
    new CardEditModal(this.app, { title: t('v.snow.newParent'), body: '' }, true, async (title, body) => {
      try {
        this.suppressModifyUntil = Date.now() + 2500
        const node = this.currentNodes[anchor]
        if (!node) return
        const newId = await this.store.createCard(title, body, {
          parentId: node.parentId,
          siblingOrder: node.siblingOrder
        })
        const ok = await this.store.setParent(anchor, newId)
        if (!ok) new Notice(t('v.snow.cycleDetected'))
        await this.reload()
      } catch (err) { new Notice(t('v.common.errCreate', { msg: (err as Error).message })) }
    }).open()
  }

  private rootCount(): number {
    return Object.values(this.currentNodes).filter((n) => n.parentId === null).length
  }

  private openEdit(card: SnowflakeCard): void {
    new CardEditModal(this.app, { title: card.title, body: card.body }, false, async (title, body) => {
      try {
        this.suppressModifyUntil = Date.now() + 2000
        await this.store.updateCardText(card.id, title, body)
        await this.reload()
      } catch (err) { new Notice(t('v.common.errSave', { msg: (err as Error).message })) }
    }).open()
  }

  private async deleteCard(id: string): Promise<void> {
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.deleteCard(id)
      await this.reload()
      new Notice(t('v.snow.cardDeletedPromoted'))
    } catch (err) { new Notice(t('v.common.errDelete', { msg: (err as Error).message })) }
  }

  private async toggleCollapse(id: string): Promise<void> {
    const node = this.currentNodes[id]
    if (!node) return
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.setCollapsed(id, !node.tree.collapsed, 'tree')
      await this.reload()
    } catch (err) { new Notice(t('v.common.errOp', { msg: (err as Error).message })) }
  }

  /** 展开一层：只把当前可见的折叠节点放开一层，而不是一次性铺满整棵树 */
  private async expandOneLevel(): Promise<void> {
    try {
      const board = await this.store.load()
      const ids = board.cards.map((c) => c.id)
      const frontier = visibleFoldedNodes(board.nodes, ids)
      if (frontier.length === 0) {
        new Notice(t('v.snow.allVisibleExpanded'))
        return
      }
      for (const id of frontier) board.nodes[id].tree.collapsed = false
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.saveBoard(board)
      await this.reload()
      new Notice(t('v.snow.expandedOneCount', { n: frontier.length }))
    } catch (err) { new Notice(t('v.common.errOp', { msg: (err as Error).message })) }
  }

  private async setAllCollapsed(collapsed: boolean): Promise<void> {
    try {
      const board = await this.store.load()
      for (const node of Object.values(board.nodes)) node.tree.collapsed = collapsed
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.saveBoard(board)
      await this.reload()
      new Notice(collapsed ? t('v.snow.allCollapsed') : t('v.snow.allExpanded'))
    } catch (err) { new Notice(t('v.common.errOp', { msg: (err as Error).message })) }
  }

  private async openSource(): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(this.store.resolvePath())
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file)
    else new Notice(t('v.snow.mdMissing'))
  }
}
