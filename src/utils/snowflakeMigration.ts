import { App, TFile } from 'obsidian'
import { SnowflakeStore } from '../snowflakeStore'
import {
  SnowflakeBoardStore,
  SnowflakeBoard,
  SnowflakeBoardNode,
  defaultNode
} from '../snowflakeBoardStore'

/**
 * 雪花 v1 → v2 迁移：v1 是「每节点一个 md 手稿 + mazi-snowflake 块记树 + .canvas 记坐标」，
 * v2 是「一个 md，每卡一个 ^c- 块 + 一个 mazi-snowflake-board 布局块」。
 *
 * 原则：**只复制，不删除**。v1 的手稿 md、旧结构块、.canvas 全部原样保留，
 * 迁移后旧视图仍可读旧块，用户确认无误后再手动清理，杜绝丢稿。
 */

export interface SnowflakeMigrationResult {
  /** 实际写入的卡片数 */
  cards: number
  /** 读不到正文、用文件名兜底的卡片数 */
  fallbackTitle: number
  skipped: boolean
}

/** 判断是否有必要迁移：旧块里有节点、且新 md 里还没有任何卡片 */
export async function hasSnowflakeToMigrate(
  app: App,
  structurePath: string,
  boardStore: SnowflakeBoardStore
): Promise<boolean> {
  const existing = await boardStore.load()
  if (existing.cards.length > 0) return false
  const file = app.vault.getAbstractFileByPath(structurePath)
  if (!(file instanceof TFile)) return false
  const text = await app.vault.read(file)
  return /```mazi-snowflake\s*\n/.test(text)
}

/** 从手稿正文抽出标题与正文：优先第一个 H1，其次首个非空行，最后文件名 */
function extractCardText(raw: string, fallback: string): { title: string; body: string } {
  const clean = raw.replace(/^---[\s\S]*?---\s*/, '').trim()
  const lines = clean.split('\n')
  const h1 = lines.find((l) => /^#\s+\S/.test(l))
  if (h1) {
    const title = h1.replace(/^#\s+/, '').trim()
    const body = lines.filter((l) => l !== h1).join('\n').replace(/^\s*\n/, '').trim()
    return { title, body }
  }
  const first = lines.find((l) => l.trim().length > 0)
  if (first) {
    return { title: first.trim().slice(0, 60), body: lines.filter((l) => l !== first).join('\n').trim() }
  }
  return { title: fallback, body: '' }
}

export async function migrateSnowflakeBoard(
  app: App,
  oldStore: SnowflakeStore,
  boardStore: SnowflakeBoardStore
): Promise<SnowflakeMigrationResult> {
  const nodes = await oldStore.load()
  if (nodes.length === 0) return { cards: 0, fallbackTitle: 0, skipped: true }

  // 旧 id → 新卡 id；先建映射再统一写父子，保证引用完整
  const idMap = new Map<string, string>()
  for (const n of nodes) idMap.set(n.id, newCardId())

  let fallbackTitle = 0
  const cards: SnowflakeBoard['cards'] = []
  const layoutNodes: Record<string, SnowflakeBoardNode> = {}

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    const newId = idMap.get(n.id)!
    const file = app.vault.getAbstractFileByPath(n.filePath)
    const fallback = n.filePath.split('/').pop()?.replace(/\.md$/, '') || `卡片 ${i + 1}`
    let title = fallback
    let body = ''
    if (file instanceof TFile) {
      const raw = await app.vault.read(file)
      const parsed = extractCardText(raw, fallback)
      title = parsed.title
      body = parsed.body
      if (!parsed.body && parsed.title === fallback) fallbackTitle++
    } else {
      fallbackTitle++
    }
    cards.push({ id: newId, title, body, text: '' })
    // 坐标：v1 的 x/y 本就是画布坐标，直接当白板初始位置；z 用原序号
    layoutNodes[newId] = {
      ...defaultNode(title, 0, i),
      parentId: n.parentId ? idMap.get(n.parentId) ?? null : null,
      board: {
        x: Number.isFinite(n.x) ? n.x : 60 + (i % 4) * 260,
        y: Number.isFinite(n.y) ? n.y : 60 + Math.floor(i / 4) * 150,
        z: i,
        collapsed: false
      }
    }
  }

  // 同级顺序：按每个父节点下的原始顺序编号
  const counts = new Map<string, number>()
  for (const n of nodes) {
    const newId = idMap.get(n.id)!
    const key = n.parentId ? idMap.get(n.parentId) ?? '__root__' : '__root__'
    const idx = counts.get(key) ?? 0
    layoutNodes[newId].siblingOrder = idx
    counts.set(key, idx + 1)
  }

  await boardStore.saveBoard({ cards, nodes: layoutNodes, orphans: [] })
  return { cards: cards.length, fallbackTitle, skipped: false }
}

function newCardId(): string {
  // 与 board store 的 genCardId 同规则，独立实现避免循环依赖
  return 'c-' + Math.random().toString(36).slice(2, 10)
}
