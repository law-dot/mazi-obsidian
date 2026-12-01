import { ItemView, Notice, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import { chatComplete, type ChatMessage } from '../aiClient'

export const VIEW_TYPE_AI_CHAT = 'mazi-ai-chat'

/**
 * AI 对话侧栏（1.1.0 第一步：最小可验证闭环）
 *
 * 只做纯对话：输入 → 发请求 → 显示回答。
 * 不检索小说、不读任何库文件、不写库、不联网搜索。
 * 上下文只保留最近 10 条消息，避免 token 越滚越大。
 */
export class AiChatView extends ItemView {
  private plugin: MaziPlugin
  private messages: ChatMessage[] = []
  private listEl!: HTMLElement
  private inputEl!: HTMLTextAreaElement
  private sendBtn!: HTMLButtonElement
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

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    root.style.cssText = 'display:flex;flex-direction:column;height:100%;padding:0;'

    // 顶部说明条
    const hint = root.createDiv()
    hint.style.cssText =
      'padding:8px 12px;font-size:12px;color:var(--text-muted);' +
      'border-bottom:1px solid var(--background-modifier-border);line-height:1.5;'
    hint.textContent =
      '接入验证阶段：纯对话，不检索小说、不改写笔记。响应快慢取决于你填的模型端点。'

    // 消息列表
    this.listEl = root.createDiv()
    this.listEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'
    this.renderMessages()

    // 输入区
    const bar = root.createDiv()
    // 底部留出安全间距：Obsidian 全局状态栏（写作上下文条）浮在视图最底部，
    // 输入区贴底会被它压住，抬高 32px 保证输入框与发送按钮完整可见可点。
    bar.style.cssText =
      'display:flex;gap:8px;align-items:flex-end;padding:10px 12px 32px;' +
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
  }

  async onClose(): Promise<void> {
    this.contentEl.empty()
  }

  private renderMessages(): void {
    this.listEl.empty()
    if (this.messages.length === 0) {
      const empty = this.listEl.createDiv()
      empty.style.cssText =
        'color:var(--text-muted);font-size:13px;padding:16px 4px;line-height:1.6;'
      empty.textContent = '还没有消息。发一句「你好」试试是否跑通。'
      return
    }
    for (const m of this.messages) {
      const bubble = this.listEl.createDiv()
      const isUser = m.role === 'user'
      bubble.style.cssText =
        `margin:0 0 12px;padding:8px 12px;border-radius:8px;white-space:pre-wrap;` +
        `word-break:break-word;font-size:14px;line-height:1.6;` +
        (isUser
          ? 'background:var(--background-secondary);margin-left:32px;'
          : 'background:var(--background-primary-alt);margin-right:32px;')
      const label = bubble.createDiv()
      label.style.cssText =
        'font-size:11px;color:var(--text-muted);margin-bottom:4px;'
      label.textContent = isUser ? '我' : 'AI'
      bubble.createSpan({ text: m.content })
    }
    this.listEl.scrollTop = this.listEl.scrollHeight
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

    this.busy = true
    this.sendBtn.disabled = true
    this.inputEl.value = ''
    this.messages.push({ role: 'user', content: text })
    this.renderMessages()

    try {
      const key =
        this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
      const history = this.messages.slice(-11, -1) // 最近 10 条，含 system 由下面补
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
      this.messages.push({ role: 'assistant', content: reply })
    } catch (err) {
      new Notice(`请求失败：${(err as Error).message}`, 8000)
      // 第 119 行已 push 过这条 user，失败时撤回它并恢复输入框，避免重复显示
      if (this.messages[this.messages.length - 1]?.content === text) {
        this.messages.pop()
      }
      this.inputEl.value = text
    } finally {
      // 只保留最近 12 条，避免无限增长
      if (this.messages.length > 12) this.messages = this.messages.slice(-12)
      this.busy = false
      this.sendBtn.disabled = false
      this.renderMessages()
      this.inputEl.focus()
    }
  }
}
