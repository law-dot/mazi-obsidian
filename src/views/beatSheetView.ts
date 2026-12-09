import { ItemView, Notice, TFile, TFolder, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import { ACT_NAMES, BEAT_DEFINITIONS, BeatSheetStore, BeatEntry } from '../beatSheetStore'
import { BeatModal } from '../ui/beatModal'
import { detectScope, BeatScope } from '../utils/beatScope'

export const VIEW_TYPE_BEAT_SHEET = 'mazi-beat-sheet'

interface ChapterItem {
  path: string
  name: string
  wordCount: number
  volume: string
}

/** 章节可用的轻量节拍标签 */
export const CHAPTER_BEAT_TAGS: { id: string; label: string; emoji: string; hint: string }[] = [
  { id: 'hook', label: '钩子', emoji: '🪝', hint: '章节开头吸引读者继续' },
  { id: 'setup', label: '铺垫', emoji: '📖', hint: '铺垫设定或人物' },
  { id: 'progress', label: '推进', emoji: '⬆', hint: '剧情向前走' },
  { id: 'climax', label: '高潮点', emoji: '🔥', hint: '本卷/本章的大场面' },
  { id: 'turn', label: '反转', emoji: '🔄', hint: '出乎意料的转折' },
  { id: 'suspense', label: '悬念结尾', emoji: '❓', hint: '章末留钩子' },
  { id: 'transition', label: '过渡', emoji: '➡', hint: '承上启下' },
  { id: 'daily', label: '日常', emoji: '🏠', hint: '人物日常互动' },
  { id: 'info', label: '信息揭示', emoji: '💡', hint: '揭露真相或伏笔' },
  { id: 'fight', label: '战斗', emoji: '⚔️', hint: '打斗场面' },
  { id: 'resolve', label: '收尾', emoji: '🎯', hint: '解决一个小冲突' },
  { id: 'foreshadow', label: '埋伏笔', emoji: '🌱', hint: '埋下后续会揭示的伏笔' }
]

const CHAPTER_TAG_FIELD = '节拍标签' // frontmatter 里的中文字段名

export class BeatSheetView extends ItemView {
  private plugin: MaziPlugin

  private bodyEl!: HTMLElement
  private summaryEl!: HTMLElement
  private titleEl!: HTMLElement
  private scopeEl!: HTMLElement // 显示当前层级
  private timer: number | null = null
  private lastScope: BeatScope | null = null

  private chapters: ChapterItem[] = []
  private totalWords = 0
  private volumes: string[] = []

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_BEAT_SHEET
  }
  getDisplayText(): string {
    return '故事节拍表'
  }
  getIcon(): string {
    return 'git-branch'
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    ;(root.parentElement as HTMLElement).setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%' })
    ;(root.parentElement as HTMLElement).addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height')
    root.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-padding': '0' })
    root.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-padding')

    // 工具栏
    const toolbar = root.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '10px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-flex-wrap': 'wrap' })
    toolbar.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-flex-wrap')

    this.titleEl = toolbar.createDiv()
    this.titleEl.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '15px' })
    this.titleEl.addClass('mazi-v-font-weight', 'mazi-v-font-size')

    this.scopeEl = toolbar.createEl('span')
    this.scopeEl.setCssProps({ '--mazi-font-size': '11px', '--mazi-padding': '2px 8px', '--mazi-border-radius': '10px', '--mazi-background': 'var(--background-secondary)', '--mazi-color': 'var(--text-muted)' })
    this.scopeEl.addClass('mazi-v-font-size', 'mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color')

    const hint = toolbar.createEl('span', {
      text: '自动感知上下文'
    })
    hint.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-left': 'auto' })
    hint.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-left')

    // 顶部汇总
    this.summaryEl = root.createDiv()
    this.summaryEl.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'repeat(4,1fr)', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-font-size': '12px' })
    this.summaryEl.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-font-size')

    this.bodyEl = root.createDiv()
    this.bodyEl.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto', '--mazi-padding': '14px' })
    this.bodyEl.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow', 'mazi-v-padding')

    // 监听活动文件变化
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => {
        const scope = detectScope(this.plugin, this.app.workspace.getActiveFile())
        if (this.scopeChanged(scope)) {
          this.lastScope = scope
          this.debouncedRender()
        }
      })
    )

    // 监听节拍文件和章节文件变化
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (!(f instanceof TFile)) return
        if (f.path.endsWith('/节拍.md')) {
          this.debouncedRender()
        } else if (f.path === this.app.workspace.getActiveFile()?.path) {
          // 当前活动文件变了，可能是章级标签改了
          const scope = detectScope(this.plugin, f)
          if (scope.level === 'chapter') this.debouncedRender()
        }
      })
    )

    await this.collectChaptersAndVolumes()
    this.lastScope = detectScope(this.plugin, this.app.workspace.getActiveFile())
    await this.renderBody()
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }

  private scopeChanged(s: BeatScope): boolean {
    if (!this.lastScope) return true
    return JSON.stringify(this.lastScope) !== JSON.stringify(s)
  }

  private debouncedRender(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.renderBody(), 300)
  }

  private async collectChaptersAndVolumes(): Promise<void> {
    const chapters = await this.plugin.chapterMetaStore!.scan()
    this.chapters = chapters.map((c) => {
      const parts = c.file.path
        .replace((this.plugin.chapterRootPath()) + '/', '')
        .split('/')
      return {
        path: c.file.path,
        name: c.chapter,
        wordCount: c.wordCount,
        volume: parts.length >= 2 ? parts[0] : ''
      }
    })
    this.totalWords = this.chapters.reduce((sum, c) => sum + c.wordCount, 0)

    // 提取卷列表
    const root = this.app.vault.getAbstractFileByPath(
      this.plugin.chapterRootPath()
    )
    this.volumes = []
    if (root && root instanceof TFolder) {
      for (const child of root.children) {
        if (child instanceof TFolder && child.name) this.volumes.push(child.name)
      }
    }
    this.volumes.sort()
  }

  private getStore(scope: BeatScope): BeatSheetStore {
    return new BeatSheetStore(this.app, () => scope.beatFilePath)
  }

  private async renderBody(): Promise<void> {
    const scope = detectScope(this.plugin, this.app.workspace.getActiveFile())
    this.lastScope = scope
    await this.collectChaptersAndVolumes()
    this.bodyEl.empty()

    if (scope.level === 'chapter') {
      this.titleEl.textContent = '✦ 章节节拍'
      this.scopeEl.textContent = `📄 章级 · ${scope.chapterName}（${scope.volume}）`
      await this.renderChapterLevel(scope)
    } else if (scope.level === 'volume') {
      this.titleEl.textContent = `✦ ${scope.volume} · 卷级节拍表`
      this.scopeEl.textContent = `📂 卷级 · ${scope.volume}`
      await this.renderBeatGrid(scope)
    } else {
      this.titleEl.textContent = '✦ 全书级故事节拍表'
      this.scopeEl.textContent = '📚 全书级'
      await this.renderBeatGrid(scope)
    }
  }

  // ============ 章节级 ============

  private async renderChapterLevel(scope: BeatScope): Promise<void> {
    const chapterFile = scope.chapterPath
      ? this.app.vault.getAbstractFileByPath(scope.chapterPath)
      : null
    if (!(chapterFile instanceof TFile)) {
      this.summaryEl.empty()
      this.bodyEl.createDiv({
        text: '找不到这个章节文件。'
      }).setCssProps({ '--mazi-padding': '24px', '--mazi-color': 'var(--text-error)' })
      this.bodyEl.createDiv({
        text: '找不到这个章节文件。'
      }).addClass('mazi-v-padding', 'mazi-v-color')
      return
    }

    // 汇总卡
    const curChapter = this.chapters.find((c) => c.path === scope.chapterPath)
    const tags = await this.readChapterTags(chapterFile)
    const bookStore = this.getStore({ ...scope, beatFilePath: this.plugin.data.settings.beatSheetFile })
    const volStore = scope.volumeBeatFilePath
      ? this.getStore({ ...scope, beatFilePath: scope.volumeBeatFilePath })
      : null
    const [bookBeats, volBeats] = await Promise.all([
      bookStore.load(),
      volStore ? volStore.load() : Promise.resolve<BeatEntry[]>([])
    ])
    const bookChapterMap = new Map(bookBeats.map((b) => [b.chapterPath, b]))
    const volChapterMap = new Map(volBeats.map((b) => [b.chapterPath, b]))

    this.summaryEl.empty()
    const cards = [
      { label: '层级', value: '📄 章级' },
      { label: '字数', value: curChapter?.wordCount.toLocaleString() ?? '0' },
      { label: '本章标签', value: `${tags.length}` },
      { label: '所属卷', value: scope.volume ?? '-' }
    ]
    for (const c of cards) {
      const card = this.summaryEl.createDiv()
      card.setCssProps({ '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-padding': '8px 12px', '--mazi-text-align': 'center' })
      card.addClass('mazi-v-background', 'mazi-v-border-radius', 'mazi-v-padding', 'mazi-v-text-align')
      card.createDiv({ text: c.value }).setCssProps({ '--mazi-font-weight': '700', '--mazi-font-size': '16px' })
      card.createDiv({ text: c.value }).addClass('mazi-v-font-weight', 'mazi-v-font-size')
      card.createDiv({ text: c.label }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px' })
      card.createDiv({ text: c.label }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    }

    // 1. 轻量标签选择器
    const section1 = this.bodyEl.createDiv()
    section1.setCssProps({ '--mazi-margin-bottom': '20px' })
    section1.addClass('mazi-v-margin-bottom')
    section1.createDiv({ text: '🏷 本章节拍标签' }).setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-margin-bottom': '8px' })
    section1.createDiv({ text: '🏷 本章节拍标签' }).addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin-bottom')
    section1.createDiv({
      text: '点标签切换，选完自动保存到章节属性。可多选。'
    }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-bottom': '8px' })
    section1.createDiv({
      text: '点标签切换，选完自动保存到章节属性。可多选。'
    }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-bottom')

    const tagGrid = section1.createDiv()
    tagGrid.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-wrap': 'wrap', '--mazi-gap': '6px', '--mazi-margin-bottom': '12px' })
    tagGrid.addClass('mazi-v-display', 'mazi-v-flex-wrap', 'mazi-v-gap', 'mazi-v-margin-bottom')
    for (const t of CHAPTER_BEAT_TAGS) {
      const active = tags.includes(t.id)
      const btn = tagGrid.createEl('button')
      btn.style.cssText = `padding:6px 12px;font-size:12px;border:1px solid ${
        active ? 'var(--interactive-accent)' : 'var(--background-modifier-border)'
      };border-radius:14px;background:${
        active ? 'var(--interactive-accent)' : 'var(--background-secondary)'
      };color:${active ? 'var(--text-on-accent)' : 'var(--text-normal)'};cursor:pointer;transition:all 0.15s;`
      btn.textContent = `${t.emoji} ${t.label}`
      btn.title = t.hint
      btn.addEventListener('click', () =>
        void this.toggleChapterTag(chapterFile, t.id, !active)
      )
    }

    // 自定义标签输入
    const customRow = section1.createDiv()
    customRow.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '6px' })
    customRow.addClass('mazi-v-display', 'mazi-v-gap')
    const customInput = customRow.createEl('input') as HTMLInputElement
    customInput.type = 'text'
    customInput.placeholder = '+ 自定义标签（回车添加）'
    customInput.setCssProps({ '--mazi-flex': '1', '--mazi-padding': '6px 10px', '--mazi-font-size': '12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '14px', '--mazi-background': 'var(--background-primary)', '--mazi-color': 'var(--text-normal)' })
    customInput.addClass('mazi-v-flex', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color')
    customInput.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' && customInput.value.trim()) {
        await this.toggleChapterTag(chapterFile, customInput.value.trim(), true)
        customInput.value = ''
        this.debouncedRender()
      }
    })

    // 2. 本章对齐到全书级节拍
    const section2 = this.bodyEl.createDiv()
    section2.setCssProps({ '--mazi-margin-bottom': '20px' })
    section2.addClass('mazi-v-margin-bottom')
    section2.createDiv({ text: '📚 本章在全书节拍里的位置' }).setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-margin-bottom': '8px' })
    section2.createDiv({ text: '📚 本章在全书节拍里的位置' }).addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin-bottom')

    if (bookChapterMap.has(chapterFile.path)) {
      const entry = bookChapterMap.get(chapterFile.path)!
      this.renderBeatLink(section2, '全书级', entry)
    } else {
      section2.createDiv({
        text: '→ 本章没有在全书级节拍表里关联任何节拍。'
      }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-bottom': '6px' })
      section2.createDiv({
        text: '→ 本章没有在全书级节拍表里关联任何节拍。'
      }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-bottom')
      const goBtn = section2.createEl('button', { text: '打开全书级节拍表' })
      goBtn.setCssProps({ '--mazi-padding': '4px 10px', '--mazi-font-size': '12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-secondary)', '--mazi-cursor': 'pointer' })
      goBtn.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor')
      goBtn.addEventListener('click', () => {
        void this.app.workspace
          .getRightLeaf(false)!
          .setViewState({ type: VIEW_TYPE_BEAT_SHEET, active: true })
      })
    }

    // 3. 本章对齐到卷级节拍
    if (scope.volumeBeatFilePath) {
      const section3 = this.bodyEl.createDiv()
      section3.setCssProps({ '--mazi-margin-bottom': '20px' })
      section3.addClass('mazi-v-margin-bottom')
      section3.createDiv({ text: `📂 本章在「${scope.volume}」卷级节拍里的位置` }).setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-margin-bottom': '8px' })
      section3.createDiv({ text: `📂 本章在「${scope.volume}」卷级节拍里的位置` }).addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin-bottom')

      if (volChapterMap.has(chapterFile.path)) {
        const entry = volChapterMap.get(chapterFile.path)!
        this.renderBeatLink(section3, '卷级', entry)
      } else {
        section3.createDiv({
          text: '→ 本章没有在卷级节拍表里关联任何节拍。'
        }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)' })
        section3.createDiv({
          text: '→ 本章没有在卷级节拍表里关联任何节拍。'
        }).addClass('mazi-v-font-size', 'mazi-v-color')
      }
    }
  }

  private renderBeatLink(parent: HTMLElement, scopeLabel: string, entry: BeatEntry): void {
    const def = BEAT_DEFINITIONS.find((d) => d.id === entry.id)
    const card = parent.createDiv()
    card.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-margin-bottom': '6px', '--mazi-cursor': 'pointer' })
    card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-margin-bottom', 'mazi-v-cursor')
    card.addEventListener('click', () => {
      const store = new BeatSheetStore(this.app, () => this.plugin.data.settings.beatSheetFile)
      void store.load().then((beats) => {
        const beatMap = new Map(beats.map((b) => [b.id, b]))
        if (def)
          new BeatModal(
            this.app,
            def,
            beatMap.get(def.id) ?? {
              id: def.id,
              description: def.defaultDesc,
              notes: ''
            },
            this.chapters.map((c) => ({ path: c.path, name: c.name })),
            (patch) => {
              void store.update(def.id, patch).then(() => this.debouncedRender())
            }
          ).open()
      })
    })
    const row1 = card.createDiv()
    row1.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-margin-bottom': '4px' })
    row1.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom')
    row1.createEl('span', { text: scopeLabel }).setCssProps({ '--mazi-font-size': '10px', '--mazi-padding': '1px 6px', '--mazi-border-radius': '8px', '--mazi-background': 'rgba(88,166,255,0.2)', '--mazi-color': 'var(--text-muted)' })
    row1.createEl('span', { text: scopeLabel }).addClass('mazi-v-font-size', 'mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color')
    row1.createEl('span', { text: def?.name ?? entry.id }).setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-flex': '1' })
    row1.createEl('span', { text: def?.name ?? entry.id }).addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-flex')
    row1.createEl('span', { text: '✎ 编辑' }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)' })
    row1.createEl('span', { text: '✎ 编辑' }).addClass('mazi-v-font-size', 'mazi-v-color')
    if (entry.description) {
      card.createDiv({ text: entry.description }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-line-height': '1.5' })
      card.createDiv({ text: entry.description }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-line-height')
    }
  }

  private async readChapterTags(file: TFile): Promise<string[]> {
    const cache = this.app.metadataCache.getFileCache(file)
    const tagsField = cache?.frontmatter?.[CHAPTER_TAG_FIELD]
    if (Array.isArray(tagsField)) return tagsField as string[]
    if (typeof tagsField === 'string') {
      return tagsField
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean)
    }
    return []
  }

  private async toggleChapterTag(
    file: TFile,
    tagId: string,
    enable: boolean
  ): Promise<void> {
    try {
      const text = await this.app.vault.read(file)
      const tags = await this.readChapterTags(file)
      const idx = tags.indexOf(tagId)
      if (enable && idx < 0) tags.push(tagId)
      else if (!enable && idx >= 0) tags.splice(idx, 1)

      const newText = this.setFrontmatterField(text, CHAPTER_TAG_FIELD, tags)
      await this.app.vault.modify(file, newText)
      new Notice(enable ? `已添加标签：${tagId}` : `已移除标签：${tagId}`)
    } catch (err) {
      console.error('[mazi] 写章节节拍标签失败', err)
    }
  }

  private setFrontmatterField(
    text: string,
    field: string,
    value: string[]
  ): string {
    const fmMatch = text.match(/^---\n([\s\S]*?)\n---/)
    if (!fmMatch) return text // 无 frontmatter，不处理
    const fm = fmMatch[1]
    const rest = text.slice(fmMatch[0].length)

    // 移除旧的同名字段
    const lines = fm.split('\n')
    const fieldRe = new RegExp(`^${field}:`)
    const newLines: string[] = []
    let i = 0
    while (i < lines.length) {
      if (fieldRe.test(lines[i])) {
        // 跳过这个字段及其所有缩进续行
        i++
        while (i < lines.length && /^\s/.test(lines[i])) i++
      } else {
        newLines.push(lines[i])
        i++
      }
    }

    // 插入新字段
    const valueStr =
      value.length === 0
        ? `[]`
        : `[\n${value.map((v) => `  "${v}"`).join(',\n')}\n]`

    // 找到插入位置：在 frontmatter 最后一个字段后
    const insertIdx = newLines.length
    newLines.push(`${field}: ${valueStr}`)

    return `---\n${newLines.join('\n')}\n---${rest}`
  }

  // ============ 全书级 / 卷级 共用 ============

  private async renderBeatGrid(scope: BeatScope): Promise<void> {
    const store = this.getStore(scope)
    await store.load() // 确保文件存在

    const beats = await store.load()
    const beatMap = new Map(beats.map((b) => [b.id, b]))

    // 根据层级过滤章节
    const visibleChapters =
      scope.level === 'volume'
        ? this.chapters.filter((c) => c.volume === scope.volume)
        : this.chapters
    const visibleWords = visibleChapters.reduce((s, c) => s + c.wordCount, 0)

    // 汇总卡
    const mapped = beats.filter((b) => b.chapterPath).length
    this.summaryEl.empty()
    const cards =
      scope.level === 'volume'
        ? [
            { label: '层级', value: `📂 ${scope.volume}` },
            { label: '已关联章节', value: `${mapped} / 14` },
            { label: '完成率', value: `${Math.round((mapped / 14) * 100)}%` },
            { label: '本卷字数', value: visibleWords.toLocaleString() }
          ]
        : [
            { label: '层级', value: '📚 全书' },
            { label: '已关联章节', value: `${mapped} / 14` },
            { label: '完成率', value: `${Math.round((mapped / 14) * 100)}%` },
            { label: '全书总字数', value: this.totalWords.toLocaleString() }
          ]
    for (const c of cards) {
      const card = this.summaryEl.createDiv()
      card.setCssProps({ '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-padding': '8px 12px', '--mazi-text-align': 'center' })
      card.addClass('mazi-v-background', 'mazi-v-border-radius', 'mazi-v-padding', 'mazi-v-text-align')
      card.createDiv({ text: c.value }).setCssProps({ '--mazi-font-weight': '700', '--mazi-font-size': '16px' })
      card.createDiv({ text: c.value }).addClass('mazi-v-font-weight', 'mazi-v-font-size')
      card.createDiv({ text: c.label }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px' })
      card.createDiv({ text: c.label }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    }

    // 层级提示
    const tips = this.bodyEl.createDiv()
    tips.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-padding': '4px 8px', '--mazi-margin-bottom': '10px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '4px' })
    tips.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-padding', 'mazi-v-margin-bottom', 'mazi-v-background', 'mazi-v-border-radius')
    tips.textContent =
      scope.level === 'volume'
        ? `💡 本卷共 ${visibleChapters.length} 章。卷级节拍可以关联本卷具体章节，全书级关联关键章节或关键卷。`
        : '💡 全书级节拍建议关联关键章节或关键卷。每卷可以有自己的 14 格卷级节拍，层层嵌套。'

    // 空卷提示
    if (visibleChapters.length === 0 && scope.level === 'volume') {
      this.bodyEl.createDiv({
        text: `「${scope.volume}」里还没有章节。先在章节树里新建章节吧。`
      }).setCssProps({ '--mazi-padding': '24px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)' })
      this.bodyEl.createDiv({
        text: `「${scope.volume}」里还没有章节。先在章节树里新建章节吧。`
      }).addClass('mazi-v-padding', 'mazi-v-text-align', 'mazi-v-color')
      return
    }

    // 三幕分组
    for (let act = 1; act <= 3; act++) {
      const actHeader = this.bodyEl.createDiv()
      actHeader.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '10px', '--mazi-margin': '16px 0 8px', '--mazi-padding': '6px 10px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '4px' })
      actHeader.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius')
      const bar = actHeader.createDiv()
      bar.style.cssText = `width:3px;height:18px;border-radius:2px;background:${
        act === 1 ? '#58a6ff' : act === 2 ? '#f78166' : '#3fb950'
      };`
      actHeader.createDiv({ text: ACT_NAMES[act] }).setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px' })
      actHeader.createDiv({ text: ACT_NAMES[act] }).addClass('mazi-v-font-weight', 'mazi-v-font-size')
      const actBeatCount = BEAT_DEFINITIONS.filter((b) => b.act === act).length
      actHeader.createDiv({ text: `${actBeatCount} 个节拍` }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)' })
      actHeader.createDiv({ text: `${actBeatCount} 个节拍` }).addClass('mazi-v-font-size', 'mazi-v-color')

      const actGrid = this.bodyEl.createDiv()
      actGrid.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'repeat(auto-fill,minmax(280px,1fr))', '--mazi-gap': '8px', '--mazi-margin-bottom': '8px' })
      actGrid.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap', 'mazi-v-margin-bottom')

      for (const def of BEAT_DEFINITIONS.filter((b) => b.act === act)) {
        const entry = beatMap.get(def.id) ?? {
          id: def.id,
          description: def.defaultDesc,
          notes: ''
        }
        this.renderBeatCard(actGrid, def, entry, act, visibleChapters)
      }
    }
  }

  private renderBeatCard(
    parent: HTMLElement,
    def: typeof BEAT_DEFINITIONS[number],
    entry: BeatEntry,
    act: number,
    scopeChapters: ChapterItem[]
  ): void {
    const card = parent.createDiv()
    card.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-primary)', '--mazi-cursor': 'pointer', '--mazi-transition': 'box-shadow 0.15s' })
    card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-transition')
    card.addEventListener('mouseenter', () => ((card.setCssProps({ '--mazi-box-shadow': '0 2px 8px rgba(0,0,0,0.08)' }), card.addClass('mazi-v-box-shadow'))))
    card.addEventListener('mouseleave', () => card.removeClass('mazi-v-box-shadow'))
    card.addEventListener('click', () => {
      const store = new BeatSheetStore(this.app, () =>
        detectScope(this.plugin, this.app.workspace.getActiveFile()).beatFilePath
      )
      new BeatModal(
        this.app,
        def,
        entry,
        scopeChapters.map((c) => ({ path: c.path, name: c.name })),
        (patch) => {
          void store.update(def.id, patch).then(() => this.debouncedRender())
        }
      ).open()
    })

    const header = card.createDiv()
    header.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-margin-bottom': '4px' })
    header.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom')
    const num = header.createEl('span', {
      text: `#${BEAT_DEFINITIONS.findIndex((b) => b.id === def.id) + 1}`
    })
    num.style.cssText = `font-size:10px;padding:1px 6px;border-radius:8px;background:${
      act === 1
        ? 'rgba(88,166,255,0.2)'
        : act === 2
          ? 'rgba(247,129,102,0.2)'
          : 'rgba(63,185,80,0.2)'
    };color:var(--text-muted);font-weight:600;`
    header.createEl('span', { text: def.name }).setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-flex': '1' })
    header.createEl('span', { text: def.name }).addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-flex')

    if (entry.chapterName) {
      const chRow = card.createDiv()
      chRow.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-margin-bottom': '4px', '--mazi-font-size': '11px' })
      chRow.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom', 'mazi-v-font-size')
      chRow.createEl('span', { text: '📍' }).setCssProps({ '--mazi-color': 'var(--text-faint)' })
      chRow.createEl('span', { text: '📍' }).addClass('mazi-v-color')
      const chLink = chRow.createEl('span', { text: entry.chapterName })
      chLink.setCssProps({ '--mazi-color': 'var(--interactive-accent)', '--mazi-cursor': 'pointer' })
      chLink.addClass('mazi-v-color', 'mazi-v-cursor')
      chLink.addEventListener('click', (e) => {
        e.stopPropagation()
        if (entry.chapterPath) {
          const file = this.app.vault.getAbstractFileByPath(entry.chapterPath)
          if (file instanceof TFile) void this.app.workspace.getLeaf(true).openFile(file)
        }
      })
      const ch = scopeChapters.find((c) => c.path === entry.chapterPath)
      if (ch && ch.wordCount > 0) {
        chRow.createEl('span', { text: `${ch.wordCount.toLocaleString()} 字` }).setCssProps({ '--mazi-color': 'var(--text-faint)', '--mazi-margin-left': 'auto' })
        chRow.createEl('span', { text: `${ch.wordCount.toLocaleString()} 字` }).addClass('mazi-v-color', 'mazi-v-margin-left')
      }
    } else {
      const noCh = card.createDiv()
      noCh.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-bottom': '4px', '--mazi-font-style': 'italic' })
      noCh.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-bottom', 'mazi-v-font-style')
      noCh.textContent = '未关联章节 · 点击编辑'
    }

    const desc = card.createDiv()
    desc.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-line-height': '1.5' })
    desc.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-line-height')
    desc.textContent = entry.description || def.defaultDesc

    if (entry.notes) {
      const notes = card.createDiv()
      notes.setCssProps({ '--mazi-margin-top': '6px', '--mazi-padding-top': '6px', '--mazi-border-top': '1px dashed var(--background-modifier-border)', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-line-height': '1.4' })
      notes.addClass('mazi-v-margin-top', 'mazi-v-padding-top', 'mazi-v-border-top', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-line-height')
      notes.textContent = `💭 ${entry.notes}`
    }
  }
}
