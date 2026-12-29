import { ItemView, Modal, Notice, setIcon, Setting, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { TextPromptModal } from '../ui/textPromptModal'
import {
  SnowflakeNode,
  SnowflakeStore,
  genId,
  sanitizeFileName
} from '../snowflakeStore'

export const VIEW_TYPE_SNOWFLAKE = 'mazi-snowflake'

const CARD_W = 220
const CARD_H = 120
const COL_GAP = 80
const ROW_GAP = 24

interface LayoutNode extends SnowflakeNode {
  depth: number
  collapsed: boolean
}

class NewNodeModal extends Modal {
  private title = ''
  constructor(
    app: NewNodeModal['app'],
    private onSubmit: (name: string) => void,
    private defaultName = t('v.snow.newCardShort')
  ) { super(app) }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.addClass('mazi-new-node-modal')
    titleEl.setText(t('v.snow.newCardShort'))
    new Setting(contentEl).setName(t('v.snow.cardTitle')).addText((text) => {
      text.setPlaceholder(this.defaultName).setValue(this.defaultName).onChange((v) => (this.title = v))
      text.inputEl.select()
      text.inputEl.focus()
      text.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); this.submit() }
      })
    })
    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: t('common.create') })
    save.addEventListener('click', () => this.submit())
  }
  private submit(): void {
    const name = (this.title || this.defaultName).trim()
    if (!name) { new Notice(t('v.snow.titleRequired')); return }
    this.onSubmit(name)
    this.close()
  }
  onClose(): void { this.contentEl.empty() }
}

export class SnowflakeView extends ItemView {
  private nodes: SnowflakeNode[] = []
  private store: SnowflakeStore
  private collapsed = new Set<string>()
  private board!: HTMLDivElement

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
    this.store = new SnowflakeStore(
      this.app,
      () => this.plugin.data.settings.snowflakeFile,
      () => this.plugin.data.settings.snowflakeCanvasFile
    )
  }

  getViewType(): string { return VIEW_TYPE_SNOWFLAKE }
  getDisplayText(): string { return t('ui.menu.snowflake') }
  getIcon(): string { return 'sparkles' }

  async onOpen(): Promise<void> {
    this.nodes = await this.store.load()
    this.mount()
    this.render()
  }
  async onClose(): Promise<void> { this.contentEl.empty() }

  // ---------- 挂载 ----------

  private mount(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-gingko-view')

    const top = root.createDiv({ cls: 'mazi-gingko-top' })
    top.createEl('div', { cls: 'mazi-gingko-title', text: t('ui.menu.snowflake') })
    const actions = top.createDiv({ cls: 'mazi-gingko-actions' })

    const addRoot = actions.createEl('button', { cls: 'mod-cta', text: t('v.snow.plusRoot') })
    addRoot.addEventListener('click', () => this.createRoot())

    const expandAll = actions.createEl('button', { text: t('v.common.expandAll') })
    expandAll.addEventListener('click', () => { this.collapsed.clear(); this.render() })
    const collapseAll = actions.createEl('button', { text: t('v.common.collapseAll') })
    collapseAll.addEventListener('click', () => {
      for (const n of this.nodes) if (this.hasChildren(n.id)) this.collapsed.add(n.id)
      this.render()
    })

    const openCanvas = actions.createEl('button', { text: t('v.snow.openCanvas') })
    openCanvas.addEventListener('click', () => this.openNativeCanvas())

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', t('v.snow.reload'))
    refresh.addEventListener('click', () => this.reload())

    this.board = root.createDiv({ cls: 'mazi-gingko-board' })
  }

  // ---------- Gingko 自动布局 + 渲染 ----------

  /**
   * Gingko 风格：按深度分列，子节点永远在父节点右边；
   * 同一父节点的子节点树垂直排布不重叠；父节点卡片在其子节点中心对齐。
   */
  private render(): void {
    this.board.empty()

    if (this.nodes.length === 0) {
      const empty = this.board.createDiv({ cls: 'mazi-empty-state' })
      empty.setCssProps({ '--mazi-margin': '60px' })
      empty.addClass('mazi-v-margin')
      empty.createEl('div', { text: t('v.snow.startHint') })
      return
    }

    const roots = this.nodes.filter((n) => n.parentId === null)
    const visible = new Set<string>()
    const layout: LayoutNode[] = []

    // 1) 先确定哪些节点可见
    const walkVisible = (node: SnowflakeNode, depth: number) => {
      visible.add(node.id)
      layout.push({ ...node, depth, collapsed: this.collapsed.has(node.id) })
      if (this.collapsed.has(node.id)) return
      for (const c of this.nodes.filter((x) => x.parentId === node.id)) walkVisible(c, depth + 1)
    }
    for (const root of roots) walkVisible(root, 0)

    // 2) 建立 childMap（不管可见性，因为 collapsed 父节点也要能算子树高度）
    const childMap: Record<string, SnowflakeNode[]> = {}
    for (const n of this.nodes) {
      const key = n.parentId ?? '__roots__'
      ;(childMap[key] ||= []).push(n)
    }

    // 3) 子树高度递归
    const subtreeHeight = (id: string, memo = new Map<string, number>()): number => {
      if (memo.has(id)) return memo.get(id)!
      const children = childMap[id] || []
      if (this.collapsed.has(id) || children.length === 0) {
        memo.set(id, CARD_H); return CARD_H
      }
      const total = children.reduce((s, c) => s + subtreeHeight(c.id, memo) + ROW_GAP, -ROW_GAP)
      const h = Math.max(CARD_H, total)
      memo.set(id, h); return h
    }

    // 4) 分配 Y（父卡片在所有子节点垂直中点）
    const yMap = new Map<string, number>()
    const assignY = (nodeId: string, topY: number) => {
      const children = childMap[nodeId] || []
      if (this.collapsed.has(nodeId) || children.length === 0) {
        yMap.set(nodeId, topY)
        return
      }
      let cursor = topY
      for (const child of children) {
        if (visible.has(child.id)) {
          assignY(child.id, cursor)
        }
        cursor += subtreeHeight(child.id) + ROW_GAP
      }
      const totalChildH = children.reduce((s, c) => s + subtreeHeight(c.id) + ROW_GAP, -ROW_GAP)
      yMap.set(nodeId, topY + totalChildH / 2 - CARD_H / 2)
    }

    let cursorY = 40
    for (const root of roots) {
      assignY(root.id, cursorY)
      cursorY += subtreeHeight(root.id) + ROW_GAP * 2
    }

    // 5) 画布尺寸
    let maxRight = 0, maxBottom = 0
    for (const l of layout) {
      const x = l.depth * (CARD_W + COL_GAP) + 40
      const y = yMap.get(l.id) ?? 40
      maxRight = Math.max(maxRight, x + CARD_W)
      maxBottom = Math.max(maxBottom, y + CARD_H)
    }
    this.board.style.width = `${maxRight + 40}px`
    this.board.style.height = `${maxBottom + 40}px`

    // 6) SVG 连线
    const svgNS = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(svgNS, 'svg')
    svg.addClass('mazi-gingko-svg')
    svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%')
    svg.setCssProps({ '--mazi-position': 'absolute' })
    svg.addClass('mazi-v-position'); svg.setCssProps({ '--mazi-inset': '0' })
    svg.addClass('mazi-v-inset')
    svg.setCssProps({ '--mazi-pointer-events': 'none' })
    svg.addClass('mazi-v-pointer-events'); svg.setCssProps({ '--mazi-overflow': 'visible' })
    svg.addClass('mazi-v-overflow')
    for (const l of layout) {
      if (!l.parentId || !visible.has(l.parentId)) continue
      const parentLayout = layout.find((p) => p.id === l.parentId)
      if (!parentLayout) continue
      const pX = parentLayout.depth * (CARD_W + COL_GAP) + 40 + CARD_W
      const pY = (yMap.get(l.parentId) ?? 40) + CARD_H / 2
      const cX = l.depth * (CARD_W + COL_GAP) + 40
      const cY = (yMap.get(l.id) ?? 40) + CARD_H / 2
      const midX = (pX + cX) / 2
      const path = document.createElementNS(svgNS, 'path')
      path.addClass('mazi-gingko-edge')
      path.setAttribute('d', `M ${pX} ${pY} C ${midX} ${pY}, ${midX} ${cY}, ${cX} ${cY}`)
      svg.appendChild(path)
    }
    this.board.appendChild(svg)

    // 7) 卡片 DOM
    for (const l of layout) {
      const x = l.depth * (CARD_W + COL_GAP) + 40
      const y = yMap.get(l.id) ?? 40
      this.renderCard(this.board, l, x, y)
    }

    // 8) 写回 Gingko 坐标（只有 render 完成后才知道精确坐标）
    const nodeMap = new Map(this.nodes.map((n) => [n.id, n]))
    for (const l of layout) {
      const node = nodeMap.get(l.id)
      if (node) {
        node.x = l.depth * (CARD_W + COL_GAP) + 40
        node.y = yMap.get(l.id) ?? 40
      }
    }
  }

  private renderCard(parent: HTMLElement, node: LayoutNode, x: number, y: number): void {
    const file = this.app.vault.getAbstractFileByPath(node.filePath) as TFile | null
    const card = parent.createDiv({ cls: 'mazi-gingko-card' })
    card.style.left = `${x}px`; card.style.top = `${y}px`
    card.style.width = `${CARD_W}px`; card.style.height = `${CARD_H}px`

    const hasChildren = this.hasChildren(node.id)

    // 折叠按钮
    const collapseBtn = card.createEl('button', { cls: 'mazi-gingko-collapse' })
    collapseBtn.textContent = hasChildren ? (node.collapsed ? '▶' : '▼') : '•'
    collapseBtn.classList.toggle('is-leaf', !hasChildren)
    collapseBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      if (!hasChildren) return
      if (this.collapsed.has(node.id)) this.collapsed.delete(node.id)
      else this.collapsed.add(node.id)
      this.render()
    })

    const title = card.createEl('div', { cls: 'mazi-gingko-card-title' })
    title.textContent = file?.basename ?? sanitizeFileName(node.filePath.split('/').pop() ?? t('m.snow.unnamed'))
    title.title = node.filePath
    title.addEventListener('click', (e) => {
      e.stopPropagation()
      if (file) void this.app.workspace.getLeaf(false).openFile(file)
    })

    const subtitle = card.createEl('div', { cls: 'mazi-gingko-card-subtitle' })
    subtitle.textContent = '…'
    if (file) {
      void this.app.vault.read(file).then((text) => {
        const firstNonHeader = text.split('\n').find((l) => l.trim().length > 0 && !l.startsWith('#'))
        subtitle.textContent = (firstNonHeader ?? t('ui.outlineExtract.emptySection')).slice(0, 60)
      })
    }

    const actions = card.createDiv({ cls: 'mazi-gingko-card-actions' })
    const addChild = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addChild, 'plus')
    addChild.setAttribute('aria-label', t('v.snow.childNode'))
    addChild.addEventListener('click', (e) => { e.stopPropagation(); this.createChild(node) })

    const addSibling = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(addSibling, 'square-plus')
    addSibling.setAttribute('aria-label', t('v.snow.siblingNode'))
    addSibling.addEventListener('click', (e) => { e.stopPropagation(); this.createSibling(node) })

    const rename = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(rename, 'pencil')
    rename.setAttribute('aria-label', t('common.rename'))
    rename.addEventListener('click', (e) => { e.stopPropagation(); this.renameNode(node) })

    const del = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(del, 'trash-2')
    del.setAttribute('aria-label', t('common.delete'))
    del.addEventListener('click', (e) => { e.stopPropagation(); this.deleteNode(node.id) })

    card.addEventListener('click', () => { if (file) void this.app.workspace.getLeaf(false).openFile(file) })
  }

  private hasChildren(id: string): boolean { return this.nodes.some((n) => n.parentId === id) }

  // ---------- 操作 ----------

  async createRoot(): Promise<void> {
    new NewNodeModal(this.app, async (name) => {
      try {
        const folder = this.plugin.data.settings.snowflakeFolder || '小说/雪花'
        const file = await this.store.createManuscript(folder, name)
        this.nodes.push({ id: genId(), filePath: file.path, x: 0, y: 0, parentId: null })
        await this.store.save(this.nodes)
        this.render()
        void this.app.workspace.getLeaf(false).openFile(file)
      } catch (err) { new Notice(t('v.common.errCreateColon', { msg: (err as Error).message })) }
    }, t('v.snow.newCardShort')).open()
  }

  async createChild(parent: SnowflakeNode): Promise<void> {
    const pName = parent.filePath.split('/').pop()?.replace(/\.md$/, '') || t('m.snow.cardFallback')
    new NewNodeModal(this.app, async (name) => {
      try {
        const folder = this.plugin.data.settings.snowflakeFolder || '小说/雪花'
        const file = await this.store.createManuscript(folder, name)
        this.nodes.push({ id: genId(), filePath: file.path, x: 0, y: 0, parentId: parent.id })
        this.collapsed.delete(parent.id)
        await this.store.save(this.nodes)
        this.render()
        void this.app.workspace.getLeaf(false).openFile(file)
      } catch (err) { new Notice(t('v.common.errCreateColon', { msg: (err as Error).message })) }
    }, t('v.snow.childSuffix', { name: pName })).open()
  }

  async createSibling(node: SnowflakeNode): Promise<void> {
    const pId = node.parentId
    new NewNodeModal(this.app, async (name) => {
      try {
        const folder = this.plugin.data.settings.snowflakeFolder || '小说/雪花'
        const file = await this.store.createManuscript(folder, name)
        this.nodes.push({ id: genId(), filePath: file.path, x: 0, y: 0, parentId: pId })
        await this.store.save(this.nodes)
        this.render()
        void this.app.workspace.getLeaf(false).openFile(file)
      } catch (err) { new Notice(t('v.common.errCreateColon', { msg: (err as Error).message })) }
    }).open()
  }

  async renameNode(node: SnowflakeNode): Promise<void> {
    const oldName = node.filePath.split('/').pop()?.replace(/\.md$/, '') || t('m.snow.cardFallback')
    new TextPromptModal(this.app, {
      title: t('v.snow.renameCard'),
      label: t('v.snow.cardName'),
      defaultValue: oldName,
      submitText: t('common.rename'),
      onSubmit: (input) => {
        const trimmed = input.trim()
        if (!trimmed || trimmed === oldName) return
        const newName = sanitizeFileName(trimmed)
        const oldPath = node.filePath
        const dir = oldPath.split('/').slice(0, -1).join('/')
        const newPath = dir ? `${dir}/${newName}.md` : `${newName}.md`
        const file = this.app.vault.getAbstractFileByPath(oldPath)
        if (file instanceof TFile) {
          void this.app.vault
            .rename(file, newPath)
            .then(async () => {
              for (const n of this.nodes) if (n.filePath === oldPath) n.filePath = newPath
              await this.store.save(this.nodes)
              this.render()
            })
            .catch((err) => new Notice(t('v.common.errRenameColon', { msg: (err as Error).message })))
        }
      }
    }).open()
  }

  async deleteNode(id: string): Promise<void> {
    const subtree = new Set<string>([id])
    let changed = true
    while (changed) {
      changed = false
      for (const n of this.nodes) {
        if (n.parentId && subtree.has(n.parentId) && !subtree.has(n.id)) {
          subtree.add(n.id); changed = true
        }
      }
    }
    this.nodes = this.nodes.filter((n) => !subtree.has(n.id))
    for (const sid of subtree) this.collapsed.delete(sid)
    await this.store.save(this.nodes)
    this.render()
  }

  // ---------- Canvas ----------

  private async openNativeCanvas(): Promise<void> {
    if (this.nodes.length === 0) { new Notice(t('v.snow.noCards')); return }
    // 先 render 算坐标，再 save（同步 canvas）
    this.render()
    await this.store.save(this.nodes)
    let canvas = this.app.vault.getAbstractFileByPath(this.store.resolveCanvasPath()) as TFile | null
    if (canvas) await this.app.workspace.getLeaf(false).openFile(canvas)
    else new Notice(t('v.snow.canvasOpenFailed'))
  }

  async reload(): Promise<void> {
    this.nodes = await this.store.load()
    this.render()
  }
}
