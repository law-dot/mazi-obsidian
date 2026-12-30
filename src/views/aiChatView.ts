import {
  App, FuzzySuggestModal, ItemView, Notice, setIcon, TFile, WorkspaceLeaf
} from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import {
  chatCompleteStream, AiRequestAbortedError,
  type ChatMessage, type AiChatSession
} from '../aiClient'
import { isAiChatPath } from '../utils/aiChatPath'
import { listFilesUnder } from '../utils/vaultScope'
import {
  buildAlwaysRules, buildOutputRules, wrapDataBlock,
  buildSkillsText, buildGlobalIndex, buildScopeRules,
  buildDocumentContext, buildRetrievalContext,
  buildSessionRecallContext, buildVaultHistoryContext, isRecallRequest,
  scopeLabels, type AiScope
} from '../aiSkills'
import { aiText, AI_CHAT_LANGUAGE_RULE_EN, AI_CHAT_LANGUAGE_RULE_ZH } from '../i18n/aiPrompts'
import {
  searchWeb, buildSearchContext, buildSourcesList, hasCitedSource,
  providerLabel, type SearchHit
} from '../searchClient'
import {
  readMemory, buildMemorySection, summarizeSession,
  generateMemorySuggestion, applyMemorySuggestions,
  generateMemoryCompression, applyMemoryCompression,
  memoryFallbackFromReply,
  type MemorySuggestion
} from '../aiMemoryStore'

export const VIEW_TYPE_AI_CHAT = 'mazi-ai-chat'

/** 「换文档」用的文件选择器：列出库内非系统、非 AI 对话的 md */
class AiDocPickerModal extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private readonly files: TFile[],
    private readonly onPick: (file: TFile) => void
  ) {
    super(app)
  }
  getItems(): TFile[] { return this.files }
  getItemText(file: TFile): string { return file.path }
  onChooseItem(file: TFile): void { this.onPick(file) }
}

/** 发给模型的滑动上下文条数（不含 system 与当前问题） */
const CONTEXT_MESSAGES = 20

/**
 * AI 对话侧栏（1.1.0 接入验证 / 1.1.3 加历史 / 1.1.4 微信气泡 /
 * 1.1.5 复制图标 / 1.2.0 历史存库内 md / 1.2.1 搜索栏 / 1.2.2 话题列表 /
 * 1.2.3 可折叠话题选择器）
 *
 * 纯对话：输入 → 发请求 → 显示回答。不改写小说笔记；
 * v1.4.0 起按范围读库（当前文档 / 全库），v1.5.0 起互联网档可启用联网搜索、发送后可手动中断。
 * 历史全量保存在「AI数据/AI对话/」一会话一 md（**md 是唯一真源**），
 * data.json 只留当前会话指针 aiChatActiveId。
 * 发请求时只取最近 CONTEXT_MESSAGES 条作滑动上下文，避免 token 无限增长。
 *
 * 话题切换模型：一段对话＝一个话题。顶部一行「正在继续：<标题>」既是当前话题指示，
 * 也是开关；点开后是搜索框 + 可滚动话题列表，点某话题即切过去并自动收起。
 * 话题再多也不占常驻空间（列表限高、内部滚动）。
 */
export class AiChatView extends ItemView {
  private plugin: MaziPlugin
  private listEl!: HTMLElement
  private topicToggleEl!: HTMLElement
  private topicToggleTitleEl!: HTMLElement
  private topicToggleCountEl!: HTMLElement
  private topicToggleChevronEl!: HTMLElement
  private topicPanelEl!: HTMLElement
  private topicListEl!: HTMLElement
  private inputEl!: HTMLTextAreaElement
  private sendBtn!: HTMLButtonElement
  /** v1.5.0：发送后的中断按钮，思考期间可用 */
  private interruptBtn!: HTMLButtonElement
  /** v1.5.0：本轮请求的中断控制器；发送时新建，结束/中断后清空 */
  private abortController: AbortController | null = null
  private searchEl!: HTMLInputElement
  private searchCountEl!: HTMLElement
  private busy = false
  private topicPanelOpen = false
  /** md 会话列表的内存镜像；每次增删改后从 store 重载 */
  private sessions: AiChatSession[] = []
  /** 全局索引，打开视图时构建一次并缓存（库结构不常变）；常驻规则每轮独立取 */
  private indexBase = ''
  /** 范围切换器与「当前文档」行 */
  private scopeBarEl!: HTMLElement
  private scopeDocRowEl!: HTMLElement
  /** AI 思考中的提示节点（发送后显示，回复到达后移除） */
  private thinkingEl: HTMLElement | null = null
  /** v1.8.0：流式正文气泡（首个 token 到达后由思考气泡转正，逐字追加文本） */
  private streamingBubbleEl: HTMLElement | null = null
  /** v1.5.1：本轮联网回答未附可核验来源时，指向那条消息，供气泡加「未核验」标注（不写进 md） */
  private noSourceMsg: ChatMessage | null = null
  /** v1.6.1：最近一轮 AI 回复的记忆提案状态
   *  null = 还没跑 / 已被忽略清空
   *  { status: 'empty', text } = 跑过了但没新内容
   *  { status: 'ok', items } = 有提案
   */
  private memorySuggestions: MemorySuggestion[] | null = null
  private memorySuggestionStatus: 'empty' | 'ok' | 'fail' | null = null
  private memorySuggestionNote = ''
  /** 最近一次渲染的话题 id；切换话题时清空上一话题的提案/压缩候选 */
  private renderedSessionId = ''
  /** 记忆压缩候选（四分区正文），确认后才替换 AI数据/AI记忆.md */
  private memoryCompression: string | null = null

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_AI_CHAT
  }
  getDisplayText(): string {
    return t('h.ai.title')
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
    root.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-min-height': '0', '--mazi-overflow': 'hidden', '--mazi-padding': '0' })
    root.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-min-height', 'mazi-v-overflow', 'mazi-v-padding')

    // 资料范围切换器（v1.4.0 / v1.5.0）：当前文档 / 全库 / 互联网（三档均可切换）
    this.scopeBarEl = root.createDiv({ cls: 'mazi-ai-scope-bar' })
    this.scopeBarEl.createSpan({ cls: 'mazi-ai-scope-label', text: t('v.ai.scopeLabel') })
    for (const key of ['document', 'vault', 'web'] as AiScope[]) {
      const btn = this.scopeBarEl.createEl('button', {
        cls: 'mazi-ai-scope-btn', text: scopeLabels()[key]
      })
      btn.dataset.scope = key
      btn.addEventListener('click', () => this.setScope(key))
      if (key === 'web') btn.title = t('v.ai.webTooltip')
    }
    // 「当前文档」档显示锁定项 + 换文档按钮（仅该档可见）
    this.scopeDocRowEl = root.createDiv({ cls: 'mazi-ai-scope-doc' })

    // 当前话题开关栏（v1.2.3）：一行两用——既指示当前话题，也点开/收起选择器
    this.topicToggleEl = root.createDiv({ cls: 'mazi-ai-topic-toggle' })
    this.topicToggleEl.setAttribute('role', 'button')
    this.topicToggleEl.setAttribute('tabindex', '0')
    this.topicToggleEl.setAttribute('aria-label', t('v.ai.switchTopic'))
    this.topicToggleEl.createSpan({ cls: 'mazi-ai-toggle-label', text: t('v.ai.continuing') })
    this.topicToggleTitleEl = this.topicToggleEl.createSpan({
      cls: 'mazi-ai-toggle-title', text: t('v.ai.newTopic')
    })
    this.topicToggleCountEl = this.topicToggleEl.createSpan({
      cls: 'mazi-ai-toggle-count'
    })
    this.topicToggleChevronEl = this.topicToggleEl.createSpan({
      cls: 'mazi-ai-toggle-chevron'
    })
    setIcon(this.topicToggleChevronEl, 'chevron-down')
    this.topicToggleEl.addEventListener('click', () => this.toggleTopicPanel())
    this.topicToggleEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        this.toggleTopicPanel()
      }
    })

    // 可折叠面板：搜索栏 + 话题列表（默认收起）
    this.topicPanelEl = root.createDiv({ cls: 'mazi-ai-topic-panel' })
    this.topicPanelEl.setCssProps({ '--mazi-display': 'none' })
    this.topicPanelEl.addClass('mazi-v-display')

    const searchBar = this.topicPanelEl.createDiv({ cls: 'mazi-ai-search-bar' })
    const searchIcon = searchBar.createSpan({ cls: 'mazi-ai-search-icon' })
    setIcon(searchIcon, 'search')
    this.searchEl = searchBar.createEl('input', {
      cls: 'mazi-ai-search-input',
      attr: { type: 'search', 'aria-label': t('v.ai.searchTopics') }
    }) as HTMLInputElement
    this.searchEl.placeholder = t('v.ai.searchTopicsPh')
    this.searchEl.addEventListener('input', () => this.renderTopicList())
    this.searchCountEl = searchBar.createSpan({ cls: 'mazi-ai-search-count' })

    this.topicListEl = this.topicPanelEl.createDiv({ cls: 'mazi-ai-topic-list' })

    // 会话工具条：新对话 + 删除
    const tools = root.createDiv({ cls: 'mazi-ai-tools' })
    const newBtn = tools.createEl('button', { text: t('v.ai.plusNewTopic'), cls: 'mod-cta' })
    newBtn.addEventListener('click', () => void this.newSession())
    newBtn.title = t('v.ai.newTopicDesc')

    const delBtn = tools.createEl('button', { cls: 'mazi-ai-del' })
    const delIcon = delBtn.createSpan({ cls: 'mazi-ai-del-icon' })
    setIcon(delIcon, 'trash-2')
    delBtn.addEventListener('click', () => void this.deleteCurrent())
    delBtn.title = t('v.ai.trashTopicDesc')
    delBtn.setAttribute('aria-label', t('v.ai.deleteTopic'))

    // 消息列表
    this.listEl = root.createDiv({ cls: 'mazi-ai-list' })

    // 输入区：固定高度常驻底部；底部留白按状态栏实际高度计算，避免输入框/按钮被遮挡
    const bar = root.createDiv({ cls: 'mazi-ai-compose' })
    const statusBarEl = document.querySelector('.status-bar') as HTMLElement | null
    const statusBarH = statusBarEl ? statusBarEl.offsetHeight : 0
    bar.style.cssText =
      `display:flex;gap:8px;align-items:flex-end;padding:10px 12px ${12 + statusBarH}px;`

    this.inputEl = bar.createEl('textarea', { cls: 'mazi-ai-input' }) as HTMLTextAreaElement
    this.inputEl.placeholder = t('v.ai.inputPh')
    this.inputEl.rows = 2
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        void this.send()
      }
    })

    this.sendBtn = bar.createEl('button', { text: t('v.ai.send'), cls: 'mod-cta' })
    this.sendBtn.addEventListener('click', () => void this.send())

    // v1.5.0 中断按键：仅在 AI 思考期间可用，点了就丢弃本轮回复、恢复输入
    this.interruptBtn = bar.createEl('button', {
      text: t('v.ai.abort'), cls: 'mazi-ai-interrupt'
    })
    this.interruptBtn.title = t('v.ai.abortDesc')
    this.interruptBtn.setAttribute('aria-label', t('v.ai.abortTitle'))
    this.interruptBtn.disabled = true
    this.interruptBtn.addEventListener('click', () => this.interrupt())

    // 打开视图前确保历史已从 data.json 迁移（幂等：标记为真直接返回）
    await this.plugin.migrateAiChatToMd()
    await this.reloadSessions()
    this.refreshFromActive()
    this.renderScope()
    // 面板开着时用户切到别的笔记 → 自动跟随模式下实时刷新「当前文档」显示
    this.registerEvent(
      this.app.workspace.on('file-open', () => {
        if (this.plugin.data.aiScopeDocManual) return
        if (this.activeScope !== 'document') return
        this.refreshFromActive()
        this.renderScope()
      })
    )
    // 构建全局索引（只读库结构，失败也不影响对话）
    await this.rebuildIndex()
  }

  /** 构建全局索引缓存（只索引，常驻规则每轮独立取，保证任何档都带铁律） */
  private async rebuildIndex(): Promise<void> {
    this.indexBase = await buildGlobalIndex(this.plugin)
  }

  private get activeScope(): AiScope {
    return this.plugin.data.aiScope ?? 'vault'
  }

  /**
   * v1.4.1 解析「当前文档」路径：
   * 手动指定 > 最近打开过的笔记 > 当前活动文件。
   * 进入 AI 面板时 getActiveFile() 往往是面板本身，故以 lastOpenedNotePath 为主。
   */
  private resolveDocPath(): string {
    const d = this.plugin.data
    if (d.aiScopeDocManual && d.aiScopeDocPath) {
      const f = this.app.vault.getAbstractFileByPath(d.aiScopeDocPath)
      if (f instanceof TFile) return f.path
    }
    const candidates = [
      this.plugin.lastOpenedNotePath,
      this.app.workspace.getActiveFile()?.path ?? ''
    ]
    for (const p of candidates) {
      if (!p) continue
      if (this.plugin.isInternalPath(p) || isAiChatPath(p)) continue
      const f = this.app.vault.getAbstractFileByPath(p)
      if (f instanceof TFile && f.extension === 'md') return f.path
    }
    return ''
  }

  /** 记录一次「用户打开过某篇笔记」，让自动跟随更贴近当前编辑对象 */
  private refreshFromActive(): void {
    if (this.plugin.data.aiScopeDocManual) return
    const active = this.app.workspace.getActiveFile()
    if (active && !this.plugin.isInternalPath(active.path) && active.extension === 'md') {
      this.plugin.lastOpenedNotePath = active.path
    }
  }

  /** 切换资料范围：当前文档 / 全库 / 互联网（三档都可切） */
  private setScope(scope: AiScope): void {
    this.plugin.data.aiScope = scope
    void this.plugin.savePluginData()
    if (scope === 'document') this.refreshFromActive()
    this.renderScope()
    if (scope === 'web' && this.plugin.data.settings.aiWebEnabled !== true) {
      new Notice(
        t('v.ai.webOffHint'),
        6000
      )
    } else {
      new Notice(t('v.ai.scopeSwitched', { scope: scopeLabels()[scope] }))
    }
  }

  /** 刷新范围栏高亮 + 状态行（当前文档档显示锁定文档；互联网档显示联网开关状态） */
  private renderScope(): void {
    for (const btn of Array.from(this.scopeBarEl.querySelectorAll('button'))) {
      btn.classList.toggle('is-active', btn.dataset.scope === this.activeScope)
    }
    this.scopeDocRowEl.empty()
    const scope = this.activeScope

    if (scope === 'web') {
      this.scopeDocRowEl.toggle(true)
      const s = this.plugin.data.settings
      const on = s.aiWebEnabled === true
      this.scopeDocRowEl.createSpan({
        cls: 'mazi-ai-scope-doc-name',
        text: on
          ? t('v.ai.webOn', { provider: providerLabel(s.aiWebProvider) })
          : t('v.ai.webNotEnabled')
      })
      this.scopeDocRowEl.title = on
        ? t('v.ai.webTierDesc')
        : t('v.ai.webTierOffDesc')
      return
    }

    const isDoc = scope === 'document'
    this.scopeDocRowEl.toggle(isDoc)
    if (!isDoc) return
    const path = this.resolveDocPath()
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null
    const name = file instanceof TFile ? file.basename : t('v.ai.noDoc')
    const manual = this.plugin.data.aiScopeDocManual === true
    this.scopeDocRowEl.createSpan({
      cls: 'mazi-ai-scope-doc-name',
      text: `${manual ? t('v.ai.assigned') : t('v.ai.currentDoc')}：${name}${manual ? '' : t('v.ai.autoFollow')}`
    })
    this.scopeDocRowEl.title = manual
      ? t('v.ai.manualDesc')
      : t('v.ai.autoDesc')
    const change = this.scopeDocRowEl.createEl('button', {
      cls: 'mazi-ai-scope-change', text: t('v.ai.changeDoc')
    })
    change.addEventListener('click', () => this.pickDoc())
    if (manual) {
      const auto = this.scopeDocRowEl.createEl('button', {
        cls: 'mazi-ai-scope-change', text: t('v.ai.restoreAuto')
      })
      auto.addEventListener('click', () => {
        this.plugin.data.aiScopeDocManual = false
        this.plugin.data.aiScopeDocPath = ''
        void this.plugin.savePluginData()
        this.refreshFromActive()
        this.renderScope()
        new Notice(t('v.ai.restoredAuto'))
      })
    }
  }

  /** 弹出文件选择器，手动指定「当前文档」 */
  private pickDoc(): void {
    const files = listFilesUnder(
      this.app,
      this.plugin.data.settings.projectRoot || '',
      { markdownOnly: true }
    ).filter(
      (f) => !this.plugin.isInternalPath(f.path) && !isAiChatPath(f.path)
    )
    const modal = new AiDocPickerModal(this.app, files, (file) => {
      this.plugin.data.aiScopeDocPath = file.path
      this.plugin.data.aiScopeDocManual = true
      void this.plugin.savePluginData()
      this.renderScope()
      new Notice(t('v.ai.pinnedDoc', { name: file.basename }))
    })
    modal.setPlaceholder(t('v.ai.searchDocPh'))
    modal.open()
  }

  async onClose(): Promise<void> {
    this.contentEl.empty()
  }

  /** 展开/收起话题选择器 */
  private toggleTopicPanel(): void {
    this.topicPanelOpen = !this.topicPanelOpen
    this.topicPanelEl.style.display = this.topicPanelOpen ? '' : 'none'
    setIcon(this.topicToggleChevronEl, this.topicPanelOpen ? 'chevron-up' : 'chevron-down')
    if (this.topicPanelOpen) {
      this.renderTopicList()
      // 搜索框保留上次关键词，聚焦便于直接输入
      this.searchEl.focus()
    }
  }

  /** 收起话题选择器（切换/新建后调用） */
  private collapseTopicPanel(): void {
    if (!this.topicPanelOpen) return
    this.topicPanelOpen = false
    this.topicPanelEl.setCssProps({ '--mazi-display': 'none' })
    this.topicPanelEl.addClass('mazi-v-display')
    setIcon(this.topicToggleChevronEl, 'chevron-down')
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

  /** 一次性刷新开关栏 + 列表 + 消息，避免多处状态不一致 */
  private renderAll(): void {
    this.renderTopicToggle()
    this.renderTopicList()
    this.renderMessages()
  }

  /** 刷新开关栏：当前话题标题 + 话题总数 */
  private renderTopicToggle(): void {
    const cur = this.current()
    this.topicToggleTitleEl.textContent = cur?.title || t('v.ai.newTopic')
    this.topicToggleCountEl.textContent = t('v.ai.topicCount', { n: this.sessions.length })
  }

  /**
   * 话题列表：可点击切换。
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
    if (!sorted.length) {
      this.topicListEl.createDiv({
        cls: 'mazi-ai-topic-empty',
        text: t('v.ai.noTopicMatch')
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
      item.setAttribute('aria-label', t('v.ai.switchToTopic', { title: s.title }))
      const line = item.createDiv({ cls: 'mazi-ai-topic-line' })
      line.createSpan({ cls: 'mazi-ai-topic-title', text: s.title || t('v.ai.newTopic') })
      const d = new Date(s.updatedAt)
      const stamp = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      line.createSpan({ cls: 'mazi-ai-topic-time', text: stamp })

      const meta = item.createDiv({ cls: 'mazi-ai-topic-meta' })
      meta.createSpan({ text: t('v.ai.msgCount', { n: s.messages.length }) })
      // 命中正文而非标题时，截取命中片段让用户看清为什么匹配
      if (q && !s.title.toLocaleLowerCase().includes(q)) {
        const hit = s.messages.find((m) => m.content.toLocaleLowerCase().includes(q))
        if (hit) {
          const pos = hit.content.toLocaleLowerCase().indexOf(q)
          const start = Math.max(0, pos - 12)
          const snippet = `${start > 0 ? '…' : ''}${hit.content.slice(start, pos + q.length + 20).replace(/\s+/g, ' ')}${pos + q.length + 20 < hit.content.length ? '…' : ''}`
          meta.createSpan({ cls: 'mazi-ai-topic-hit', text: t('v.ai.matchSnippet', { snippet }) })
        }
      }
      // 点击或回车＝切换话题并接着聊（随后自动收起面板）
      item.addEventListener('click', () => this.switchTo(s.id))
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          this.switchTo(s.id)
        }
      })
    }
  }

  /** 切换话题：改指针 + 重渲染 + 收起面板 + 聚焦输入，一步到位接着聊 */
  private switchTo(id: string): void {
    if (!id || !this.sessions.some((s) => s.id === id)) return
    this.activeId = id
    void this.plugin.savePluginData()
    this.collapseTopicPanel()
    this.renderAll()
    this.inputEl.focus()
  }

  private async newSession(): Promise<void> {
    const created = await this.plugin.aiChatStore.create()
    this.sessions.unshift(created)
    this.activeId = created.id
    void this.plugin.savePluginData()
    this.collapseTopicPanel()
    this.renderAll()
    this.inputEl.focus()
    new Notice(t('v.ai.topicCreated'))
  }

  private async deleteCurrent(): Promise<void> {
    const cur = this.current()
    if (!cur) return
    if (!window.confirm(t('v.ai.confirmDeleteTopic', { title: cur.title }))) return
    const ok = await this.plugin.aiChatStore.trash(cur.id)
    if (!ok) {
      new Notice(t('v.ai.topicFileMissing'))
    }
    await this.reloadSessions()
  }

  /**
   * 微信式消息列表：右侧用户气泡 / 左侧 AI 气泡，每条下方一个复制图标
   */
  private renderMessages(): void {
    this.listEl.empty()
    this.thinkingEl = null
    this.streamingBubbleEl = null
    const current = this.current()
    const messages = current?.messages ?? []
    const activeId = current?.id ?? ''
    // 提案/压缩候选只对「当前渲染的这一轮」有意义，切到任何别的话题都要清掉
    if (activeId !== this.renderedSessionId) {
      this.renderedSessionId = activeId
      this.memorySuggestions = null
      this.memorySuggestionStatus = null
      this.memorySuggestionNote = ''
      this.memoryCompression = null
    }
    if (messages.length === 0) {
      const empty = this.listEl.createDiv({ cls: 'mazi-ai-empty' })
      empty.textContent = t('v.ai.noMessages')
      return
    }
    const lastMsg = messages[messages.length - 1]
    for (const m of messages) {
      const isUser = m.role === 'user'
      const row = this.listEl.createDiv({
        cls: `mazi-ai-msg ${isUser ? 'is-user' : 'is-ai'}`
      })
      const avatar = row.createDiv({ cls: 'mazi-ai-avatar' })
      avatar.textContent = isUser ? t('v.ai.me') : 'AI'
      const body = row.createDiv({ cls: 'mazi-ai-msg-body' })
      const bubble = body.createDiv({ cls: 'mazi-ai-bubble' })
      // 复制的是原始文本（含换行/ Markdown 源码），不是渲染后的 DOM
      bubble.textContent = m.content
      const copy = body.createEl('button', { cls: 'mazi-ai-copy' })
      setIcon(copy, 'copy')
      copy.title = t('v.ai.copyMsg')
      copy.setAttribute('aria-label', t('v.ai.copyMsg'))
      copy.addEventListener('click', () => void this.copyText(m.content, copy))
      // v1.5.1：联网档本轮回答没附可核验来源 → 加一个「未核验」小标注，提醒作者别当成查证过的事实
      if (!isUser && m === this.noSourceMsg) {
        const warn = body.createSpan({ cls: 'mazi-ai-no-source' })
        setIcon(warn, 'alert-triangle')
        warn.createSpan({
          text: t('v.ai.noSources')
        })
      }
      // 最后一条 AI 回复后挂记忆提案 / 压缩候选
      if (!isUser && m === lastMsg &&
          (this.memorySuggestionStatus !== null || this.memoryCompression)) {
        this.renderMemorySuggestion(body)
      }
    }
    this.scrollToBottom()
  }

  /** 在最后一条 AI 气泡尾部渲染记忆提案 / 压缩候选 */
  private renderMemorySuggestion(body: HTMLElement): void {
    const box = body.createDiv({ cls: 'mazi-ai-mem-suggest' })
    if (this.memorySuggestionStatus !== null) {
      if (this.memorySuggestionStatus === 'ok' && this.memorySuggestions?.length) {
        box.createSpan({ cls: 'mazi-ai-mem-suggest-title', text: t('v.ai.memoryProposal') })
        const listEl = box.createEl('ul', { cls: 'mazi-ai-mem-suggest-list' })
        for (const s of this.memorySuggestions) {
          const li = listEl.createEl('li')
          li.createSpan({ cls: 'mazi-ai-mem-suggest-tag', text: `[${s.section}]` })
          li.createSpan({ text: ` ${s.item}` })
        }
        const btnRow = box.createDiv({ cls: 'mazi-ai-mem-suggest-btns' })
        const confirmBtn = btnRow.createEl('button', { cls: 'mazi-ai-mem-confirm', text: t('v.ai.confirmWrite') })
        const skipBtn = btnRow.createEl('button', { cls: 'mazi-ai-mem-skip', text: t('v.ai.ignore') })
        confirmBtn.addEventListener('click', () => void this.confirmMemorySuggestions())
        skipBtn.addEventListener('click', () => void this.dismissMemorySuggestions())
      } else if (this.memorySuggestionStatus === 'fail') {
        box.createSpan({
          cls: 'mazi-ai-mem-suggest-title',
          text: t('v.ai.proposalFailed')
        })
        if (this.memorySuggestionNote) {
          box.createSpan({ text: `：${this.memorySuggestionNote}` })
        }
      } else {
        box.createSpan({
          cls: 'mazi-ai-mem-suggest-title',
          text: t('v.ai.noMemoryNew')
        })
      }
    }
    // 边写边压缩：候选只展示前 600 字，确认后才整体替换四个分区
    if (this.memoryCompression) {
      const cmp = box.createDiv({ cls: 'mazi-ai-mem-compress' })
      cmp.createSpan({
        cls: 'mazi-ai-mem-suggest-title',
        text: t('v.ai.compressProposal')
      })
      const preview = cmp.createEl('pre', { cls: 'mazi-ai-mem-compress-preview' })
      preview.textContent = this.memoryCompression.slice(0, 600) +
        (this.memoryCompression.length > 600 ? t('v.ai.compressEllipsis') : '')
      const row = cmp.createDiv({ cls: 'mazi-ai-mem-suggest-btns' })
      const confirm = row.createEl('button', { cls: 'mazi-ai-mem-confirm', text: t('v.ai.confirmCompress') })
      const skip = row.createEl('button', { cls: 'mazi-ai-mem-skip', text: t('v.ai.skipCompress') })
      confirm.addEventListener('click', () => void this.confirmMemoryCompression())
      skip.addEventListener('click', () => void this.dismissMemoryCompression())
    }
  }

  /** 用户确认压缩候选：写入四个分区，frontmatter/说明段保持不变 */
  private async confirmMemoryCompression(): Promise<void> {
    const candidate = this.memoryCompression
    if (!candidate) return
    try {
      const ok = await applyMemoryCompression(this.plugin, candidate)
      new Notice(ok ? t('v.ai.compressed') : t('v.ai.compressInvalid'))
    } catch (err) {
      new Notice(t('v.ai.compressWriteFailed', { msg: (err as Error).message }), 6000)
      return
    }
    this.dismissMemoryCompression()
  }

  private dismissMemoryCompression(): void {
    this.memoryCompression = null
    this.renderMessages()
  }

  /** v1.6.1：用户点「确认写入」→ 调安全 merge，然后清空提案并重新 render */
  private async confirmMemorySuggestions(): Promise<void> {
    const suggestions = this.memorySuggestions
    if (!suggestions) return
    try {
      const { added, skipped } = await applyMemorySuggestions(this.plugin, suggestions)
      if (added > 0) {
        new Notice(
          t('v.ai.memoryWritten', { added, skippedPart: skipped > 0 ? t('v.ai.memorySkippedPart', { n: skipped }) : '' })
        )
      } else if (skipped > 0) {
        new Notice(t('v.ai.memoryAllExist', { n: skipped }))
      }
    } catch (err) {
      new Notice(t('v.ai.memoryWriteFailed', { msg: (err as Error).message }), 6000)
      return
    }
    this.dismissMemorySuggestions()
  }

  /** v1.6.1：用户点「忽略」或切换会话 → 清空 pending 提案并重新 render */
  private dismissMemorySuggestions(): Promise<void> {
    this.memorySuggestions = null
    this.memorySuggestionStatus = null
    this.memorySuggestionNote = ''
    this.renderMessages()
    return Promise.resolve()
  }

  /**
   * 是否为用户「明确要求写进记忆」的指令。
   * 命中后提案阶段切到 explicit 模式：不再让模型判断「值不值得」，而是直接提炼要点。
   */
  private isExplicitMemoryRequest(text: string): boolean {
    return /(?:记住|写进记忆|写入记忆|记录进记忆|记录到记忆|记进记忆|记入记忆|存进记忆|存到记忆|存入记忆|加到记忆|收进记忆|记下来|记一笔|存一下|记到\s*AI\s*记忆|保存一下|记一下|记录一下|存一下笔记)/.test(text)
  }

  /**
   * 显式指令兜底的提炼来源：优先用「这个」所指的上一轮 AI 长回复，
   * 再拼上本轮回复，避免只拿到「好的，已记录」这类空壳回复。
   */
  private explicitFallbackSource(before: ChatMessage[], currentReply: string): string {
    const prevAi = [...before].reverse().find((m) => m.role === 'assistant')?.content || ''
    // 取更长的那段作为主体；两段都保留时拼接，便于提炼多点
    if (prevAi.trim().length >= 60 && currentReply.trim().length >= 60) {
      return `${prevAi}\n\n${currentReply}`
    }
    return prevAi.trim().length >= currentReply.trim().length ? prevAi : currentReply
  }

  /** v1.6.1：关键词 fallback —— 用户明确说要记住时，即使模型没返回也让用户手动触发 */
  private keywordHintForMemory(text: string): MemorySuggestion | null {
    const match = text.match(/(?:记住|写进记忆|写入记忆|记录进记忆|记录到记忆|记进记忆|记入记忆|存进记忆|存到记忆|存入记忆|加到记忆|收进记忆|记下来|记一笔|存一下|记到\s*AI\s*记忆|保存一下|记一下|记录一下|remember(?:\s+that)?|keep\s+in\s+mind|save\s+to\s+memory|add\s+to\s+memory|note\s+that)([^，。！？,.!?；;\n]{2,40})/i)
    if (!match) return null
    const hint = match[1].trim()
    if (!hint) return null
    return { section: '作者偏好', item: t('m.ai.memoryHint', { hint }) }
  }

  /**
   * 滚动到底：载入/恢复视图时布局还没完成，scrollHeight 会偏小，
   * 所以立即滚一次，再延后两帧和 60ms 各补一次，确保输入栏露出。
   */
  private scrollToBottom(): void {
    if (!this.listEl) return
    const apply = () => {
      this.listEl.scrollTop = this.listEl.scrollHeight
    }
    apply()
    window.requestAnimationFrame(() => {
      apply()
      window.requestAnimationFrame(apply)
    })
    window.setTimeout(apply, 60)
  }

  /** 在消息列表底部显示「AI 正在思考…」气泡（三个跳动圆点），收到回复/render 时自动消失 */
  private showThinking(): void {
    if (this.thinkingEl) return
    const row = this.listEl.createDiv({ cls: 'mazi-ai-msg is-ai mazi-ai-thinking' })
    row.createDiv({ cls: 'mazi-ai-avatar', text: 'AI' })
    const body = row.createDiv({ cls: 'mazi-ai-msg-body' })
    const bubble = body.createDiv({ cls: 'mazi-ai-bubble' })
    const dots = bubble.createSpan({ cls: 'mazi-ai-dots' })
    dots.createSpan({ cls: 'mazi-ai-dot' })
    dots.createSpan({ cls: 'mazi-ai-dot' })
    dots.createSpan({ cls: 'mazi-ai-dot' })
    bubble.createSpan({ cls: 'mazi-ai-thinking-label', text: t('v.ai.thinking') })
    this.thinkingEl = row
    this.scrollToBottom()
  }

  /**
   * v1.8.0：流式 token 回调。首个 token 到达时把「正在思考…」气泡转成正文气泡
   * （清掉跳点/标签），之后每次用累积全文覆盖文本，末尾显示闪烁光标提示仍在生成。
   * 中断/失败时本轮不写 md，finally 里的 renderMessages 会重建并抹掉这个临时气泡。
   */
  private feedStream(_delta: string, full: string): void {
    if (this.abortController?.signal.aborted) return
    if (!this.streamingBubbleEl) {
      const bubble = this.thinkingEl?.querySelector('.mazi-ai-bubble') as HTMLElement | null
      if (!bubble) return
      bubble.empty()
      bubble.addClass('mazi-ai-streaming')
      bubble.createSpan({ cls: 'mazi-ai-stream-text' })
      bubble.createSpan({ cls: 'mazi-ai-stream-caret' })
      this.streamingBubbleEl = bubble
    }
    const textEl = this.streamingBubbleEl.querySelector('.mazi-ai-stream-text')
    if (textEl) textEl.textContent = full
    this.listEl.scrollTop = this.listEl.scrollHeight
  }

  /**
   * v1.5.0 手动中断本轮请求：abort 让 send() 的 raceAbort 立即结束，
   * catch/finally 负责撤回乐观消息、清掉思考气泡、恢复输入；回复不显示、不写 md。
   */
  private interrupt(): void {
    if (!this.busy || !this.abortController) return
    this.abortController.abort()
    new Notice(t('v.ai.aborted'))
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
        ta.setCssProps({ '--mazi-position': 'fixed', '--mazi-left': '-9999px', '--mazi-opacity': '0' })
        ta.addClass('mazi-v-position', 'mazi-v-left', 'mazi-v-opacity')
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        ta.remove()
        if (!ok) throw new Error(t('v.ai.execFalse'))
      }
      flash(true)
    } catch {
      setIcon(btn, 'copy')
      new Notice(t('v.ai.copyFailed'))
    }
  }

  private async send(): Promise<void> {
    if (this.busy) return
    const s = this.plugin.data.settings
    if (!s.aiEnabled) {
      new Notice(t('v.ai.setupFirst'))
      return
    }
    const text = this.inputEl.value.trim()
    if (!text) return
    const session = this.current()
    if (!session) return

    this.busy = true
    // 每轮重置，避免上一轮的「无来源」标注残留到新回复
    this.noSourceMsg = null
    this.abortController = new AbortController()
    this.sendBtn.disabled = true
    this.sendBtn.textContent = t('v.ai.thinkingIcon')
    this.interruptBtn.disabled = false
    this.inputEl.value = ''
    // 乐观显示：先加进内存，请求失败再撤回；md 只在成功后一次写入
    session.messages.push({ role: 'user', content: text })
    const newTitle =
      session.title === '新对话' || session.title === '新话题' || session.title === t('v.ai.newTopic')
        ? text.replace(/\s+/g, ' ').slice(0, 18) || t('v.ai.newTopic')
        : undefined
    if (newTitle) session.title = newTitle
    session.updatedAt = Date.now()
    this.renderTopicToggle()
    this.renderTopicList()
    this.renderMessages()
    this.showThinking()

    try {
      const key =
        this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
      // v1.6.0 记忆：项目记忆每轮注入；早期消息滑出上下文后压成摘要
      const memoryText = s.aiMemoryEnabled ? await readMemory(this.plugin) : ''
      let summaryText = ''
      const storedSummary = this.plugin.data.aiChatSummaries?.[session.id]
      const covered = storedSummary?.covered ?? 0
      // 本轮之后仍留在滑动窗口内的是最后 CONTEXT_MESSAGES 条（不含当前问题）
      const keepFrom = Math.max(0, session.messages.length - 1 - CONTEXT_MESSAGES)
      if (s.aiSummaryEnabled) {
        if (keepFrom - covered >= 6) {
          const next = await summarizeSession(
            this.plugin,
            session,
            covered,
            keepFrom,
            {
              apiBaseUrl: s.aiBaseUrl,
              model: s.aiModel,
              temperature: s.aiTemperature,
              maxOutputTokens: s.aiMaxOutputTokens
            },
            key,
            this.abortController.signal
          )
          if (next) {
            this.plugin.data.aiChatSummaries = {
              ...(this.plugin.data.aiChatSummaries ?? {}),
              [session.id]: { text: next, covered: keepFrom, updatedAt: Date.now() }
            }
            await this.plugin.savePluginData()
            summaryText = next
          } else if (storedSummary?.text) {
            // 摘要失败时沿用上一版，别让模型彻底失忆
            summaryText = storedSummary.text
          }
        } else if (storedSummary?.text) {
          summaryText = storedSummary.text
        }
      }
      // 摘要期间用户点了中断：本轮直接结束，不进入正式请求
      if (this.abortController?.signal.aborted) throw new AiRequestAbortedError()
      // 滑动上下文：只带最近 N 条历史 + 当前问题；历史本身全量保留在 md
      const history = session.messages.slice(-(CONTEXT_MESSAGES + 1), -1)
      // 兜底：若打开时索引未构建成功，发送前再试一次
      if (!this.indexBase) await this.rebuildIndex()
      const matchedSkills = buildSkillsText(text)
      // 常驻规则（含分级契约与铁律）任何范围都带；资料部分按范围装配
      const rules = buildAlwaysRules()
      const scope = this.activeScope
      // 互联网档只有设置开关打开时才真正联网（关闭时范围规则会提示作者去开启）
      const webEnabled = scope === 'web' && s.aiWebEnabled === true
      // 发送前再刷新一次自动跟随，确保用户刚切到别的章节时能跟上
      if (scope === 'document' && !this.plugin.data.aiScopeDocManual) this.refreshFromActive()
      const lockedPath = scope === 'document' ? this.resolveDocPath() : ''
      const lockedFile = lockedPath ? this.app.vault.getAbstractFileByPath(lockedPath) : null
      const lockedName = lockedFile instanceof TFile ? lockedFile.basename : ''
      let dataBlock = ''
      if (scope === 'vault') {
        // 全库：全局索引（缓存）+ 本轮问题的命中片段（实时）
        let retrieval = ''
        try {
          retrieval = await buildRetrievalContext(this.plugin, text)
        } catch {
          retrieval = ''
        }
        dataBlock = [this.indexBase, retrieval].filter(Boolean).join('\n\n')
      } else if (scope === 'document') {
        // 当前文档：只带锁定笔记正文，不带全局索引
        try {
          dataBlock = await buildDocumentContext(this.plugin, lockedPath)
        } catch {
          dataBlock = t('m.ai.docReadFail')
        }
      } else if (scope === 'web') {
        // 互联网：全局索引只作对照背景，外部资料由插件检索后注入
        dataBlock = this.indexBase
      }
      // v1.5.3：插件侧检索——先拿网页结果再拼 system。
      // 检索失败或空结果都不阻断本轮，只把情况写进资料块，让模型如实说明。
      let searchHits: SearchHit[] = []
      let searchProvider = s.aiWebProvider
      let searchError = ''
      if (webEnabled) {
        try {
          const outcome = await searchWeb(
            text,
            s.aiWebProvider,
            {
              tavily:
                this.app.secretStorage.getSecret(s.aiTavilySecretName || 'mazi-tavily-key') ?? '',
              bocha:
                this.app.secretStorage.getSecret(s.aiBochaSecretName || 'mazi-bocha-key') ?? ''
            },
            this.abortController.signal
          )
          searchHits = outcome.hits
          searchProvider = outcome.provider
          if (outcome.fallbackFrom) {
            new Notice(
              t('v.ai.fallbackProvider', { from: providerLabel(outcome.fallbackFrom), to: providerLabel(outcome.provider) }),
              5000
            )
          }
        } catch (err) {
          if (err instanceof AiRequestAbortedError) throw err
          searchError = (err as Error).message
        }
        dataBlock = [
          this.indexBase,
          buildSearchContext(searchHits, searchProvider, searchError)
        ].filter(Boolean).join('\n\n')
      }
      // 长会话记忆回查：早期消息回查 + 跨话题历史检索，和项目记忆/摘要一起统一包进资料块
      const recall = isRecallRequest(text)
      const sessionRecall = keepFrom > 0 && (recall || !!summaryText)
        ? buildSessionRecallContext(session, text, keepFrom)
        : ''
      let vaultHistory = ''
      if (recall) {
        try {
          vaultHistory = await buildVaultHistoryContext(this.plugin, text, session.id)
        } catch {
          vaultHistory = ''
        }
      }
      const memorySection = buildMemorySection(memoryText)
      const summarySection = summaryText
        ? `${aiText('【本话题早期对话摘要（供接续）】', '[Early conversation summary for continuity]')}\n${summaryText}`
        : ''
      const combinedData = [
        memorySection, summarySection, sessionRecall, vaultHistory, dataBlock
      ].filter(Boolean).join('\n\n')
      const dataSection = wrapDataBlock(combinedData)
      const systemContent = [
        rules,
        buildScopeRules(scope, lockedName, webEnabled),
        dataSection,
        matchedSkills,
        aiText(AI_CHAT_LANGUAGE_RULE_ZH, AI_CHAT_LANGUAGE_RULE_EN),
        // 输出准则放最末尾：长资料夹在中间会稀释它，末尾权重最高（v1.4.1 防回退约束仍然常驻）
        buildOutputRules()
      ].filter(Boolean).join('\n\n')
      const messages: ChatMessage[] = [
        { role: 'system', content: systemContent },
        ...history,
        { role: 'user', content: text }
      ]
      const reply = await chatCompleteStream(
        {
          apiBaseUrl: s.aiBaseUrl,
          model: s.aiModel,
          temperature: s.aiTemperature,
          maxOutputTokens: s.aiMaxOutputTokens
        },
        key,
        messages,
        {
          signal: this.abortController.signal,
          onToken: (delta, full) => this.feedStream(delta, full)
        }
      )
      // 极短竞态：回复刚到达时用户点了中断 → 丢弃回复，不写 md
      if (this.abortController?.signal.aborted) {
        throw new AiRequestAbortedError()
      }
      // 来源清单由插件追加；模型没真的引用 ref 时也要标「未核验」，不能只因检索成功就算有来源
      const cited = webEnabled && hasCitedSource(reply, searchHits.length)
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: webEnabled && searchHits.length
          ? reply + buildSourcesList(searchHits, cited)
          : reply
      }
      if (webEnabled && (!searchHits.length || !cited)) this.noSourceMsg = assistantMsg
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
      // v1.6.1：回复落盘后，尝试生成记忆提案——失败给状态提示但不阻断本轮
      this.memorySuggestions = null
      this.memorySuggestionStatus = null
      this.memorySuggestionNote = ''
      if (s.aiMemoryEnabled && s.aiMemoryAutoSuggest) {
        const explicit = this.isExplicitMemoryRequest(text)
        // 关键词 fallback：用户点名要记住的内容
        const keyword = this.keywordHintForMemory(text)
        const before = session.messages.slice(
          Math.max(0, session.messages.length - 4),
          -1
        )
        try {
          const suggestions = await generateMemorySuggestion(
            this.plugin,
            {
              apiBaseUrl: s.aiBaseUrl,
              model: s.aiModel,
              temperature: s.aiTemperature,
              maxOutputTokens: s.aiMaxOutputTokens
            },
            key,
            text,
            assistantMsg.content,
            before,
            this.abortController.signal,
            explicit
          )
          const merged = [...suggestions]
          // 显式指令但模型仍返回空 → 从本轮回复 + 被指代的上一轮 AI 消息提炼，保证「有反应」
          if (explicit && !merged.length) {
            const fromReply = memoryFallbackFromReply(this.explicitFallbackSource(before, assistantMsg.content))
            if (fromReply) merged.push(fromReply)
          }
          // 关键词命中但模型没覆盖 → 额外加一条兜底（让用户至少能手动触发确认）
          if (keyword && !merged.some((s) => s.item.includes(keyword.item.replace(t('m.ai.memoryHint', { hint: '' }), '').slice(0, 4)))) {
            merged.push(keyword)
          }
          if (merged.length) {
            this.memorySuggestions = merged
            this.memorySuggestionStatus = 'ok'
          } else {
            this.memorySuggestionStatus = 'empty'
          }
        } catch (err) {
          // 模型层失败：显式指令先从回复提炼，其次关键词兜底，最后才显示失败
          const fromReply = explicit
            ? memoryFallbackFromReply(this.explicitFallbackSource(before, assistantMsg.content))
            : null
          if (fromReply) {
            this.memorySuggestions = [fromReply]
            this.memorySuggestionStatus = 'ok'
          } else if (keyword) {
            this.memorySuggestions = [keyword]
            this.memorySuggestionStatus = 'ok'
          } else {
            this.memorySuggestionStatus = 'fail'
            this.memorySuggestionNote = (err as Error).message
          }
        }
      }
      // 边写边压缩：记忆膨胀后自动生成四分区候选，等作者确认再替换
      if (s.aiMemoryEnabled && !this.abortController?.signal.aborted) {
        try {
          this.memoryCompression = await generateMemoryCompression(
            this.plugin,
            {
              apiBaseUrl: s.aiBaseUrl,
              model: s.aiModel,
              temperature: s.aiTemperature,
              maxOutputTokens: s.aiMaxOutputTokens
            },
            key,
            this.abortController?.signal
          )
        } catch {
          this.memoryCompression = null
        }
      }
    } catch (err) {
      const aborted = err instanceof AiRequestAbortedError
      if (!aborted) new Notice(t('v.common.errFailedReq', { msg: (err as Error).message }), 8000)
      // 撤回乐观显示的用户消息（md 未写入，无需回滚文件）
      if (session.messages[session.messages.length - 1]?.role === 'user') {
        session.messages.pop()
      } else if (session.messages.length >= 2) {
        session.messages.splice(-2, 2)
      }
      if (newTitle) session.title = t('v.ai.newTopic')
      this.inputEl.value = text
    } finally {
      this.abortController = null
      this.busy = false
      this.sendBtn.disabled = false
      this.sendBtn.textContent = t('v.ai.send')
      this.interruptBtn.disabled = true
      this.renderTopicToggle()
      this.renderTopicList()
      this.renderMessages()
      this.inputEl.focus()
    }
  }
}
