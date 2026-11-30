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
const ID_RE = /[ \t]+\^(o-[0-9a-z]+)[ \t]*$/
const LINK_RE = /[ \t]*→[ \t]*\[\[([^\]]+)\]\][ \t]*$/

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

    // 先剥行尾块 ID，再剥章节标记——两者都在行尾，顺序不能反
    let id = ''
    const idm = ID_RE.exec(rest)
    if (idm) {
      id = idm[1]
      rest = rest.slice(0, idm.index).trimEnd()
    }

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

/** 取 wiki 目标里的 basename：`folder/章节名|别名` → `章节名` */
export function wikiTargetBasename(target: string): string {
  const t = (target || '').split('|')[0].trim()
  const slash = t.lastIndexOf('/')
  return (slash >= 0 ? t.slice(slash + 1) : t).replace(/\.md$/i, '')
}
