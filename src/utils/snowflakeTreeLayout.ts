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
// 紧凑排布：层间 136px、同级 232px，便于一屏总揽（旧值 176/248 过于松散）
export const TREE_GAP_X = 24
export const TREE_GAP_Y = 32
export const TREE_PAD = 32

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
    width: Math.max(720, TREE_PAD * 2 + cursor * unit),
    height: Math.max(480, TREE_PAD * 2 + (maxDepth + 1) * (TREE_CARD_H + TREE_GAP_Y))
  }
}

/**
 * 缩放锚点数学：保持视口点 (mx, my) 下的内容位置不变，返回新的平移量。
 * 视图的滚轮缩放调用它，保证指针停在哪个卡片上，缩放后那个点还在原处。
 */
export function zoomPanAt(
  panX: number, panY: number, oldScale: number, newScale: number,
  mx: number, my: number
): { panX: number; panY: number } {
  const cx = (mx - panX) / oldScale
  const cy = (my - panY) / oldScale
  return { panX: mx - cx * newScale, panY: my - cy * newScale }
}

/** 自动适配：把内容缩放并居中到视口，供树视图「适应」与渲染后自动总揽使用。 */
export function computeFitTransform(
  viewportW: number, viewportH: number,
  contentW: number, contentH: number,
  minScale: number, maxScale: number,
  margin = 24
): { scale: number; panX: number; panY: number } {
  const raw = Math.min(
    (viewportW - margin * 2) / contentW,
    (viewportH - margin * 2) / contentH
  )
  const scale = Math.min(maxScale, Math.max(minScale, raw))
  return {
    scale,
    panX: (viewportW - contentW * scale) / 2,
    panY: (viewportH - contentH * scale) / 2
  }
}

/**
 * 「展开一层」用：返回当前可见范围内所有「已折叠且有子节点」的节点。
 * 只从根做可见性遍历；遇到折叠节点就收集它并停止深入——它的后代虽是折叠的，
 * 但因父节点折叠而不可见，绝不能被当成当前 frontier 一起展开（否则一次点全树）。
 * 环兜底仅针对「从任何根都走不到的纯环节点」，把这种孤儿环当作额外的根，
 * 保证异常数据下仍有可展开项，同时不破坏正常树的逐层语义。
 */
export function visibleFoldedNodes(
  nodes: Record<string, TreeNodeLike>,
  present: string[]
): string[] {
  const presentSet = new Set(present)
  const list = present.filter((id) => !!nodes[id])
  const childrenOf = (id: string): string[] => list.filter((c) => nodes[c].parentId === id)
  const roots = list.filter((id) => {
    const p = nodes[id].parentId
    return p === null || !presentSet.has(p)
  })

  // 结构可达性（忽略折叠）：用于识别纯环节点，这些节点从任何根都走不到
  const reachable = new Set<string>()
  const markReachable = (id: string, visiting: Set<string>) => {
    if (reachable.has(id) || visiting.has(id)) return
    visiting.add(id)
    reachable.add(id)
    for (const k of childrenOf(id)) markReachable(k, visiting)
    visiting.delete(id)
  }
  for (const r of roots) markReachable(r, new Set())
  const cycleRoots = list.filter((id) => !reachable.has(id))

  // 可见性遍历：折叠节点收进 frontier 后不再深入，其后代本次不可见
  const frontier: string[] = []
  const seen = new Set<string>()
  const walk = (id: string, visiting: Set<string>) => {
    if (seen.has(id) || visiting.has(id)) return
    seen.add(id)
    visiting.add(id)
    const kids = childrenOf(id)
    if (nodes[id].tree.collapsed) {
      if (kids.length > 0) frontier.push(id)
    } else {
      for (const k of kids) walk(k, visiting)
    }
    visiting.delete(id)
  }
  for (const r of roots) walk(r, new Set())
  for (const r of cycleRoots) walk(r, new Set())
  return frontier
}
