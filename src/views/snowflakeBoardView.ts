import { ItemView, Modal, Notice, setIcon, Setting, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { SnowflakeBoard, SnowflakeCard } from '../snowflakeBoardStore'
import { typeColor, typeMeta } from '../utils/snowflakeCardTypes'

export const VIEW_TYPE_SNOWFLAKE_BOARD = 'mazi-snowflake-board'

const CARD_W = 208
const CARD_H = 104
const MIN_CANVAS_W = 2400
const MIN_CANVAS_H = 1600

/** 卡片编辑弹窗：标题 + 正文（一个块的两行）；软木板与四向树共用 */
export class CardEditModal extends Modal {
  private title: string
  private body: string

  constructor(
    app: CardEditModal['app'],
    private initial: Pick<SnowflakeCard, 'title' | 'body'>,
    private isNew: boolean,
    private onSubmit: (title: string, body: string) => void
  ) {
    super(app)
    this.title = initial.title
    this.body = initial.body
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    titleEl.setText(this.isNew ? t('v.snow.newCardModal') : t('v.snow.editCard'))

    new Setting(contentEl).setName(t('v.common.title')).setClass('mazi-wide-setting').addText((text) => {
      text
        .setPlaceholder(t('v.snow.titlePh'))
        .setValue(this.title)
        .onChange((v) => (this.title = v))
      text.inputEl.select()
      text.inputEl.focus()
      text.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); this.submit() }
      })
    })

    new Setting(contentEl)
      .setName(t('v.snow.content'))
      .setDesc(t('v.snow.contentHint'))
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area.setPlaceholder(t('v.snow.contentPh')).setValue(this.body).onChange((v) => (this.body = v))
      })

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    footer.createEl('button', { text: t('common.cancel') }).addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: t('common.save') })
    save.addEventListener('click', () => this.submit())
  }

  private attachAutoGrow(area: HTMLTextAreaElement): void {
    const resize = () => {
      area.setCssProps({ '--mazi-height': 'auto' })
      area.addClass('mazi-v-height')
      area.style.height = `${area.scrollHeight}px`
    }
    area.addEventListener('input', resize)
    requestAnimationFrame(resize)
    window.setTimeout(resize, 80)
  }

  private submit(): void {
    const title = this.title.trim()
    if (!title) { new Notice(t('v.snow.titleRequired')); return }
    // 卡片是单个 md 块：正文里不能有空行，否则会被解析成两个块，
    // 空行之前的内容会从卡片里丢失（P1 parseBoardText 的段落边界）。
    const body = this.body.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim().length > 0).join('\n')
    this.onSubmit(title, body)
    this.close()
  }

  onClose(): void { this.contentEl.empty() }
}

/**
 * 雪花软木板（v2 视图）：所有卡片来自单个 md 里的块，按 board.x/y/z 自由摆放。
 * 点击卡片置顶；拖动改变位置；「关联模式」下点两张卡建立网状关联（虚线）。
 * 本视图不读 parentId / siblingOrder —— 那是 P3 四向树的事。
 */
export class SnowflakeBoardView extends ItemView {
  private state: SnowflakeBoard = { cards: [], nodes: {}, orphans: [] }
  private boardEl!: HTMLDivElement
  private svg!: SVGSVGElement
  private orphanBar!: HTMLDivElement
  private linkHint!: HTMLSpanElement
  private linkBtn!: HTMLButtonElement
  private cardEls = new Map<string, HTMLElement>()
  private linkMode = false
  private linkSource: string | null = null
  private suppressModifyUntil = 0
  private modifyTimer = 0

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  private get store() { return this.plugin.snowflakeBoardStore }

  getViewType(): string { return VIEW_TYPE_SNOWFLAKE_BOARD }
  getDisplayText(): string { return t('v.label.snowflakeBoard') }
  getIcon(): string { return 'layout-dashboard' }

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
    root.addClass('mazi-cork-view')

    const top = root.createDiv({ cls: 'mazi-cork-top' })
    top.createEl('div', { cls: 'mazi-cork-title', text: t('v.label.snowflakeBoard') })

    const actions = top.createDiv({ cls: 'mazi-cork-actions' })
    const add = actions.createEl('button', { cls: 'mod-cta', text: t('v.snow.plusNewCard') })
    add.addEventListener('click', () => this.createCardAtCenter())
    const skeleton = actions.createEl('button', { text: t('v.snow.tenStep') })
    skeleton.setAttribute('aria-label', t('v.snow.tenStepDesc'))
    skeleton.addEventListener('click', () => void this.plugin.generateSnowflakeSkeleton())
    this.linkBtn = actions.createEl('button', { text: t('v.snow.linkMode') })
    this.linkBtn.addEventListener('click', () => {
      this.linkMode = !this.linkMode
      this.linkSource = null
      this.syncToolbar()
      this.renderCards()
    })
    const arrange = actions.createEl('button', { text: t('v.snow.tidy') })
    arrange.addEventListener('click', () => void this.arrange())
    const openFile = actions.createEl('button', { text: t('v.snow.openMd') })
    openFile.addEventListener('click', () => void this.openSource())
    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', t('v.snow.reload'))
    refresh.addEventListener('click', () => void this.reload())

    this.linkHint = top.createEl('span', { cls: 'mazi-cork-linkhint' })
    this.syncToolbar()

    this.orphanBar = root.createDiv({ cls: 'mazi-cork-orphanbar' })
    this.orphanBar.hide()

    this.boardEl = root.createDiv({ cls: 'mazi-cork-board' })
  }

  private syncToolbar(): void {
    this.linkBtn?.toggleClass('mod-cta', this.linkMode)
    if (!this.linkHint) return
    if (!this.linkMode) {
      this.linkHint.textContent = t('v.snow.boardHint')
    } else if (!this.linkSource) {
      this.linkHint.textContent = t('v.snow.pickFirst')
    } else {
      const src = this.state.cards.find((c) => c.id === this.linkSource)
      this.linkHint.textContent = t('v.snow.linkPickFirstBoard', { title: src?.title ?? '?' })
    }
  }

  // ---------- 载入 ----------

  private async reload(): Promise<void> {
    this.state = await this.store.load()
    this.syncOrphanBar()
    this.syncToolbar()
    this.renderCards()
  }

  private syncOrphanBar(): void {
    const n = this.state.orphans.length
    if (n === 0) { this.orphanBar.hide(); return }
    this.orphanBar.show()
    this.orphanBar.empty()
    this.orphanBar.createSpan({ text: t('v.snow.idsLostBoard', { n }) })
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

  private renderCards(): void {
    const board = this.boardEl
    board.empty()
    this.cardEls.clear()

    if (this.state.cards.length === 0) {
      const empty = board.createDiv({ cls: 'mazi-cork-empty' })
      empty.createEl('div', { text: t('v.snow.boardEmpty') })
      const gen = empty.createEl('button', { cls: 'mod-cta', text: t('v.snow.genTenStep') })
      gen.addEventListener('click', () => void this.plugin.generateSnowflakeSkeleton())
      empty.createEl('div', { cls: 'mazi-cork-empty-sub', text: t('v.snow.boardFoot') })
      return
    }

    let maxX = MIN_CANVAS_W
    let maxY = MIN_CANVAS_H
    for (const c of this.state.cards) {
      const n = this.state.nodes[c.id]
      if (!n) continue
      maxX = Math.max(maxX, n.board.x + CARD_W + 240)
      maxY = Math.max(maxY, n.board.y + CARD_H + 240)
    }
    board.style.setProperty('--cork-w', `${maxX}px`)
    board.style.setProperty('--cork-h', `${maxY}px`)

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.addClass('mazi-cork-links')
    this.svg.setAttribute('width', '100%')
    this.svg.setAttribute('height', '100%')
    board.appendChild(this.svg)

    for (const c of this.state.cards) this.renderCard(board, c)
    this.drawLinks()
  }

  private renderCard(parent: HTMLElement, card: SnowflakeCard): void {
    const node = this.state.nodes[card.id]
    if (!node) return
    const el = parent.createDiv({ cls: 'mazi-cork-card' })
    el.dataset.cardId = card.id
    el.style.left = `${node.board.x}px`
    el.style.top = `${node.board.y}px`
    el.style.zIndex = String(node.board.z + 10)
    el.toggleClass('is-collapsed', node.board.collapsed)
    el.toggleClass('is-link-source', this.linkSource === card.id)
    el.style.setProperty('--mazi-type-color', typeColor(node.type))
    this.cardEls.set(card.id, el)

    el.createEl('div', { cls: 'mazi-cork-card-type', text: typeMeta(node.type).label })

    const head = el.createDiv({ cls: 'mazi-cork-card-head' })
    head.createEl('div', { cls: 'mazi-cork-card-title', text: card.title })
    const actions = head.createDiv({ cls: 'mazi-cork-card-actions' })

    const fold = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(fold, node.board.collapsed ? 'chevron-down' : 'chevron-up')
    fold.setAttribute('aria-label', node.board.collapsed ? t('v.common.expand') : t('v.common.collapse'))
    fold.addEventListener('pointerdown', (e) => e.stopPropagation())
    fold.addEventListener('click', (e) => {
      e.stopPropagation()
      void this.setCollapsed(card.id, !node.board.collapsed)
    })

    const edit = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(edit, 'pencil')
    edit.setAttribute('aria-label', t('v.common.edit'))
    edit.addEventListener('pointerdown', (e) => e.stopPropagation())
    edit.addEventListener('click', (e) => { e.stopPropagation(); this.openEdit(card) })

    const del = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(del, 'trash-2')
    del.setAttribute('aria-label', t('v.snow.deleteCard'))
    del.addEventListener('pointerdown', (e) => e.stopPropagation())
    del.addEventListener('click', (e) => { e.stopPropagation(); void this.deleteCard(card.id) })

    if (card.body.trim()) {
      const body = el.createDiv({ cls: 'mazi-cork-card-body', text: card.body })
      body.setAttribute('title', card.body)
    }

    this.attachDrag(el, card.id)
    el.addEventListener('dblclick', (e) => { e.stopPropagation(); this.openEdit(card) })
  }

  /** 卡片拖动 + 单击置顶。拖动期间只改 DOM 与内存坐标，松手才落盘。 */
  private attachDrag(el: HTMLElement, id: string): void {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      if ((e.target as HTMLElement).closest('button')) return
      const node = this.state.nodes[id]
      if (!node) return

      const startX = e.clientX
      const startY = e.clientY
      const originX = node.board.x
      const originY = node.board.y
      let moved = false
      el.setPointerCapture(e.pointerId)

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX
        const dy = ev.clientY - startY
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return
        moved = true
        node.board.x = Math.max(0, Math.round(originX + dx))
        node.board.y = Math.max(0, Math.round(originY + dy))
        el.style.left = `${node.board.x}px`
        el.style.top = `${node.board.y}px`
        this.drawLinks()
      }
      const onUp = () => {
        el.removeEventListener('pointermove', onMove)
        el.removeEventListener('pointerup', onUp)
        el.removeEventListener('pointercancel', onUp)
        if (moved) {
          this.suppressModifyUntil = Date.now() + 2000
          void this.store.setBoardPos(id, node.board.x, node.board.y).catch((err) =>
            new Notice(t('v.snow.posSaveFailed', { msg: (err as Error).message }))
          )
          return
        }
        void this.onCardClick(id)
      }
      el.addEventListener('pointermove', onMove)
      el.addEventListener('pointerup', onUp)
      el.addEventListener('pointercancel', onUp)
    })
  }

  private async onCardClick(id: string): Promise<void> {
    if (this.linkMode) {
      if (!this.linkSource) {
        this.linkSource = id
        this.renderCards()
        this.syncToolbar()
        return
      }
      if (this.linkSource === id) {
        this.linkSource = null
        this.renderCards()
        this.syncToolbar()
        return
      }
      const from = this.linkSource
      const linked = (this.state.nodes[from]?.links ?? []).includes(id)
      this.linkSource = null
      try {
        this.suppressModifyUntil = Date.now() + 2000
        await this.store.setLink(from, id, !linked)
        await this.reload()
        new Notice(linked ? t('v.snow.unlinked') : t('v.snow.linked'))
      } catch (err) { new Notice(t('v.common.errLink', { msg: (err as Error).message })) }
      return
    }

    const node = this.state.nodes[id]
    if (!node) return
    const maxZ = Math.max(0, ...Object.values(this.state.nodes).map((n) => n.board.z))
    node.board.z = maxZ + 1
    const el = this.cardEls.get(id)
    if (el) el.style.zIndex = String(node.board.z + 10)
    this.suppressModifyUntil = Date.now() + 2000
    void this.store.bringToFront(id).catch(() => void this.reload())
  }

  private drawLinks(): void {
    if (!this.svg) return
    this.svg.empty()
    const ns = 'http://www.w3.org/2000/svg'
    for (const c of this.state.cards) {
      const links = this.state.nodes[c.id]?.links ?? []
      for (const to of links) {
        if (c.id >= to) continue // 双向存储，只画一次
        const a = this.cardEls.get(c.id)
        const b = this.cardEls.get(to)
        if (!a || !b) continue
        const x1 = a.offsetLeft + a.offsetWidth / 2
        const y1 = a.offsetTop + a.offsetHeight / 2
        const x2 = b.offsetLeft + b.offsetWidth / 2
        const y2 = b.offsetTop + b.offsetHeight / 2
        const mx = (x1 + x2) / 2
        const my = (y1 + y2) / 2 - Math.min(60, Math.abs(x2 - x1) / 4)
        const path = document.createElementNS(ns, 'path')
        path.addClass('mazi-cork-link')
        path.setAttribute('d', `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`)
        this.svg.appendChild(path)
      }
    }
  }

  // ---------- 操作 ----------

  private createCardAtCenter(): void {
    const cx = this.boardEl.scrollLeft + this.boardEl.clientWidth / 2 - CARD_W / 2
    const cy = this.boardEl.scrollTop + this.boardEl.clientHeight / 2 - CARD_H / 2
    const stagger = (this.state.cards.length % 5) * 18
    new CardEditModal(this.app, { title: t('v.snow.newCardShort'), body: '' }, true, async (title, body) => {
      try {
        const maxZ = Math.max(0, ...Object.values(this.state.nodes).map((n) => n.board.z))
        this.suppressModifyUntil = Date.now() + 2000
        await this.store.createCard(title, body, {
          board: { x: Math.max(0, Math.round(cx + stagger)), y: Math.max(0, Math.round(cy + stagger)), z: maxZ + 1, collapsed: false }
        })
        await this.reload()
      } catch (err) { new Notice(t('v.common.errCreate', { msg: (err as Error).message })) }
    }).open()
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
      new Notice(t('v.snow.cardDeleted'))
    } catch (err) { new Notice(t('v.common.errDelete', { msg: (err as Error).message })) }
  }

  private async setCollapsed(id: string, collapsed: boolean): Promise<void> {
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.setCollapsed(id, collapsed, 'board')
      await this.reload()
    } catch (err) { new Notice(t('v.common.errOp', { msg: (err as Error).message })) }
  }

  /** 按当前卡片顺序网格重排（只改 board.x/y，不动父子/关联） */
  private async arrange(): Promise<void> {
    const cards = this.state.cards
    if (cards.length === 0) return
    const cols = Math.max(1, Math.floor((this.boardEl.clientWidth - 80) / (CARD_W + 40)))
    const gapX = CARD_W + 40
    const gapY = CARD_H + 48
    cards.forEach((c, i) => {
      const n = this.state.nodes[c.id]
      if (!n) return
      n.board.x = 60 + (i % cols) * gapX
      n.board.y = 60 + Math.floor(i / cols) * gapY
    })
    try {
      this.suppressModifyUntil = Date.now() + 2000
      await this.store.saveBoard(this.state)
      await this.reload()
      new Notice(t('v.snow.tidied'))
    } catch (err) { new Notice(t('v.common.errTidy', { msg: (err as Error).message })) }
  }

  private async openSource(): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(this.store.resolvePath())
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file)
    else new Notice(t('v.snow.mdMissing'))
  }
}
