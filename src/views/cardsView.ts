import { ItemView, Notice, setIcon, TAbstractFile, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { Character } from '../types'
import { buildReverseIndex, chaptersForCharacter, type ReverseIndex } from '../utils/reverseIndex'
import { renderChapterLinks } from '../utils/chapterLinks'
import { renderEmptyGuide } from '../utils/emptyGuide'
import { AiCharacterCandidateModal } from '../ui/aiCharacterCandidateModal'
import { AiRequestAbortedError, type AiClientConfig } from '../aiClient'
import type { ChapterMeta } from '../chapterMetaStore'
import {
  buildCharacterActions,
  extractCharactersFromChapters,
  resolveCurrentChapter,
  sliceChapters,
  type ChapterProgress,
  type ExtractStep
} from '../aiCharacterExtractor'

export const VIEW_TYPE_CARDS = 'mazi-character-cards'

interface CardFilters {
  query: string
  gender: string
  role: string
  tag: string
}

/**
 * 角色卡片视图：把角色笔记以卡片网格呈现，支持按属性筛选。
 * 卡片本身不存数据，全部来自 Markdown 的 frontmatter。
 */
export class CardsView extends ItemView {
  private filters: CardFilters = { query: '', gender: '', role: '', tag: '' }
  /** v1.13.0：标签筛选栏默认收起为单行，避免标签多了占满面板 */
  private tagsExpanded = false
  /** v1.13.1：卡片视图大小两档（小/大），切换只改布局不改数据 */
  private cardSize: 'small' | 'large' = 'small'
  private renderTimer: number | null = null
  private reverseIndex: ReverseIndex = { byCharacter: new Map(), byScene: new Map(), byItem: new Map() }
  /** v1.10.0：当前章 AI 角色提取的运行状态，按钮兼作「停止」 */
  private aiExtracting = false
  private aiExtractAbort: AbortController | null = null
  private aiExtractBtn: HTMLButtonElement | null = null
  /** v1.11.0：章节列表与提取选择 */
  private chapters: ChapterMeta[] = []
  private selectedChapterPath = ''
  private extractStep: ExtractStep = 5
  private progressEl: HTMLElement | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return VIEW_TYPE_CARDS
  }

  getDisplayText(): string {
    return '角色卡片'
  }

  getIcon(): string {
    return 'users'
  }

  async onOpen(): Promise<void> {
    this.render()
    await this.rebuildIndex()
    // 只认角色/章节目录下的 md 变化，过滤码字统计等系统写入造成的无谓重建
    const relevant = (file?: TAbstractFile): boolean =>
      !!file?.path && this.plugin.isDataChangeRelevant(file.path, true)
    this.registerEvent(this.app.vault.on('create', (f) => { if (relevant(f)) this.scheduleRender() }))
    this.registerEvent(this.app.vault.on('delete', (f) => { if (relevant(f)) this.scheduleRender() }))
    this.registerEvent(this.app.vault.on('rename', (f, old) => {
      if (relevant(f) || (!!old && this.plugin.isDataChangeRelevant(old, true))) this.scheduleRender()
    }))
    this.registerEvent(this.app.metadataCache.on('changed', (f) => { if (relevant(f)) this.scheduleRender() }))
  }

  private async rebuildIndex(): Promise<void> {
    const metas = await this.plugin.chapterMetaStore.scan()
    this.chapters = metas
    this.reverseIndex = buildReverseIndex(metas)
    // 默认选中当前章；用户手动改过且仍有效则保留
    if (!this.selectedChapterPath || !metas.some((m) => m.file.path === this.selectedChapterPath)) {
      const current = await resolveCurrentChapter(this.plugin)
      this.selectedChapterPath = current?.file.path ?? metas[0]?.file.path ?? ''
    }
  }

  async onClose(): Promise<void> {
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
    this.contentEl.empty()
  }

  private scheduleRender(): void {
    if (this.renderTimer !== null) window.clearTimeout(this.renderTimer)
    this.renderTimer = window.setTimeout(() => {
      void this.rebuildIndex().then(() => this.render())
    }, 250)
  }

  render(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-cards-view')

    const characters = this.plugin.store.list()

    this.renderToolbar(root, characters)

    const visible = this.applyFilters(characters)
    const grid = root.createDiv({
      cls: `mazi-card-grid is-${this.cardSize}`
    })

    if (visible.length === 0) {
      if (characters.length === 0) {
        renderEmptyGuide(root, {
          icon: '👤',
          title: '还没有角色',
          desc: '这一页放你的角色卡——姓名、身份、性格、想要与需要、人物关系，都记在卡片里。',
          firstStep: '先建主角，之后写正文时就能随手引用他。',
          action: {
            label: '＋ 新建角色',
            onClick: () => this.plugin.openCharacter(null)
          }
        })
      } else {
        root.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有符合条件的角色，试试换个筛选条件'
        })
      }
      return
    }

    for (const character of visible) {
      this.renderCard(grid, character)
    }
  }

  private renderToolbar(parent: HTMLElement, characters: Character[]): void {
    const bar = parent.createDiv({ cls: 'mazi-toolbar' })

    const search = bar.createEl('input', {
      cls: 'mazi-search',
      attr: { type: 'search', placeholder: '搜索姓名、简介、标签…' }
    })
    search.value = this.filters.query
    search.addEventListener('input', () => {
      this.filters.query = search.value
      this.renderCardsOnly()
    })

    this.renderFacetSelect(bar, '性别', 'gender', uniqueOf(characters, (c) => c.gender))
    this.renderFacetSelect(bar, '定位', 'role', uniqueOf(characters, (c) => c.role))

    const tagBar = bar.createDiv({
      cls: `mazi-tag-filter${this.tagsExpanded ? ' is-expanded' : ''}`
    })
    const tags = uniqueTags(characters)
    const allChip = tagBar.createEl('button', {
      cls: `mazi-chip${this.filters.tag ? '' : ' is-active'}`,
      text: '全部标签'
    })
    allChip.addEventListener('click', () => {
      this.filters.tag = ''
      this.render()
    })
    // 收起态：只显示当前选中的标签 chip（若有），其余靠展开按钮查看
    const shownTags = this.tagsExpanded ? tags : tags.filter((t) => t === this.filters.tag)
    for (const tag of shownTags) {
      const chip = tagBar.createEl('button', {
        cls: `mazi-chip${this.filters.tag === tag ? ' is-active' : ''}`,
        text: tag
      })
      chip.addEventListener('click', () => {
        this.filters.tag = this.filters.tag === tag ? '' : tag
        this.render()
      })
    }
    // 展开/收起切换按钮：标签少时不占位也可以收起，保持一致行为
    if (tags.length > 0) {
      const toggle = tagBar.createEl('button', {
        cls: 'mazi-chip mazi-tag-toggle',
        text: this.tagsExpanded ? `▴ 收起（${tags.length}）` : `▾ 标签（${tags.length}）`
      })
      toggle.setAttribute('aria-label', this.tagsExpanded ? '收起标签筛选' : '展开标签筛选')
      toggle.addEventListener('click', () => {
        this.tagsExpanded = !this.tagsExpanded
        this.render()
      })
    }

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })
    actions.createEl('span', {
      cls: 'mazi-count',
      text: `${characters.length} 个角色`
    })

    // v1.13.1：卡片视图大小两档切换（小 / 大）
    const sizeSwitch = actions.createDiv({ cls: 'mazi-card-size-switch' })
    for (const [mode, label] of [
      ['small', '▦ 小'],
      ['large', '▤ 大']
    ] as const) {
      const btn = sizeSwitch.createEl('button', {
        cls: `mazi-chip${this.cardSize === mode ? ' is-active' : ''}`,
        text: label
      })
      btn.setAttribute('aria-label', mode === 'small' ? '小卡片视图' : '大卡片视图')
      btn.addEventListener('click', () => {
        if (this.cardSize === mode) return
        this.cardSize = mode
        this.render()
      })
    }

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', '刷新')
    refresh.addEventListener('click', () => this.render())

    const aiExtract = actions.createEl('button', { cls: 'mazi-ai-extract-button' })
    this.aiExtractBtn = aiExtract
    aiExtract.setAttribute('aria-label', 'AI 提取角色')
    aiExtract.setAttribute('title', '从选定章节起按步进提取角色；运行中再次点击可停止')
    aiExtract.addEventListener('click', () => void this.runAiCharacterExtract())
    this.updateAiExtractButton()

    const create = actions.createEl('button', { cls: 'mod-cta', text: '新建角色' })
    create.addEventListener('click', () => this.plugin.openCharacter(null))

    // v1.11.0：章节选择 + 步进 + 进度状态区，单独一行，避免挤占筛选工具栏
    const aiBar = parent.createDiv({ cls: 'mazi-ai-extract-bar' })
    const chapterSelect = aiBar.createEl('select', {
      cls: 'dropdown mazi-ai-extract-chapter',
      attr: { 'aria-label': '选择提取起始章节' }
    })
    chapterSelect.createEl('option', { text: '章节：自动（当前章）', attr: { value: '' } })
    for (const chapter of this.chapters) {
      const label = `${chapter.volume} · ${chapter.chapter}`
      const option = chapterSelect.createEl('option', { text: label, attr: { value: chapter.file.path } })
      if (chapter.file.path === this.selectedChapterPath) option.selected = true
    }
    chapterSelect.addEventListener('change', () => { this.selectedChapterPath = chapterSelect.value })

    const stepSelect = aiBar.createEl('select', {
      cls: 'dropdown mazi-ai-extract-step',
      attr: { 'aria-label': '提取步进' }
    })
    const steps: { value: ExtractStep; text: string }[] = [
      { value: 1, text: '每次 1 章' },
      { value: 5, text: '每次 5 章' },
      { value: 10, text: '每次 10 章' },
      { value: 'all', text: '全部章节' }
    ]
    for (const step of steps) {
      const option = stepSelect.createEl('option', { text: step.text, attr: { value: String(step.value) } })
      if (step.value === this.extractStep) option.selected = true
    }
    stepSelect.addEventListener('change', () => {
      const raw = stepSelect.value
      this.extractStep = raw === 'all' ? 'all' : (Number(raw) as ExtractStep)
    })

    this.progressEl = aiBar.createDiv({ cls: 'mazi-ai-extract-progress' })
    this.setProgressText('选择起始章节与步进，点「✦ AI 提取角色」开始', false)
  }

  /** v1.11.0：进度状态区——圆点跳动动画 + 阶段文字 */
  private setProgressText(text: string, active: boolean): void {
    if (!this.progressEl) return
    this.progressEl.empty()
    this.progressEl.classList.toggle('is-active', active)
    const dots = this.progressEl.createSpan({ cls: 'mazi-ai-extract-dots' })
    dots.createSpan()
    dots.createSpan()
    dots.createSpan()
    this.progressEl.createSpan({ cls: 'mazi-ai-extract-progress-text', text })
  }

  private updateAiExtractButton(): void {
    if (!this.aiExtractBtn) return
    this.aiExtractBtn.textContent = this.aiExtracting ? '■ 停止' : '✦ AI 提取角色'
    this.aiExtractBtn.classList.toggle('is-busy', this.aiExtracting)
  }

  /** v1.11.0：把单章进度回执翻译成进度状态区文字 */
  private describeProgress(p: ChapterProgress): string {
    const head = `第 ${p.index}/${p.total} 章 · ${p.chapter}`
    switch (p.stage) {
      case 'reading': return `${head} · 正在读取正文…`
      case 'requesting': return `${head} · 正在请求 AI…`
      case 'parsing': return `${head} · 正在解析结果…`
      case 'done': return `${head} · 已完成`
      case 'failed': return `${head} · 跳过（${p.error ?? '失败'}）`
    }
  }

  /** v1.11.0：选定章起按步进批量提取 → 跨章合并候选 → 用户确认 → 新建/补充角色卡 */
  private async runAiCharacterExtract(): Promise<void> {
    if (this.aiExtracting) {
      this.aiExtractAbort?.abort()
      return
    }
    const s = this.plugin.data.settings
    if (!s.aiEnabled) {
      new Notice('请先在设置里启用 AI 接入并配置好模型')
      return
    }
    if (!s.aiBaseUrl.trim() || !s.aiModel.trim()) {
      new Notice('请先填写 AI 接口地址与模型名')
      return
    }
    const key = this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
    if (!key) {
      new Notice('请先填写 AI API Key')
      return
    }

    // 章节列表可能还没扫描完（刚打开视图），按需补一次
    if (this.chapters.length === 0) await this.rebuildIndex()
    // 未手动选章时回退到当前章；仍无则提示
    let startPath = this.selectedChapterPath
    if (!startPath) {
      startPath = (await resolveCurrentChapter(this.plugin))?.file.path ?? ''
    }
    const chapters = sliceChapters(this.chapters, startPath, this.extractStep)
    if (chapters.length === 0) {
      new Notice('没有可提取的正文章节：请先在下拉里选一章，或打开一个正文章节')
      return
    }

    const controller = new AbortController()
    this.aiExtracting = true
    this.aiExtractAbort = controller
    this.updateAiExtractButton()
    this.setProgressText(`准备提取 ${chapters.length} 章…`, true)
    try {
      const config: AiClientConfig = {
        apiBaseUrl: s.aiBaseUrl,
        model: s.aiModel,
        temperature: Math.min(s.aiTemperature, 0.3),
        maxOutputTokens: s.aiMaxOutputTokens
      }
      const result = await extractCharactersFromChapters(
        this.plugin,
        config,
        key,
        chapters,
        {
          signal: controller.signal,
          onProgress: (p) => this.setProgressText(this.describeProgress(p), true)
        }
      )
      const parts = [
        `提取完成：${result.processedChapters}/${result.totalChapters} 章`,
        `${result.candidates.length} 条候选（跨章已合并）`
      ]
      if (result.failedChapters) parts.push(`${result.failedChapters} 章失败已跳过`)
      if (result.truncatedChapters) parts.push(`${result.truncatedChapters} 章正文截断`)
      this.setProgressText(parts.join(' · '), false)

      const { actions, skipped } = buildCharacterActions(
        result.candidates,
        this.plugin.store.list()
      )
      if (actions.length === 0) {
        new Notice(`未提取到可新建或补充的角色候选${skipped ? `；已略过 ${skipped} 条无新信息的已登记角色` : ''}`)
        return
      }
      const scope = chapters.length === 1
        ? chapters[0].chapter
        : `${chapters[0].chapter} 起 ${chapters.length} 章`
      new AiCharacterCandidateModal(
        this.plugin,
        scope,
        actions,
        skipped
      ).open()
    } catch (err) {
      if (err instanceof AiRequestAbortedError) {
        this.setProgressText('已停止 AI 角色提取', false)
        new Notice('已停止 AI 角色提取')
      } else {
        const message = (err as Error).message
        this.setProgressText(`提取失败：${message}`, false)
        new Notice(`AI 角色提取失败：${message}`)
        console.error('[mazi] AI 角色提取失败', err)
      }
    } finally {
      this.aiExtracting = false
      this.aiExtractAbort = null
      this.updateAiExtractButton()
    }
  }

  private renderFacetSelect(
    parent: HTMLElement,
    label: string,
    key: 'gender' | 'role',
    values: string[]
  ): void {
    if (values.length === 0) return
    const select = parent.createEl('select', { cls: 'dropdown' })
    select.createEl('option', { text: `全部${label}`, attr: { value: '' } })
    for (const value of values) {
      const option = select.createEl('option', { text: value, attr: { value } })
      if (this.filters[key] === value) option.selected = true
    }
    select.addEventListener('change', () => {
      this.filters[key] = select.value
      this.render()
    })
  }

  /** 只重绘网格，避免搜索时输入框失焦 */
  private renderCardsOnly(): void {
    const grid = this.contentEl.querySelector('.mazi-card-grid')
    if (!(grid instanceof HTMLElement)) {
      this.render()
      return
    }
    grid.empty()
    const visible = this.applyFilters(this.plugin.store.list())
    for (const character of visible) {
      this.renderCard(grid, character)
    }
  }

  private renderCard(grid: HTMLElement, character: Character): void {
    const card = grid.createDiv({ cls: 'mazi-card' })
    card.style.setProperty('--mazi-accent', character.color)
    card.addEventListener('click', () => this.plugin.openCharacter(character))

    const avatarFile = this.plugin.store.resolveAvatar(character)
    const media = card.createDiv({
      cls: `mazi-card-media${avatarFile instanceof TFile ? ' has-avatar' : ''}`
    })
    if (avatarFile instanceof TFile) {
      media.createEl('img', {
        attr: { src: this.app.vault.getResourcePath(avatarFile), alt: character.name }
      })
    } else {
      media.createEl('div', {
        cls: 'mazi-card-initial',
        text: character.name.slice(0, 1)
      })
    }

    const body = card.createDiv({ cls: 'mazi-card-body' })
    const head = body.createDiv({ cls: 'mazi-card-head' })
    head.createEl('div', { cls: 'mazi-card-name', text: character.name })
    if (character.role) {
      head.createEl('span', { cls: 'mazi-badge', text: character.role })
    }

    const meta = [character.gender, character.age ? `${character.age} 岁` : '']
      .filter(Boolean)
      .join(' · ')
    if (meta) body.createEl('div', { cls: 'mazi-card-meta', text: meta })
    if (character.summary) body.createEl('div', { cls: 'mazi-card-summary', text: character.summary })

    if (character.tags.length > 0) {
      const tags = body.createDiv({ cls: 'mazi-card-tags' })
      for (const tag of character.tags.slice(0, 4)) {
        tags.createEl('span', { cls: 'mazi-tag', text: tag })
      }
    }

    if (character.relations.length > 0) {
      body.createEl('div', {
        cls: 'mazi-card-relations',
        text: `${character.relations.length} 条关系`
      })
    }

    // 反查：这个角色出现在哪些章节
    const chapters = chaptersForCharacter(this.reverseIndex, character.name)
    if (chapters.length > 0) {
      renderChapterLinks(body, chapters, this.app, { maxShow: 3 })
    }
  }

  private applyFilters(characters: Character[]): Character[] {
    const query = this.filters.query.trim().toLowerCase()
    return characters.filter((character) => {
      if (this.filters.gender && character.gender !== this.filters.gender) return false
      if (this.filters.role && character.role !== this.filters.role) return false
      if (this.filters.tag && !character.tags.includes(this.filters.tag)) return false
      if (!query) return true
      const haystack = [character.name, character.summary, character.role, ...character.tags]
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  }
}

function uniqueOf(characters: Character[], pick: (character: Character) => string): string[] {
  const values = new Set<string>()
  for (const character of characters) {
    const value = pick(character).trim()
    if (value) values.add(value)
  }
  return [...values].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
}

function uniqueTags(characters: Character[]): string[] {
  const tags = new Set<string>()
  for (const character of characters) {
    for (const tag of character.tags) tags.add(tag)
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
}
