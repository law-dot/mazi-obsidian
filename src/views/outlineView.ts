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
import {
  createOutlineAndChapter,
  findChapterForOutline,
  listVolumes,
  renameChapterEverywhere,
  renameOutlineEverywhere,
  renameOutlineVolumeEverywhere,
  renameVolumeEverywhere
} from '../utils/chapterOutlineSync'
import {
  formatChapterName,
  normalizeChapterName,
  normalizeVolumeName,
  parseName
} from '../utils/chapterNaming'
import { VIEW_TYPE_CHAPTER_TREE } from './chapterTreeView'

export const VIEW_TYPE_OUTLINE = 'mazi-outline'

interface OutlineEntry {
  file: TFile // 大纲文件（内容容器：概要/情节/伏笔/状态/字数）
  chapter: TFile | null // 关联正文文件（标题与卷名的唯一来源）
  chapterPath: string
  status: string
  wordCount: number
  summary: string // 从正文里 ## 概要 段落提取
  volumeName: string // 所属卷（优先取正文所在卷目录名）
  chapterOrder: string // 从正文文件名前缀提取排序号
}

function extractSummary(body: string): string {
  // 找到 ## 概要 段落，提取到下一个 ## 或文件末尾
  const match = body.match(/##\s*概要\s*\n([\s\S]*?)(?=\n##\s|$)/)
  if (!match) return ''
  return match[1].trim().replace(/^[(\[（]/, '').replace(/[)）\]]$/, '').replace(/^（|）$/g, '')
}

/** 当 Obsidian metadataCache 无法解析 frontmatter 时（比如写坏了），手动用正则提取 */
function parseFrontmatterManually(body: string): Record<string, any> | null {
  // 尝试找 --- 开头... 或者 === 开头的损坏版
  const m = body.match(/^-{3,}\n([\s\S]*?)\n(?:-{3,}|={3,})\n/)
  if (!m) return null
  const block = m[1]
  const result: Record<string, any> = {}
  for (const line of block.split('\n')) {
    const kv = line.match(/^([A-Za-z_\-]+)\s*:\s*"?([^"]*)"?$/)
    if (kv) {
      const key = kv[1]
      let val: any = kv[2]
      if (key === 'wordCount') val = parseInt(val, 10) || 0
      result[key] = val
    }
  }
  return result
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
  /** 右键菜单的全局点击监听，关闭面板时必须解绑 */
  private menuClickHandler: ((ev: MouseEvent) => void) | null = null

  // 拖拽状态
  private draggedEntry: OutlineEntry | null = null
  private dragVolume: string | null = null
  private dropIndicator: HTMLDivElement | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return VIEW_TYPE_OUTLINE
  }
  getDisplayText(): string {
    return '大纲总览'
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
      if (f instanceof TFile && f.extension === 'md' && this.isOutlineFile(f)) {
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

  private isOutlineFile(file: TFile): boolean {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
    return fm?.['mazi-type'] === 'outline'
  }

  private async scanAndRender(): Promise<void> {
    try {
      this.entries = []
      const outlineRoot = this.plugin.data.settings.outlineRoot || '小说/大纲'
      const chapterRoot = this.plugin.chapterRootPath()
      const files = this.app.vault.getMarkdownFiles()

      for (const f of files) {
        // 只扫描 outlineRoot 下的文件
        if (!f.path.startsWith(`${outlineRoot}/`)) continue

        let fm = this.app.metadataCache.getFileCache(f)?.frontmatter
        let body = ''

        // 如果 metadataCache 没解析出 frontmatter（比如格式损坏），手动读文件用正则解析
        if (!fm) {
          try {
            body = await this.app.vault.read(f)
            const manual = parseFrontmatterManually(body)
            if (!manual) continue
            fm = manual
          } catch { continue }
        } else {
          // 确认是不是大纲（兼容旧文件没 mazi-type 的情况）
          if (!fm['mazi-type']) {
            fm['mazi-type'] = 'outline'
          }
        }

        if (!body) {
          try { body = await this.app.vault.read(f) } catch { body = '' }
        }

        // 关联正文 = 标题/卷名/序号的唯一来源；用带「同卷同序号」回退的查找，
        // 即使 chapterPath 已失联、标题不同步，也能重新关联上。
        const chapter = findChapterForOutline(this.app, f, chapterRoot)
        const titleSource = chapter ?? f // 没有正文时退回大纲文件本身，避免面板空白

        const afterRoot = titleSource.path.startsWith(`${chapterRoot}/`)
          ? titleSource.path.slice(chapterRoot.length + 1)
          : f.path.startsWith(`${outlineRoot}/`)
            ? f.path.slice(outlineRoot.length + 1)
            : f.path
        const parts = afterRoot.split('/')
        const volumeName = parts.length > 1 ? parts[0] : '未知'

        this.entries.push({
          file: f,
          chapter,
          chapterPath: (fm['chapterPath'] as string) || (chapter?.path ?? ''),
          status: fm['status'] as string || '未开始',
          wordCount: (fm['wordCount'] as number) || 0,
          summary: extractSummary(body),
          volumeName,
          chapterOrder: titleSource.basename
        })
      }

      // 排序：先按卷前缀，再按章节前缀
      this.entries.sort((a, b) => {
        const na = leadingNumber(a.volumeName)
        const nb = leadingNumber(b.volumeName)
        if (na !== nb) return na - nb
        if (a.volumeName !== b.volumeName) return a.volumeName.localeCompare(b.volumeName, 'zh-CN')
        const ca = leadingNumber(a.chapterOrder)
        const cb = leadingNumber(b.chapterOrder)
        return ca - cb
      })

      this.render()
    } catch (err) {
      console.error('[outline] scanAndRender FAILED', err)
    }
  }

  private render(): void {
    const root = this.contentEl
    root.empty()

    // 顶部工具栏 —— 全 inline style
    const top = root.createDiv()
    top.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--background-modifier-border-hover);background:var(--background-secondary);'

    const title = top.createEl('div')
    title.textContent = '📋 大纲总览'
    title.style.cssText = 'font-weight:700;font-size:16px;color:var(--text-normal);margin-right:12px;'

    const addBtn = top.createEl('button', { text: '＋ 新建大纲' })
    addBtn.title = '新建大纲，并自动创建同名章节'
    addBtn.style.cssText = 'padding:5px 10px;border:1px solid var(--interactive-accent);border-radius:4px;background:var(--interactive-accent);color:var(--text-on-accent);cursor:pointer;font-size:13px;'
    addBtn.addEventListener('click', () => this.createOutline())

    // 搜索
    const searchInput = top.createEl('input')
    searchInput.type = 'text'
    searchInput.placeholder = '搜索章节名、概要、备注…'
    searchInput.style.cssText = 'flex:1;min-width:140px;padding:6px 10px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);font-size:13px;'
    searchInput.value = this.searchKeyword
    searchInput.addEventListener('input', () => {
      this.searchKeyword = searchInput.value.trim().toLowerCase()
      this.render()
    })

    // 状态筛选
    const filters = ['全部', '未开始', '写中', '已完成']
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

    // 筛选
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

    // 空态
    if (filtered.length === 0) {
      renderEmptyGuide(root, {
        icon: '📭',
        title: '还没有大纲',
        desc: '这一页按卷、按章管理每章的大纲（概要、情节、伏笔）。大纲写好了，写正文就有方向。',
        firstStep: '去章节树新建一卷、一章，大纲会自动建好；也可以给已有章节补写大纲。',
        action: {
          label: '去章节树',
          onClick: () => void this.plugin.activateView(VIEW_TYPE_CHAPTER_TREE)
        }
      })
      return
    }

    // 按卷分组
    const grouped = new Map<string, OutlineEntry[]>()
    for (const e of filtered) {
      const list = grouped.get(e.volumeName) || []
      list.push(e)
      grouped.set(e.volumeName, list)
    }

    // 渲染分组 + 卡片
    const container = root.createDiv()
    container.style.cssText = 'padding:12px 16px;overflow-y:auto;flex:1;'

    for (const [volName, list] of grouped) {
      const volHeader = container.createDiv()
      volHeader.style.cssText = 'display:flex;align-items:center;gap:6px;font-weight:700;font-size:15px;color:#bbb;margin:14px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--background-modifier-hover);'
      const volTitle = volHeader.createSpan()
      volTitle.textContent = `📚 ${volName} （${list.length} 章）`
      const volRename = volHeader.createEl('button', { text: '✎' })
      volRename.title = '重命名卷（大纲卷目录会一起改）'
      volRename.style.cssText = 'font-size:12px;background:none;border:none;color:var(--text-faint);cursor:pointer;'
      volRename.addEventListener('click', () => this.renameVolume(list[0]))

      const cardGrid = container.createDiv()
      cardGrid.style.cssText = 'display:flex;flex-direction:column;gap:8px;position:relative;'
      cardGrid.dataset.volume = volName

      // 支持拖到末尾（grid 空隙）
      cardGrid.addEventListener('dragover', (e) => {
        e.preventDefault()
        if (!this.draggedEntry) return
        if (this.dragVolume !== volName) return
        // 找到最后一张卡，插到它后面
        const cards = Array.from(cardGrid.children).filter((c) => (c as HTMLElement).draggable) as HTMLElement[]
        if (cards.length === 0) return
        const last = cards[cards.length - 1]
        const rect = last.getBoundingClientRect()
        if (e.clientY > rect.bottom || e.clientX > rect.right) {
          this.showGridEndIndicator(cardGrid)
        }
      })
      cardGrid.addEventListener('dragleave', (e) => {
        if (!cardGrid.contains(e.relatedTarget as Node)) this.clearDropIndicator()
      })
      cardGrid.addEventListener('drop', (e) => {
        e.preventDefault()
        if (!this.draggedEntry || this.dragVolume !== volName) { this.clearDropIndicator(); return }
        // 如果 indicator 在末尾，插到最后
        if (this.dropIndicator && this.dropIndicator.dataset.pos === 'end') {
          const filteredList = this.entries.filter((x) => x.volumeName === volName)
          const last = filteredList[filteredList.length - 1]
          if (last && last.file.path !== this.draggedEntry.file.path) {
            void this.reorderOutlines(volName, this.draggedEntry, last, false)
          }
        }
        this.clearDropIndicator()
      })

      for (const entry of list) {
        this.renderCard(cardGrid, entry)
      }
    }
  }

  private renderCard(parent: HTMLElement, entry: OutlineEntry): void {
    const card = parent.createDiv()
    card.draggable = true
    card.style.cssText = 'background:#2e2e2e;border:1px solid var(--background-modifier-hover);border-radius:6px;padding:12px 14px;cursor:grab;transition:border-color 120ms;display:flex;flex-direction:column;gap:6px;position:relative;'

    // ====== 拖拽事件 ======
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
      const before = e.clientY < rect.top + rect.height / 2
      this.showCardDropIndicator(card, before)
    })
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget as Node)) this.clearDropIndicator()
    })
    card.addEventListener('drop', (e) => {
      e.preventDefault()
      if (!this.draggedEntry || this.draggedEntry.file.path === entry.file.path) { this.clearDropIndicator(); return }
      if (this.dragVolume !== entry.volumeName) { this.clearDropIndicator(); return }
      const rect = card.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      void this.reorderOutlines(entry.volumeName, this.draggedEntry, entry, before)
      this.clearDropIndicator()
    })
    // ====== 拖拽结束 ======

    card.addEventListener('mouseenter', () => { card.style.borderColor = 'var(--interactive-accent)' })
    card.addEventListener('mouseleave', () => { card.style.borderColor = 'var(--background-modifier-hover)' })
    card.addEventListener('click', (e) => {
      // 如果在拖拽中不触发
      if (this.draggedEntry) return
      // 如果点击到按钮也不触发
      const t = e.target as HTMLElement
      if (t.tagName === 'BUTTON') return
      // 看板卡片即正文链接：点卡片打开正文（标题的唯一来源）
      void this.app.workspace.getLeaf(false).openFile(entry.chapter ?? entry.file)
    })

    // 标题行：章节名（读正文）+ 状态 + 删除按钮
    const titleRow = card.createDiv()
    titleRow.style.cssText = 'display:flex;align-items:center;gap:6px;'

    const name = titleRow.createDiv()
    name.textContent = entry.chapter?.basename ?? entry.file.basename
    name.style.cssText = 'font-weight:600;font-size:14px;color:var(--text-normal);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
    name.title = '标题来自章节正文，正文改名后这里自动更新'

    const statusColor: Record<string, string> = {
      '未开始': 'var(--text-faint)',
      '写中': '#fa3',
      '已完成': '#4a4'
    }
    const statusBadge = titleRow.createEl('span')
    statusBadge.textContent = entry.status
    statusBadge.style.cssText = `font-size:11px;padding:2px 8px;border-radius:10px;background:${statusColor[entry.status] || 'var(--text-faint)'};color:var(--text-normal);flex-shrink:0;`

    // 重命名按钮（hover 显示）——直接改正文名（唯一标题源），大纲随正文
    const renameBtn = titleRow.createEl('button')
    renameBtn.textContent = '✎'
    renameBtn.title = '重命名章节（大纲标题会自动跟上）'
    renameBtn.style.cssText = 'font-size:13px;background:none;border:none;color:var(--text-faint);cursor:pointer;padding:0;width:20px;height:20px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;opacity:0;transition:opacity 120ms;'
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.renameChapterFromOutline(entry)
    })
    card.addEventListener('mouseenter', () => { renameBtn.style.opacity = '1' })
    card.addEventListener('mouseleave', () => { renameBtn.style.opacity = '0' })

    // 删除按钮（hover 显示）
    const delBtn = titleRow.createEl('button')
    delBtn.textContent = '🗑'
    delBtn.title = '删除大纲'
    delBtn.style.cssText = 'font-size:13px;background:none;border:none;color:var(--text-faint);cursor:pointer;padding:0;width:20px;height:20px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;opacity:0;transition:opacity 120ms;'
    delBtn.addEventListener('mouseenter', () => { delBtn.style.color = '#f66'; delBtn.style.background = 'var(--background-modifier-hover)' })
    delBtn.addEventListener('mouseleave', () => { delBtn.style.color = 'var(--text-faint)'; delBtn.style.background = 'none' })
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.deleteOutline(entry)
    })
    card.addEventListener('mouseenter', () => { delBtn.style.opacity = '1' })
    card.addEventListener('mouseleave', () => { delBtn.style.opacity = '0' })

    // 概要
    const summary = card.createDiv()
    summary.textContent = entry.summary || '（暂无概要）'
    summary.style.cssText = 'font-size:13px;color:var(--text-muted);line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;'

    // 底部：字数 + 跳转章节
    const foot = card.createDiv()
    foot.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:auto;'

    if (entry.wordCount > 0) {
      const wc = foot.createEl('span')
      wc.textContent = `${entry.wordCount.toLocaleString()} 字`
      wc.style.cssText = 'font-size:12px;color:var(--text-muted);'
    }

    // 点卡片打开正文；这个按钮打开大纲文件本身，用来写概要/情节/伏笔
    const editOutline = foot.createEl('button')
    editOutline.textContent = '📝 写大纲'
    editOutline.title = '打开大纲文件，编辑概要/情节/伏笔'
    editOutline.style.cssText = 'margin-left:auto;font-size:12px;color:var(--interactive-accent);background:none;border:none;cursor:pointer;padding:0;'
    editOutline.addEventListener('click', (e) => {
      e.stopPropagation()
      void this.app.workspace.getLeaf(false).openFile(entry.file)
    })

    // 右键快速改状态
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.showStatusMenu(card, entry)
    })
  }

  // ---------- 新建 / 重命名 ----------

  /** 在大纲面板新建：若无卷则提示先去章节树；有多个卷时让用户选 */
  private async createOutline(): Promise<void> {
    const chapterRoot = this.plugin.chapterRootPath()
    const volumes = listVolumes(this.app, chapterRoot)
    if (volumes.length === 0) {
      new Notice('还没有卷，请先到章节树新建一卷')
      return
    }
    const doPrompt = (volumeName: string) => this.promptNewOutline(volumeName, chapterRoot)
    if (volumes.length === 1) {
      doPrompt(volumes[0].name)
      return
    }
    // 多卷：用 Obsidian 原生选择弹窗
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

  private promptNewOutline(volumeName: string, chapterRoot: string): void {
    const outlineRoot = this.plugin.data.settings.outlineRoot || '小说/大纲'
    const existing = this.entries
      .filter((e) => e.volumeName === volumeName)
      .map((e) => e.chapter?.basename ?? e.file.basename)
    const suggestNum = existing.length + 1
    new TextPromptModal(this.app, {
      title: '新建大纲',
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
          new Notice('该卷下已有同名大纲/章节')
          return
        }
        void (async () => {
          try {
            await createOutlineAndChapter(
              this.app,
              outlineRoot,
              chapterRoot,
              volumeName,
              name
            )
            new Notice('已创建大纲和同名章节')
            this.scanAndRender()
          } catch (err) {
            new Notice(`创建失败：${(err as Error).message}`)
          }
        })()
      }
    }).open()
  }

  /**
   * 从大纲面板改名：直接改正文名（唯一标题源），大纲随之更新。
   * 没有关联正文时，退回只改大纲文件名，避免面板里卡死无法改名。
   */
  private renameChapterFromOutline(entry: OutlineEntry): void {
    const chapterRoot = this.plugin.chapterRootPath()
    const outlineRoot = this.plugin.data.settings.outlineRoot || '小说/大纲'
    const source = entry.chapter ?? entry.file
    const parsed = parseName(source.basename)
    const isChapter = !!entry.chapter
    new TextPromptModal(this.app, {
      title: isChapter ? '重命名章节' : '重命名大纲',
      label: '标题（只填标题，序号不变）',
      defaultValue: parsed.title || source.basename,
      submitText: '重命名',
      validate: (v) => {
        if (!v.trim()) return '请输入名称'
        return null
      },
      onSubmit: (input) => {
        const order = parsed.order || 1
        const newName = normalizeChapterName(parseName(input.trim()).title, order)
        if (!input.trim() || newName === source.basename) return
        const clash = this.entries.some(
          (e) => (e.chapter?.basename ?? e.file.basename) === newName && e.file.path !== entry.file.path
        )
        if (clash) {
          new Notice('已有同名章节')
          return
        }
        void (async () => {
          try {
            const ok = isChapter
              ? await renameChapterEverywhere(this.app, entry.chapter!, newName, outlineRoot)
              : await renameOutlineEverywhere(this.app, entry.file, newName, chapterRoot)
            if (ok) new Notice(isChapter ? '已重命名章节（大纲标题已同步）' : '已重命名大纲')
            else new Notice('重命名失败：同名文件已存在')
            this.scanAndRender()
          } catch (err) {
            new Notice(`重命名失败：${(err as Error).message}`)
          }
        })()
      }
    }).open()
  }

  // ---------- 删除 ----------

  private async deleteOutline(entry: OutlineEntry): Promise<void> {
    const ok = confirm(
      `确定删除「${entry.chapter?.basename ?? entry.file.basename}」的大纲吗？\n\n此操作只会删除大纲文件，不会删除对应的章节正文。`
    )
    if (!ok) return
    try {
      await this.app.vault.delete(entry.file)
      new Notice('大纲已删除')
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
    if (before) {
      indicator.style.top = '-2px'
    } else {
      indicator.style.bottom = '-2px'
    }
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

  /** 重命名卷（从大纲总览发起）：以正文卷目录为源，只填标题，序号不变，联动大纲卷目录 */
  private renameVolume(sample: OutlineEntry): void {
    // 正文卷目录为标题源；找不到正文时退回大纲卷目录
    const outlineRoot = this.plugin.data.settings.outlineRoot || '小说/大纲'
    const sourceFolder = (sample.chapter?.parent ?? sample.file.parent) as TFolder | null
    if (!sourceFolder) return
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
            const isChapterFolder = !!sample.chapter
            const ok = isChapterFolder
              ? await renameVolumeEverywhere(this.app, sourceFolder, newName, outlineRoot)
              : await renameOutlineVolumeEverywhere(this.app, sourceFolder, newName, this.plugin.chapterRootPath())
            if (ok) new Notice('已重命名卷')
            else new Notice('重命名失败：目标卷已存在')
            this.scanAndRender()
          } catch (err) {
            new Notice(`重命名失败：${(err as Error).message}`)
          }
        })()
      }
    }).open()
  }

  /** 重排同卷内的大纲条目：两阶段重命名避免序号撞车，同步大纲+章节+chapterPath */
  private async reorderOutlines(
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

    const oldIdx = draggedIdx
    const newIdx = insertIdx > draggedIdx ? insertIdx - 1 : insertIdx
    if (oldIdx === newIdx) return

    const chapterRoot = this.plugin.chapterRootPath()
    try {
      // 改名【前】解析每张卡的纯标题与关联章节（此时 chapterPath / 同卷同名都还有效）
      const plans = list.map((entry) => ({
        title: parseName(entry.chapter?.basename ?? entry.file.basename).title,
        outline: entry.file,
        chapter: entry.chapter ?? findChapterForOutline(this.app, entry.file, chapterRoot),
        outlineParent: entry.file.parent?.path ?? ''
      }))
      const tmpBase = (i: number) => `_tmp_${String(i).padStart(3, '0')}`

      // 阶段 1：大纲与章节都改成临时名，避免序号撞车
      for (let i = 0; i < plans.length; i++) {
        const p = plans[i]
        const outlineTmp = `${p.outlineParent}/${tmpBase(i)}-${p.title}.md`
        if (p.outline.path !== outlineTmp) await this.app.vault.rename(p.outline, outlineTmp)
        if (p.chapter) {
          const chapterTmp = `${p.chapter.parent?.path ?? ''}/${tmpBase(i)}-${p.title}.md`
          if (p.chapter.path !== chapterTmp) await this.app.vault.rename(p.chapter, chapterTmp)
        }
      }

      // 阶段 2：按新顺序生成目标名（含中文章号）+ 更新 chapterPath
      for (let i = 0; i < plans.length; i++) {
        const p = plans[i]
        const newBase = formatChapterName(i + 1, p.title)
        const outlineTmp = `${p.outlineParent}/${tmpBase(i)}-${p.title}.md`
        const newOutlinePath = `${p.outlineParent}/${newBase}.md`
        const outlineFile = this.app.vault.getAbstractFileByPath(outlineTmp) as TFile | null
        if (outlineFile && outlineFile.path !== newOutlinePath) {
          await this.app.vault.rename(outlineFile, newOutlinePath)
        }

        let newChapterPath = ''
        if (p.chapter) {
          const chapterTmp = `${p.chapter.parent?.path ?? ''}/${tmpBase(i)}-${p.title}.md`
          const chapterFile = this.app.vault.getAbstractFileByPath(chapterTmp) as TFile | null
          if (chapterFile) {
            newChapterPath = `${chapterFile.parent?.path ?? ''}/${newBase}.md`.replace(/^\/+/, '')
            if (chapterFile.path !== newChapterPath) await this.app.vault.rename(chapterFile, newChapterPath)
          }
        }

        try {
          const final = this.app.vault.getAbstractFileByPath(newOutlinePath) as TFile | null
          if (final && newChapterPath) {
            const text = await this.app.vault.read(final)
            const newText = text.replace(/^chapterPath:\s*"?[^"]*"?$/m, `chapterPath: "${newChapterPath}"`)
            if (newText !== text) await this.app.vault.modify(final, newText)
          }
        } catch { /* 忽略 */ }
      }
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

    const statuses = ['未开始', '写中', '已完成']
    for (const s of statuses) {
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
        document.body.removeChild(menu)
        if (s === entry.status) return
        await this.updateOutlineStatus(entry, s)
      })
    }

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
    if (this.menuClickHandler) {
      document.removeEventListener('click', this.menuClickHandler)
    }
    this.menuClickHandler = close
    window.setTimeout(() => {
      // 面板已关闭时不再往 document 上挂监听
      if (this.menuClickHandler === close) document.addEventListener('click', close)
    }, 0)
  }

  private async updateOutlineStatus(entry: OutlineEntry, newStatus: string): Promise<void> {
    try {
      const text = await this.app.vault.read(entry.file)
      const newText = text.replace(/^status:\s*.+$/m, `status: ${newStatus}`)
      if (newText !== text) {
        await this.app.vault.modify(entry.file, newText)
        new Notice(`已标记为「${newStatus}」`)
      }
    } catch (err) {
      new Notice(`更新失败：${(err as Error).message}`)
    }
  }
}
