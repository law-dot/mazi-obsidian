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
      const files = this.app.vault
        .getMarkdownFiles()
        .filter(
          (f) =>
            f.path.startsWith(`${chapterRoot}/`) &&
            !isVolumeOutlinePath(f.path, chapterRoot)
        )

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
    top.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--background-modifier-border-hover);background:var(--background-secondary);'

    const title = top.createEl('div')
    title.textContent = '📋 章节大纲'
    title.style.cssText = 'font-weight:700;font-size:16px;color:var(--text-normal);margin-right:12px;'

    const addBtn = top.createEl('button', { text: '＋ 新建章节' })
    addBtn.title = '在正文中新建章节'
    addBtn.style.cssText = 'padding:5px 10px;border:1px solid var(--interactive-accent);border-radius:4px;background:var(--interactive-accent);color:var(--text-on-accent);cursor:pointer;font-size:13px;'
    addBtn.addEventListener('click', () => this.createChapter())

    const noteBtn = top.createEl('button', { text: '📝 新建大纲笔记' })
    noteBtn.title = '打开大纲笔记视图，用幕布式缩进写文字大纲，可把块转成章节卡片'
    noteBtn.style.cssText = 'padding:5px 10px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);cursor:pointer;font-size:13px;'
    noteBtn.addEventListener('click', () => void this.plugin.activateView(VIEW_TYPE_OUTLINE_NOTE))

    // v1.21.0：AI 提取章节大纲——批量入口（章节下拉 + 步进 + 提取/停止 + 进度）
    const aiExtractBtn = top.createEl('button', { text: '✦ AI 提取大纲' })
    aiExtractBtn.title = '从章节正文提取概要/情节/伏笔，确认后写入卷大纲'
    aiExtractBtn.style.cssText = 'padding:5px 10px;border:1px solid var(--interactive-accent);border-radius:4px;background:var(--interactive-normal);color:var(--interactive-accent);cursor:pointer;font-size:13px;'
    aiExtractBtn.addEventListener('click', () => void this.runAiOutlineExtract())
    this.aiExtractBtn = aiExtractBtn

    const chapterSel = top.createEl('select')
    chapterSel.title = '起始章节（默认当前章）'
    chapterSel.style.cssText = 'padding:5px 6px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);font-size:12px;max-width:170px;'
    chapterSel.createEl('option', { value: '', text: '起始章：当前文档' })
    for (const m of this.aiChapters) {
      chapterSel.createEl('option', { value: m.file.path, text: m.chapter })
    }
    chapterSel.value = this.aiSelectedPath
    chapterSel.addEventListener('change', () => { this.aiSelectedPath = chapterSel.value })
    this.aiChapterSel = chapterSel

    const stepSel = top.createEl('select')
    stepSel.title = '一次提取多少章'
    stepSel.style.cssText = 'padding:5px 6px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);font-size:12px;'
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
    searchInput.style.cssText = 'flex:1;min-width:140px;padding:6px 10px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);font-size:13px;'
    searchInput.value = this.searchKeyword
    searchInput.addEventListener('input', () => {
      this.searchKeyword = searchInput.value.trim().toLowerCase()
      this.render()
    })

    const filters = ['全部', ...OUTLINE_STATUSES]
    const filterRow = top.createDiv()
    filterRow.style.cssText = 'display:flex;gap:4px;margin-left:auto;'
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
    refreshBtn.style.cssText = 'padding:5px 10px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);cursor:pointer;font-size:14px;'
    refreshBtn.addEventListener('click', () => { void this.scanAndRender() })

    // v1.21.0：AI 提取进度条（常驻；等待模型时用跳动圆点动画，复用角色提取样式）
    const prog = root.createDiv({ cls: 'mazi-ai-extract-progress' })
    prog.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 16px;background:var(--background-secondary-alt);border-bottom:1px solid var(--background-modifier-border);'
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
    container.style.cssText = 'padding:12px 16px;overflow-y:auto;flex:1;'

    for (const [volName, list] of grouped) {
      const volHeader = container.createDiv()
      volHeader.style.cssText = 'display:flex;align-items:center;gap:6px;font-weight:700;font-size:15px;color:#bbb;margin:14px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--background-modifier-hover);'
      const volTitle = volHeader.createSpan()
      volTitle.textContent = `📚 ${volName} （${list.length} 章）`
      const volOutline = volHeader.createEl('button', { text: '📄 本卷大纲' })
      volOutline.title = '打开本卷的「大纲.md」，通看整卷设定'
      volOutline.style.cssText = 'margin-left:auto;font-size:12px;background:none;border:1px solid var(--background-modifier-border);border-radius:4px;color:var(--text-muted);cursor:pointer;padding:2px 8px;'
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
      volRename.style.cssText = 'font-size:12px;background:none;border:none;color:var(--text-faint);cursor:pointer;'
      volRename.addEventListener('click', () => this.renameVolume(list[0]))

      const cardGrid = container.createDiv()
      cardGrid.style.cssText = 'display:flex;flex-direction:column;gap:8px;position:relative;'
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
    card.style.cssText = 'background:#2e2e2e;border:1px solid var(--background-modifier-hover);border-radius:6px;padding:12px 14px;cursor:grab;transition:border-color 120ms;display:flex;flex-direction:column;gap:6px;position:relative;'

    card.addEventListener('dragstart', (e) => {
      this.draggedEntry = entry
      this.dragVolume = entry.volumeName
      card.style.opacity = '0.4'
      e.dataTransfer?.setData('text/plain', entry.file.path)
    })
    card.addEventListener('dragend', () => {
      card.style.opacity = '1'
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

    card.addEventListener('mouseenter', () => { card.style.borderColor = 'var(--interactive-accent)' })
    card.addEventListener('mouseleave', () => { card.style.borderColor = 'var(--background-modifier-hover)' })
    card.addEventListener('click', (e) => {
      if (this.draggedEntry) return
      const t = e.target as HTMLElement
      if (t.tagName === 'BUTTON') return
      void this.app.workspace.getLeaf(false).openFile(entry.file)
    })

    const titleRow = card.createDiv()
    titleRow.style.cssText = 'display:flex;align-items:center;gap:6px;'

    const name = titleRow.createDiv()
    name.textContent = entry.file.basename
    name.style.cssText = 'font-weight:600;font-size:14px;color:var(--text-normal);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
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
    renameBtn.style.cssText = 'font-size:13px;background:none;border:none;color:var(--text-faint);cursor:pointer;padding:0;width:20px;height:20px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;opacity:0;transition:opacity 120ms;'
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.renameChapter(entry)
    })
    card.addEventListener('mouseenter', () => { renameBtn.style.opacity = '1' })
    card.addEventListener('mouseleave', () => { renameBtn.style.opacity = '0' })

    const historyBtn = titleRow.createEl('button')
    historyBtn.textContent = '⏱'
    historyBtn.title = '历史版本'
    historyBtn.style.cssText = 'font-size:13px;background:none;border:none;color:var(--text-faint);cursor:pointer;padding:0;width:20px;height:20px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;opacity:0;transition:opacity 120ms;'
    historyBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      void (async () => {
        const { SnapshotModal } = await import('../ui/snapshotModal')
        new SnapshotModal(this.app, this.plugin, entry.file).open()
      })()
    })
    card.addEventListener('mouseenter', () => { historyBtn.style.opacity = '1' })
    card.addEventListener('mouseleave', () => { historyBtn.style.opacity = '0' })

    const delBtn = titleRow.createEl('button')
    delBtn.textContent = '🗑'
    delBtn.title = '移到回收站'
    delBtn.style.cssText = 'font-size:13px;background:none;border:none;color:var(--text-faint);cursor:pointer;padding:0;width:20px;height:20px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;opacity:0;transition:opacity 120ms;'
    delBtn.addEventListener('mouseenter', () => { delBtn.style.color = '#f66'; delBtn.style.background = 'var(--background-modifier-hover)' })
    delBtn.addEventListener('mouseleave', () => { delBtn.style.color = 'var(--text-faint)'; delBtn.style.background = 'none' })
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.deleteChapter(entry)
    })
    card.addEventListener('mouseenter', () => { delBtn.style.opacity = '1' })
    card.addEventListener('mouseleave', () => { delBtn.style.opacity = '0' })

    const summary = card.createDiv()
    summary.textContent = entry.summary || '（暂无概要，点「写大纲」补上）'
    summary.style.cssText = 'font-size:13px;color:var(--text-muted);line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;'

    const foot = card.createDiv()
    foot.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:auto;'

    if (entry.wordCount > 0) {
      const wc = foot.createEl('span')
      wc.textContent = `${entry.wordCount.toLocaleString()} 字`
      wc.style.cssText = 'font-size:12px;color:var(--text-muted);'
    }

    // v1.21.0：单章 AI 提取入口（与「写大纲」并排）
    const aiExtractOne = foot.createEl('button')
    aiExtractOne.textContent = '✦ AI 提取'
    aiExtractOne.title = '从本章正文提取概要/情节/伏笔，逐段确认后写入卷大纲'
    aiExtractOne.style.cssText = 'margin-left:auto;font-size:12px;color:var(--interactive-accent);background:none;border:none;cursor:pointer;padding:0;'
    aiExtractOne.addEventListener('click', (e) => {
      e.stopPropagation()
      void this.runAiOutlineExtract(entry.file.path)
    })

    const editOutline = foot.createEl('button')
    editOutline.textContent = '📝 写大纲'
    editOutline.title = '编辑本章的概要/情节/伏笔/状态'
    editOutline.style.cssText = 'font-size:12px;color:var(--text-muted);background:none;border:none;cursor:pointer;padding:0;'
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
    indicator.style.cssText = 'position:absolute;height:3px;background:var(--interactive-accent);border-radius:2px;left:0;right:0;z-index:10;pointer-events:none;'
    indicator.style[before ? 'top' : 'bottom'] = '-2px'
    targetCard.style.position = 'relative'
    targetCard.appendChild(indicator)
    this.dropIndicator = indicator
  }

  private showGridEndIndicator(grid: HTMLElement): void {
    this.clearDropIndicator()
    const indicator = document.createElement('div')
    indicator.dataset.pos = 'end'
    indicator.style.cssText = 'height:4px;background:var(--interactive-accent);border-radius:2px;margin:4px 0;pointer-events:none;width:100%;'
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
    menu.style.cssText = 'position:fixed;z-index:1000;background:var(--interactive-normal);border:1px solid var(--background-modifier-border-hover);border-radius:6px;padding:4px 0;box-shadow:0 4px 16px rgba(0,0,0,0.4);min-width:120px;'

    for (const s of OUTLINE_STATUSES) {
      const item = menu.createDiv()
      item.textContent = s
      item.style.cssText = 'padding:6px 16px;font-size:13px;color:var(--text-normal);cursor:pointer;'
      if (s === entry.status) {
        item.style.background = 'var(--interactive-hover)'
        item.style.color = 'var(--interactive-accent)'
      }
      item.addEventListener('mouseenter', () => { item.style.background = 'var(--interactive-hover)' })
      item.addEventListener('mouseleave', () => { item.style.background = s === entry.status ? 'var(--interactive-hover)' : 'transparent' })
      item.addEventListener('click', async () => {
        if (menu.parentNode) document.body.removeChild(menu)
        if (s === entry.status) return
        await this.updateChapterStatus(entry, s)
      })
    }

    // 分隔线
    const sep = menu.createDiv()
    sep.style.cssText = 'height:1px;background:var(--background-modifier-border);margin:4px 0;'

    // 历史版本
    const historyItem = menu.createDiv()
    historyItem.textContent = '⏱ 历史版本'
    historyItem.style.cssText = 'padding:6px 16px;font-size:13px;color:var(--text-normal);cursor:pointer;'
    historyItem.addEventListener('mouseenter', () => { historyItem.style.background = 'var(--interactive-hover)' })
    historyItem.addEventListener('mouseleave', () => { historyItem.style.background = 'transparent' })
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
    binItem.style.cssText = 'padding:6px 16px;font-size:13px;color:var(--text-error);cursor:pointer;'
    binItem.addEventListener('mouseenter', () => { binItem.style.background = 'var(--interactive-hover)' })
    binItem.addEventListener('mouseleave', () => { binItem.style.background = 'transparent' })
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

  /** singlePath 传入则只提取该章（卡片单章入口）；否则按工具栏选章+步进批量提取 */
  private async runAiOutlineExtract(singlePath?: string): Promise<void> {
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

    let chapters: ChapterMeta[]
    if (singlePath) {
      const hit = this.aiChapters.find((m) => m.file.path === singlePath)
      chapters = hit ? [hit] : []
    } else {
      let startPath = this.aiSelectedPath
      if (!startPath) startPath = (await resolveCurrentChapter(this.plugin))?.file.path ?? ''
      chapters = sliceChapters(this.aiChapters, startPath, this.aiStep)
    }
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
