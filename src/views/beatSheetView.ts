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
    ;(root.parentElement as HTMLElement).style.cssText =
      'display:flex;flex-direction:column;height:100%;'
    root.style.cssText = 'display:flex;flex-direction:column;height:100%;padding:0;'

    // 工具栏
    const toolbar = root.createDiv()
    toolbar.style.cssText =
      'display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);flex-wrap:wrap;'

    this.titleEl = toolbar.createDiv()
    this.titleEl.style.cssText = 'font-weight:600;font-size:15px;'

    this.scopeEl = toolbar.createEl('span')
    this.scopeEl.style.cssText =
      'font-size:11px;padding:2px 8px;border-radius:10px;background:var(--background-secondary);color:var(--text-muted);'

    const hint = toolbar.createEl('span', {
      text: '自动感知上下文'
    })
    hint.style.cssText = 'font-size:11px;color:var(--text-faint);margin-left:auto;'

    // 顶部汇总
    this.summaryEl = root.createDiv()
    this.summaryEl.style.cssText =
      'display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);font-size:12px;'

    this.bodyEl = root.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:14px;'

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
      }).style.cssText = 'padding:24px;color:var(--text-error);'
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
      card.style.cssText =
        'background:var(--background-secondary);border-radius:6px;padding:8px 12px;text-align:center;'
      card.createDiv({ text: c.value }).style.cssText = 'font-weight:700;font-size:16px;'
      card.createDiv({ text: c.label }).style.cssText =
        'font-size:11px;color:var(--text-muted);margin-top:2px;'
    }

    // 1. 轻量标签选择器
    const section1 = this.bodyEl.createDiv()
    section1.style.cssText = 'margin-bottom:20px;'
    section1.createDiv({ text: '🏷 本章节拍标签' }).style.cssText =
      'font-weight:600;font-size:13px;margin-bottom:8px;'
    section1.createDiv({
      text: '点标签切换，选完自动保存到章节属性。可多选。'
    }).style.cssText = 'font-size:11px;color:var(--text-muted);margin-bottom:8px;'

    const tagGrid = section1.createDiv()
    tagGrid.style.cssText =
      'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;'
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
    customRow.style.cssText = 'display:flex;gap:6px;'
    const customInput = customRow.createEl('input') as HTMLInputElement
    customInput.type = 'text'
    customInput.placeholder = '+ 自定义标签（回车添加）'
    customInput.style.cssText =
      'flex:1;padding:6px 10px;font-size:12px;border:1px solid var(--background-modifier-border);border-radius:14px;background:var(--background-primary);color:var(--text-normal);'
    customInput.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' && customInput.value.trim()) {
        await this.toggleChapterTag(chapterFile, customInput.value.trim(), true)
        customInput.value = ''
        this.debouncedRender()
      }
    })

    // 2. 本章对齐到全书级节拍
    const section2 = this.bodyEl.createDiv()
    section2.style.cssText = 'margin-bottom:20px;'
    section2.createDiv({ text: '📚 本章在全书节拍里的位置' }).style.cssText =
      'font-weight:600;font-size:13px;margin-bottom:8px;'

    if (bookChapterMap.has(chapterFile.path)) {
      const entry = bookChapterMap.get(chapterFile.path)!
      this.renderBeatLink(section2, '全书级', entry)
    } else {
      section2.createDiv({
        text: '→ 本章没有在全书级节拍表里关联任何节拍。'
      }).style.cssText = 'font-size:12px;color:var(--text-muted);margin-bottom:6px;'
      const goBtn = section2.createEl('button', { text: '打开全书级节拍表' })
      goBtn.style.cssText =
        'padding:4px 10px;font-size:12px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--background-secondary);cursor:pointer;'
      goBtn.addEventListener('click', () => {
        void this.app.workspace
          .getRightLeaf(false)!
          .setViewState({ type: VIEW_TYPE_BEAT_SHEET, active: true })
      })
    }

    // 3. 本章对齐到卷级节拍
    if (scope.volumeBeatFilePath) {
      const section3 = this.bodyEl.createDiv()
      section3.style.cssText = 'margin-bottom:20px;'
      section3.createDiv({ text: `📂 本章在「${scope.volume}」卷级节拍里的位置` }).style.cssText =
        'font-weight:600;font-size:13px;margin-bottom:8px;'

      if (volChapterMap.has(chapterFile.path)) {
        const entry = volChapterMap.get(chapterFile.path)!
        this.renderBeatLink(section3, '卷级', entry)
      } else {
        section3.createDiv({
          text: '→ 本章没有在卷级节拍表里关联任何节拍。'
        }).style.cssText = 'font-size:12px;color:var(--text-muted);'
      }
    }
  }

  private renderBeatLink(parent: HTMLElement, scopeLabel: string, entry: BeatEntry): void {
    const def = BEAT_DEFINITIONS.find((d) => d.id === entry.id)
    const card = parent.createDiv()
    card.style.cssText =
      'padding:10px 12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-secondary);margin-bottom:6px;cursor:pointer;'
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
    row1.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:4px;'
    row1.createEl('span', { text: scopeLabel }).style.cssText =
      'font-size:10px;padding:1px 6px;border-radius:8px;background:rgba(88,166,255,0.2);color:var(--text-muted);'
    row1.createEl('span', { text: def?.name ?? entry.id }).style.cssText =
      'font-weight:600;font-size:13px;flex:1;'
    row1.createEl('span', { text: '✎ 编辑' }).style.cssText =
      'font-size:11px;color:var(--text-faint);'
    if (entry.description) {
      card.createDiv({ text: entry.description }).style.cssText =
        'font-size:12px;color:var(--text-muted);line-height:1.5;'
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
      card.style.cssText =
        'background:var(--background-secondary);border-radius:6px;padding:8px 12px;text-align:center;'
      card.createDiv({ text: c.value }).style.cssText = 'font-weight:700;font-size:16px;'
      card.createDiv({ text: c.label }).style.cssText =
        'font-size:11px;color:var(--text-muted);margin-top:2px;'
    }

    // 层级提示
    const tips = this.bodyEl.createDiv()
    tips.style.cssText =
      'font-size:11px;color:var(--text-faint);padding:4px 8px;margin-bottom:10px;background:var(--background-secondary);border-radius:4px;'
    tips.textContent =
      scope.level === 'volume'
        ? `💡 本卷共 ${visibleChapters.length} 章。卷级节拍可以关联本卷具体章节，全书级关联关键章节或关键卷。`
        : '💡 全书级节拍建议关联关键章节或关键卷。每卷可以有自己的 14 格卷级节拍，层层嵌套。'

    // 空卷提示
    if (visibleChapters.length === 0 && scope.level === 'volume') {
      this.bodyEl.createDiv({
        text: `「${scope.volume}」里还没有章节。先在章节树里新建章节吧。`
      }).style.cssText =
        'padding:24px;text-align:center;color:var(--text-muted);'
      return
    }

    // 三幕分组
    for (let act = 1; act <= 3; act++) {
      const actHeader = this.bodyEl.createDiv()
      actHeader.style.cssText =
        'display:flex;align-items:center;gap:10px;margin:16px 0 8px;padding:6px 10px;background:var(--background-secondary);border-radius:4px;'
      const bar = actHeader.createDiv()
      bar.style.cssText = `width:3px;height:18px;border-radius:2px;background:${
        act === 1 ? '#58a6ff' : act === 2 ? '#f78166' : '#3fb950'
      };`
      actHeader.createDiv({ text: ACT_NAMES[act] }).style.cssText =
        'font-weight:600;font-size:13px;'
      const actBeatCount = BEAT_DEFINITIONS.filter((b) => b.act === act).length
      actHeader.createDiv({ text: `${actBeatCount} 个节拍` }).style.cssText =
        'font-size:11px;color:var(--text-faint);'

      const actGrid = this.bodyEl.createDiv()
      actGrid.style.cssText =
        'display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:8px;margin-bottom:8px;'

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
    card.style.cssText =
      'padding:10px 12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-primary);cursor:pointer;transition:box-shadow 0.15s;'
    card.addEventListener('mouseenter', () => (card.style.boxShadow = '0 2px 8px rgba(0,0,0,0.08)'))
    card.addEventListener('mouseleave', () => (card.style.boxShadow = ''))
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
    header.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:4px;'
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
    header.createEl('span', { text: def.name }).style.cssText =
      'font-weight:600;font-size:13px;flex:1;'

    if (entry.chapterName) {
      const chRow = card.createDiv()
      chRow.style.cssText =
        'display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:11px;'
      chRow.createEl('span', { text: '📍' }).style.color = 'var(--text-faint)'
      const chLink = chRow.createEl('span', { text: entry.chapterName })
      chLink.style.cssText = 'color:var(--interactive-accent);cursor:pointer;'
      chLink.addEventListener('click', (e) => {
        e.stopPropagation()
        if (entry.chapterPath) {
          const file = this.app.vault.getAbstractFileByPath(entry.chapterPath)
          if (file instanceof TFile) void this.app.workspace.getLeaf(true).openFile(file)
        }
      })
      const ch = scopeChapters.find((c) => c.path === entry.chapterPath)
      if (ch && ch.wordCount > 0) {
        chRow.createEl('span', { text: `${ch.wordCount.toLocaleString()} 字` }).style.cssText =
          'color:var(--text-faint);margin-left:auto;'
      }
    } else {
      const noCh = card.createDiv()
      noCh.style.cssText =
        'font-size:11px;color:var(--text-faint);margin-bottom:4px;font-style:italic;'
      noCh.textContent = '未关联章节 · 点击编辑'
    }

    const desc = card.createDiv()
    desc.style.cssText = 'font-size:12px;color:var(--text-muted);line-height:1.5;'
    desc.textContent = entry.description || def.defaultDesc

    if (entry.notes) {
      const notes = card.createDiv()
      notes.style.cssText =
        'margin-top:6px;padding-top:6px;border-top:1px dashed var(--background-modifier-border);font-size:11px;color:var(--text-faint);line-height:1.4;'
      notes.textContent = `💭 ${entry.notes}`
    }
  }
}
