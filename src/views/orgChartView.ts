import { ItemView, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { DictionaryEntry, TreeNode } from '../dictionaryStore'

const SVG_NS = 'http://www.w3.org/2000/svg'

export const VIEW_TYPE_ORG_CHART = 'mazi-org-chart-view'

interface LayoutNode {
  node: TreeNode
  depth: number
  x: number
  y: number
  width: number
  height: number
  collapsed: boolean
  children: LayoutNode[]
}

const NODE_W = 180
const NODE_H = 70
const COL_GAP = 60
const ROW_GAP = 20

export class OrgChartView extends ItemView {
  plugin: MaziPlugin
  private roots: TreeNode[] = []
  private nodesContainer!: HTMLElement
  private edgesLayer!: SVGSVGElement
  private world!: HTMLElement
  private canvas!: HTMLElement
  private scale = 1
  private tx = 40
  private ty = 40
  private dragging = false
  private dragStart: { x: number; y: number; tx: number; ty: number } | null = null
  private dragListenersBound = false

  private handleMouseMove = (ev: MouseEvent): void => {
    if (!this.dragging || !this.dragStart) return
    this.tx = this.dragStart.tx + (ev.clientX - this.dragStart.x)
    this.ty = this.dragStart.ty + (ev.clientY - this.dragStart.y)
    this.applyTransform()
  }

  private handleMouseUp = (): void => {
    this.dragging = false
    if (this.canvas) this.canvas.style.cursor = 'grab'
    this.dragStart = null
  }

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string { return VIEW_TYPE_ORG_CHART }
  getDisplayText(): string { return '组织架构看板' }
  getIcon(): string { return 'network' }

  async onOpen(): Promise<void> {
    await this.loadData()
    this.render()
  }

  async loadData(): Promise<void> {
    const store = this.plugin.dictionaryStore
    if (!store) { this.roots = []; return }
    const entries = await store.scan()
    // 组织架构看板：全部词条都可以是节点，不限制 category
    this.roots = store.buildTree(entries)
  }

  render(): void {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;background:var(--background-primary);'

    // 工具栏
    const toolbar = container.createDiv()
    toolbar.style.cssText = 'display:flex;gap:8px;padding:8px 12px;border-bottom:1px solid var(--background-modifier-border);align-items:center;'

    const title = toolbar.createEl('strong', { text: '🏛 组织架构' })
    title.style.cssText = 'font-size:15px;margin-right:auto;'

    const refreshBtn = toolbar.createEl('button', { text: '⟳ 刷新' })
    refreshBtn.style.cssText = 'padding:4px 10px;font-size:13px;'
    refreshBtn.addEventListener('click', async () => {
      await this.loadData()
      this.renderCanvas()
    })

    const fitBtn = toolbar.createEl('button', { text: '⊡ 适应窗口' })
    fitBtn.style.cssText = 'padding:4px 10px;font-size:13px;'
    fitBtn.addEventListener('click', () => this.fitToView())

    const expandBtn = toolbar.createEl('button', { text: '▼ 全部展开' })
    expandBtn.style.cssText = 'padding:4px 10px;font-size:13px;'
    expandBtn.addEventListener('click', () => {
      this.layout.forEach((n) => (n.collapsed = false))
      this.renderCanvas()
    })

    const collapseBtn = toolbar.createEl('button', { text: '▶ 全部折叠' })
    collapseBtn.style.cssText = 'padding:4px 10px;font-size:13px;'
    collapseBtn.addEventListener('click', () => {
      this.layout.forEach((n) => (n.collapsed = n.children.length > 0))
      this.renderCanvas()
    })

    // 画布
    this.canvas = container.createDiv()
    this.canvas.style.cssText = 'flex:1;min-height:0;overflow:hidden;position:relative;cursor:grab;'

    // 背景网格
    const gridBg = this.canvas.createDiv()
    gridBg.style.cssText = `position:absolute;inset:0;background-image:radial-gradient(circle,var(--background-modifier-border) 1px,transparent 1px);background-size:20px 20px;pointer-events:none;`

    // world wrapper（会被 transform 平移缩放）
    this.world = this.canvas.createDiv()
    this.world.style.cssText = 'position:absolute;top:0;left:0;transform-origin:0 0;'

    this.edgesLayer = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement
    this.edgesLayer.setAttribute('style', 'position:absolute;top:0;left:0;width:1px;height:1px;overflow:visible;pointer-events:none;')
    this.world.appendChild(this.edgesLayer)

    this.nodesContainer = this.world.createDiv()
    this.nodesContainer.style.cssText = 'position:absolute;top:0;left:0;'

    // 画布交互：平移。全局拖拽监听器交给组件生命周期自动清理，且只注册一次。
    this.registerDomEvent(this.canvas, 'mousedown', (ev) => {
      if ((ev.target as HTMLElement).closest('.mazi-org-node')) return
      this.dragging = true
      this.canvas.style.cursor = 'grabbing'
      this.dragStart = { x: ev.clientX, y: ev.clientY, tx: this.tx, ty: this.ty }
    })
    if (!this.dragListenersBound) {
      this.registerDomEvent(window, 'mousemove', this.handleMouseMove)
      this.registerDomEvent(window, 'mouseup', this.handleMouseUp)
      this.dragListenersBound = true
    }

    // 滚轮缩放
    this.registerDomEvent(this.canvas, 'wheel', (ev) => {
      ev.preventDefault()
      const delta = -ev.deltaY * 0.001
      const newScale = Math.max(0.2, Math.min(2.5, this.scale + delta))
      // 以鼠标位置为锚
      const rect = this.canvas.getBoundingClientRect()
      const mx = ev.clientX - rect.left
      const my = ev.clientY - rect.top
      this.tx = mx - ((mx - this.tx) / this.scale) * newScale
      this.ty = my - ((my - this.ty) / this.scale) * newScale
      this.scale = newScale
      this.applyTransform()
    }, { passive: false })

    this.renderCanvas()
  }

  private layout: LayoutNode[] = []

  renderCanvas(): void {
    this.nodesContainer.empty()
    // 重置 SVG
    while (this.edgesLayer.firstChild) this.edgesLayer.removeChild(this.edgesLayer.firstChild)

    if (this.roots.length === 0) {
      const empty = this.canvas.createDiv()
      empty.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:15px;pointer-events:none;'
      empty.textContent = '📖 还没有词条。先在「设定/词条」面板里建一些条目吧。'
      return
    }

    // 确保所有 layout 节点都被初始化
    this.layout = []
    const initLayout = (roots: TreeNode[], depth: number): LayoutNode[] => {
      return roots.map((node) => {
        const existing = this.layout.find((l) => l.node.entry.file.path === node.entry.file.path)
        const collapsed = existing?.collapsed ?? false
        const layoutNode: LayoutNode = {
          node,
          depth,
          x: 0, y: 0, width: NODE_W, height: NODE_H,
          collapsed,
          children: collapsed ? [] : initLayout(node.children, depth + 1)
        }
        this.layout.push(layoutNode)
        return layoutNode
      })
    }
    const layouts = initLayout(this.roots, 0)

    // 计算子树高度
    const subtreeHeight = (ln: LayoutNode): number => {
      if (ln.children.length === 0) return ln.height + ROW_GAP
      return Math.max(ln.children.reduce((s, c) => s + subtreeHeight(c), 0) - ROW_GAP, ln.height + ROW_GAP)
    }

    // 分配坐标（水平树形：根在左、子节点在右垂直展开）
    let curY = 0
    const assignPos = (ln: LayoutNode, startY: number): number => {
      ln.x = ln.depth * (NODE_W + COL_GAP)
      const st = subtreeHeight(ln)
      if (ln.children.length === 0) {
        ln.y = startY
        return startY + ln.height + ROW_GAP
      }
      let childY = startY
      for (const c of ln.children) {
        childY = assignPos(c, childY)
      }
      const lastChildY = ln.children[ln.children.length - 1].y
      ln.y = (ln.children[0].y + lastChildY) / 2
      return Math.max(childY, startY + ln.height + ROW_GAP)
    }

    for (const r of layouts) {
      curY = assignPos(r, curY)
      curY += ROW_GAP
    }

    // 画节点
    for (const ln of this.layout) {
      this.renderNode(ln)
    }

    // 画连线
    for (const ln of this.layout) {
      for (const c of ln.children) {
        this.drawEdge(ln, c)
      }
    }

    // 自动 fit
    // 面板关闭后不再操作已卸载的 DOM
    window.setTimeout(() => {
      if (this.contentEl.isConnected) this.fitToView()
    }, 0)
  }

  private renderNode(ln: LayoutNode): void {
    const entry = ln.node.entry
    const node = this.nodesContainer.createDiv({ cls: 'mazi-org-node' })
    node.style.cssText = `position:absolute;left:${ln.x}px;top:${ln.y}px;width:${NODE_W}px;height:${NODE_H}px;border:1px solid var(--background-modifier-border);border-radius:8px;background:var(--background-secondary);box-shadow:0 2px 4px rgba(0,0,0,.1);cursor:pointer;overflow:hidden;`

    // 颜色条（用 category 区分）
    const colors: Record<string, string> = {
      门派: '#5B8FF9', 组织: '#5AD8A6', 境界: '#F6BD16',
      功法: '#E8684A', 法器: '#6DC8EC', 地点: '#945FB9',
      种族: '#FF9845', 历史: '#1E9493', 术语: '#FF99C3',
      其他: '#999'
    }
    const accent = colors[entry.category] || '#999'
    const accentBar = node.createDiv()
    accentBar.style.cssText = `position:absolute;left:0;top:0;bottom:0;width:4px;background:${accent};`

    const inner = node.createDiv()
    inner.style.cssText = 'padding:6px 8px 6px 12px;height:100%;display:flex;flex-direction:column;justify-content:space-between;'

    const nameEl = inner.createEl('div', { text: entry.name })
    nameEl.style.cssText = 'font-weight:600;font-size:13px;color:var(--text-normal);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'

    const catEl = inner.createEl('div', { text: entry.category })
    catEl.style.cssText = 'font-size:10px;color:var(--text-muted);'

    // 关联角色标签
    if (entry.relatedCharacters.length > 0) {
      const charLine = inner.createEl('div')
      charLine.style.cssText = 'font-size:10px;color:var(--text-on-accent);background:var(--interactive-accent);padding:0 4px;border-radius:3px;align-self:flex-start;'
      charLine.textContent = '👤 ' + entry.relatedCharacters.join(', ')
    }

    // 折叠按钮（有子节点才显示）
    if (ln.node.children.length > 0) {
      const foldBtn = node.createEl('button', { text: ln.collapsed ? '▶' : '▼' })
      foldBtn.style.cssText = 'position:absolute;right:4px;top:50%;transform:translateY(-50%);border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:11px;'
      foldBtn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        ln.collapsed = !ln.collapsed
        this.renderCanvas()
      })
    }

    // 点击打开词条文件
    node.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).tagName === 'BUTTON') return
      this.app.workspace.openLinkText(entry.file.path, '', false)
    })

    // 悬浮高亮
    node.addEventListener('mouseenter', () => { node.style.borderColor = accent; node.style.transform = 'translateY(-1px)'; })
    node.addEventListener('mouseleave', () => { node.style.borderColor = 'var(--background-modifier-border)'; node.style.transform = ''; })
  }

  private drawEdge(parent: LayoutNode, child: LayoutNode): void {
    const svg = this.edgesLayer
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    const x1 = parent.x + NODE_W
    const y1 = parent.y + NODE_H / 2
    const x2 = child.x
    const y2 = child.y + NODE_H / 2
    const midX = (x1 + x2) / 2
    const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
    path.setAttribute('d', d)
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', 'var(--background-modifier-border-hover)')
    path.setAttribute('stroke-width', '1.5')
    svg.appendChild(path)
  }

  private applyTransform(): void {
    this.world.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`
  }

  fitToView(): void {
    if (this.layout.length === 0) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const ln of this.layout) {
      minX = Math.min(minX, ln.x); minY = Math.min(minY, ln.y)
      maxX = Math.max(maxX, ln.x + ln.width); maxY = Math.max(maxY, ln.y + ln.height)
    }
    const w = maxX - minX, h = maxY - minY
    const rect = this.canvas.getBoundingClientRect()
    const s = Math.min((rect.width - 40) / w, (rect.height - 40) / h, 1)
    this.scale = Math.max(0.3, s)
    this.tx = -minX * this.scale + (rect.width - w * this.scale) / 2
    this.ty = -minY * this.scale + (rect.height - h * this.scale) / 2
    this.applyTransform()
  }

  async onClose(): Promise<void> {
    this.dragging = false
    this.dragStart = null
    this.contentEl.empty()
  }
}
