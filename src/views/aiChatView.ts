import { ItemView, Notice, setIcon, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import { chatComplete, type ChatMessage, type AiChatSession } from '../aiClient'

export const VIEW_TYPE_AI_CHAT = 'mazi-ai-chat'

/** 发给模型的滑动上下文条数（不含 system 与当前问题） */
const CONTEXT_MESSAGES = 20

/**
 * AI 对话侧栏（1.1.0 接入验证 / 1.1.3 加历史 / 1.1.4 微信气泡 /
 * 1.1.5 复制图标 / 1.2.0 历史存库内 md / 1.2.1 搜索栏 / 1.2.2 话题列表可点击切换）
 *
 * 纯对话：输入 → 发请求 → 显示回答。不检索小说、不改写小说笔记、不联网搜索。
 * 历史全量保存在库根「AI对话/」一会话一 md（**md 是唯一真源**），
 * data.json 只留当前会话指针 aiChatActiveId。
 * 发请求时只取最近 CONTEXT_MESSAGES 条作滑动上下文，避免 token 无限增长。
 *
 * 话题切换模型（1.2.2）：一段对话＝一个话题。搜索/列表里点一下话题即可切过去，
 * 切过去后顶部显示「正在继续：<标题>」，之后输入就接续到该话题对应的 md。
 */
export class AiChatView extends ItemView {
  private plugin: MaziPlugin
  private listEl!: HTMLElement
  private topicListEl!: HTMLElement
  private topicCountEl!: HTMLElement
  private inputEl!: HTMLTextAreaElement
  private sendBtn!: HTMLButtonElement
  private searchEl!: HTMLInputElement
  private searchCountEl!: HTMLElement
  private hintEl!: HTMLElement
  private busy = false
  /** md 会话列表的内存镜像；每次增删改后从 store 重载 */
  private sessions: AiChatSession[] = []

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

    // 历史搜索栏（v1.2.1）：按标题 + 消息正文过滤库内 md 对话记录
    const searchBar = root.createDiv({ cls: 'mazi-ai-search-bar' })
    const searchIcon = searchBar.createSpan({ cls: 'mazi-ai-search-icon' })
    setIcon(searchIcon, 'search')
    this.searchEl = searchBar.createEl('input', {
      cls: 'mazi-ai-search-input',
      attr: { type: 'search', 'aria-label': '搜索历史话题' }
    }) as HTMLInputElement
    this.searchEl.placeholder = '搜索历史话题（标题与对话内容）…'
    this.searchEl.addEventListener('input', () => this.renderTopicList())
    this.searchCountEl = searchBar.createSpan({ cls: 'mazi-ai-search-count' })

    // 话题列表（v1.2.2）：可点击切换；无搜索词＝全部（按更新时间倒序）
    const topicHead = root.createDiv({ cls: 'mazi-ai-topic-head' })
    topicHead.createSpan({ text: '历史话题' })
    this.topicCountEl = topicHead.createSpan({ cls: 'mazi-ai-topic-head-count' })
    this.topicListEl = root.createDiv({ cls: 'mazi-ai-topic-list' })

    // 会话工具条：新对话 + 删除
    const tools = root.createDiv({ cls: 'mazi-ai-tools' })
    const newBtn = tools.createEl('button', { text: '＋ 新话题', cls: 'mod-cta' })
    newBtn.addEventListener('click', () => void this.newSession())
    newBtn.title = '保留当前话题，另开一段空对话（库内新建 md）'

    const delBtn = tools.createEl('button', { text: '🗑', cls: 'mod-warning' })
    delBtn.addEventListener('click', () => void this.deleteCurrent())
    delBtn.title = '把当前话题的 md 移入回收站'

    // 当前话题指示条（v1.2.2）：明确「现在在哪个话题接着聊」
    this.hintEl = root.createDiv({ cls: 'mazi-ai-current-hint' })

    // 消息列表
    this.listEl = root.createDiv({ cls: 'mazi-ai-list' })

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

    // 打开视图前确保历史已从 data.json 迁移（幂等：标记为真直接返回）
    await this.plugin.migrateAiChatToMd()
    await this.reloadSessions()
  }

  async onClose(): Promise<void> {
    this.contentEl.empty()
  }

  /** 从 md 存储重载会话列表；无会话时建一个空 md */
  private async reloadSessions(): Promise<void> {
    this.sessions = await this.plugin.aiChatStore.list()
    if (!this.sessions.length) {
      const created = await this.plugin.aiChatStore.create()
      this.sessions = [created]
    }
    if (!this.current()) {
      const sorted = [...this.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
      this.activeId = sorted[0].id
      void this.plugin.savePluginData()
    }
    this.renderAll()
  }

  /** 一次性刷新列表 + 当前话题条 + 消息，避免多处状态不一致 */
  private renderAll(): void {
    this.renderTopicList()
    this.renderCurrentHint()
    this.renderMessages()
  }

  /**
   * 话题列表（v1.2.2）：可点击切换。
   * 有关键词时按「标题 + 消息正文」过滤并显示命中片段；无关键词列出全部。
   */
  private renderTopicList(): void {
    this.topicListEl.empty()
    const q = (this.searchEl?.value ?? '').trim().toLocaleLowerCase()
    const matched = q
      ? this.sessions.filter((s) => {
          if (s.title.toLocaleLowerCase().includes(q)) return true
          return s.messages.some((m) => m.content.toLocaleLowerCase().includes(q))
        })
      : [...this.sessions]
    const sorted = matched.sort((a, b) => b.updatedAt - a.updatedAt)

    if (this.searchCountEl) {
      this.searchCountEl.textContent = q ? `${sorted.length} / ${this.sessions.length}` : ''
    }
    if (this.topicCountEl) {
      this.topicCountEl.textContent = `${this.sessions.length}`
    }
    if (!sorted.length) {
      this.topicListEl.createDiv({
        cls: 'mazi-ai-topic-empty',
        text: '没有匹配的话题'
      })
      return
    }

    for (const s of sorted) {
      const active = s.id === this.activeId
      const item = this.topicListEl.createDiv({
        cls: `mazi-ai-topic${active ? ' is-active' : ''}`
      })
      item.setAttribute('role', 'button')
      item.setAttribute('tabindex', '0')
      item.setAttribute('aria-label', `切换到话题：${s.title}`)
      const line = item.createDiv({ cls: 'mazi-ai-topic-line' })
      line.createSpan({ cls: 'mazi-ai-topic-title', text: s.title || '新话题' })
      const d = new Date(s.updatedAt)
      const stamp = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      line.createSpan({ cls: 'mazi-ai-topic-time', text: stamp })

      const meta = item.createDiv({ cls: 'mazi-ai-topic-meta' })
      meta.createSpan({ text: `${s.messages.length} 条消息` })
      // 命中正文而非标题时，截取命中片段让用户看清为什么匹配
      if (q && !s.title.toLocaleLowerCase().includes(q)) {
        const hit = s.messages.find((m) => m.content.toLocaleLowerCase().includes(q))
        if (hit) {
          const pos = hit.content.toLocaleLowerCase().indexOf(q)
          const start = Math.max(0, pos - 12)
          const snippet = `${start > 0 ? '…' : ''}${hit.content.slice(start, pos + q.length + 20).replace(/\s+/g, ' ')}${pos + q.length + 20 < hit.content.length ? '…' : ''}`
          meta.createSpan({ cls: 'mazi-ai-topic-hit', text: ` · 命中：${snippet}` })
        }
      }
      // 点击或回车＝切换话题并接着聊
      item.addEventListener('click', () => this.switchTo(s.id))
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          this.switchTo(s.id)
        }
      })
    }
  }

  /** 切换话题：改指针 + 重渲染 + 聚焦输入，让「回到旧话题接着聊」一步到位 */
  private switchTo(id: string): void {
    if (!id || !this.sessions.some((s) => s.id === id)) return
    this.activeId = id
    void this.plugin.savePluginData()
    this.renderAll()
    this.inputEl.focus()
  }

  /** 顶部当前话题指示：明确告诉用户接下来输入会接续到哪个话题 */
  private renderCurrentHint(): void {
    const cur = this.current()
    this.hintEl.empty()
    if (!cur) {
      this.hintEl.textContent = '当前没有话题，点「＋ 新话题」开始。'
      return
    }
    this.hintEl.createSpan({ cls: 'mazi-ai-current-label', text: '正在继续：' })
    this.hintEl.createSpan({ cls: 'mazi-ai-current-title', text: cur.title || '新话题' })
    this.hintEl.createSpan({
      cls: 'mazi-ai-current-note',
      text: ' · 直接输入即可接着这个话题聊'
    })
  }

  private async newSession(): Promise<void> {
    const created = await this.plugin.aiChatStore.create()
    this.sessions.unshift(created)
    this.activeId = created.id
    void this.plugin.savePluginData()
    this.renderAll()
    this.inputEl.focus()
    new Notice('已开启新话题，旧话题仍在「AI对话/」文件夹里')
  }

  private async deleteCurrent(): Promise<void> {
    const cur = this.current()
    if (!cur) return
    if (!window.confirm(`删除话题「${cur.title}」？对应的 md 将移入回收站。`)) return
    const ok = await this.plugin.aiChatStore.trash(cur.id)
    if (!ok) {
      new Notice('没有找到对应的对话文件，可能已被手动删除')
    }
    await this.reloadSessions()
  }

  /**
   * 微信式消息列表：右侧用户气泡 / 左侧 AI 气泡，每条下方一个复制图标
   */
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
    // 乐观显示：先加进内存，请求失败再撤回；md 只在成功后一次写入
    session.messages.push({ role: 'user', content: text })
    const newTitle =
      session.title === '新对话' || session.title === '新话题'
        ? text.replace(/\s+/g, ' ').slice(0, 18) || '新话题'
        : undefined
    if (newTitle) session.title = newTitle
    session.updatedAt = Date.now()
    this.renderTopicList()
    this.renderCurrentHint()
    this.renderMessages()

    try {
      const key =
        this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
      // 滑动上下文：只带最近 N 条历史 + 当前问题；历史本身全量保留在 md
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
      const assistantMsg: ChatMessage = { role: 'assistant', content: reply }
      session.messages.push(assistantMsg)
      session.updatedAt = Date.now()
      // 一次事务把 user + assistant 写进 md，避免失败时留下半截对话
      await this.plugin.aiChatStore.appendMessages(
        session.id,
        [
          { role: 'user', content: text },
          assistantMsg
        ],
        s.aiModel,
        newTitle
      )
    } catch (err) {
      new Notice(`请求失败：${(err as Error).message}`, 8000)
      // 撤回乐观显示的用户消息（md 未写入，无需回滚文件）
      if (session.messages[session.messages.length - 1]?.role === 'user') {
        session.messages.pop()
      } else if (session.messages.length >= 2) {
        session.messages.splice(-2, 2)
      }
      if (newTitle) session.title = '新话题'
      this.inputEl.value = text
    } finally {
      this.busy = false
      this.sendBtn.disabled = false
      this.renderTopicList()
      this.renderCurrentHint()
      this.renderMessages()
      this.inputEl.focus()
    }
  }
}
