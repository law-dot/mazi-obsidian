/**
 * 大纲笔记纯数据模型（无 Obsidian 依赖，便于独立测试）。
 *
 * 一篇大纲笔记就是一个普通 Markdown 文件，正文是一棵用缩进表达的列表树：
 *   - 中心主题 ^o-a1b2c3d4
 *     - 第一幕 ^o-b2c3d4e5
 *       - 雨夜相遇 → [[003-第三章-雨夜]] ^o-c3d4e5f6
 *
 * 约定（与"幕布式缩进"一致，同时保证裸 md 也能读能改）：
 *   - 行首 `- ` 是一个块；两个空格 = 一层（Tab 折算两个空格）；
 *   - 行尾 `^o-xxxxxxxx` 是块 ID，即块的稳定引用（Obsidian 原生块锚点）；
 *   - 行尾 `→ [[章节名]]` 是"已转成章节"的标记，用于双向链接与幂等判断。
 *
 * 块 ID 即身份：用户手改正文、改缩进都不会丢身份；手删块 ID 会在重载时补一个新 ID，
 * 仅影响引用稳定性，不影响正文内容。
 */

export interface OutlineNoteLine {
  /** 块 ID（o-xxxxxxxx），唯一标识一行 */
  id: string
  /** 纯文字：不含块 ID、不含转章节标记 */
  text: string
  /** 层级：0 = 根，逐级 +1 */
  depth: number
  /** 已转成章节时存的 wiki 目标（章节 basename，不含 .md）；null = 未转 */
  chapterLink: string | null
}

const LINE_RE = /^([ \t]*)-[ \t]+(.*)$/
/** 行内任意位置的块 ID（不再是只认行尾）：章节被 Obsidian 重命名时 ^id 可能前移，需全局识别 */
const ID_RE = /[ \t]*\^(o-[0-9a-z]+)[ \t]*/g
const LINK_RE = /[ \t]*→[ \t]*\[\[([^\]]+)\]\][ \t]*$/

/**
 * 清洗并提取一行的块 ID。
 * 正常行只有一个 ^o-xxx 且在行尾；异常行（章节两阶段重命名导致链接错位）可能出现
 * 「正文里 ^o-旧ID ^o-新ID」两个 ID，此时以第一个为准——它才是章节 frontmatter 里
 * 「大纲块: [[笔记#^o-旧ID]]」反向链接指向的身份，保住它才不会断链。
 * 返回 { id, rest }，rest 已不含任何块 ID。
 */
function extractBlockId(rest: string): { id: string; rest: string } {
  const ids: { value: string; index: number; rawLen: number }[] = []
  ID_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = ID_RE.exec(rest)) !== null) {
    ids.push({ value: m[1], index: m.index, rawLen: m[0].length })
  }
  if (ids.length === 0) return { id: '', rest }
  // 以第一个 ID 为身份；剥掉全部 ID 片段（从后往前切，避免下标错位）
  const id = ids[0].value
  let cleaned = rest
  for (let i = ids.length - 1; i >= 0; i--) {
    cleaned = cleaned.slice(0, ids[i].index) + cleaned.slice(ids[i].index + ids[i].rawLen)
  }
  return { id, rest: cleaned.trimEnd() }
}

/** 生成一个块 ID，形如 o-a1b2c3d4 */
export function makeOutlineBlockId(): string {
  return 'o-' + Math.random().toString(16).slice(2, 10).padEnd(8, '0')
}

/**
 * 解析 md 正文为行模型。逐行扫描，绝不用 \s 匹配（会吞换行）。
 * 非列表行（空行、# 标题、普通段落）一律跳过，保证用户手写的前言不被当块。
 */
export function parseOutlineNote(content: string): OutlineNoteLine[] {
  const lines: OutlineNoteLine[] = []
  const seen = new Set<string>()
  for (const raw of (content || '').split('\n')) {
    const m = LINE_RE.exec(raw)
    if (!m) continue
    const indent = m[1].replace(/\t/g, '  ')
    const depth = Math.floor(indent.length / 2)
    let rest = m[2]

    // 先全局剥掉所有块 ID（含异常行里前移的旧 ID），再剥章节标记。
    // 取第一个 ID 作身份，保住章节 frontmatter 的反向链接不断。
    const extracted = extractBlockId(rest)
    let id = extracted.id
    rest = extracted.rest

    let chapterLink: string | null = null
    const link = LINK_RE.exec(rest)
    if (link) {
      chapterLink = link[1].trim()
      rest = rest.slice(0, link.index).trimEnd()
    }
    if (!id || seen.has(id)) {
      id = makeOutlineBlockId()
      while (seen.has(id)) id = makeOutlineBlockId()
    }
    seen.add(id)

    lines.push({ id, text: rest.trimEnd(), depth, chapterLink })
  }
  return lines
}

/** 行模型序列化回 md 正文。两空格一层，块 ID 与转章节标记都在行尾。 */
export function serializeOutlineNote(lines: OutlineNoteLine[]): string {
  if (lines.length === 0) return ''
  const body = lines
    .map((l) => {
      const text = (l.text || '').trimEnd()
      const link = l.chapterLink ? ` → [[${l.chapterLink}]]` : ''
      return `${'  '.repeat(Math.max(0, l.depth))}- ${text}${link} ^${l.id}`
    })
    .join('\n')
  return body + '\n'
}

/**
 * 把行模型转成 mind-map 树节点（供 computeTreeLayout 复用）。
 * 用"缩进栈"找每行父节点：depth 回退时弹栈；比上一个浅很多也能正确挂到最近祖先。
 * siblingOrder = 在同一父下的出现次序。
 */
export function outlineLinesToTree(lines: OutlineNoteLine[]): {
  nodes: Record<string, import('./snowflakeTreeLayout').TreeNodeLike>
  present: string[]
} {
  const nodes: Record<string, import('./snowflakeTreeLayout').TreeNodeLike> = {}
  const present: string[] = []
  const stack: string[] = [] // 各层最近一个块 ID
  const siblingCounters: Record<string, number> = {}

  for (const line of lines) {
    const depth = Math.max(0, line.depth)
    // 弹出比当前深的层，但保留比 depth 浅的层（可能用户一次 Tab 多级的跳级行）
    if (stack.length > depth + 1) stack.length = depth + 1
    // 从上一层往下找最近存在的祖先：跳级时挂到最近祖先而不是悬空成根
    let parentId: string | null = null
    for (let d = depth - 1; d >= 0; d--) {
      if (stack[d]) { parentId = stack[d]; break }
    }
    const key = parentId ?? '__root__'
    const order = siblingCounters[key] ?? 0
    siblingCounters[key] = order + 1
    nodes[line.id] = {
      parentId,
      siblingOrder: order,
      tree: { collapsed: false }
    }
    present.push(line.id)
    stack[depth] = line.id
  }
  return { nodes, present }
}

/**
 * 按给定的根块 ID 顺序重排行（幕布拖动排序的纯函数）。
 *
 * 每个根块连同其后所有更深层级构成一棵"子树"，作为整体搬移；
 * 不在 orderedRootIds 里的块保持原有相对位置（填回它们空出的槽位）。
 * 例：lines=[A,a1,B,b1,C]（a1 是 A 的子），ordered=[C,A] → [C,c?,A,a1,B,b1] 视槽位而定。
 */
export function reorderLinesByRootIds(
  lines: OutlineNoteLine[],
  orderedRootIds: string[]
): OutlineNoteLine[] {
  const rank = new Map<string, number>()
  orderedRootIds.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i) })
  if (rank.size === 0) return [...lines]

  // 先把 lines 切成"段"：每个参与子树是一段，连续的普通块合并成一段。
  type Seg = { key: string | null; lines: OutlineNoteLine[] }
  const segs: Seg[] = []
  let pending: OutlineNoteLine[] = []
  const flush = () => { if (pending.length) { segs.push({ key: null, lines: pending }); pending = [] } }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!rank.has(line.id)) { pending.push(line); continue }
    flush()
    const group = [line]
    let j = i + 1
    while (j < lines.length && lines[j].depth > line.depth) {
      group.push(lines[j])
      j++
    }
    segs.push({ key: line.id, lines: group })
    i = j - 1
  }
  flush()

  // 把参与子树按新顺序填回它们原来的段位置（段数不变，变长子树不会挤占别人）
  const subtreeByKey = new Map<string, OutlineNoteLine[]>()
  for (const s of segs) if (s.key) subtreeByKey.set(s.key, s.lines)
  const ordered = [...rank.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => subtreeByKey.get(id))
    .filter((g): g is OutlineNoteLine[] => !!g)
  let oi = 0
  const result: OutlineNoteLine[] = []
  for (const s of segs) {
    if (s.key) result.push(...(ordered[oi++] ?? s.lines))
    else result.push(...s.lines)
  }
  return result
}

/**
 * 把 lines 中 id=dragId 的块连同其子树，移动到 targetId 之前(before=true)或之后。
 * 用于幕布视图的拖动排序；返回新数组，不改原数组。
 */
export function moveLineSubtree(
  lines: OutlineNoteLine[],
  dragId: string,
  targetId: string,
  before: boolean
): OutlineNoteLine[] {
  const di = lines.findIndex((l) => l.id === dragId)
  if (di < 0) return [...lines]
  const depth = lines[di].depth
  let end = di + 1
  while (end < lines.length && lines[end].depth > depth) end++
  const block = lines.slice(di, end)
  const rest = [...lines.slice(0, di), ...lines.slice(end)]
  const ti = rest.findIndex((l) => l.id === targetId)
  if (ti < 0) return [...lines]
  const insert = before ? ti : ti + 1
  // 不能插进自己子树内部（已被移除，不会）；落到末尾时直接拼接
  return [...rest.slice(0, insert), ...block, ...rest.slice(insert)]
}

/**
 * 收集每行对应子树的根 ID（用于把"有 chapterLink 的块"提升为其子树根）。
 * 若一个块有 chapterLink 但它的父块也有，则只保留最外层（避免父子都参与重排）。
 */
export function topLevelConvertedIds(lines: OutlineNoteLine[]): string[] {
  const converted = lines.filter((l) => l.chapterLink)
  const ids = new Set(converted.map((l) => l.id))
  const result: string[] = []
  for (const line of converted) {
    // 找最近的、也在 converted 集合里的祖先
    let hasConvertedAncestor = false
    for (let i = lines.indexOf(line) - 1; i >= 0; i--) {
      if (lines[i].depth < line.depth && ids.has(lines[i].id)) {
        hasConvertedAncestor = true
        break
      }
    }
    if (!hasConvertedAncestor) result.push(line.id)
  }
  return result
}

/** 取 wiki 目标里的 basename：`folder/章节名|别名` → `章节名` */
export function wikiTargetBasename(target: string): string {
  const t = (target || '').split('|')[0].trim()
  const slash = t.lastIndexOf('/')
  return (slash >= 0 ? t.slice(slash + 1) : t).replace(/\.md$/i, '')
}

/**
 * 把「章名：概要」这类写法的块文字拆成「标题 + 概要」。
 *
 * 背景：批量转章节时块文字会整体当作章节标题。若用户按「雨夜：沈砚在渡口遇见旧人。」
 * 的习惯书写，文件名 / H1 就会带上一整段（含冒号句号），既难读又难维护。
 * 这里做温和拆分：只认「：」「:」「。」，且分隔符前标题不超过 30 字才拆；
 * 否则原样返回，避免误伤正常的长标题。
 */
/**
 * v1.16.0：判断某行是否有子块（扁平 depth 序列里，下一行更深即有子块）。
 * 幕布视图据此决定显示圆点还是折叠箭头。
 */
export function outlineLineHasChildren(lines: OutlineNoteLine[], id: string): boolean {
  const i = lines.findIndex((l) => l.id === id)
  return i >= 0 && i + 1 < lines.length && lines[i + 1].depth > lines[i].depth
}

/**
 * v1.16.0：计算幕布视图中可见的行 id（折叠子树整体隐藏）。
 *
 * 折叠屏障栈：遍历扁平 depth 序列，collapsedIds 里的行其子树被折叠。
 * - 遇到 depth <= 栈顶的行，说明已走出该折叠子树，弹栈（可能连弹多层）；
 * - 栈非空 → 当前行处于某个折叠子树内 → 隐藏；
 * - 否则可见，且若本行被折叠则把它的 depth 入栈。
 * 纯函数、无副作用，折叠状态由调用方以 Set 传入（纯 UI 状态，不写盘）。
 */
export function computeVisibleLineIds(
  lines: OutlineNoteLine[],
  collapsedIds: ReadonlySet<string>
): Set<string> {
  const visible = new Set<string>()
  const stack: number[] = []
  for (const line of lines) {
    while (stack.length > 0 && line.depth <= stack[stack.length - 1]) stack.pop()
    if (stack.length > 0) continue
    visible.add(line.id)
    if (collapsedIds.has(line.id)) stack.push(line.depth)
  }
  return visible
}

export function splitBlockTitle(text: string): { title: string; summary: string } {
  const raw = (text || '').trim()
  if (!raw) return { title: '', summary: '' }
  const MAX_TITLE_LEN = 30
  for (const sep of ['：', ':', '。']) {
    const idx = raw.indexOf(sep)
    if (idx <= 0) continue
    const head = raw.slice(0, idx).trim()
    const tail = raw.slice(idx + sep.length).trim()
    if (!head || head.length > MAX_TITLE_LEN || !tail) continue
    return { title: head, summary: tail }
  }
  return { title: raw, summary: '' }
}
