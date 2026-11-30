import { ItemView, Notice, setIcon, TFile, TFolder, WorkspaceLeaf } from 'obsidian'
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
  TREE_CARD_W,
  TREE_CARD_H
} from '../utils/snowflakeTreeLayout'

export const VIEW_TYPE_SNOWFLAKE_TREE = 'mazi-snowflake-tree'

/**
 * 雪花四向树视图：上父 / 下子 / 左右同级。
 * 布局完全由 parentId + siblingOrder 实时算出，折叠读 tree.collapsed；
 * 不读也不写 board.x/y（那是软木板的坐标），两套视图共享同一份 md 块数据。
 */
export class SnowflakeTreeView extends ItemView {
  private boardEl!: HTMLDivElement
  private svg!: SVGSVGElement
  private orphanBar!: HTMLDivElement
  private hint!: HTMLSpanElement
  private linkBtn!: HTMLButtonElement
  private linkMode = false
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
  getDisplayText(): string { return '雪花四向树' }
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
    this.contentEl.empty()
  }

  private mount(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-tree-view')

    const top = root.createDiv({ cls: 'mazi-tree-top' })
    top.createEl('div', { cls: 'mazi-tree-title', text: '雪花四向树' })
    const actions = top.createDiv({ cls: 'mazi-tree-actions' })

    const addRoot = actions.createEl('button', { cls: 'mod-cta', text: '+ 根卡片' })
    addRoot.addEventListener('click', () => this.addCard(null, null))

    this.linkBtn = actions.createEl('button', { text: '关联模式' })
    this.linkBtn.setAttribute('aria-label', '点两张卡建立或取消网状关联')
    this.linkBtn.addEventListener('click', () => {
      this.linkMode = !this.linkMode
      this.linkSource = null
      this.syncToolbar()
      this.renderFromCache()
    })

    const skeleton = actions.createEl('button', { text: '十步骨架' })
    skeleton.setAttribute('aria-label', '一键生成十步法骨架空卡（已有卡片时先询问）')
    skeleton.addEventListener('click', () => void this.plugin.generateSnowflakeSkeleton())

    const expand = actions.createEl('button', { text: '全部展开' })
    expand.addEventListener('click', () => void this.setAllCollapsed(false))
    const collapse = actions.createEl('button', { text: '全部折叠' })
    collapse.addEventListener('click', () => void this.setAllCollapsed(true))

    const openFile = actions.createEl('button', { text: '打开雪花.md' })
    openFile.addEventListener('click', () => void this.openSource())

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', '从文件刷新')
    refresh.addEventListener('click', () => void this.reload())

    this.hint = top.createEl('span', { cls: 'mazi-tree-hint' })

    this.orphanBar = root.createDiv({ cls: 'mazi-tree-orphanbar' })
    this.orphanBar.hide()
    this.boardEl = root.createDiv({ cls: 'mazi-tree-board' })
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
    const field = this.plugin.data.settings.wordCountField || '字数'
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
    if (!this.hint) return
    if (!this.linkMode) {
      this.hint.textContent = '上=父 · 下=子 · 左右=同级 · 悬停卡片可加父/加子/加同级'
    } else if (!this.linkSource) {
      this.hint.textContent = '关联模式：点第一张卡作为起点'
    } else {
      const src = this.currentBoard.cards.find((c) => c.id === this.linkSource)
      this.hint.textContent = `关联模式：已选「${src?.title ?? '?'}」· 点第二张卡建立/取消关联，再点一次起点取消`
    }
  }

  /** 用缓存板数据原地重绘（关联模式切换时调用，不读盘） */
  private renderFromCache(): void {
    this.render(this.currentBoard)
  }

  private syncOrphanBar(n: number): void {
    if (n === 0) { this.orphanBar.hide(); return }
    this.orphanBar.show()
    this.orphanBar.empty()
    this.orphanBar.createSpan({ text: `检测到 ${n} 张卡片的块 ID 丢失。` })
    const fix = this.orphanBar.createEl('button', { text: '按标题回填' })
    fix.addEventListener('click', () => void this.repair())
  }

  private async repair(): Promise<void> {
    try {
      const r = await this.store.repairOrphans()
      new Notice(`已回填 ${r.reattached} 张，清理 ${r.dropped} 条失联记录`)
      this.suppressModifyUntil = Date.now() + 2000
      await this.reload()
    } catch (err) { new Notice(`修复失败：${(err as Error).message}`) }
  }

  // ---------- 渲染 ----------

  private render(board: import('../snowflakeBoardStore').SnowflakeBoard): void {
    const present = board.cards.map((c) => c.id)
    this.currentNodes = board.nodes
    const cardsById = new Map(board.cards.map((c) => [c.id, c]))
    const layout = computeTreeLayout(board.nodes, present)
    this.currentLayout = layout

    const host = this.boardEl
    host.empty()
    host.style.setProperty('--tree-w', `${layout.width}px`)
    host.style.setProperty('--tree-h', `${layout.height}px`)

    if (present.length === 0) {
      const empty = host.createDiv({ cls: 'mazi-tree-empty' })
      empty.createEl('div', { text: '还没有卡片 · 点「+ 根卡片」开始' })
      const gen = empty.createEl('button', { cls: 'mod-cta', text: '一键生成十步骨架' })
      gen.addEventListener('click', () => void this.plugin.generateSnowflakeSkeleton())
      empty.createEl('div', { cls: 'mazi-tree-empty-sub', text: '先建一个中心想法，也可一键生成十步法骨架，再逐层展开填写' })
      return
    }

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.addClass('mazi-tree-links')
    this.svg.setAttribute('width', '100%')
    this.svg.setAttribute('height', '100%')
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
      text: node ? typeMeta(node.type).label : '自由笔记'
    })
    meta.createEl('span', { cls: 'mazi-tree-card-depth', text: `第 ${depth + 1} 层` })
    // P6c：章节卡显示已关联章节的字数，未展开时不显示
    const wc = this.chapterWordCounts.get(card.id)
    if (node?.type === 'chapter' && wc !== undefined) {
      const badge = meta.createEl('span', {
        cls: 'mazi-tree-card-wc',
        text: `${wc} 字`
      })
      badge.setAttribute('title', '关联正文章节的当前字数，点卡片头部的章节按钮可跳转')
    }

    const head = el.createDiv({ cls: 'mazi-tree-card-head' })
    head.createEl('div', { cls: 'mazi-tree-card-title', text: card.title })
    const actions = head.createDiv({ cls: 'mazi-tree-card-actions' })

    // 折叠/展开（有子节点才显示）
    const hasChildren = !!this.currentChildren(card.id).length
    if (hasChildren) {
      const fold = actions.createEl('button', { cls: 'mazi-icon-button' })
      setIcon(fold, collapsed ? 'chevron-down' : 'chevron-up')
      fold.setAttribute('aria-label', collapsed ? '展开子树' : '折叠子树')
      fold.addEventListener('click', (e) => { e.stopPropagation(); void this.toggleCollapse(card.id) })
    }
    const addParent = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addParent, 'arrow-up')
    addParent.setAttribute('aria-label', '加父节点')
    addParent.addEventListener('click', (e) => { e.stopPropagation(); this.addParent(card.id) })
    const addChild = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addChild, 'arrow-down')
    addChild.setAttribute('aria-label', '加子节点')
    addChild.addEventListener('click', (e) => { e.stopPropagation(); this.addCard(card.id, null) })
    const addLeft = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addLeft, 'arrow-left')
    addLeft.setAttribute('aria-label', '左侧加同级')
    addLeft.addEventListener('click', (e) => { e.stopPropagation(); this.addCard(card.id, 'left') })
    const addRight = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addRight, 'arrow-right')
    addRight.setAttribute('aria-label', '右侧加同级')
    addRight.addEventListener('click', (e) => { e.stopPropagation(); this.addCard(card.id, 'right') })
    // P6c：仅章节卡显示「展开为章节」；已关联时图标变为跳转
    if (node?.type === 'chapter') {
      const linked = !!node.chapterPath && this.chapterWordCounts.has(card.id)
      const expandBtn = actions.createEl('button', { cls: 'mazi-icon-button' })
      setIcon(expandBtn, linked ? 'external-link' : 'file-plus')
      expandBtn.setAttribute('aria-label', linked ? '打开关联章节' : '展开为章节')
      expandBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        if (linked) void this.openLinkedChapter(card.id)
        else this.expandChapter(card)
      })
    }
    const edit = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(edit, 'pencil')
    edit.setAttribute('aria-label', '编辑')
    edit.addEventListener('click', (e) => { e.stopPropagation(); this.openEdit(card) })
    const del = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(del, 'trash-2')
    del.setAttribute('aria-label', '删除卡片')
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
      new Notice(linked ? '已取消关联' : '已建立关联')
    } catch (err) {
      new Notice(`关联失败：${(err as Error).message}`)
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
      new Notice('还没有卷，请先在「章节树」里创建卷')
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
            wordCountField: this.plugin.data.settings.wordCountField || '字数',
            snowflakePath: this.store.resolvePath()
          })
          await this.store.setCardChapter(card.id, result.file.path)
          await this.reload()
          new Notice(`已展开为章节：${result.file.basename}`)
          await this.app.workspace.getLeaf(false).openFile(result.file)
        } catch (err) {
          new Notice(`展开失败：${(err as Error).message}`)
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
      new Notice('关联章节已不存在，请重新展开')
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
    new CardEditModal(this.app, { title: '新卡片', body: '' }, true, async (title, body) => {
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
        new Notice('卡片已创建')
        await this.reload()
      } catch (err) { new Notice(`创建失败：${(err as Error).message}`) }
    }).open()
  }

  /** 为 anchor 插入一个父节点：新卡占用 anchor 原父的层级，anchor 挂到新卡下 */
  private addParent(anchor: string): void {
    new CardEditModal(this.app, { title: '新父节点', body: '' }, true, async (title, body) => {
      try {
        this.suppressModifyUntil = Date.now() + 2500
        const node = this.currentNodes[anchor]
        if (!node) return
        const newId = await this.store.createCard(title, body, {
          parentId: node.parentId,
          siblingOrder: node.siblingOrder
        })
        const ok = await this.store.setParent(anchor, newId)
        if (!ok) new Notice('无法设置父子关系（可能形成环）')
        await this.reload()
      } catch (err) { new Notice(`创建失败：${(err as Error).message}`) }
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
      } catch (err) { new Notice(`保存失败：${(err as Error).message}`) }
    }).open()
  }

  private async deleteCard(id: string): Promise<void> {
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.deleteCard(id)
      await this.reload()
      new Notice('卡片已删除（子节点会自动提升为根）')
    } catch (err) { new Notice(`删除失败：${(err as Error).message}`) }
  }

  private async toggleCollapse(id: string): Promise<void> {
    const node = this.currentNodes[id]
    if (!node) return
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.setCollapsed(id, !node.tree.collapsed, 'tree')
      await this.reload()
    } catch (err) { new Notice(`操作失败：${(err as Error).message}`) }
  }

  private async setAllCollapsed(collapsed: boolean): Promise<void> {
    try {
      const board = await this.store.load()
      for (const node of Object.values(board.nodes)) node.tree.collapsed = collapsed
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.saveBoard(board)
      await this.reload()
      new Notice(collapsed ? '已折叠所有子树' : '已展开所有子树')
    } catch (err) { new Notice(`操作失败：${(err as Error).message}`) }
  }

  private async openSource(): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(this.store.resolvePath())
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file)
    else new Notice('雪花.md 还不存在，新建一张卡片后会自动生成')
  }
}
