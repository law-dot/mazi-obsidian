import { ItemView, Notice, setIcon, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import { chatComplete, type ChatMessage, type AiChatSession } from '../aiClient'

export const VIEW_TYPE_AI_CHAT = 'mazi-ai-chat'

/** 发给模型的滑动上下文条数（不含 system 与当前问题） */
const CONTEXT_MESSAGES = 20

/**
 * AI 对话侧栏（1.1.0 接入验证 / 1.1.3 加历史 / 1.1.4 微信气泡 + 全量历史）
 *
 * 纯对话：输入 → 发请求 → 显示回答。不检索小说、不读库文件、不写库、不联网搜索。
 * 历史全量保存在插件 data.json（1.1.4 起不再裁剪），列表可翻全部记录；
 * 发请求时只取最近 CONTEXT_MESSAGES 条作滑动上下文，避免 token 无限增长。
 * 顶部会话下拉可切换/新建/删除历史对话。
 */
export class AiChatView extends ItemView {
  private plugin: MaziPlugin
  private listEl!: HTMLElement
  private inputEl!: HTMLTextAreaElement
  private sendBtn!: HTMLButtonElement
  private selectEl!: HTMLSelectElement
  private busy = false

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_AI_CHAT
  }
  getDisplayText(): string {
    return 'AI 助手'
  }
  getIcon(): string {
    return 'bot-message-square'
  }

  /** 会话列表与当前 id 都直接引用 plugin.data，改动后统一 persist() 落盘 */
  private get sessions(): AiChatSession[] {
    return this.plugin.data.aiChatSessions ?? (this.plugin.data.aiChatSessions = [])
  }
  private get activeId(): string {
    return this.plugin.data.aiChatActiveId ?? ''
  }
  private set activeId(v: string) {
    this.plugin.data.aiChatActiveId = v
  }
  private current(): AiChatSession | undefined {
    return this.sessions.find((s) => s.id === this.activeId)
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    root.style.cssText = 'display:flex;flex-direction:column;height:100%;padding:0;'

    // 会话工具条：历史下拉 + 新对话 + 删除
    const tools = root.createDiv()
    tools.style.cssText =
      'display:flex;gap:6px;align-items:center;padding:7px 10px;' +
      'border-bottom:1px solid var(--background-modifier-border);'

    this.selectEl = tools.createEl('select', {
      cls: 'mazi-ai-session-select',
      attr: { 'aria-label': '历史对话' }
    }) as HTMLSelectElement
    this.selectEl.style.cssText =
      'flex:1;min-width:0;max-width:100%;height:28px;padding:2px 6px;' +
      'font-size:12px;border:1px solid var(--background-modifier-border);' +
      'border-radius:6px;background:var(--background-primary);color:var(--text-normal);'
    this.selectEl.addEventListener('change', () => {
      this.activeId = this.selectEl.value
      this.persist()
      this.renderMessages()
    })

    const newBtn = tools.createEl('button', { text: '＋ 新对话', cls: 'mod-cta' })
    newBtn.style.cssText = 'flex:none;height:28px;padding:2px 9px;font-size:12px;cursor:pointer;'
    newBtn.title = '保留当前对话，另开一段空对话'
    newBtn.addEventListener('click', () => this.newSession())

    const delBtn = tools.createEl('button', { text: '🗑', cls: 'mod-warning' })
    delBtn.style.cssText = 'flex:none;height:28px;padding:2px 8px;font-size:12px;cursor:pointer;'
    delBtn.title = '删除当前这段对话'
    delBtn.addEventListener('click', () => this.deleteCurrent())

    // 顶部说明条
    const hint = root.createDiv()
    hint.style.cssText =
      'padding:7px 12px;font-size:11px;color:var(--text-muted);' +
      'border-bottom:1px solid var(--background-modifier-border);line-height:1.5;'
    hint.textContent =
      '接入验证阶段：纯对话，不检索小说、不改写笔记。历史全部保留，每条消息下方可复制文字。'

    // 消息列表
    this.listEl = root.createDiv({ cls: 'mazi-ai-list' })
    this.listEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

    // 输入区：底部留 52px 安全间距，输入框/发送按钮完整避开 Obsidian 全局状态栏
    const bar = root.createDiv()
    bar.style.cssText =
      'display:flex;gap:8px;align-items:flex-end;padding:10px 12px 52px;' +
      'border-top:1px solid var(--background-modifier-border);'

    this.inputEl = bar.createEl('textarea', { cls: 'mazi-ai-input' }) as HTMLTextAreaElement
    this.inputEl.placeholder = '输入问题…（Enter 发送，Shift+Enter 换行）'
    this.inputEl.rows = 2
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        void this.send()
      }
    })

    this.sendBtn = bar.createEl('button', { text: '发送', cls: 'mod-cta' })
    this.sendBtn.addEventListener('click', () => void this.send())

    this.ensureSession()
    this.refreshSessionList()
    this.renderMessages()
  }

  async onClose(): Promise<void> {
    this.contentEl.empty()
  }

  /** 确保至少有一段会话：无历史 / id 失效时新建空对话 */
  private ensureSession(): void {
    if (this.current()) return
    if (this.sessions.length > 0) {
      // 有历史但 id 为空/失效 → 取最近一段
      const sorted = [...this.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
      this.activeId = sorted[0].id
      return
    }
    const now = Date.now()
    const s: AiChatSession = {
      id: String(now),
      title: '新对话',
      createdAt: now,
      updatedAt: now,
      messages: []
    }
    this.sessions.push(s)
    this.activeId = s.id
    this.persist()
  }

  private newSession(): void {
    const now = Date.now()
    const s: AiChatSession = {
      id: String(now),
      title: '新对话',
      createdAt: now,
      updatedAt: now,
      messages: []
    }
    this.sessions.push(s)
    this.activeId = s.id
    this.persist()
    this.refreshSessionList()
    this.renderMessages()
    this.inputEl.focus()
    new Notice('已开启新对话，历史仍可从下拉框切换查看')
  }

  private deleteCurrent(): void {
    const cur = this.current()
    if (!cur) return
    if (!window.confirm(`删除这段对话「${cur.title}」？此操作不可撤销。`)) return
    this.sessions.remove(cur)
    if (!this.sessions.length) {
      const now = Date.now()
      const empty: AiChatSession = {
        id: String(now),
        title: '新对话',
        createdAt: now,
        updatedAt: now,
        messages: []
      }
      this.sessions.push(empty)
      this.activeId = empty.id
    } else {
      const sorted = [...this.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
      this.activeId = sorted[0].id
    }
    this.persist()
    this.refreshSessionList()
    this.renderMessages()
  }

  /** 会话下拉：按更新时间倒序，附时间标记 */
  private refreshSessionList(): void {
    this.selectEl.empty()
    const sorted = [...this.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
    for (const s of sorted) {
      const d = new Date(s.updatedAt)
      const stamp = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      const opt = this.selectEl.createEl('option', {
        value: s.id,
        text: `${s.title} · ${stamp}`
      })
      if (s.id === this.activeId) opt.selected = true
    }
  }

  /** 消息变化后统一落盘；避免把 system 临时消息写进历史 */
  private persist(): void {
    void this.plugin.savePluginData()
  }

  /** 微信式消息列表：右侧用户气泡 / 左侧 AI 气泡，每条下方一个复制按钮 */
  private renderMessages(): void {
    this.listEl.empty()
    const messages = this.current()?.messages ?? []
    if (messages.length === 0) {
      const empty = this.listEl.createDiv({ cls: 'mazi-ai-empty' })
      empty.textContent = '还没有消息。发一句「你好」试试是否跑通。'
      return
    }
    for (const m of messages) {
      const isUser = m.role === 'user'
      const row = this.listEl.createDiv({
        cls: `mazi-ai-msg ${isUser ? 'is-user' : 'is-ai'}`
      })
      const avatar = row.createDiv({ cls: 'mazi-ai-avatar' })
      avatar.textContent = isUser ? '我' : 'AI'
      const body = row.createDiv({ cls: 'mazi-ai-msg-body' })
      const bubble = body.createDiv({ cls: 'mazi-ai-bubble' })
      // 复制的是原始文本（含换行/ Markdown 源码），不是渲染后的 DOM
      bubble.textContent = m.content
      const copy = body.createEl('button', { cls: 'mazi-ai-copy' })
      setIcon(copy, 'copy')
      copy.title = '复制这条消息的文字'
      copy.setAttribute('aria-label', '复制这条消息的文字')
      copy.addEventListener('click', () => void this.copyText(m.content, copy))
    }
    this.listEl.scrollTop = this.listEl.scrollHeight
  }

  /** 复制消息文本；Electron 下优先 navigator.clipboard，失败回退 execCommand */
  private async copyText(text: string, btn: HTMLButtonElement): Promise<void> {
    const flash = (ok: boolean): void => {
      setIcon(btn, ok ? 'check' : 'copy')
      window.setTimeout(() => setIcon(btn, 'copy'), 1200)
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.cssText = 'position:fixed;left:-9999px;opacity:0;'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        ta.remove()
        if (!ok) throw new Error('execCommand 返回 false')
      }
      flash(true)
    } catch {
      setIcon(btn, 'copy')
      new Notice('复制失败，请手动选中文字复制')
    }
  }

  private async send(): Promise<void> {
    if (this.busy) return
    const s = this.plugin.data.settings
    if (!s.aiEnabled) {
      new Notice('请先在设置 → 码字助手 → AI 接入 里启用并填好配置')
      return
    }
    const text = this.inputEl.value.trim()
    if (!text) return
    const session = this.current()
    if (!session) return

    this.busy = true
    this.sendBtn.disabled = true
    this.inputEl.value = ''
    session.messages.push({ role: 'user', content: text })
    if (session.title === '新对话') {
      session.title = text.replace(/\s+/g, ' ').slice(0, 18) || '新对话'
    }
    session.updatedAt = Date.now()
    this.refreshSessionList()
    this.renderMessages()

    try {
      const key =
        this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
      // 滑动上下文：只带最近 N 条历史 + 当前问题；历史本身全量保留在 data.json
      const history = session.messages.slice(-(CONTEXT_MESSAGES + 1), -1)
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: '你是「码字助手」的 AI 助手。本项目当前只做接入验证，请简短、用中文回答。'
        },
        ...history,
        { role: 'user', content: text }
      ]
      const reply = await chatComplete(
        {
          apiBaseUrl: s.aiBaseUrl,
          model: s.aiModel,
          temperature: s.aiTemperature,
          maxOutputTokens: s.aiMaxOutputTokens
        },
        key,
        messages
      )
      session.messages.push({ role: 'assistant', content: reply })
      session.updatedAt = Date.now()
    } catch (err) {
      new Notice(`请求失败：${(err as Error).message}`, 8000)
      // 已 push 过这条 user，失败时撤回它并恢复输入框，避免重复显示
      if (session.messages[session.messages.length - 1]?.content === text) {
        session.messages.pop()
      }
      this.inputEl.value = text
    } finally {
      // v1.1.4：历史不再裁剪，全部保留；只在发送时限滑动上下文
      this.busy = false
      this.sendBtn.disabled = false
      this.persist()
      this.refreshSessionList()
      this.renderMessages()
      this.inputEl.focus()
    }
  }
}
