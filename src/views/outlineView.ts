import {
  App,
  FuzzySuggestModal,
  ItemView,
  Notice,
  TFile,
  TFolder,
  WorkspaceLeaf
} from 'obsidian'
import type MaziPlugin from '../main'
import { renderEmptyGuide } from '../utils/emptyGuide'
import { TextPromptModal } from '../ui/textPromptModal'
import { listVolumes } from '../utils/chapterOutlineSync'
import { listFilesUnder } from '../utils/vaultScope'
import {
  chapterTitle,
  formatChapterName,
  normalizeChapterName,
  normalizeVolumeName,
  nextOrder,
  parseName
} from '../utils/chapterNaming'
import {
  ChapterOutlineData,
  EMPTY_OUTLINE,
  normalizeStatus,
  OUTLINE_STATUSES
} from '../utils/chapterOutlineBlock'
import {
  ensureOutlineLink,
  isVolumeOutlinePath,
  openVolumeOutline,
  readChapterOutlineFromVolume,
  readVolumeOutlineMap,
  removeChapterFromVolume,
  renameChapterInVolume,
  renameVolumeOutlineDir,
  reorderVolumeOutline,
  syncVolumeChapters,
  writeChapterOutlineToVolume
} from '../utils/volumeOutline'
import { openChapterOutline } from '../ui/chapterOutlineModal'
import { ChapterOutlineExtractModal } from '../ui/chapterOutlineExtractModal'
import {
  extractOutlineFromChapter,
  extractOutlineFromChapters,
  type OutlineExtractProgress
} from '../aiChapterOutlineExtractor'
import { sliceChapters, resolveCurrentChapter, type ExtractStep } from '../aiCharacterExtractor'
import type { ChapterMeta } from '../chapterMetaStore'
import type { AiClientConfig } from '../aiClient'
import { AiRequestAbortedError } from '../aiClient'
import { VIEW_TYPE_CHAPTER_TREE } from './chapterTreeView'
import { VIEW_TYPE_OUTLINE_NOTE } from './outlineNoteView'

export const VIEW_TYPE_OUTLINE = 'mazi-outline'

/**
 * 章节大纲看板 = 章节正文的看板。
 * 每张卡对应一个正文文件；概要/情节/伏笔/状态集中存在该卷的「大纲.md」里，
 * 插件按章节文件名去本卷大纲里找同名标题段定位数据。
 * 卷大纲文件本身不是章节，扫描时必须排除。
 */
interface OutlineEntry {
  file: TFile // 章节正文文件（唯一文件）
  status: string
  wordCount: number
  summary: string
  volumeName: string
  chapterOrder: string
}

function leadingNumber(name: string): number {
  const m = name.match(/^(\d+)/)
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER
}

export class OutlineView extends ItemView {
  private entries: OutlineEntry[] = []
  private filterStatus = '全部'
  private searchKeyword = ''
  private refreshDebounce: number | null = null
  private unbindVault: (() => void) | null = null
  private menuClickHandler: ((ev: MouseEvent) => void) | null = null

  // 拖拽状态
  private draggedEntry: OutlineEntry | null = null
  private dragVolume: string | null = null
  private dropIndicator: HTMLDivElement | null = null

  // v1.21.0：AI 提取章节大纲
  private aiChapters: ChapterMeta[] = []
  private aiSelectedPath = ''
  private aiStep: ExtractStep = 5
  private aiExtracting = false
  private aiExtractAbort: AbortController | null = null
  private aiProgressEl: HTMLElement | null = null
  private aiExtractBtn: HTMLButtonElement | null = null
  private aiChapterSel: HTMLSelectElement | null = null
  private aiProgressText = ''

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return VIEW_TYPE_OUTLINE
  }
  getDisplayText(): string {
    return '章节大纲'
  }
  getIcon(): string {
    return 'list'
  }

  async onOpen(): Promise<void> {
    this.bindVault()
    await this.scanAndRender()
  }

  async onClose(): Promise<void> {
    if (this.unbindVault) {
      this.unbindVault()
      this.unbindVault = null
    }
    if (this.refreshDebounce !== null) window.clearTimeout(this.refreshDebounce)
    if (this.menuClickHandler) {
      document.removeEventListener('click', this.menuClickHandler)
      this.menuClickHandler = null
    }
    this.contentEl.empty()
  }

  private bindVault(): void {
    const vault = this.app.vault
    const schedule = () => this.scheduleRefresh()
    vault.on('create', schedule)
    vault.on('delete', schedule)
    vault.on('rename', schedule)
    vault.on('modify', (f) => {
      if (f instanceof TFile && f.extension === 'md' && this.isChapterFile(f)) {
        this.scheduleRefresh()
      }
    })
    this.unbindVault = () => {
      vault.off('create', schedule)
      vault.off('delete', schedule)
      vault.off('rename', schedule)
    }
  }

  private scheduleRefresh(): void {
    if (this.refreshDebounce) window.clearTimeout(this.refreshDebounce)
    this.refreshDebounce = window.setTimeout(() => { void this.scanAndRender() }, 400)
  }

  private isChapterFile(file: TFile): boolean {
    const chapterRoot = this.plugin.chapterRootPath().replace(/\/$/, '')
    return (
      file.extension === 'md' &&
      file.path.startsWith(`${chapterRoot}/`) &&
      !isVolumeOutlinePath(file.path, chapterRoot)
    )
  }

  private async scanAndRender(): Promise<void> {
    try {
      this.entries = []
      const chapterRoot = this.plugin.chapterRootPath().replace(/\/$/, '')
      const files = listFilesUnder(this.app, chapterRoot, { markdownOnly: true })
        .filter((f) => !isVolumeOutlinePath(f.path, chapterRoot))

      // 按卷批量读一次「大纲.md」，避免每章都单独读文件
      const volumeMaps = new Map<string, Map<string, ChapterOutlineData>>()
      for (const f of files) {
        const parts = f.path.slice(chapterRoot.length + 1).split('/')
        const volumeName = parts.length > 1 ? parts[0] : '未知'
        const volPath = `${chapterRoot}/${volumeName}`
        if (!volumeMaps.has(volPath)) {
          volumeMaps.set(volPath, await readVolumeOutlineMap(this.app, volPath))
        }
      }

      for (const f of files) {
        // 每个正文文件即一张卡
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter || {}
        const afterRoot = f.path.slice(chapterRoot.length + 1)
        const parts = afterRoot.split('/')
        const volumeName = parts.length > 1 ? parts[0] : '未知'
        const volPath = `${chapterRoot}/${volumeName}`
        const outline = volumeMaps.get(volPath)?.get(f.basename) || null

        this.entries.push({
          file: f,
          status: normalizeStatus(outline?.status),
          wordCount: Number(fm['字数'] ?? fm.wordCount ?? 0) || 0,
          summary: outline?.summary || '',
          volumeName,
          chapterOrder: f.basename
        })
      }

      this.entries.sort((a, b) => {
        const na = leadingNumber(a.volumeName)
        const nb = leadingNumber(b.volumeName)
        if (na !== nb) return na - nb
        if (a.volumeName !== b.volumeName) return a.volumeName.localeCompare(b.volumeName, 'zh-CN')
        return leadingNumber(a.chapterOrder) - leadingNumber(b.chapterOrder)
      })

      // v1.21.0：AI 提取需要的章节元数据（按正文顺序）
      try {
        this.aiChapters = await this.plugin.chapterMetaStore!.scan()
      } catch {
        this.aiChapters = []
      }

      this.render()
    } catch (err) {
      console.error('[outline] scanAndRender FAILED', err)
    }
  }

  private render(): void {
    const root = this.contentEl
    root.empty()

    const top = root.createDiv()
    top.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-wrap': 'wrap', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '12px 16px', '--mazi-border-bottom': '1px solid var(--background-modifier-border-hover)', '--mazi-background': 'var(--background-secondary)' })
    top.addClass('mazi-v-display', 'mazi-v-flex-wrap', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-background')

    const title = top.createEl('div')
    title.textContent = '📋 章节大纲'
    title.setCssProps({ '--mazi-font-weight': '700', '--mazi-font-size': '16px', '--mazi-color': 'var(--text-normal)', '--mazi-margin-right': '12px' })
    title.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-right')

    const addBtn = top.createEl('button', { text: '＋ 新建章节' })
    addBtn.title = '在正文中新建章节'
    addBtn.setCssProps({ '--mazi-padding': '5px 10px', '--mazi-border': '1px solid var(--interactive-accent)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-accent)', '--mazi-color': 'var(--text-on-accent)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px' })
    addBtn.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-font-size')
    addBtn.addEventListener('click', () => this.createChapter())

    const noteBtn = top.createEl('button', { text: '📝 新建大纲笔记' })
    noteBtn.title = '打开大纲笔记视图，用幕布式缩进写文字大纲，可把块转成章节卡片'
    noteBtn.setCssProps({ '--mazi-padding': '5px 10px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--text-normal)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px' })
    noteBtn.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-font-size')
    noteBtn.addEventListener('click', () => void this.plugin.activateView(VIEW_TYPE_OUTLINE_NOTE))

    // v1.21.0：AI 提取章节大纲——批量入口（章节下拉 + 步进 + 提取/停止 + 进度）
    const aiExtractBtn = top.createEl('button', { text: '✦ AI 提取大纲' })
    aiExtractBtn.title = '从章节正文提取概要/情节/伏笔，确认后写入卷大纲'
    aiExtractBtn.setCssProps({ '--mazi-padding': '5px 10px', '--mazi-border': '1px solid var(--interactive-accent)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--interactive-accent)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px' })
    aiExtractBtn.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-font-size')
    aiExtractBtn.addEventListener('click', () => void this.runAiOutlineExtract())
    this.aiExtractBtn = aiExtractBtn

    const chapterSel = top.createEl('select')
    chapterSel.title = '起始章节（默认当前章）'
    chapterSel.setCssProps({ '--mazi-padding': '5px 6px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--text-normal)', '--mazi-font-size': '12px', '--mazi-max-width': '170px' })
    chapterSel.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-max-width')
    chapterSel.createEl('option', { value: '', text: '起始章：当前文档' })
    for (const m of this.aiChapters) {
      chapterSel.createEl('option', { value: m.file.path, text: m.chapter })
    }
    chapterSel.value = this.aiSelectedPath
    chapterSel.addEventListener('change', () => { this.aiSelectedPath = chapterSel.value })
    this.aiChapterSel = chapterSel

    const stepSel = top.createEl('select')
    stepSel.title = '一次提取多少章'
    stepSel.setCssProps({ '--mazi-padding': '5px 6px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--text-normal)', '--mazi-font-size': '12px' })
    stepSel.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-size')
    for (const [value, text] of [['1', '1 章'], ['5', '5 章'], ['10', '10 章'], ['all', '全部']]) {
      stepSel.createEl('option', { value, text })
    }
    stepSel.value = String(this.aiStep)
    stepSel.addEventListener('change', () => {
      this.aiStep = (stepSel.value === 'all' ? 'all' : Number(stepSel.value)) as ExtractStep
    })

    const searchInput = top.createEl('input')
    searchInput.type = 'text'
    searchInput.placeholder = '搜索章节名、概要…'
    searchInput.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '140px', '--mazi-padding': '6px 10px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--text-normal)', '--mazi-font-size': '13px' })
    searchInput.addClass('mazi-v-flex', 'mazi-v-min-width', 'mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-size')
    searchInput.value = this.searchKeyword
    searchInput.addEventListener('input', () => {
      this.searchKeyword = searchInput.value.trim().toLowerCase()
      this.render()
    })

    const filters = ['全部', ...OUTLINE_STATUSES]
    const filterRow = top.createDiv()
    filterRow.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '4px', '--mazi-margin-left': 'auto' })
    filterRow.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-margin-left')
    for (const f of filters) {
      const btn = filterRow.createEl('button', { text: f })
      btn.style.cssText = `padding:5px 10px;border:1px solid var(--background-modifier-border);border-radius:4px;background:${this.filterStatus === f ? 'var(--background-modifier-border-hover)' : 'var(--interactive-normal)'};color:var(--text-normal);cursor:pointer;font-size:13px;`
      btn.addEventListener('click', () => {
        this.filterStatus = f
        this.render()
      })
    }

    const refreshBtn = top.createEl('button')
    refreshBtn.textContent = '⟳'
    refreshBtn.title = '刷新'
    refreshBtn.setCssProps({ '--mazi-padding': '5px 10px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--text-normal)', '--mazi-cursor': 'pointer', '--mazi-font-size': '14px' })
    refreshBtn.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-font-size')
    refreshBtn.addEventListener('click', () => { void this.scanAndRender() })

    // v1.21.0：AI 提取进度条（常驻；等待模型时用跳动圆点动画，复用角色提取样式）
    const prog = root.createDiv({ cls: 'mazi-ai-extract-progress' })
    prog.setCssProps({ '--mazi-width': '100%', '--mazi-box-sizing': 'border-box', '--mazi-padding': '6px 16px', '--mazi-background': 'var(--background-secondary-alt)', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    prog.addClass('mazi-v-width', 'mazi-v-box-sizing', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-bottom')
    this.aiProgressEl = prog
    this.paintAiProgress(this.aiProgressText, this.aiExtracting)

    let filtered = this.entries
    if (this.filterStatus !== '全部') {
      filtered = filtered.filter((e) => e.status === this.filterStatus)
    }
    if (this.searchKeyword) {
      filtered = filtered.filter((e) =>
        e.file.basename.toLowerCase().includes(this.searchKeyword) ||
        e.summary.toLowerCase().includes(this.searchKeyword) ||
        e.volumeName.toLowerCase().includes(this.searchKeyword)
      )
    }

    if (filtered.length === 0) {
      const noChapter = this.entries.length === 0
      renderEmptyGuide(root, {
        icon: '📭',
        title: noChapter ? '还没有章节' : '没有符合条件的章节',
        desc: noChapter
          ? '这一页是章节正文的看板。每章的大纲（概要、情节、伏笔、状态）集中保存在本卷的「大纲.md」里，正文保持干净。'
          : '换个关键词或筛选条件试试。',
        firstStep: noChapter ? '先到章节树新建一卷、一章，再回到这里写大纲。' : '',
        action: noChapter
          ? {
              label: '去章节树',
              onClick: () => void this.plugin.activateView(VIEW_TYPE_CHAPTER_TREE)
            }
          : undefined
      })
      return
    }

    const grouped = new Map<string, OutlineEntry[]>()
    for (const e of filtered) {
      const list = grouped.get(e.volumeName) || []
      list.push(e)
      grouped.set(e.volumeName, list)
    }

    const container = root.createDiv()
    container.setCssProps({ '--mazi-padding': '12px 16px', '--mazi-overflow-y': 'auto', '--mazi-flex': '1' })
    container.addClass('mazi-v-padding', 'mazi-v-overflow-y', 'mazi-v-flex')

    for (const [volName, list] of grouped) {
      const volHeader = container.createDiv()
      volHeader.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-font-weight': '700', '--mazi-font-size': '15px', '--mazi-color': '#bbb', '--mazi-margin': '14px 0 6px', '--mazi-padding-bottom': '4px', '--mazi-border-bottom': '1px solid var(--background-modifier-hover)' })
      volHeader.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin', 'mazi-v-padding-bottom', 'mazi-v-border-bottom')
      const volTitle = volHeader.createSpan()
      volTitle.textContent = `📚 ${volName} （${list.length} 章）`
      const volOutline = volHeader.createEl('button', { text: '📄 本卷大纲' })
      volOutline.title = '打开本卷的「大纲.md」，通看整卷设定'
      volOutline.setCssProps({ '--mazi-margin-left': 'auto', '--mazi-font-size': '12px', '--mazi-background': 'none', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-color': 'var(--text-muted)', '--mazi-cursor': 'pointer', '--mazi-padding': '2px 8px' })
      volOutline.addClass('mazi-v-margin-left', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-padding')
      volOutline.addEventListener('click', () => {
        void (async () => {
          try {
            const sample = list[0]
            if (!sample?.file.parent?.path) return
            const outline = await openVolumeOutline(this.app, sample.file)
            await this.app.workspace.getLeaf(false).openFile(outline)
          } catch (err) {
            new Notice(`打开失败：${(err as Error).message}`)
          }
        })()
      })
      const volRename = volHeader.createEl('button', { text: '✎' })
      volRename.title = '重命名卷'
      volRename.setCssProps({ '--mazi-font-size': '12px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-faint)', '--mazi-cursor': 'pointer' })
      volRename.addClass('mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor')
      volRename.addEventListener('click', () => this.renameVolume(list[0]))

      const cardGrid = container.createDiv()
      cardGrid.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-gap': '8px', '--mazi-position': 'relative' })
      cardGrid.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-gap', 'mazi-v-position')
      cardGrid.dataset.volume = volName

      cardGrid.addEventListener('dragover', (e) => {
        e.preventDefault()
        if (!this.draggedEntry || this.dragVolume !== volName) return
        const cards = Array.from(cardGrid.children).filter((c) => (c as HTMLElement).draggable) as HTMLElement[]
        if (cards.length === 0) return
        const last = cards[cards.length - 1]
        const rect = last.getBoundingClientRect()
        if (e.clientY > rect.bottom || e.clientX > rect.right) this.showGridEndIndicator(cardGrid)
      })
      cardGrid.addEventListener('dragleave', (e) => {
        if (!cardGrid.contains(e.relatedTarget as Node)) this.clearDropIndicator()
      })
      cardGrid.addEventListener('drop', (e) => {
        e.preventDefault()
        if (!this.draggedEntry || this.dragVolume !== volName) { this.clearDropIndicator(); return }
        if (this.dropIndicator && this.dropIndicator.dataset.pos === 'end') {
          const filteredList = this.entries.filter((x) => x.volumeName === volName)
          const last = filteredList[filteredList.length - 1]
          if (last && last.file.path !== this.draggedEntry.file.path) {
            void this.reorderChapters(volName, this.draggedEntry, last, false)
          }
        }
        this.clearDropIndicator()
      })

      for (const entry of list) this.renderCard(cardGrid, entry)
    }
  }

  private renderCard(parent: HTMLElement, entry: OutlineEntry): void {
    const card = parent.createDiv()
    card.draggable = true
    card.setCssProps({ '--mazi-background': '#2e2e2e', '--mazi-border': '1px solid var(--background-modifier-hover)', '--mazi-border-radius': '6px', '--mazi-padding': '12px 14px', '--mazi-cursor': 'grab', '--mazi-transition': 'border-color 120ms', '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-gap': '6px', '--mazi-position': 'relative' })
    card.addClass('mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-padding', 'mazi-v-cursor', 'mazi-v-transition', 'mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-gap', 'mazi-v-position')

    card.addEventListener('dragstart', (e) => {
      this.draggedEntry = entry
      this.dragVolume = entry.volumeName
      card.setCssProps({ '--mazi-opacity': '0.4' })
      card.addClass('mazi-v-opacity')
      e.dataTransfer?.setData('text/plain', entry.file.path)
    })
    card.addEventListener('dragend', () => {
      card.setCssProps({ '--mazi-opacity': '1' })
      card.addClass('mazi-v-opacity')
      this.clearDropIndicator()
      this.draggedEntry = null
      this.dragVolume = null
    })
    card.addEventListener('dragover', (e) => {
      e.preventDefault()
      if (!this.draggedEntry || this.draggedEntry.file.path === entry.file.path) return
      if (this.dragVolume !== entry.volumeName) return
      const rect = card.getBoundingClientRect()
      this.showCardDropIndicator(card, e.clientY < rect.top + rect.height / 2)
    })
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget as Node)) this.clearDropIndicator()
    })
    card.addEventListener('drop', (e) => {
      e.preventDefault()
      if (!this.draggedEntry || this.draggedEntry.file.path === entry.file.path) { this.clearDropIndicator(); return }
      if (this.dragVolume !== entry.volumeName) { this.clearDropIndicator(); return }
      const rect = card.getBoundingClientRect()
      void this.reorderChapters(entry.volumeName, this.draggedEntry, entry, e.clientY < rect.top + rect.height / 2)
      this.clearDropIndicator()
    })

    card.addEventListener('mouseenter', () => { card.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' })
    card.addClass('mazi-v-border-color') })
    card.addEventListener('mouseleave', () => { card.setCssProps({ '--mazi-border-color': 'var(--background-modifier-hover)' })
    card.addClass('mazi-v-border-color') })
    card.addEventListener('click', (e) => {
      if (this.draggedEntry) return
      const t = e.target as HTMLElement
      if (t.tagName === 'BUTTON') return
      void this.app.workspace.getLeaf(false).openFile(entry.file)
    })

    const titleRow = card.createDiv()
    titleRow.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px' })
    titleRow.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap')

    const name = titleRow.createDiv()
    name.textContent = entry.file.basename
    name.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '14px', '--mazi-color': 'var(--text-normal)', '--mazi-flex': '1', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
    name.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-flex', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')
    name.title = '点击卡片打开章节正文'

    const statusColor: Record<string, string> = {
      '未开始': 'var(--text-faint)',
      '写中': '#fa3',
      '已完成': '#4a4'
    }
    const statusBadge = titleRow.createEl('span')
    statusBadge.textContent = entry.status
    statusBadge.style.cssText = `font-size:11px;padding:2px 8px;border-radius:10px;background:${statusColor[entry.status] || 'var(--text-faint)'};color:var(--text-normal);flex-shrink:0;`

    const renameBtn = titleRow.createEl('button')
    renameBtn.textContent = '✎'
    renameBtn.title = '重命名章节'
    renameBtn.setCssProps({ '--mazi-font-size': '13px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-faint)', '--mazi-cursor': 'pointer', '--mazi-padding': '0', '--mazi-width': '20px', '--mazi-height': '20px', '--mazi-border-radius': '4px', '--mazi-display': 'inline-flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'center', '--mazi-opacity': '0', '--mazi-transition': 'opacity 120ms' })
    renameBtn.addClass('mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-padding', 'mazi-v-width', 'mazi-v-height', 'mazi-v-border-radius', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-opacity', 'mazi-v-transition')
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.renameChapter(entry)
    })
    card.addEventListener('mouseenter', () => { renameBtn.setCssProps({ '--mazi-opacity': '1' })
    renameBtn.addClass('mazi-v-opacity') })
    card.addEventListener('mouseleave', () => { renameBtn.setCssProps({ '--mazi-opacity': '0' })
    renameBtn.addClass('mazi-v-opacity') })

    const historyBtn = titleRow.createEl('button')
    historyBtn.textContent = '⏱'
    historyBtn.title = '历史版本'
    historyBtn.setCssProps({ '--mazi-font-size': '13px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-faint)', '--mazi-cursor': 'pointer', '--mazi-padding': '0', '--mazi-width': '20px', '--mazi-height': '20px', '--mazi-border-radius': '4px', '--mazi-display': 'inline-flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'center', '--mazi-opacity': '0', '--mazi-transition': 'opacity 120ms' })
    historyBtn.addClass('mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-padding', 'mazi-v-width', 'mazi-v-height', 'mazi-v-border-radius', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-opacity', 'mazi-v-transition')
    historyBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      void (async () => {
        const { SnapshotModal } = await import('../ui/snapshotModal')
        new SnapshotModal(this.app, this.plugin, entry.file).open()
      })()
    })
    card.addEventListener('mouseenter', () => { historyBtn.setCssProps({ '--mazi-opacity': '1' })
    historyBtn.addClass('mazi-v-opacity') })
    card.addEventListener('mouseleave', () => { historyBtn.setCssProps({ '--mazi-opacity': '0' })
    historyBtn.addClass('mazi-v-opacity') })

    const delBtn = titleRow.createEl('button')
    delBtn.textContent = '🗑'
    delBtn.title = '移到回收站'
    delBtn.setCssProps({ '--mazi-font-size': '13px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-faint)', '--mazi-cursor': 'pointer', '--mazi-padding': '0', '--mazi-width': '20px', '--mazi-height': '20px', '--mazi-border-radius': '4px', '--mazi-display': 'inline-flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'center', '--mazi-opacity': '0', '--mazi-transition': 'opacity 120ms' })
    delBtn.addClass('mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-padding', 'mazi-v-width', 'mazi-v-height', 'mazi-v-border-radius', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-opacity', 'mazi-v-transition')
    delBtn.addEventListener('mouseenter', () => { delBtn.setCssProps({ '--mazi-color': '#f66' })
    delBtn.addClass('mazi-v-color'); delBtn.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
    delBtn.addClass('mazi-v-background') })
    delBtn.addEventListener('mouseleave', () => { delBtn.setCssProps({ '--mazi-color': 'var(--text-faint)' })
    delBtn.addClass('mazi-v-color'); delBtn.setCssProps({ '--mazi-background': 'none' })
    delBtn.addClass('mazi-v-background') })
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.deleteChapter(entry)
    })
    card.addEventListener('mouseenter', () => { delBtn.setCssProps({ '--mazi-opacity': '1' })
    delBtn.addClass('mazi-v-opacity') })
    card.addEventListener('mouseleave', () => { delBtn.setCssProps({ '--mazi-opacity': '0' })
    delBtn.addClass('mazi-v-opacity') })

    const summary = card.createDiv()
    summary.textContent = entry.summary || '（暂无概要，点「写大纲」补上）'
    summary.setCssProps({ '--mazi-font-size': '13px', '--mazi-color': 'var(--text-muted)', '--mazi-line-height': '1.5', '--mazi-display': '-webkit-box', '--mazi--webkit-line-clamp': '2', '--mazi--webkit-box-orient': 'vertical', '--mazi-overflow': 'hidden' })
    summary.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-line-height', 'mazi-v-display', 'mazi-v--webkit-line-clamp', 'mazi-v--webkit-box-orient', 'mazi-v-overflow')

    const foot = card.createDiv()
    foot.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-margin-top': 'auto' })
    foot.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-top')

    if (entry.wordCount > 0) {
      const wc = foot.createEl('span')
      wc.textContent = `${entry.wordCount.toLocaleString()} 字`
      wc.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)' })
      wc.addClass('mazi-v-font-size', 'mazi-v-color')
    }

    // v1.21.2：单章 AI 提取入口已移除——顶部工具栏「✦ AI 提取大纲」配合起始章下拉+步进 1 章即可覆盖单章场景
    const editOutline = foot.createEl('button')
    editOutline.textContent = '📝 写大纲'
    editOutline.title = '编辑本章的概要/情节/伏笔/状态'
    editOutline.setCssProps({ '--mazi-margin-left': 'auto', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-cursor': 'pointer', '--mazi-padding': '0' })
    editOutline.addClass('mazi-v-margin-left', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-background', 'mazi-v-border', 'mazi-v-cursor', 'mazi-v-padding')
    editOutline.addEventListener('click', (e) => {
      e.stopPropagation()
      openChapterOutline(this.app, entry.file, () => this.scanAndRender())
    })

    card.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.showStatusMenu(card, entry)
    })
  }

  // ---------- 新建 / 重命名 ----------

  private async createChapter(): Promise<void> {
    const chapterRoot = this.plugin.chapterRootPath()
    const volumes = listVolumes(this.app, chapterRoot)
    if (volumes.length === 0) {
      new Notice('还没有卷，请先到章节树新建一卷')
      return
    }
    const doPrompt = (volumeName: string) => this.promptNewChapter(volumeName, chapterRoot)
    if (volumes.length === 1) {
      doPrompt(volumes[0].name)
      return
    }
    class PickVolume extends FuzzySuggestModal<string> {
      constructor(app: App, private names: string[], private onPick: (n: string) => void) {
        super(app)
        this.setPlaceholder('选择要放入的卷…')
      }
      getItems(): string[] { return this.names }
      getItemText(n: string): string { return n }
      onChooseItem(n: string): void { this.onPick(n) }
    }
    new PickVolume(this.app, volumes.map((v) => v.name), doPrompt).open()
  }

  private promptNewChapter(volumeName: string, chapterRoot: string): void {
    const existing = this.entries
      .filter((e) => e.volumeName === volumeName)
      .map((e) => e.file.basename)
    const suggestNum = nextOrder(existing)
    new TextPromptModal(this.app, {
      title: '新建章节',
      label: '章节名',
      placeholder: '例如：雨夜（序号与章号会自动生成）',
      defaultValue: '新章节',
      submitText: '创建',
      validate: (v) => {
        if (!v.trim()) return '请输入章节名'
        return null
      },
      onSubmit: (titleInput) => {
        const name = formatChapterName(suggestNum, titleInput.trim() || '新章节')
        if (existing.includes(name)) {
          new Notice('该卷下已有同名章节')
          return
        }
        void (async () => {
          try {
            const folder = this.app.vault.getAbstractFileByPath(
              `${chapterRoot.replace(/\/$/, '')}/${volumeName}`
            )
            if (!(folder instanceof TFolder)) throw new Error('找不到卷目录')
            const path = `${folder.path}/${name}.md`
            // 正文只放标题与正文，设定一律进本卷「大纲.md」
            const content = `# ${chapterTitle(name)}\n\n`
            const file = await this.app.vault.create(path, content)
            await syncVolumeChapters(this.app, folder.path, [name])
            await ensureOutlineLink(this.app, file)
            new Notice('已创建章节')
            await this.scanAndRender()
            await this.app.workspace.getLeaf(false).openFile(file)
          } catch (err) {
            new Notice(`创建失败：${(err as Error).message}`)
          }
        })()
      }
    }).open()
  }

  private renameChapter(entry: OutlineEntry): void {
    const parsed = parseName(entry.file.basename)
    new TextPromptModal(this.app, {
      title: '重命名章节',
      label: '章节名（只填标题，序号不变）',
      defaultValue: parsed.title || entry.file.basename,
      submitText: '重命名',
      validate: (v) => {
        if (!v.trim()) return '请输入名称'
        return null
      },
      onSubmit: (input) => {
        const order = parsed.order || 1
        const newName = normalizeChapterName(parseName(input.trim()).title, order)
        if (!input.trim() || newName === entry.file.basename) return
        if (this.entries.some((e) => e.file.basename === newName && e.file.path !== entry.file.path)) {
          new Notice('已有同名章节')
          return
        }
        void (async () => {
          try {
            const oldBasename = entry.file.basename
            const parentPath = entry.file.parent?.path ?? ''
            const newPath = `${parentPath}/${newName}.md`.replace(/^\/+/, '')
            await this.app.vault.rename(entry.file, newPath)
            // 兜底：Obsidian 通常会自动更新大纲里的 wiki 链接，没跟上时按旧名修正一次
            if (parentPath) {
              await renameChapterInVolume(this.app, parentPath, oldBasename, newName)
            }
            new Notice('已重命名章节')
            await this.scanAndRender()
          } catch (err) {
            new Notice(`重命名失败：${(err as Error).message}`)
          }
        })()
      }
    }).open()
  }

  // ---------- 删除 ----------

  private async deleteChapter(entry: OutlineEntry): Promise<void> {
    const ok = confirm(
      `确定删除章节「${entry.file.basename}」吗？\n\n它会先移到插件回收站，需要时可恢复。`
    )
    if (!ok) return
    try {
      await removeChapterFromVolume(this.app, entry.file)
      await this.plugin.recycleBinStore!.moveToBin(entry.file)
      new Notice('章节已移入回收站，本卷大纲里的对应段落已移除')
      await this.scanAndRender()
    } catch (err) {
      new Notice(`删除失败：${(err as Error).message}`)
    }
  }

  // ---------- 拖拽辅助 ----------

  private showCardDropIndicator(targetCard: HTMLElement, before: boolean): void {
    this.clearDropIndicator()
    const indicator = document.createElement('div')
    indicator.setCssProps({ '--mazi-position': 'absolute', '--mazi-height': '3px', '--mazi-background': 'var(--interactive-accent)', '--mazi-border-radius': '2px', '--mazi-left': '0', '--mazi-right': '0', '--mazi-z-index': '10', '--mazi-pointer-events': 'none' })
    indicator.addClass('mazi-v-position', 'mazi-v-height', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-left', 'mazi-v-right', 'mazi-v-z-index', 'mazi-v-pointer-events')
    indicator.setCssProps({ '--mazi-drop-top': before ? '-2px' : '', '--mazi-drop-bottom': before ? '' : '-2px' })
    indicator.addClass('mazi-v-drop-top', 'mazi-v-drop-bottom')
    targetCard.setCssProps({ '--mazi-position': 'relative' })
    targetCard.addClass('mazi-v-position')
    targetCard.appendChild(indicator)
    this.dropIndicator = indicator
  }

  private showGridEndIndicator(grid: HTMLElement): void {
    this.clearDropIndicator()
    const indicator = document.createElement('div')
    indicator.dataset.pos = 'end'
    indicator.setCssProps({ '--mazi-height': '4px', '--mazi-background': 'var(--interactive-accent)', '--mazi-border-radius': '2px', '--mazi-margin': '4px 0', '--mazi-pointer-events': 'none', '--mazi-width': '100%' })
    indicator.addClass('mazi-v-height', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-margin', 'mazi-v-pointer-events', 'mazi-v-width')
    grid.appendChild(indicator)
    this.dropIndicator = indicator
  }

  private clearDropIndicator(): void {
    if (this.dropIndicator && this.dropIndicator.parentNode) {
      this.dropIndicator.parentNode.removeChild(this.dropIndicator)
    }
    this.dropIndicator = null
  }

  /** 重命名卷：正文卷目录 + 大纲目录下的卷子目录一起改，避免设定失联 */
  private renameVolume(sample: OutlineEntry): void {
    const sourceFolder = sample.file.parent as TFolder | null
    if (!sourceFolder) return
    const oldVolumeName = sourceFolder.name
    const parsed = parseName(sourceFolder.name)
    new TextPromptModal(this.app, {
      title: '重命名卷',
      label: '卷名（只填标题，序号不变）',
      defaultValue: parsed.title || sourceFolder.name,
      submitText: '重命名',
      onSubmit: (input) => {
        const order = parsed.order || 1
        const newName = normalizeVolumeName(parseName(input.trim()).title, order)
        if (!input.trim() || newName === sourceFolder.name) return
        void (async () => {
          try {
            const newPath = `${sourceFolder.parent?.path ?? ''}/${newName}`.replace(/^\/+/, '')
            if (this.app.vault.getAbstractFileByPath(newPath)) {
              new Notice('重命名失败：目标卷已存在')
              return
            }
            await this.app.vault.rename(sourceFolder, newPath)
            // 同步大纲目录下的卷子目录
            try {
              await renameVolumeOutlineDir(this.app, oldVolumeName, newName)
            } catch (err) {
              console.warn('[outline] 同步大纲卷目录名失败', err)
            }
            new Notice('已重命名卷')
            await this.scanAndRender()
          } catch (err) {
            new Notice(`重命名失败：${(err as Error).message}`)
          }
        })()
      }
    }).open()
  }

  /** 重排同卷内章节：只改正文文件名，两阶段避免序号撞车，标题从改名前解析 */
  private async reorderChapters(
    volumeName: string,
    dragged: OutlineEntry,
    target: OutlineEntry,
    before: boolean
  ): Promise<void> {
    const list = this.entries.filter((e) => e.volumeName === volumeName)
    const draggedIdx = list.findIndex((e) => e.file.path === dragged.file.path)
    if (draggedIdx < 0) return
    list.splice(draggedIdx, 1)
    const targetIdx = list.findIndex((e) => e.file.path === target.file.path)
    if (targetIdx < 0) return
    const insertIdx = before ? targetIdx : targetIdx + 1
    list.splice(insertIdx, 0, dragged)

    const newIdx = insertIdx > draggedIdx ? insertIdx - 1 : insertIdx
    if (draggedIdx === newIdx) return

    try {
      const plans = list.map((entry) => ({
        title: parseName(entry.file.basename).title,
        oldBasename: entry.file.basename,
        file: entry.file,
        parent: entry.file.parent?.path ?? ''
      }))
      // 重排前预读本卷大纲数据：Obsidian 会自动改写 wiki 链接，重排后再读会对不上旧名
      const volPath = plans[0]?.parent || ''
      const preloaded = volPath ? await readVolumeOutlineMap(this.app, volPath) : undefined
      const pairs = plans.map((p, i) => ({
        oldBasename: p.oldBasename,
        newBasename: formatChapterName(i + 1, p.title)
      }))
      const tmpBase = (i: number) => `_tmp_${String(i).padStart(3, '0')}`

      for (let i = 0; i < plans.length; i++) {
        const p = plans[i]
        const tmp = `${p.parent}/${tmpBase(i)}-${p.title}.md`
        if (p.file.path !== tmp) await this.app.vault.rename(p.file, tmp)
      }
      for (let i = 0; i < plans.length; i++) {
        const p = plans[i]
        const tmp = `${p.parent}/${tmpBase(i)}-${p.title}.md`
        const newPath = `${p.parent}/${pairs[i].newBasename}.md`.replace(/^\/+/, '')
        const f = this.app.vault.getAbstractFileByPath(tmp) as TFile | null
        if (f && f.path !== newPath) await this.app.vault.rename(f, newPath)
      }
      // 按映射整篇重建卷大纲段落，内容用重排前的数据，标题改成新名
      if (volPath) await reorderVolumeOutline(this.app, volPath, pairs, preloaded)
      new Notice('顺序已更新')
      await this.scanAndRender()
    } catch (err) {
      new Notice(`排序失败：${(err as Error).message}`)
      await this.scanAndRender()
    }
  }

  private showStatusMenu(anchor: HTMLElement, entry: OutlineEntry): void {
    const menu = document.createElement('div')
    menu.setCssProps({ '--mazi-position': 'fixed', '--mazi-z-index': '1000', '--mazi-background': 'var(--interactive-normal)', '--mazi-border': '1px solid var(--background-modifier-border-hover)', '--mazi-border-radius': '6px', '--mazi-padding': '4px 0', '--mazi-box-shadow': '0 4px 16px rgba(0,0,0,0.4)', '--mazi-min-width': '120px' })
    menu.addClass('mazi-v-position', 'mazi-v-z-index', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-padding', 'mazi-v-box-shadow', 'mazi-v-min-width')

    for (const s of OUTLINE_STATUSES) {
      const item = menu.createDiv()
      item.textContent = s
      item.setCssProps({ '--mazi-padding': '6px 16px', '--mazi-font-size': '13px', '--mazi-color': 'var(--text-normal)', '--mazi-cursor': 'pointer' })
      item.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-cursor')
      if (s === entry.status) {
        item.setCssProps({ '--mazi-background': 'var(--interactive-hover)' })
        item.addClass('mazi-v-background')
        item.setCssProps({ '--mazi-color': 'var(--interactive-accent)' })
        item.addClass('mazi-v-color')
      }
      item.addEventListener('mouseenter', () => { item.setCssProps({ '--mazi-background': 'var(--interactive-hover)' })
      item.addClass('mazi-v-background') })
      item.addEventListener('mouseleave', () => { item.style.background = s === entry.status ? 'var(--interactive-hover)' : 'transparent' })
      item.addEventListener('click', async () => {
        if (menu.parentNode) document.body.removeChild(menu)
        if (s === entry.status) return
        await this.updateChapterStatus(entry, s)
      })
    }

    // 分隔线
    const sep = menu.createDiv()
    sep.setCssProps({ '--mazi-height': '1px', '--mazi-background': 'var(--background-modifier-border)', '--mazi-margin': '4px 0' })
    sep.addClass('mazi-v-height', 'mazi-v-background', 'mazi-v-margin')

    // 历史版本
    const historyItem = menu.createDiv()
    historyItem.textContent = '⏱ 历史版本'
    historyItem.setCssProps({ '--mazi-padding': '6px 16px', '--mazi-font-size': '13px', '--mazi-color': 'var(--text-normal)', '--mazi-cursor': 'pointer' })
    historyItem.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-cursor')
    historyItem.addEventListener('mouseenter', () => { historyItem.setCssProps({ '--mazi-background': 'var(--interactive-hover)' })
    historyItem.addClass('mazi-v-background') })
    historyItem.addEventListener('mouseleave', () => { historyItem.setCssProps({ '--mazi-background': 'transparent' })
    historyItem.addClass('mazi-v-background') })
    historyItem.addEventListener('click', () => {
      if (menu.parentNode) document.body.removeChild(menu)
      void (async () => {
        const { SnapshotModal } = await import('../ui/snapshotModal')
        new SnapshotModal(this.app, this.plugin, entry.file).open()
      })()
    })

    // 移到回收站
    const binItem = menu.createDiv()
    binItem.textContent = '🗑 移到回收站'
    binItem.setCssProps({ '--mazi-padding': '6px 16px', '--mazi-font-size': '13px', '--mazi-color': 'var(--text-error)', '--mazi-cursor': 'pointer' })
    binItem.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-cursor')
    binItem.addEventListener('mouseenter', () => { binItem.setCssProps({ '--mazi-background': 'var(--interactive-hover)' })
    binItem.addClass('mazi-v-background') })
    binItem.addEventListener('mouseleave', () => { binItem.setCssProps({ '--mazi-background': 'transparent' })
    binItem.addClass('mazi-v-background') })
    binItem.addEventListener('click', () => {
      if (menu.parentNode) document.body.removeChild(menu)
      void this.deleteChapter(entry)
    })

    document.body.appendChild(menu)
    const rect = anchor.getBoundingClientRect()
    menu.style.left = `${rect.left}px`
    menu.style.top = `${rect.bottom + 4}px`

    const close = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        if (menu.parentNode) document.body.removeChild(menu)
        document.removeEventListener('click', close)
        if (this.menuClickHandler === close) this.menuClickHandler = null
      }
    }
    if (this.menuClickHandler) document.removeEventListener('click', this.menuClickHandler)
    this.menuClickHandler = close
    window.setTimeout(() => {
      if (this.menuClickHandler === close) document.addEventListener('click', close)
    }, 0)
  }

  private async updateChapterStatus(entry: OutlineEntry, newStatus: string): Promise<void> {
    try {
      const current: ChapterOutlineData =
        (await readChapterOutlineFromVolume(this.app, entry.file)) || { ...EMPTY_OUTLINE }
      await writeChapterOutlineToVolume(this.app, entry.file, {
        ...current,
        status: newStatus
      })
      new Notice(`已标记为「${newStatus}」`)
      await this.scanAndRender()
    } catch (err) {
      new Notice(`更新失败：${(err as Error).message}`)
    }
  }

  // ---------- v1.21.0：AI 提取章节大纲 ----------

  private setAiProgress(text: string, active: boolean): void {
    this.aiProgressText = text
    this.paintAiProgress(text, active)
    this.updateAiExtractButton(active)
  }

  /** 进度区重绘：waiting 时显示三点跳动动画（样式见 mazi-ai-extract-progress） */
  private paintAiProgress(text: string, active: boolean): void {
    if (!this.aiProgressEl) return
    this.aiProgressEl.empty()
    this.aiProgressEl.classList.toggle('is-active', active)
    this.aiProgressEl.classList.add('mazi-ai-extract-progress')
    this.aiProgressEl.style.display = text ? '' : 'none'
    if (!text) return
    const dots = this.aiProgressEl.createSpan({ cls: 'mazi-ai-extract-dots' })
    dots.createSpan()
    dots.createSpan()
    dots.createSpan()
    this.aiProgressEl.createSpan({ cls: 'mazi-ai-extract-progress-text', text })
  }

  private updateAiExtractButton(active?: boolean): void {
    if (!this.aiExtractBtn) return
    if (typeof active === 'boolean') this.aiExtracting = active
    this.aiExtractBtn.textContent = this.aiExtracting ? '■ 停止提取' : '✦ AI 提取大纲'
  }

  private describeAiProgress(p: OutlineExtractProgress): string {
    const map: Record<OutlineExtractProgress['stage'], string> = {
      reading: '读取正文',
      requesting: '请求模型',
      parsing: '解析结果',
      done: '完成',
      failed: '失败'
    }
    let text = `AI 提取大纲 · ${p.index}/${p.total} · ${p.chapter} · ${map[p.stage]}`
    if (p.stage === 'failed' && p.error) text += `（${p.error.slice(0, 60)}）`
    return text
  }

  /** 按工具栏选章 + 步进提取（步进 1 章即单章场景，走内部单章分支） */
  private async runAiOutlineExtract(): Promise<void> {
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
    if (this.aiChapters.length === 0) {
      try { this.aiChapters = await this.plugin.chapterMetaStore!.scan() } catch { /* noop */ }
    }

    let startPath = this.aiSelectedPath
    if (!startPath) startPath = (await resolveCurrentChapter(this.plugin))?.file.path ?? ''
    const chapters: ChapterMeta[] = sliceChapters(this.aiChapters, startPath, this.aiStep)
    if (chapters.length === 0) {
      new Notice('没有可提取的正文章节：请先选一章或打开一个正文章节')
      return
    }

    const config: AiClientConfig = {
      apiBaseUrl: s.aiBaseUrl,
      model: s.aiModel,
      temperature: Math.min(s.aiTemperature, 0.3),
      maxOutputTokens: s.aiMaxOutputTokens
    }
    const controller = new AbortController()
    this.aiExtractAbort = controller
    this.updateAiExtractButton(true)
    this.setAiProgress(`准备提取 ${chapters.length} 章…`, true)

    try {
      let results
      if (chapters.length === 1) {
        const r = await extractOutlineFromChapter(this.plugin, config, key, chapters[0], {
          signal: controller.signal,
          onStage: (stage) => this.setAiProgress(this.describeAiProgress({ index: 1, total: 1, chapter: chapters[0].chapter, stage }), true)
        })
        results = [r]
      } else {
        const batch = await extractOutlineFromChapters(this.plugin, config, key, chapters, {
          signal: controller.signal,
          onProgress: (p) => this.setAiProgress(this.describeAiProgress(p), true)
        })
        results = batch.results
      }
      const ok = results.filter((r) => r.extracted).length
      const fail = results.length - ok
      const parts = [`提取完成：${ok}/${results.length} 章`]
      if (fail) parts.push(`${fail} 章失败已跳过`)
      this.setAiProgress(parts.join(' · '), false)
      if (ok === 0) {
        new Notice('未提取到可用的大纲三段')
        return
      }
      const scope = results.length === 1
        ? results[0].chapter.chapter
        : `${results[0].chapter.chapter} 起 ${results.length} 章`
      new ChapterOutlineExtractModal(this.plugin, results, scope).open()
    } catch (err) {
      if (err instanceof AiRequestAbortedError) {
        this.setAiProgress('已停止 AI 大纲提取', false)
        new Notice('已停止 AI 大纲提取')
      } else {
        this.setAiProgress('', false)
        new Notice(`AI 大纲提取失败：${err instanceof Error ? err.message : String(err)}`)
      }
    } finally {
      this.aiExtractAbort = null
      this.updateAiExtractButton(false)
    }
  }
}
