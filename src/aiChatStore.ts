import { App, TFile, TFolder } from 'obsidian'
import type { AiChatSession, ChatMessage } from './aiClient'
import { SerialQueue } from './utils/serialQueue'
import { aiChatFolder } from './utils/aiChatPath'
import { ensureFolder } from './utils/aiPaths'

/**
 * AI 对话历史存储（v1.2.0；v1.9.0 收进 `AI数据/AI对话/`；v1.23.0 跟随 systemRoot）
 *
 * 一会话一个 Markdown 文件，固定在 AI 数据目录内：
 * - 文件是**唯一真源**；data.json 只留当前会话指针 aiChatActiveId。
 * - 人可读：frontmatter 记标题/时间/模型，正文 `## 我` / `## AI` 分段。
 * - 机器可解析：每段标题后紧跟 `<!-- mazi-ai-msg:user|assistant -->` 锚点，
 *   避免正文里出现 `## 我` 这类文字时被误切成新消息。
 * - 可被 Obsidian 全文搜索 / 后续 AI 检索层直接索引（不加密、不放代码块）。
 *
 * 所有「读→改→写」事务走 SerialQueue，与项目其它 Store 一致，防并发覆盖。
 */

const FM_TYPE = 'ai-chat-session'
const ANCHOR_USER = '<!-- mazi-ai-msg:user -->'
const ANCHOR_AI = '<!-- mazi-ai-msg:assistant -->'
const NOTE_PREFIX = '对话-'

/** 极简 frontmatter 解析：只取本 Store 自己写的标量字段，不依赖 metadataCache 时序 */
function parseFrontmatter(text: string): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  if (!text.startsWith('---')) return result
  const end = text.indexOf('\n---', 4)
  if (end < 0) return result
  const lines = text.slice(4, end).split('\n')
  for (const line of lines) {
    const m = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/)
    if (!m) continue
    const key = m[1]
    let value: string | number = m[2].trim()
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      try {
        value = JSON.parse(value) as string
      } catch {
        value = value.slice(1, -1)
      }
    } else if (/^-?\d+$/.test(value)) {
      value = Number(value)
    }
    result[key] = value
  }
  return result
}

/** 把正文解析成消息；锚点才是分段依据，`## 我/AI` 只是给人看的标题 */
export function parseSessionText(text: string): AiChatSession | null {
  const fm = parseFrontmatter(text)
  if (fm['mazi-type'] !== FM_TYPE) return null
  const id = String(fm.id ?? '')
  if (!id) return null
  const bodyStart = text.indexOf('\n', text.indexOf('\n---', 4) + 4) + 1
  const lines = (bodyStart > 0 ? text.slice(bodyStart) : text).split('\n')

  const messages: ChatMessage[] = []
  let current: ChatMessage | null = null
  // 分隔符标题只在「紧邻锚点」时丢弃；正文里自己写的 `## 我` 必须原样保留
  let pendingTitle: string | null = null
  const flush = (): void => {
    if (!current) return
    current.content = current.content.replace(/\s+$/, '')
    if (current.content) messages.push(current)
    current = null
  }
  const isHeading = (line: string): boolean =>
    line.trim() === '## 我' || line.trim() === '## AI'
  for (const line of lines) {
    if (isHeading(line)) {
      pendingTitle = line
      continue
    }
    if (line.trim() === ANCHOR_USER || line.trim() === ANCHOR_AI) {
      flush()
      current = {
        role: line.includes('user') ? 'user' : 'assistant',
        content: ''
      }
      pendingTitle = null
      continue
    }
    if (pendingTitle !== null) {
      if (current) current.content += `${pendingTitle}\n`
      pendingTitle = null
    }
    if (!current) continue
    current.content += `${line}\n`
  }
  if (pendingTitle !== null && current) current.content += `${pendingTitle}\n`
  flush()

  return {
    id,
    title: String(fm.title ?? '新对话'),
    createdAt: Number(fm.createdAt) || Date.now(),
    updatedAt: Number(fm.updatedAt) || Date.now(),
    messages
  }
}

/** 生成完整 .md 文本；标题里可能含引号/冒号，用 JSON.stringify 安全转义 */
export function serializeSession(session: AiChatSession, model = ''): string {
  const modelLine = model ? `\nmodel: ${JSON.stringify(model)}` : ''
  const head =
    `---\n` +
    `mazi-type: ${FM_TYPE}\n` +
    `id: ${JSON.stringify(session.id)}\n` +
    `title: ${JSON.stringify(session.title)}\n` +
    `createdAt: ${session.createdAt}\n` +
    `updatedAt: ${session.updatedAt}` +
    `${modelLine}\n` +
    `---\n\n` +
    `# ${session.title}\n\n`
  const body = session.messages
    .map((m) => {
      const isUser = m.role === 'user'
      return (
        `## ${isUser ? '我' : 'AI'}\n` +
        `${isUser ? ANCHOR_USER : ANCHOR_AI}\n` +
        `${m.content}\n`
      )
    })
    .join('\n')
  return `${head}${body}`
}

/** 文件名用 id（时间戳）保证稳定：用户在 Obsidian 里改名也不会丢失关联 */
function fileName(id: string): string {
  const safe = id.replace(/[\\/:*?"<>|]/g, '-')
  return `${NOTE_PREFIX}${safe}.md`
}

export class AiChatStore {
  private readonly queue = new SerialQueue()

  /** systemRoot 取值器：由插件注入，保证始终跟随最新的系统数据目录配置 */
  constructor(private app: App, private systemRootProvider: () => string = () => '') {}

  private folderPath(): string {
    return aiChatFolder(this.systemRootProvider())
  }

  private async ensureFolder(): Promise<void> {
    // 路径有多级（<systemRoot>/AI数据/AI对话），必须逐级创建，不能一次 createFolder
    await ensureFolder(this.app, this.folderPath())
  }

  /** 列出全部会话（按 updatedAt 倒序）；只读，不进写队列 */
  async list(): Promise<AiChatSession[]> {
    const folder = this.app.vault.getAbstractFileByPath(this.folderPath())
    if (!(folder instanceof TFolder)) return []
    const out: AiChatSession[] = []
    for (const child of folder.children) {
      if (!(child instanceof TFile) || child.extension !== 'md') continue
      try {
        const s = parseSessionText(await this.app.vault.read(child))
        if (s) out.push(s)
      } catch {
        // 单个文件损坏不影响其它会话
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** 按 id 取文件（不依赖文件名，用户改名后仍可定位） */
  private async findFile(id: string): Promise<TFile | null> {
    const folder = this.app.vault.getAbstractFileByPath(this.folderPath())
    if (!(folder instanceof TFolder)) return null
    const direct = this.app.vault.getAbstractFileByPath(
      `${this.folderPath()}/${fileName(id)}`
    )
    if (direct instanceof TFile) return direct
    for (const child of folder.children) {
      if (!(child instanceof TFile) || child.extension !== 'md') continue
      try {
        const text = await this.app.vault.read(child)
        if (parseFrontmatter(text).id === id) return child
      } catch {
        // ignore
      }
    }
    return null
  }

  /** 新建空会话并落盘 */
  create(title = '新对话'): Promise<AiChatSession> {
    return this.queue.run(async () => {
      await this.ensureFolder()
      const now = Date.now()
      const session: AiChatSession = {
        id: String(now),
        title,
        createdAt: now,
        updatedAt: now,
        messages: []
      }
      await this.app.vault.create(
        `${this.folderPath()}/${fileName(session.id)}`,
        serializeSession(session)
      )
      return session
    })
  }

  /** 追加一条消息（读改写整块），model 记入 frontmatter 便于溯源 */
  appendMessage(id: string, message: ChatMessage, model = ''): Promise<void> {
    return this.appendMessages(id, [message], model)
  }

  /**
   * 一次事务追加多条消息：模型请求成功后把 user+assistant 一起落盘，
   * 避免请求失败时 md 里留下孤立的 user 消息（与内存状态不一致）。
   */
  appendMessages(
    id: string,
    messages: ChatMessage[],
    model = '',
    title?: string
  ): Promise<void> {
    return this.queue.run(async () => {
      const file = await this.findFile(id)
      if (!file) return
      const session = parseSessionText(await this.app.vault.read(file))
      if (!session) return
      session.messages.push(...messages)
      session.updatedAt = Date.now()
      if (title) session.title = title
      await this.app.vault.modify(file, serializeSession(session, model))
    })
  }

  /** 首条用户消息后更新会话标题（只改 frontmatter + H1，整块重写） */
  renameTitle(id: string, title: string): Promise<void> {
    return this.queue.run(async () => {
      const file = await this.findFile(id)
      if (!file) return
      const session = parseSessionText(await this.app.vault.read(file))
      if (!session) return
      session.title = title
      session.updatedAt = Date.now()
      await this.app.vault.modify(file, serializeSession(session))
    })
  }

  /** 删除会话：走 Obsidian 回收站，不做硬删除 */
  trash(id: string): Promise<boolean> {
    return this.queue.run(async () => {
      const file = await this.findFile(id)
      if (!file) return false
      await this.app.fileManager.trashFile(file)
      return true
    })
  }

  /**
   * 一次性迁移：data.json 里的旧会话（v1.1.3/1.1.4）逐段写成 .md。
   * 只复制不删除旧字段，是否清空由调用方在成功后决定；重复调用幂等（按 id 跳过）。
   */
  migrateFromJson(sessions: AiChatSession[]): Promise<number> {
    return this.queue.run(async () => {
      if (!sessions.length) return 0
      await this.ensureFolder()
      let created = 0
      for (const s of sessions) {
        if (!s?.id || !s.messages?.length) continue
        if (await this.findFile(s.id)) continue
        await this.app.vault.create(
          `${this.folderPath()}/${fileName(s.id)}`,
          serializeSession(s)
        )
        created++
      }
      return created
    })
  }
}
