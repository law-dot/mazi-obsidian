import { App, normalizePath, TFile } from 'obsidian'
import { SnowflakeBoard } from '../snowflakeBoardStore'

/**
 * @deprecated 零引用，当前无任何调用点（v1.26.0 收官自查确认）。雪花 v2 的唯一入口是
 * snowflakeTreeView.ts，Canvas 快照导出功能已不再挂载。保留作历史参考，勿在新代码中调用；
 * 如需恢复导出能力，先确认 UI 挂载点再启用。
 *
 * 雪花 v2 → Obsidian 原生 Canvas 的【单向导出快照】。
 *
 * 设计原则：canvas 是「死」快照，插件只写不读。
 *   - 每张卡导出成一个 text 节点（v2 卡片是 md 里的块，不是独立文件），
 *     节点 id 直接用块 ID（c-xxxx），坐标用软木板的 board.x/y。
 *   - 父子关系（parentId）导出成实线风格的边（from 底 → to 顶）。
 *   - 网状关联（links[]）双向只画一次，用另一种颜色区分。
 *   - 每次导出覆盖目标文件；不存在的目录自动创建。
 *
 * 绝不提供从 canvas 反推数据的入口 —— 那是 v1 双向同步打架的根源。
 */

export interface CanvasNode {
  id: string
  type: 'text' | 'file'
  text?: string
  file?: string
  x: number
  y: number
  width: number
  height: number
  color?: string
}

export interface CanvasEdge {
  id: string
  fromNode: string
  fromSide: 'top' | 'right' | 'bottom' | 'left'
  toNode: string
  toSide: 'top' | 'right' | 'bottom' | 'left'
  color?: string
}

export interface CanvasSnapshot {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

export interface CanvasSnapshotResult {
  path: string
  nodeCount: number
  edgeCount: number
  created: boolean
}

const CARD_W = 260
const CARD_H_MIN = 100
const CARD_LINE_H = 22
const LINK_COLOR = '6' // Obsidian 预设色之一，用来和父子边区分

/** 按正文行数粗略估算节点高度，至少 CARD_H_MIN */
function estimateHeight(text: string): number {
  const lines = text.split('\n').length
  return Math.max(CARD_H_MIN, lines * CARD_LINE_H + 40)
}

/**
 * 纯函数：从 v2 数据生成 canvas JSON 对象。不触碰文件系统，便于独立测试。
 */
export function buildCanvasSnapshot(board: SnowflakeBoard): CanvasSnapshot {
  const cards = board.cards
  const ids = new Set(cards.map((c) => c.id))

  const nodes: CanvasNode[] = cards.map((card) => {
    const node = board.nodes[card.id]
    const x = node?.board.x ?? 60
    const y = node?.board.y ?? 60
    const text = card.body.trim() ? `${card.title}\n\n${card.body.trim()}` : card.title
    return {
      id: card.id,
      type: 'text',
      text,
      x: Math.round(x),
      y: Math.round(y),
      width: CARD_W,
      height: estimateHeight(text)
    }
  })

  const edges: CanvasEdge[] = []
  const edgeIds = new Set<string>()

  // 1) 父子边：from = 父（底），to = 子（顶）。只连两端都在的卡。
  for (const card of cards) {
    const node = board.nodes[card.id]
    const parent = node?.parentId
    if (!parent || !ids.has(parent)) continue
    const id = `edge-tree-${parent}-${card.id}`
    if (edgeIds.has(id)) continue
    edgeIds.add(id)
    edges.push({
      id,
      fromNode: parent,
      fromSide: 'bottom',
      toNode: card.id,
      toSide: 'top'
    })
  }

  // 2) 网状关联：links[] 双向存储，按字典序 key 去重，只画一条。
  const drawnLinks = new Set<string>()
  for (const card of cards) {
    const links = board.nodes[card.id]?.links ?? []
    for (const other of links) {
      if (!ids.has(other) || other === card.id) continue
      const key = card.id < other ? `${card.id}|${other}` : `${other}|${card.id}`
      if (drawnLinks.has(key)) continue
      drawnLinks.add(key)
      const id = `edge-link-${key.replace('|', '-')}`
      if (edgeIds.has(id)) continue
      edgeIds.add(id)
      edges.push({
        id,
        fromNode: card.id < other ? card.id : other,
        fromSide: 'right',
        toNode: card.id < other ? other : card.id,
        toSide: 'left',
        color: LINK_COLOR
      })
    }
  }

  return { nodes, edges }
}

/** 生成完整 canvas 文件的文本（含版本头，Obsidian 可正常打开） */
export function buildCanvasText(board: SnowflakeBoard): { text: string; nodeCount: number; edgeCount: number } {
  const snap = buildCanvasSnapshot(board)
  return {
    text: JSON.stringify({ nodes: snap.nodes, edges: snap.edges }, null, 2),
    nodeCount: snap.nodes.length,
    edgeCount: snap.edges.length
  }
}

/** 把 v2 数据单向导出成 .canvas 快照（覆盖写入，不读取旧内容） */
export async function exportSnowflakeCanvas(
  app: App,
  board: SnowflakeBoard,
  targetPath: string
): Promise<CanvasSnapshotResult> {
  const path = normalizePath((targetPath || '').trim() || '小说/雪花.canvas')
  const finalPath = path.endsWith('.canvas') ? path : `${path}.canvas`
  const { text, nodeCount, edgeCount } = buildCanvasText(board)

  const existing = app.vault.getAbstractFileByPath(finalPath)
  let created = false
  if (existing instanceof TFile) {
    if ((await app.vault.read(existing)) !== text) await app.vault.modify(existing, text)
  } else {
    await ensureDirectory(app, finalPath.split('/').slice(0, -1).join('/'))
    await app.vault.create(finalPath, text)
    created = true
  }
  return { path: finalPath, nodeCount, edgeCount, created }
}

async function ensureDirectory(app: App, dirPath: string): Promise<void> {
  if (!dirPath) return
  let current = ''
  for (const seg of dirPath.split('/').filter(Boolean)) {
    current = current ? `${current}/${seg}` : seg
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current)
    }
  }
}
