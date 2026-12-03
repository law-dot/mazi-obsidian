import { ItemView, Notice, setIcon, TAbstractFile, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { Character } from '../types'
import { buildReverseIndex, chaptersForCharacter, type ReverseIndex } from '../utils/reverseIndex'
import { renderChapterLinks } from '../utils/chapterLinks'
import { renderEmptyGuide } from '../utils/emptyGuide'
import { AiCharacterCandidateModal } from '../ui/aiCharacterCandidateModal'
import { AiRequestAbortedError, type AiClientConfig } from '../aiClient'
import {
  buildCharacterActions,
  extractCharactersFromChapter,
  resolveCurrentChapter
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
  private renderTimer: number | null = null
  private reverseIndex: ReverseIndex = { byCharacter: new Map(), byScene: new Map(), byItem: new Map() }
  /** v1.10.0：当前章 AI 角色提取的运行状态，按钮兼作「停止」 */
  private aiExtracting = false
  private aiExtractAbort: AbortController | null = null
  private aiExtractBtn: HTMLButtonElement | null = null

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
    this.reverseIndex = buildReverseIndex(metas)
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
    const grid = root.createDiv({ cls: 'mazi-card-grid' })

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

    const tagBar = bar.createDiv({ cls: 'mazi-tag-filter' })
    const tags = uniqueTags(characters)
    const allChip = tagBar.createEl('button', {
      cls: `mazi-chip${this.filters.tag ? '' : ' is-active'}`,
      text: '全部标签'
    })
    allChip.addEventListener('click', () => {
      this.filters.tag = ''
      this.render()
    })
    for (const tag of tags) {
      const chip = tagBar.createEl('button', {
        cls: `mazi-chip${this.filters.tag === tag ? ' is-active' : ''}`,
        text: tag
      })
      chip.addEventListener('click', () => {
        this.filters.tag = this.filters.tag === tag ? '' : tag
        this.render()
      })
    }

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })
    actions.createEl('span', {
      cls: 'mazi-count',
      text: `${characters.length} 个角色`
    })

    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', '刷新')
    refresh.addEventListener('click', () => this.render())

    const aiExtract = actions.createEl('button', { cls: 'mazi-ai-extract-button' })
    this.aiExtractBtn = aiExtract
    aiExtract.setAttribute('aria-label', 'AI 提取当前章角色')
    aiExtract.setAttribute('title', '从当前打开的正文章节提取角色；再次点击可停止')
    aiExtract.addEventListener('click', () => void this.runAiCharacterExtract())
    this.updateAiExtractButton()

    const create = actions.createEl('button', { cls: 'mod-cta', text: '新建角色' })
    create.addEventListener('click', () => this.plugin.openCharacter(null))
  }

  private updateAiExtractButton(): void {
    if (!this.aiExtractBtn) return
    this.aiExtractBtn.textContent = this.aiExtracting ? '■ 停止' : '✦ AI 提取角色'
    this.aiExtractBtn.classList.toggle('is-busy', this.aiExtracting)
  }

  /** v1.10.0：当前文档单章提取 → 候选清单 → 用户确认 → 新建/补充角色卡 */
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

    const controller = new AbortController()
    this.aiExtracting = true
    this.aiExtractAbort = controller
    this.updateAiExtractButton()
    try {
      const chapter = await resolveCurrentChapter(this.plugin)
      if (!chapter) {
        new Notice('请先打开一个正文章节，再使用「AI 提取角色」')
        return
      }
      const config: AiClientConfig = {
        apiBaseUrl: s.aiBaseUrl,
        model: s.aiModel,
        temperature: Math.min(s.aiTemperature, 0.3),
        maxOutputTokens: s.aiMaxOutputTokens
      }
      const result = await extractCharactersFromChapter(
        this.plugin,
        config,
        key,
        chapter,
        { signal: controller.signal }
      )
      if (result.truncated) {
        new Notice('本章正文较长，已按段落截断供 AI 读取；可分段核对候选')
      }
      const { actions, skipped } = buildCharacterActions(
        result.candidates,
        this.plugin.store.list()
      )
      if (actions.length === 0) {
        new Notice(`未提取到可新建或补充的角色候选${skipped ? `；已略过 ${skipped} 条无新信息的已登记角色` : ''}`)
        return
      }
      new AiCharacterCandidateModal(
        this.plugin,
        chapter.chapter,
        actions,
        skipped
      ).open()
    } catch (err) {
      if (err instanceof AiRequestAbortedError) {
        new Notice('已停止 AI 角色提取')
      } else {
        new Notice(`AI 角色提取失败：${(err as Error).message}`)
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

    const media = card.createDiv({ cls: 'mazi-card-media' })
    const avatarFile = this.plugin.store.resolveAvatar(character)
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
