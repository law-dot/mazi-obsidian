import { App, normalizePath, TFile } from 'obsidian'
import { t } from './i18n'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'
import {
  DEFAULT_CARD_TYPE,
  SnowflakeCardType,
  normalizeCardType
} from './utils/snowflakeCardTypes'

/**
 * 雪花 v2 数据层：所有卡片存进一个 md 文件，每张卡是一个带 `^c-xxxxxxxx`
 * 的块（块 ID 即卡片 ID），文件末尾的 mazi-snowflake-board 代码块存布局。
 *
 * 三种关系分开存：
 *   parentId    上下父子（决定嵌套）
 *   siblingOrder 左右同级顺序（决定排列）
 *   links[]     跨树关联（决定网状发散）
 *
 * 两套坐标分离：board.x/y/z 只给软木板用；树视图按关系实时算，不读 board 坐标。
 *
 * md 正文是唯一真源：用户直接在 Obsidian 里改卡片正文/删块 ID 都能被识别。
 * 布局块里存 title 仅用于「块 ID 被手删」时按标题回填，不参与正文重建。
 */

export const SNOWFLAKE_BOARD_BLOCK = 'mazi-snowflake-board'
export const BOARD_BLOCK_PATTERN = new RegExp(
  '```' + SNOWFLAKE_BOARD_BLOCK + '\\s*\\n([\\s\\S]*?)```'
)
/** 块尾 ID：前面必须有空白，形如 `正文 ^c-a1b2c3d4` */
const ID_TAIL = /\s+\^(c-[0-9a-z]+)\s*$/

export interface SnowflakeBoardNode {
  parentId: string | null
  siblingOrder: number
  links: string[]
  /** 首行标题（仅用于孤儿回填比对，不是正文真源） */
  title: string
  /** 卡片类型：决定视图颜色/图标/可用操作，缺省与非法值一律当作 note */
  type: SnowflakeCardType
  /** P6c：章节卡「展开为章节」后关联的正文章节路径；只在布局 JSON，不动 md 正文 */
  chapterPath: string | null
  board: { x: number; y: number; z: number; collapsed: boolean }
  tree: { collapsed: boolean }
}

export interface SnowflakeLayout {
  version: 2
  nodes: Record<string, SnowflakeBoardNode>
}

export interface SnowflakeCard {
  id: string
  title: string
  body: string
  text: string
}

/** 批量建卡规格：id 可预生成，用于同批次内的 parentId 引用 */
export interface SnowflakeCardSpec {
  id?: string
  title: string
  body?: string
  node?: Partial<SnowflakeBoardNode>
}

export interface Span {
  start: number
  end: number
}

export interface ParsedCard extends SnowflakeCard, Span {
  /** '^' 在原文中的绝对下标，用于孤儿回填 */
  idPos: number
}

export interface UntaggedBlock extends Span {
  title: string
}

export interface ParsedBoard {
  cards: ParsedCard[]
  untagged: UntaggedBlock[]
  layout: SnowflakeLayout | null
  layoutSpan: Span | null
}

export interface SnowflakeBoard {
  cards: SnowflakeCard[]
  nodes: Record<string, SnowflakeBoardNode>
  /** 布局里有记录、md 里找不到对应块的孤儿 ID */
  orphans: string[]
}

const titleOf = (line: string): string => line.trim().replace(/^#+\s*/, '').trim()

/** 扫描 md 正文：抽出带 ^c- 的卡片块、无 ID 的普通块（供回填）、布局块区间 */
export function parseBoardText(text: string): ParsedBoard {
  const cards: ParsedCard[] = []
  const untagged: UntaggedBlock[] = []
  let layout: SnowflakeLayout | null = null
  let layoutSpan: Span | null = null

  const lines = text.split('\n')
  let offset = 0
  let inFence = false
  let fenceLang = ''
  let fenceStart = 0
  let buf: Array<{ text: string; start: number }> = []

  for (const raw of lines) {
    const lineStart = offset
    offset += raw.length + 1
    const trimmed = raw.trim()

    if (trimmed.startsWith('```')) {
      buf = []
      if (!inFence) {
        inFence = true
        fenceLang = trimmed.slice(3).trim().split(/\s+/)[0] ?? ''
        fenceStart = lineStart
      } else {
        inFence = false
        if (fenceLang === SNOWFLAKE_BOARD_BLOCK) {
          layoutSpan = { start: fenceStart, end: lineStart + raw.length }
        }
        fenceLang = ''
      }
      continue
    }
    if (inFence) continue
    if (trimmed.length === 0) {
      // 普通段落结束：没有块 ID 就记为「无标签块」，供孤儿按标题回填
      if (buf.length) {
        const first = buf[0]
        const t = titleOf(first.text)
        // 标题行（# 开头）不参与孤儿回填，避免误把文档 H1 当卡片
        if (t && !/^#\s/.test(first.text)) {
          untagged.push({ title: t, start: first.start, end: buf[buf.length - 1].start + buf[buf.length - 1].text.length })
        }
      }
      buf = []
      continue
    }

    const m = raw.match(ID_TAIL)
    buf.push({ text: raw, start: lineStart })
    if (m && m.index != null) {
      const id = m[1]
      const first = buf[0]
      const last = buf[buf.length - 1]
      const prefix = last.text.slice(0, m.index).trimEnd()
      const parts = buf.slice(0, -1).map((x) => x.text)
      if (prefix) parts.push(prefix)
      const firstIdx = parts.findIndex((l) => l.trim().length > 0)
      const title = firstIdx >= 0 ? titleOf(parts[firstIdx]) : ''
      const body = firstIdx >= 0 ? parts.slice(firstIdx + 1).join('\n').trim() : ''
      cards.push({
        id,
        title,
        body,
        text: parts.join('\n').trim(),
        start: first.start,
        end: lineStart + raw.length,
        idPos: lineStart + raw.indexOf('^' + id, m.index)
      })
      buf = []
    }
  }
  // 文末无空行的无标签块
  if (buf.length) {
    const first = buf[0]
    const t = titleOf(first.text)
    if (t && !/^#\s/.test(first.text)) {
      untagged.push({ title: t, start: first.start, end: buf[buf.length - 1].start + buf[buf.length - 1].text.length })
    }
  }

  if (layoutSpan) {
    const raw = text.slice(layoutSpan.start, layoutSpan.end)
    const m = raw.match(BOARD_BLOCK_PATTERN)
    if (m) {
      try {
        const parsed = JSON.parse(m[1]) as SnowflakeLayout
        if (parsed && typeof parsed === 'object' && parsed.nodes && typeof parsed.nodes === 'object') {
          layout = { version: 2, nodes: parsed.nodes }
        }
      } catch {
        // 损坏交由 isMaziBlockCorrupt 提示；这里保留 layout=null 走空布局
      }
    }
  }

  return { cards, untagged, layout, layoutSpan }
}

export function genCardId(): string {
  return 'c-' + Math.random().toString(36).slice(2, 10)
}

export function defaultNode(
  title: string,
  siblingOrder: number,
  index = 0,
  type: SnowflakeCardType = DEFAULT_CARD_TYPE
): SnowflakeBoardNode {
  return {
    parentId: null,
    siblingOrder,
    links: [],
    title: title || t('ui.snowflake.newCard'),
    type: normalizeCardType(type),
    chapterPath: null,
    board: {
      x: 60 + (index % 4) * 260,
      y: 60 + Math.floor(index / 4) * 150,
      z: index,
      collapsed: false
    },
    tree: { collapsed: false }
  }
}

function normalizeNode(raw: Partial<SnowflakeBoardNode>): SnowflakeBoardNode {
  const d = defaultNode(raw.title ?? '', raw.siblingOrder ?? 0)
  return {
    parentId: raw.parentId ?? null,
    siblingOrder: raw.siblingOrder ?? 0,
    links: Array.isArray(raw.links) ? raw.links : [],
    title: raw.title ?? d.title,
    type: normalizeCardType(raw.type),
    chapterPath: typeof raw.chapterPath === 'string' ? raw.chapterPath : null,
    board: {
      x: raw.board?.x ?? d.board.x,
      y: raw.board?.y ?? d.board.y,
      z: raw.board?.z ?? d.board.z,
      collapsed: raw.board?.collapsed ?? false
    },
    tree: { collapsed: raw.tree?.collapsed ?? false }
  }
}

function buildCardBlock(card: Pick<SnowflakeCard, 'id' | 'title' | 'body'>): string {
  const lines = [card.title.trim() || t('ui.snowflake.newCard')]
  if (card.body.trim()) lines.push(card.body.trim())
  return lines.join('\n') + ' ^' + card.id
}

function buildLayoutText(layout: SnowflakeLayout): string {
  return (
    '```' + SNOWFLAKE_BOARD_BLOCK + '\n' + JSON.stringify(layout, null, 2) + '\n```'
  )
}

function applyEdits(
  text: string,
  edits: Array<Span & { text: string }>
): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let out = text
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return out
}

function normalizeSiblingOrders(nodes: Record<string, SnowflakeBoardNode>): void {
  const groups = new Map<string, string[]>()
  for (const [id, n] of Object.entries(nodes)) {
    const key = n.parentId ?? '__root__'
    ;(groups.get(key) ?? groups.set(key, []).get(key)!).push(id)
  }
  for (const ids of groups.values()) {
    ids
      .sort((a, b) => nodes[a].siblingOrder - nodes[b].siblingOrder)
      .forEach((id, i) => (nodes[id].siblingOrder = i))
  }
}

export class SnowflakeBoardStore {
  private readonly queue = new SerialQueue()

  constructor(
    private app: App,
    private getPath: () => string
  ) {}

  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  resolvePath(): string {
    let p = normalizePath((this.getPath() || '').trim() || '小说/雪花.md')
    if (!p.endsWith('.md')) p += '.md'
    return p
  }

  private async readUnsafe(): Promise<SnowflakeBoard> {
    const file = this.app.vault.getAbstractFileByPath(this.resolvePath())
    if (!(file instanceof TFile)) return { cards: [], nodes: {}, orphans: [] }
    const text = await this.app.vault.read(file)
    if (isMaziBlockCorrupt(text, BOARD_BLOCK_PATTERN)) warnMaziCorrupt('雪花卡片布局')
    const parsed = parseBoardText(text)
    const cards: SnowflakeCard[] = parsed.cards.map((c) => ({
      id: c.id,
      title: c.title,
      body: c.body,
      text: c.text
    }))
    const stored = parsed.layout?.nodes ?? {}
    const cardIds = new Set(cards.map((c) => c.id))
    const nodes: Record<string, SnowflakeBoardNode> = {}
    const orphans: string[] = []
    for (const [id, node] of Object.entries(stored)) {
      if (cardIds.has(id)) nodes[id] = normalizeNode(node)
      else orphans.push(id)
    }
    cards.forEach((c, i) => {
      if (!nodes[c.id]) nodes[c.id] = defaultNode(c.title, i, i)
    })
    normalizeSiblingOrders(nodes)
    this.currentNodeCache = nodes
    return { cards, nodes, orphans }
  }

  /** 只读加载，不写文件。孤儿信息放在 orphans 里，由 repairOrphans 显式修复。 */
  load(): Promise<SnowflakeBoard> {
    return this.transact(() => this.readUnsafe())
  }

  private async writeUnsafe(board: SnowflakeBoard): Promise<void> {
    const path = this.resolvePath()
    const existing = this.app.vault.getAbstractFileByPath(path)
    const original =
      existing instanceof TFile
        ? await this.app.vault.read(existing)
        : '# 雪花写作\n\n'
    if (isMaziBlockCorrupt(original, BOARD_BLOCK_PATTERN)) {
      warnMaziSaveBlocked('雪花卡片布局')
      return
    }
    const parsed = parseBoardText(original)
    const desiredIds = new Set(board.cards.map((c) => c.id))
    const edits: Array<Span & { text: string }> = []
    for (const c of parsed.cards) {
      if (!desiredIds.has(c.id)) {
        // 连同块后那个换行一起吃掉，避免反复删卡累积空行
        const end = original[c.end] === '\n' ? c.end + 1 : c.end
        edits.push({ start: c.start, end, text: '' })
        continue
      }
      const target = board.cards.find((x) => x.id === c.id)!
      const next = buildCardBlock(target)
      if (next !== original.slice(c.start, c.end)) {
        edits.push({ start: c.start, end: c.end, text: next })
      }
    }
    let text = applyEdits(original, edits)

    // 新增卡片插到布局块之前（或文末）
    const fresh = board.cards.filter((c) => !parsed.cards.some((p) => p.id === c.id))
    if (fresh.length) {
      const before = parseBoardText(text)
      const at = before.layoutSpan?.start ?? text.length
      const chunk = fresh.map(buildCardBlock).join('\n\n') + '\n\n'
      text = text.slice(0, at) + chunk + text.slice(at)
    }

    // 布局块整体替换 / 追加
    const layoutText = buildLayoutText({ version: 2, nodes: board.nodes })
    const p2 = parseBoardText(text)
    if (p2.layoutSpan) {
      text = text.slice(0, p2.layoutSpan.start) + layoutText + text.slice(p2.layoutSpan.end)
    } else {
      text = text.replace(/\s+$/, '') + '\n\n' + layoutText + '\n'
    }

    if (existing instanceof TFile) {
      if (text !== original) await this.app.vault.modify(existing, text)
    } else {
      await this.ensureDirectory(path.split('/').slice(0, -1).join('/'))
      await this.app.vault.create(path, text)
    }
  }

  /** 在单个串行事务里完成「读 → 改 → 写」，避免与外部编辑或并发操作互相覆盖 */
  private commit(
    mutate: (board: SnowflakeBoard) => void | Promise<void>
  ): Promise<SnowflakeBoard> {
    return this.transact(async () => {
      const board = await this.readUnsafe()
      await mutate(board)
      await this.writeUnsafe(board)
      return board
    })
  }

  /** 整板保存（视图拖拽后调用；卡片位置来自传入 board） */
  async saveBoard(board: SnowflakeBoard): Promise<void> {
    await this.commit((cur) => {
      cur.cards = board.cards
      cur.nodes = board.nodes
    })
  }

  async createCard(
    title: string,
    body = '',
    init?: Partial<SnowflakeBoardNode>
  ): Promise<string> {
    const id = genCardId()
    await this.commit((board) => {
      const rootOrder = Object.values(board.nodes).filter((n) => n.parentId === null).length
      const base = defaultNode(
        title,
        rootOrder,
        Math.max(0, board.cards.length - 1),
        normalizeCardType(init?.type)
      )
      board.cards.push({ id, title: title.trim() || t('ui.snowflake.newCard'), body, text: '' })
      board.nodes[id] = { ...base, ...(init ?? {}), type: base.type }
    })
    return id
  }

  /**
   * 批量追加卡片：单个事务一次写盘，不会覆盖已有卡片。
   * id 可预生成（用于骨架的批内父子引用），未生成时自动分配；坐标按全局序号错开。
   */
  async appendCards(specs: SnowflakeCardSpec[]): Promise<string[]> {
    const ids = specs.map((s) => s.id ?? genCardId())
    await this.commit((board) => {
      const baseIndex = board.cards.length
      specs.forEach((spec, i) => {
        const id = ids[i]
        const base = defaultNode(
          spec.title,
          spec.node?.siblingOrder ?? 0,
          baseIndex + i,
          spec.node?.type
        )
        board.cards.push({
          id,
          title: spec.title.trim() || t('ui.snowflake.newCard'),
          body: spec.body ?? '',
          text: ''
        })
        board.nodes[id] = { ...base, ...(spec.node ?? {}), type: base.type }
      })
      normalizeSiblingOrders(board.nodes)
    })
    return ids
  }

  async updateCardText(id: string, title: string, body: string): Promise<void> {
    await this.commit((board) => {
      const card = board.cards.find((c) => c.id === id)
      if (!card) return
      card.title = title.trim() || t('ui.snowflake.newCard')
      card.body = body
      if (board.nodes[id]) board.nodes[id].title = card.title
    })
  }

  /** 修改卡片类型；类型只存布局 JSON，不动 md 正文 */
  async setCardType(id: string, type: unknown): Promise<boolean> {
    let changed = false
    const next = normalizeCardType(type)
    await this.commit((board) => {
      const node = board.nodes[id]
      if (!node) return
      node.type = next
      changed = true
    })
    return changed
  }

  /**
   * P6c：设置章节卡关联的正文章节路径；传 null 清除。
   * 只写布局 JSON，不动 md 正文。返回是否实际改动。
   */
  async setCardChapter(id: string, chapterPath: string | null): Promise<boolean> {
    let changed = false
    await this.commit((board) => {
      const node = board.nodes[id]
      if (!node) return
      const next = chapterPath ? chapterPath.trim() : null
      if (node.chapterPath === next) return
      node.chapterPath = next
      changed = true
    })
    return changed
  }

  /** 读章节卡关联的章节路径（未关联返回 null） */
  getCardChapter(id: string): string | null {
    return this.currentNodeCache[id]?.chapterPath ?? null
  }

  /** 最近一次 load/commit 的节点缓存，供 getCardChapter 同步读取 */
  private currentNodeCache: Record<string, SnowflakeBoardNode> = {}

  async deleteCard(id: string): Promise<void> {
    await this.commit((board) => {
      if (!board.nodes[id]) return
      board.cards = board.cards.filter((c) => c.id !== id)
      delete board.nodes[id]
      for (const node of Object.values(board.nodes)) {
        if (node.parentId === id) node.parentId = null
        node.links = node.links.filter((l) => l !== id)
      }
      normalizeSiblingOrders(board.nodes)
    })
  }

  /** 会不会形成环：从 parentId 往上追，遇到 id 则为环 */
  wouldCycle(id: string, parentId: string | null, nodes: Record<string, SnowflakeBoardNode>): boolean {
    let cur = parentId
    const seen = new Set<string>()
    while (cur && !seen.has(cur)) {
      if (cur === id) return true
      seen.add(cur)
      cur = nodes[cur]?.parentId ?? null
    }
    return false
  }

  async setParent(id: string, parentId: string | null): Promise<boolean> {
    let changed = false
    await this.commit((board) => {
      if (!board.nodes[id] || (parentId && !board.nodes[parentId])) return
      if (this.wouldCycle(id, parentId, board.nodes)) return
      normalizeSiblingOrders(board.nodes)
      board.nodes[id].parentId = parentId
      const siblings = Object.values(board.nodes).filter(
        (n) => (n.parentId ?? null) === parentId
      )
      board.nodes[id].siblingOrder = siblings.length
      normalizeSiblingOrders(board.nodes)
      changed = true
    })
    return changed
  }

  /** 同级重排：把 id 放到同级中的 newOrder 位置 */
  async reorder(id: string, newOrder: number): Promise<void> {
    await this.commit((board) => {
      const node = board.nodes[id]
      if (!node) return
      const key = node.parentId ?? '__root__'
      const siblings = Object.entries(board.nodes)
        .filter(([, n]) => (n.parentId ?? '__root__') === key)
        .sort((a, b) => a[1].siblingOrder - b[1].siblingOrder)
        .map(([sid]) => sid)
      const from = siblings.indexOf(id)
      if (from < 0) return
      siblings.splice(from, 1)
      siblings.splice(Math.max(0, Math.min(newOrder, siblings.length)), 0, id)
      siblings.forEach((sid, i) => (board.nodes[sid].siblingOrder = i))
    })
  }

  /** 网状关联为双向：加/删都同时写两端 */
  async setLink(from: string, to: string, linked: boolean): Promise<void> {
    await this.commit((board) => {
      if (!board.nodes[from] || !board.nodes[to] || from === to) return
      if (linked) {
        if (!board.nodes[from].links.includes(to)) board.nodes[from].links.push(to)
        if (!board.nodes[to].links.includes(from)) board.nodes[to].links.push(from)
      } else {
        board.nodes[from].links = board.nodes[from].links.filter((x) => x !== to)
        board.nodes[to].links = board.nodes[to].links.filter((x) => x !== from)
      }
    })
  }

  /** 软木板坐标（树视图不调用） */
  async setBoardPos(id: string, x: number, y: number, z?: number): Promise<void> {
    await this.commit((board) => {
      const node = board.nodes[id]
      if (!node) return
      node.board.x = x
      node.board.y = y
      if (z !== undefined) node.board.z = z
    })
  }

  async bringToFront(id: string): Promise<void> {
    await this.commit((board) => {
      const node = board.nodes[id]
      if (!node) return
      const maxZ = Math.max(0, ...Object.values(board.nodes).map((n) => n.board.z))
      node.board.z = maxZ + 1
    })
  }

  async setCollapsed(id: string, collapsed: boolean, view: 'board' | 'tree'): Promise<void> {
    await this.commit((board) => {
      const node = board.nodes[id]
      if (!node) return
      if (view === 'board') node.board.collapsed = collapsed
      else node.tree.collapsed = collapsed
    })
  }

  /**
   * 孤儿回填：布局有记录但 md 里块 ID 没了时，按 title 找同名的无标签块补回
   * `^c-id`；找不到则删掉这条布局记录。返回修复数量。
   */
  async repairOrphans(): Promise<{ reattached: number; dropped: number }> {
    return this.transact(async () => {
      const path = this.resolvePath()
      const file = this.app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) return { reattached: 0, dropped: 0 }
      const text = await this.app.vault.read(file)
      const parsed = parseBoardText(text)
      const stored = parsed.layout?.nodes ?? {}
      const existing = new Set(parsed.cards.map((c) => c.id))
      const usedUntagged = new Set<number>()
      let reattached = 0
      let dropped = 0

      const edits: Array<Span & { text: string }> = []
      for (const [id, node] of Object.entries(stored)) {
        if (existing.has(id)) continue
        const idx = parsed.untagged.findIndex(
          (u, i) => !usedUntagged.has(i) && u.title === node.title
        )
        if (idx >= 0) {
          usedUntagged.add(idx)
          const u = parsed.untagged[idx]
          const slice = text.slice(u.start, u.end)
          const lastBreak = slice.lastIndexOf('\n')
          const head = lastBreak >= 0 ? slice.slice(0, lastBreak) : ''
          const tail = lastBreak >= 0 ? slice.slice(lastBreak + 1) : slice
          edits.push({ start: u.start, end: u.end, text: `${head}\n${tail.trimEnd()} ^${id}`.trimStart() })
          reattached++
        } else {
          delete stored[id]
          dropped++
        }
      }
      if (edits.length || dropped) {
        let next = applyEdits(text, edits)
        if (dropped) {
          const layoutText = buildLayoutText({ version: 2, nodes: stored })
          const p = parseBoardText(next)
          if (p.layoutSpan) next = next.slice(0, p.layoutSpan.start) + layoutText + next.slice(p.layoutSpan.end)
        }
        await this.app.vault.modify(file, next)
      }
      return { reattached, dropped }
    })
  }

  private async ensureDirectory(dirPath: string): Promise<void> {
    if (!dirPath) return
    let current = ''
    for (const seg of dirPath.split('/').filter(Boolean)) {
      current = current ? `${current}/${seg}` : seg
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current)
      }
    }
  }
}
