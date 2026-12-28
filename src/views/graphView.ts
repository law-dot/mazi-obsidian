import { ItemView, setIcon, TAbstractFile, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import type { Character } from '../types'

export const VIEW_TYPE_GRAPH = 'mazi-relationship-graph'

const SVG_NS = 'http://www.w3.org/2000/svg'
const NODE_RADIUS = 32
const SPRING_LENGTH = 210

interface GraphNode {
  name: string
  character: Character
  x: number
  y: number
  vx: number
  vy: number
  pinned: boolean
  el?: SVGGElement
}

interface GraphEdge {
  key: string
  a: GraphNode
  b: GraphNode
  type: string
  directed: boolean
  el?: SVGPathElement
  labelEl?: SVGTextElement
}

/**
 * 白板式关系图谱：头像节点 + 关系连线。
 * 坐标存在插件数据里，关系存在角色笔记的 frontmatter 里。
 */
export class GraphView extends ItemView {
  private nodes: GraphNode[] = []
  private edges: GraphEdge[] = []
  private scale = 1
  private tx = 0
  private ty = 0
  private svg: SVGSVGElement | null = null
  private world: SVGGElement | null = null
  private renderTimer: number | null = null
  private saveTimer: number | null = null
  /** 布局代数：重绘/关闭时递增，让旧的异步布局自行退出 */
  private layoutToken = 0
  private dragState: {
    node: GraphNode
    offsetX: number
    offsetY: number
    moved: boolean
  } | null = null
  private panState: { startX: number; startY: number; tx: number; ty: number } | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return VIEW_TYPE_GRAPH
  }

  getDisplayText(): string {
    return t('v.label.graph')
  }

  getIcon(): string {
    return 'git-fork'
  }

  async onOpen(): Promise<void> {
    this.render()
    // 关系数据只在角色笔记里，只认角色目录变化；过滤码字统计写入的反复重绘
    const relevant = (file?: TAbstractFile): boolean =>
      !!file?.path && this.plugin.isDataChangeRelevant(file.path)
    this.registerEvent(this.app.vault.on('create', (f) => { if (relevant(f)) this.scheduleRender() }))
    this.registerEvent(this.app.vault.on('delete', (f) => { if (relevant(f)) this.scheduleRender() }))
    this.registerEvent(this.app.vault.on('rename', (f, old) => {
      if (relevant(f) || (!!old && this.plugin.isDataChangeRelevant(old))) this.scheduleRender()
    }))
    this.registerEvent(this.app.metadataCache.on('changed', (f) => { if (relevant(f)) this.scheduleRender() }))
  }

  async onClose(): Promise<void> {
    // 关闭后不再重绘，也不再写坐标到 data.json
    this.layoutToken++ // 让进行中的异步布局退出
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.contentEl.empty()
  }

  private scheduleRender(): void {
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
    this.renderTimer = window.setTimeout(() => this.render(), 250)
  }

  render(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-graph-view')

    const characters = this.plugin.store.list()
    this.buildGraph(characters)
    this.renderToolbar(root, characters.length)

    if (this.nodes.length === 0) {
      const empty = root.createDiv({ cls: 'mazi-empty-state' })
      empty.createEl('div', { text: t('v.graph.empty') })
      const button = empty.createEl('button', { cls: 'mod-cta', text: t('ui.char.new') })
      button.addEventListener('click', () => this.plugin.openCharacter(null))
      return
    }

    const canvas = root.createDiv({ cls: 'mazi-graph-canvas' })
    this.mountSvg(canvas)
    this.seedPositions()
    this.draw()
    // 先按初始位置渲染，力导向分批在后台推进，避免节点多时同步 280 轮卡住主线程
    const token = ++this.layoutToken
    void this.runLayout(token)
  }

  private renderToolbar(parent: HTMLElement, total: number): void {
    const bar = parent.createDiv({ cls: 'mazi-toolbar' })
    bar.createEl('div', {
      cls: 'mazi-graph-title',
      text: t('v.graph.counts', { nodes: this.nodes.length, edges: this.edges.length })
    })

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })

    const fit = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(fit, 'maximize')
    fit.setAttribute('aria-label', t('v.graph.fit'))
    fit.addEventListener('click', () => this.fitToView())

    const reset = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(reset, 'refresh-cw')
    reset.setAttribute('aria-label', t('v.graph.relayout'))
    reset.addEventListener('click', () => {
      for (const node of this.nodes) delete this.plugin.data.positions[node.name]
      this.render()
    })

    if (total > 0) {
      const create = actions.createEl('button', { cls: 'mod-cta', text: t('ui.char.new') })
      create.addEventListener('click', () => this.plugin.openCharacter(null))
    }
  }

  private buildGraph(characters: Character[]): void {
    this.nodes = characters.map((character) => {
      const saved = this.plugin.getPosition(character.name)
      return {
        name: character.name,
        character,
        x: saved?.x ?? 0,
        y: saved?.y ?? 0,
        vx: 0,
        vy: 0,
        pinned: Boolean(saved)
      }
    })

    const byName = new Map(this.nodes.map((node) => [node.name, node]))
    const edges = new Map<string, GraphEdge>()

    for (const node of this.nodes) {
      for (const relation of node.character.relations) {
        const target = byName.get(relation.target)
        if (!target || target === node) continue
        const key = [node.name, target.name].sort().join('\u0000')
        const existing = edges.get(key)
        if (existing) {
          if (relation.type && !existing.type.includes(relation.type)) {
            existing.type = existing.type ? `${existing.type} / ${relation.type}` : relation.type
          }
          existing.directed = false
        } else {
          edges.set(key, {
            key,
            a: node,
            b: target,
            type: relation.type,
            directed: true
          })
        }
      }
    }

    this.edges = [...edges.values()]
  }

  /** 为未保存坐标的节点铺初始圆环位置（同步、开销小） */
  private seedPositions(): void {
    const unpinned = this.nodes.filter((node) => !node.pinned)
    if (unpinned.length === 0) return

    if (this.nodes.every((node) => !node.pinned)) {
      const radius = Math.max(220, this.nodes.length * 26)
      this.nodes.forEach((node, index) => {
        const angle = (index / this.nodes.length) * Math.PI * 2
        node.x = Math.cos(angle) * radius
        node.y = Math.sin(angle) * radius
      })
    } else {
      const pinned = this.nodes.filter((node) => node.pinned)
      const cx = pinned.reduce((sum, node) => sum + node.x, 0) / pinned.length
      const cy = pinned.reduce((sum, node) => sum + node.y, 0) / pinned.length
      unpinned.forEach((node, index) => {
        const angle = (index / unpinned.length) * Math.PI * 2
        node.x = cx + Math.cos(angle) * 260
        node.y = cy + Math.sin(angle) * 260
      })
    }
  }

  /** 单轮力导向计算（纯数值，不碰 DOM） */
  private layoutStep(): void {
    for (let i = 0; i < this.nodes.length; i += 1) {
      for (let j = i + 1; j < this.nodes.length; j += 1) {
        const a = this.nodes[i]
        const b = this.nodes[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let distance = Math.hypot(dx, dy)
        if (distance < 1) {
          dx = Math.random() - 0.5
          dy = Math.random() - 0.5
          distance = 1
        }
        const ux = dx / distance
        const uy = dy / distance
        const force = 26000 / (distance * distance)
        if (!a.pinned) {
          a.vx -= ux * force
          a.vy -= uy * force
        }
        if (!b.pinned) {
          b.vx += ux * force
          b.vy += uy * force
        }
      }
    }

    for (const edge of this.edges) {
      const dx = edge.b.x - edge.a.x
      const dy = edge.b.y - edge.a.y
      const distance = Math.hypot(dx, dy) || 1
      const ux = dx / distance
      const uy = dy / distance
      const force = (distance - SPRING_LENGTH) * 0.012
      if (!edge.a.pinned) {
        edge.a.vx += ux * force
        edge.a.vy += uy * force
      }
      if (!edge.b.pinned) {
        edge.b.vx -= ux * force
        edge.b.vy -= uy * force
      }
    }

    for (const node of this.nodes) {
      if (node.pinned) continue
      node.vx -= node.x * 0.0018
      node.vy -= node.y * 0.0018
      node.vx *= 0.85
      node.vy *= 0.85
      node.x += node.vx
      node.y += node.vy
    }
  }

  /** 只把数值坐标同步到已存在的 SVG 元素，不重建 DOM */
  private updatePositions(): void {
    for (const node of this.nodes) {
      node.el?.setAttribute('transform', `translate(${node.x} ${node.y})`)
    }
    this.edges.forEach((edge, index) => this.updateEdgeGeometry(edge, index))
  }

  /** 力导向分批异步推进，每批让出主线程；token 变化或面板关闭即退出 */
  private async runLayout(token: number): Promise<void> {
    const BATCH = 12
    const hasUnpinned = this.nodes.some((node) => !node.pinned)
    if (hasUnpinned) {
      for (let iteration = 0; iteration < 280; iteration += BATCH) {
        if (token !== this.layoutToken || !this.contentEl.isConnected) return
        const end = Math.min(iteration + BATCH, 280)
        for (let k = iteration; k < end; k++) this.layoutStep()
        this.updatePositions()
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
      }
      for (const node of this.nodes) {
        node.pinned = true
        node.vx = 0
        node.vy = 0
      }
    }
    if (token !== this.layoutToken || !this.contentEl.isConnected) return
    this.persistPositions()
    this.fitToView()
  }

  private mountSvg(container: HTMLElement): void {
    const svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement
    svg.addClass('mazi-graph-svg')
    const world = document.createElementNS(SVG_NS, 'g') as SVGGElement
    world.addClass('mazi-graph-world')
    svg.appendChild(world)
    container.appendChild(svg)
    this.svg = svg
    this.world = world

    svg.addEventListener('wheel', (event) => this.onWheel(event), { passive: false })
    svg.addEventListener('pointerdown', (event) => this.onPointerDown(event))
    svg.addEventListener('pointermove', (event) => this.onPointerMove(event))
    svg.addEventListener('pointerup', (event) => this.onPointerUp(event, true))
    svg.addEventListener('pointercancel', (event) => this.onPointerUp(event, false))
  }

  private draw(): void {
    if (!this.world || !this.svg) return
    this.world.empty()

    const defs = document.createElementNS(SVG_NS, 'defs') as SVGDefsElement
    const marker = document.createElementNS(SVG_NS, 'marker')
    marker.setAttribute('id', 'mazi-graph-arrow')
    marker.setAttribute('viewBox', '0 0 10 10')
    marker.setAttribute('refX', '9')
    marker.setAttribute('refY', '5')
    marker.setAttribute('markerWidth', '7')
    marker.setAttribute('markerHeight', '7')
    marker.setAttribute('markerUnits', 'userSpaceOnUse')
    marker.setAttribute('orient', 'auto')
    const arrowPath = document.createElementNS(SVG_NS, 'path')
    arrowPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z')
    arrowPath.addClass('mazi-arrow-head')
    marker.appendChild(arrowPath)
    defs.appendChild(marker)

    const edgeLayer = document.createElementNS(SVG_NS, 'g') as SVGGElement
    edgeLayer.addClass('mazi-graph-edges')
    this.world.appendChild(edgeLayer)

    const nodeLayer = document.createElementNS(SVG_NS, 'g') as SVGGElement
    nodeLayer.addClass('mazi-graph-nodes')
    this.world.appendChild(nodeLayer)

    this.edges.forEach((edge, index) => {
      const path = document.createElementNS(SVG_NS, 'path') as SVGPathElement
      path.addClass('mazi-graph-edge')
      if (edge.directed) path.setAttribute('marker-end', 'url(#mazi-graph-arrow)')
      edgeLayer.appendChild(path)
      edge.el = path

      const label = document.createElementNS(SVG_NS, 'text') as SVGTextElement
      label.addClass('mazi-graph-edge-label')
      label.textContent = edge.type
      label.style.display = edge.type ? '' : 'none'
      edgeLayer.appendChild(label)
      edge.labelEl = label

      this.updateEdgeGeometry(edge, index)
    })

    this.nodes.forEach((node, index) => {
      const group = document.createElementNS(SVG_NS, 'g') as SVGGElement
      group.addClass('mazi-graph-node')
      group.setAttribute('transform', `translate(${node.x} ${node.y})`)
      group.dataset.name = node.name

      const halo = document.createElementNS(SVG_NS, 'circle')
      halo.setAttribute('r', String(NODE_RADIUS + 5))
      halo.addClass('mazi-node-halo')
      group.appendChild(halo)

      const avatarFile = this.plugin.store.resolveAvatar(node.character)
      if (avatarFile instanceof TFile) {
        // 强调色外圈：在头像底下垫一圈角色色，头像盖住中心，只露出边缘描边
        const ring = document.createElementNS(SVG_NS, 'circle')
        ring.setAttribute('r', String(NODE_RADIUS + 2))
        ring.addClass('mazi-node-ring')
        ring.style.fill = node.character.color || '#5B8FF9'
        group.appendChild(ring)

        const clipId = `mazi-avatar-clip-${index}`
        const clip = document.createElementNS(SVG_NS, 'clipPath')
        clip.setAttribute('id', clipId)
        const clipCircle = document.createElementNS(SVG_NS, 'circle')
        clipCircle.setAttribute('r', String(NODE_RADIUS - 2))
        clip.appendChild(clipCircle)
        defs.appendChild(clip)

        const image = document.createElementNS(SVG_NS, 'image')
        image.setAttribute('href', this.app.vault.getResourcePath(avatarFile))
        image.setAttribute('x', String(-(NODE_RADIUS - 2)))
        image.setAttribute('y', String(-(NODE_RADIUS - 2)))
        image.setAttribute('width', String((NODE_RADIUS - 2) * 2))
        image.setAttribute('height', String((NODE_RADIUS - 2) * 2))
        image.setAttribute('clip-path', `url(#${clipId})`)
        // 顶部对齐，保留头部（与角色卡片一致，避免居中裁剪切头）
        image.setAttribute('preserveAspectRatio', 'xMidYMin slice')
        image.addClass('mazi-node-avatar')
        group.appendChild(image)
      } else {
        const circle = document.createElementNS(SVG_NS, 'circle')
        circle.setAttribute('r', String(NODE_RADIUS - 2))
        circle.addClass('mazi-node-fallback')
        circle.style.fill = node.character.color || '#5B8FF9'
        group.appendChild(circle)

        const initial = document.createElementNS(SVG_NS, 'text')
        initial.addClass('mazi-node-initial')
        initial.setAttribute('text-anchor', 'middle')
        initial.setAttribute('y', '8')
        initial.textContent = node.name.slice(0, 1)
        group.appendChild(initial)
      }

      const name = document.createElementNS(SVG_NS, 'text')
      name.addClass('mazi-node-name')
      name.setAttribute('text-anchor', 'middle')
      name.setAttribute('y', String(NODE_RADIUS + 20))
      name.textContent = node.name
      group.appendChild(name)

      if (node.character.role) {
        const role = document.createElementNS(SVG_NS, 'text')
        role.addClass('mazi-node-role')
        role.setAttribute('text-anchor', 'middle')
        role.setAttribute('y', String(NODE_RADIUS + 36))
        role.textContent = node.character.role
        group.appendChild(role)
      }

      nodeLayer.appendChild(group)
      node.el = group

      group.addEventListener('mouseenter', () => this.setHighlight(node, true))
      group.addEventListener('mouseleave', () => this.setHighlight(node, false))
    })

    this.world.appendChild(defs)
    this.applyTransform()
  }

  private updateEdgeGeometry(edge: GraphEdge, index: number): void {
    if (!edge.el) return
    const dx = edge.b.x - edge.a.x
    const dy = edge.b.y - edge.a.y
    const distance = Math.hypot(dx, dy) || 1
    const ux = dx / distance
    const uy = dy / distance
    const sign = index % 2 === 0 ? 1 : -1
    const bow = Math.min(38, distance * 0.12) * sign

    const startX = edge.a.x + ux * NODE_RADIUS
    const startY = edge.a.y + uy * NODE_RADIUS
    const endX = edge.b.x - ux * NODE_RADIUS
    const endY = edge.b.y - uy * NODE_RADIUS

    const midX = (startX + endX) / 2 - uy * bow
    const midY = (startY + endY) / 2 + ux * bow

    edge.el.setAttribute(
      'd',
      `M ${startX} ${startY} Q ${midX} ${midY} ${endX} ${endY}`
    )

    if (edge.labelEl && edge.type) {
      const t = 0.5
      const lx = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * midX + t * t * endX
      const ly = (1 - t) * (1 - t) * startY + 2 * (1 - t) * t * midY + t * t * endY
      edge.labelEl.setAttribute('x', String(lx))
      edge.labelEl.setAttribute('y', String(ly - 6))
      edge.labelEl.setAttribute('text-anchor', 'middle')
    }
  }

  private setHighlight(node: GraphNode, active: boolean): void {
    if (!this.world) return
    this.world.querySelectorAll('.mazi-graph-edge').forEach((element) => {
      element.classList.remove('is-dimmed')
    })
    if (!active) return

    const related = new Set<string>()
    for (const edge of this.edges) {
      if (edge.a === node || edge.b === node) {
        related.add(edge.key)
      }
    }
    this.edges.forEach((edge, index) => {
      const element = edge.el
      if (!element) return
      if (!related.has(edge.key)) {
        element.classList.add('is-dimmed')
      }
      this.updateEdgeGeometry(edge, index)
    })
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault()
    if (!this.svg) return
    const rect = this.svg.getBoundingClientRect()
    const pointerX = event.clientX - rect.left
    const pointerY = event.clientY - rect.top
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
    const nextScale = clamp(this.scale * factor, 0.25, 3)

    const worldX = (pointerX - this.tx) / this.scale
    const worldY = (pointerY - this.ty) / this.scale

    this.scale = nextScale
    this.tx = pointerX - worldX * this.scale
    this.ty = pointerY - worldY * this.scale
    this.applyTransform()
  }

  private onPointerDown(event: PointerEvent): void {
    if (!this.svg) return
    const target = event.target as Element | null
    const nodeEl = target?.closest('.mazi-graph-node') as SVGGElement | null

    if (nodeEl) {
      const name = nodeEl.dataset.name
      const node = this.nodes.find((item) => item.name === name)
      if (!node) return
      const point = this.toWorld(event)
      this.dragState = {
        node,
        offsetX: point.x - node.x,
        offsetY: point.y - node.y,
        moved: false
      }
      this.svg.setPointerCapture(event.pointerId)
      return
    }

    this.panState = {
      startX: event.clientX,
      startY: event.clientY,
      tx: this.tx,
      ty: this.ty
    }
    this.svg.setPointerCapture(event.pointerId)
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.dragState) {
      const point = this.toWorld(event)
      const node = this.dragState.node
      const nextX = point.x - this.dragState.offsetX
      const nextY = point.y - this.dragState.offsetY
      if (Math.abs(nextX - node.x) > 1 || Math.abs(nextY - node.y) > 1) {
        this.dragState.moved = true
      }
      node.x = nextX
      node.y = nextY
      node.el?.setAttribute('transform', `translate(${node.x} ${node.y})`)
      this.edges.forEach((edge, index) => this.updateEdgeGeometry(edge, index))
      return
    }

    if (this.panState) {
      this.tx = this.panState.tx + (event.clientX - this.panState.startX)
      this.ty = this.panState.ty + (event.clientY - this.panState.startY)
      this.applyTransform()
    }
  }

  private onPointerUp(event: PointerEvent, allowOpen: boolean): void {
    if (this.svg?.hasPointerCapture(event.pointerId)) {
      this.svg.releasePointerCapture(event.pointerId)
    }
    if (this.dragState) {
      const { node, moved } = this.dragState
      if (moved) {
        this.persistPositions()
      } else if (allowOpen) {
        this.plugin.openCharacter(node.character)
      }
    }
    this.dragState = null
    this.panState = null
  }

  private toWorld(event: PointerEvent): { x: number; y: number } {
    const rect = this.svg!.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left - this.tx) / this.scale,
      y: (event.clientY - rect.top - this.ty) / this.scale
    }
  }

  private applyTransform(): void {
    if (!this.world) return
    this.world.setAttribute('transform', `translate(${this.tx} ${this.ty}) scale(${this.scale})`)
  }

  private fitToView(): void {
    if (!this.svg || this.nodes.length === 0) return
    const width = this.svg.clientWidth || 800
    const height = this.svg.clientHeight || 600
    const xs = this.nodes.map((node) => node.x)
    const ys = this.nodes.map((node) => node.y)
    const minX = Math.min(...xs) - NODE_RADIUS - 60
    const maxX = Math.max(...xs) + NODE_RADIUS + 60
    const minY = Math.min(...ys) - NODE_RADIUS - 60
    const maxY = Math.max(...ys) + NODE_RADIUS + 70

    const contentWidth = Math.max(maxX - minX, 1)
    const contentHeight = Math.max(maxY - minY, 1)
    this.scale = clamp(Math.min(width / contentWidth, height / contentHeight), 0.25, 1.6)
    this.tx = width / 2 - ((minX + maxX) / 2) * this.scale
    this.ty = height / 2 - ((minY + maxY) / 2) * this.scale
    this.applyTransform()
  }

  private persistPositions(): void {
    for (const node of this.nodes) {
      this.plugin.setPosition(node.name, { x: node.x, y: node.y })
    }
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => void this.plugin.savePositions(), 400)
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
