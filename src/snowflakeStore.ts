import { App, normalizePath, TFile } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

export interface SnowflakeNode {
  id: string
  filePath: string
  x: number
  y: number
  parentId: string | null
}

const BLOCK_NAME = 'mazi-snowflake'
const BLOCK_PATTERN = new RegExp('```' + BLOCK_NAME + '\\s*\\n([\\s\\S]*?)```')

export class SnowflakeStore {
  /** Obsidian Canvas 文件，和雪花.md 配成一对 */
  canvasFile: string
  /** 雪花结构存放在这个 md 的代码块里 */
  structureFile: string

  constructor(app: App, getStructurePath: () => string, getCanvasPath: () => string) {
    this.app = app
    this.structureFile = getStructurePath().trim() || '小说/雪花.md'
    this.canvasFile = getCanvasPath().trim() || '小说/雪花.canvas'
    if (!this.structureFile.endsWith('.md')) this.structureFile += '.md'
    if (!this.canvasFile.endsWith('.canvas')) this.canvasFile += '.canvas'
  }

  private app: App
  private readonly queue = new SerialQueue()

  /** 串行执行「写」任务，避免并发保存结构块与 canvas 互相交错 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  async load(): Promise<SnowflakeNode[]> {
    const file = this.app.vault.getAbstractFileByPath(this.resolveStructurePath())
    if (!(file instanceof TFile)) {
      // 也可能用户直接改了 canvas 文件，尝试从 canvas 反推
      return this.loadFromCanvas()
    }
    const text = await this.app.vault.read(file)
    const match = text.match(BLOCK_PATTERN)
    if (!match) return this.loadFromCanvas()
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed as SnowflakeNode[]
    } catch (err) {
      warnMaziCorrupt('雪花结构', err)
      return []
    }
  }

  /** 从 .canvas 文件反推节点（用于迁移/兜底） */
  async loadFromCanvas(): Promise<SnowflakeNode[]> {
    const canvas = this.app.vault.getAbstractFileByPath(this.resolveCanvasPath())
    if (!(canvas instanceof TFile)) return []
    try {
      const text = await this.app.vault.read(canvas)
      const data = JSON.parse(text) as {
        nodes?: Array<{
          id: string
          type: string
          file?: string
          x: number
          y: number
          width: number
          height: number
        }>
        edges?: Array<{ id: string; fromNode: string; toNode: string }>
      }
      const fileNodes = (data.nodes ?? []).filter((n) => n.type === 'file' && n.file)
      const nodes: SnowflakeNode[] = fileNodes.map((n) => ({
        id: n.id,
        filePath: n.file!,
        x: n.x,
        y: n.y,
        parentId: null
      }))
      for (const edge of data.edges ?? []) {
        const from = nodes.find((n) => n.id === edge.fromNode)
        const to = nodes.find((n) => n.id === edge.toNode)
        if (from && to && !to.parentId) to.parentId = from.id
      }
      return nodes
    } catch {
      return []
    }
  }

  /** 外部（视图）直接 save 也排队，避免多个保存任务交错 */
  save(nodes: SnowflakeNode[]): Promise<void> {
    return this.transact(() => this.persist(nodes))
  }

  private async persist(nodes: SnowflakeNode[]): Promise<void> {
    // 1. 存雪花结构
    await this.saveStructureBlock(nodes)
    // 2. 同步 .canvas 文件
    await this.saveCanvasFile(nodes)
  }

  private async saveStructureBlock(nodes: SnowflakeNode[]): Promise<void> {
    const path = this.resolveStructurePath()
    const block =
      '```' + BLOCK_NAME + '\n' + JSON.stringify(nodes, null, 2) + '\n```'
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFile) {
      const text = await this.app.vault.read(existing)
      if (isMaziBlockCorrupt(text, BLOCK_PATTERN)) {
        warnMaziSaveBlocked('雪花结构')
        return
      }
      const next = BLOCK_PATTERN.test(text)
        ? text.replace(BLOCK_PATTERN, () => block)
        : `${text.replace(/\s+$/, '')}\n\n${block}\n`
      await this.app.vault.modify(existing, next)
    } else {
      const parentDir = path.split('/').slice(0, -1).join('/')
      if (parentDir) await this.ensureDirectory(parentDir)
      await this.app.vault.create(path, `# 雪花写作\n\n${block}\n`)
    }
  }

  private async saveCanvasFile(nodes: SnowflakeNode[]): Promise<void> {
    const path = this.resolveCanvasPath()
    const canvasNodes = nodes.map((n) => ({
      id: n.id,
      type: 'file',
      file: n.filePath,
      x: n.x,
      y: n.y,
      width: 240,
      height: 180
    }))
    const canvasEdges = nodes
      .filter((n) => n.parentId)
      .map((n) => ({
        id: `edge-${n.parentId}-${n.id}`,
        fromNode: n.parentId!,
        fromSide: 'right',
        toNode: n.id,
        toSide: 'left'
      }))
    const json = JSON.stringify(
      { nodes: canvasNodes, edges: canvasEdges },
      null,
      2
    )
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFile) {
      const currentText = await this.app.vault.read(existing)
      if (currentText !== json) {
        await this.app.vault.modify(existing, json)
      }
    } else {
      const parentDir = path.split('/').slice(0, -1).join('/')
      if (parentDir) await this.ensureDirectory(parentDir)
      await this.app.vault.create(path, json)
    }
  }

  /** 创建雪花卡片对应的 Markdown 手稿文件 */
  async createManuscript(
    folder: string,
    baseName: string,
    bodyText = ''
  ): Promise<TFile> {
    let name = sanitizeFileName(baseName)
    const folderTrimmed = folder.trim().replace(/\/+$/, '')
    await this.ensureDirectory(folderTrimmed)
    let path = normalizePath(folderTrimmed ? `${folderTrimmed}/${name}.md` : `${name}.md`)
    let index = 2
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = normalizePath(folderTrimmed ? `${folderTrimmed}/${name} ${index}.md` : `${name} ${index}.md`)
      index += 1
    }
    const content = bodyText || `# ${name}\n\n`
    return this.app.vault.create(path, content)
  }

  private async ensureDirectory(dirPath: string): Promise<void> {
    if (!dirPath) return
    const segments = dirPath.split('/').filter(Boolean)
    let current = ''
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current)
      }
    }
  }

  resolveCanvasPath(): string {
    return normalizePath(this.canvasFile)
  }

  resolveStructurePath(): string {
    return normalizePath(this.structureFile)
  }
}

export function genId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function sanitizeFileName(name: string): string {
  return name
    .trim()
    .replace(/[\\/:*?"<>|#^[\]]/g, '_')
    .replace(/\s+/g, ' ') || '未命名'
}
