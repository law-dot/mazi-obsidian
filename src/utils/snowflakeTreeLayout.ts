/**
 * 雪花四向树布局算法（纯函数，无 Obsidian 依赖，便于独立验证）。
 *
 * 布局只从结构计算：
 *   parentId      决定上下（父子）
 *   siblingOrder 决定左右（同级顺序）
 *   tree.collapsed 决定这一层是否继续向下展开
 * 完全不读 board.x/y —— 那是软木板的坐标，两套系统互不干扰。
 */

export const TREE_CARD_W = 208
export const TREE_CARD_H = 104
export const TREE_GAP_X = 40
export const TREE_GAP_Y = 72
export const TREE_PAD = 60

export interface TreeNodeLike {
  parentId: string | null
  siblingOrder: number
  tree: { collapsed: boolean }
}

export interface TreeLayoutItem {
  id: string
  x: number
  y: number
  depth: number
}

export interface TreeLayoutResult {
  items: TreeLayoutItem[]
  /** 父子实线：from=父，to=子 */
  edges: Array<{ from: string; to: string }>
  width: number
  height: number
}

/**
 * 计算整片森林的整齐树布局。
 * @param nodes 结构节点表（可含孤儿/多余项，会被 present 过滤）
 * @param present 实际存在的卡片 ID 列表
 */
export function computeTreeLayout(
  nodes: Record<string, TreeNodeLike>,
  present: string[]
): TreeLayoutResult {
  const presentSet = new Set(present)
  const presentNodes = present.filter((id) => !!nodes[id])

  const compare = (a: string, b: string) =>
    (nodes[a].siblingOrder - nodes[b].siblingOrder) || a.localeCompare(b)

  const childrenOf = (id: string): string[] =>
    presentNodes.filter((cid) => nodes[cid].parentId === id).sort(compare)

  const roots = presentNodes
    .filter((cid) => {
      const p = nodes[cid].parentId
      return p === null || !presentSet.has(p)
    })
    .sort(compare)

  // 环保护兜底：若存在纯环（A→B→A），上面找不到任何根，会导致卡片全部消失。
  // 把从已有根出发走不到的节点也提升为根，保证任何异常数据下卡片都可见。
  const reachable = new Set<string>()
  const markReachable = (id: string, visiting: Set<string>) => {
    if (reachable.has(id) || visiting.has(id)) return
    visiting.add(id)
    reachable.add(id)
    for (const k of childrenOf(id)) markReachable(k, visiting)
    visiting.delete(id)
  }
  for (const r of roots) markReachable(r, new Set())
  const extraRoots = presentNodes.filter((id) => !reachable.has(id)).sort(compare)

  // 每个子树占多少「列单位」：叶子 1，父节点 = 所有可见子节点之和。
  // collapsed 的节点视作叶子（隐藏整棵子树），实现逐层展开。
  const span = new Map<string, number>()
  const measure = (id: string, visiting: Set<string>): number => {
    const cached = span.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 1 // 环保护：异常数据不导致死循环
    visiting.add(id)
    const kids = nodes[id].tree.collapsed ? [] : childrenOf(id)
    const w = kids.length === 0 ? 1 : kids.reduce((s, k) => s + measure(k, visiting), 0)
    visiting.delete(id)
    span.set(id, w)
    return w
  }
  for (const id of presentNodes) measure(id, new Set())

  const items: TreeLayoutItem[] = []
  const edges: Array<{ from: string; to: string }> = []
  const unit = TREE_CARD_W + TREE_GAP_X
  let maxDepth = 0

  const placed = new Set<string>()
  const place = (id: string, depth: number, leftUnits: number): void => {
    if (placed.has(id)) return // 环保护：同一节点只放一次
    placed.add(id)
    const w = span.get(id) ?? 1
    const xStart = TREE_PAD + leftUnits * unit
    const x = xStart + (w * unit - TREE_CARD_W) / 2
    const y = TREE_PAD + depth * (TREE_CARD_H + TREE_GAP_Y)
    items.push({ id, x, y, depth })
    maxDepth = Math.max(maxDepth, depth)

    const kids = nodes[id].tree.collapsed ? [] : childrenOf(id)
    let childCursor = leftUnits
    for (const k of kids) {
      if (placed.has(k)) continue
      const kw = span.get(k) ?? 1
      edges.push({ from: id, to: k })
      place(k, depth + 1, childCursor)
      childCursor += kw
    }
  }

  let cursor = 0
  for (const root of [...roots, ...extraRoots]) {
    if (placed.has(root)) continue
    const rw = span.get(root) ?? 1
    place(root, 0, cursor)
    cursor += rw
  }

  return {
    items,
    edges,
    width: Math.max(1200, TREE_PAD * 2 + cursor * unit),
    height: Math.max(700, TREE_PAD * 2 + (maxDepth + 1) * (TREE_CARD_H + TREE_GAP_Y))
  }
}
