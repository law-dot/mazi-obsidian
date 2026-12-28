import { ItemView, Modal, Notice, setIcon, Setting, WorkspaceLeaf, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import {
  Foreshadowing,
  ForeshadowingStore,
  ForeshadowingStatus,
  formatDate,
  genId
} from '../foreshadowingStore'
import { ChapterPickerModal } from '../ui/chapterPicker'
import { renderEmptyGuide } from '../utils/emptyGuide'
import { t } from '../i18n'

export const VIEW_TYPE_FORESHADOWING = 'mazi-foreshadowing'

interface CardFilters {
  status: 'all' | ForeshadowingStatus
  query: string
}

/** 新建/编辑伏笔弹窗 */
export class ForeshadowingModal extends Modal {
  private content: string
  private note: string
  private chapterPath: string
  private chapterName: string
  private readonly heading: string
  private readonly editableContent: boolean
  private readonly pickChapter?: (
    cb: (file: { name: string; path: string }) => void
  ) => void

  constructor(
    app: ForeshadowingModal['app'],
    options: {
      heading: string
      sourceChapter: { name: string; path: string }
      content: string
      note?: string
      /** true 时正文内容可编辑（右栏新建用）；默认 false（右键选中文字用） */
      editableContent?: boolean
      /** 提供后「来源章节」可点选（右栏新建用） */
      pickChapter?: (cb: (file: { name: string; path: string }) => void) => void
    }
  ) {
    super(app)
    this.heading = options.heading
    this.editableContent = options.editableContent === true
    this.pickChapter = options.pickChapter
    this.chapterName = options.sourceChapter.name
    this.chapterPath = options.sourceChapter.path
    this.content = options.content
    this.note = options.note ?? ''
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.addClass('mazi-foreshadowing-modal')
    titleEl.setText(this.heading || t('v.fore.add'))

    if (this.editableContent) {
      new Setting(contentEl)
        .setName(t('v.fore.descRequired'))
        .setDesc(t('v.fore.descPlaceholder'))
        .addTextArea((area) => {
          area.inputEl.rows = 3
          area
            .setPlaceholder(t('v.fore.descExample'))
            .setValue(this.content)
            .onChange((value) => (this.content = value))
        })
    } else {
      const contentBox = contentEl.createDiv({ cls: 'mazi-foreshadowing-content' })
      contentBox.createDiv({
        cls: 'mazi-foreshadowing-content-label',
        text: t('v.fore.selectedText')
      })
      contentBox.createDiv({ cls: 'mazi-foreshadowing-content-quote', text: this.content })
    }

    if (this.pickChapter) {
      const setting = new Setting(contentEl)
        .setName(t('v.fore.sourceRequired'))
        .setDesc(this.chapterName || t('v.common.notSelected'))
        .addButton((btn) =>
          btn.setButtonText(t('v.common.selectChapter')).onClick(() => {
            this.pickChapter!((file) => {
              this.chapterName = file.name
              this.chapterPath = file.path
              setting.setDesc(file.name)
            })
          })
        )
    } else {
      new Setting(contentEl)
        .setName(t('v.fore.source'))
        .setDesc(t('v.fore.confirmEdit'))
        .addText((text) => text.setValue(this.chapterName).setDisabled(true))
    }

    new Setting(contentEl).setName(t('v.fore.noteOptional')).addTextArea((area) =>
      area
        .setPlaceholder(t('v.fore.notePlaceholder'))
        .setValue(this.note)
        .onChange((value) => (this.note = value))
    )

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: t('v.common.add') })
    save.addEventListener('click', () => this.submit())
  }

  submitHandler?: (item: Foreshadowing) => void

  protected submit(): void {
    if (!this.content.trim()) {
      new Notice(this.editableContent ? t('v.fore.descRequiredErr') : t('v.fore.noSelectedText'))
      return
    }
    if (!this.chapterPath) {
      new Notice(t('v.fore.selectSourceErr'))
      return
    }
    const item: Foreshadowing = {
      id: genId(),
      content: this.content.trim(),
      note: this.note.trim(),
      chapter: this.chapterName,
      chapterPath: this.chapterPath,
      createdAt: new Date().toISOString(),
      status: 'pending',
      resolvedChapter: '',
      resolvedChapterPath: '',
      resolvedAt: ''
    }
    this.submitHandler?.(item)
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 标记已完成时，同时选择完成章节 */
class MarkResolvedModal extends Modal {
  constructor(
    app: MarkResolvedModal['app'],
    private item: Foreshadowing,
    private onSubmit: (chapter: { name: string; path: string }) => void,
    private isChapterPath: (path: string) => boolean,
    private chapterRoot: string
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.addClass('mazi-foreshadowing-modal')
    titleEl.setText(t('v.fore.markResolved'))

    const quote = contentEl.createDiv({ cls: 'mazi-foreshadowing-content-quote' })
    quote.setText(this.item.content)

    contentEl
      .createEl('p', { cls: 'mazi-foreshadowing-pick-label', text: t('v.fore.selectResolveChapter') })

    const current = contentEl.createEl('div', {
      cls: 'mazi-foreshadowing-resolved-current',
      text: this.item.resolvedChapter || t('v.common.notSelected')
    })

    const pick = contentEl.createEl('button', { text: t('v.common.selectChapter') })
    pick.addEventListener('click', () => {
      new ChapterPickerModal(
        this.app,
        (file: TFile) => {
          current.setText(file.basename)
          current.dataset.path = file.path
        },
        // 只列正文卷下的真实章节：排除快照/回收站/卷大纲/设定等 md，
        // 否则长篇下大量时间戳快照会被误选为「回收章节」。
        (path: string) => this.isChapterPath(path),
        this.chapterRoot
      ).open()
    })

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const confirm = footer.createEl('button', { cls: 'mod-cta', text: t('v.common.confirm') })
    confirm.addEventListener('click', () => {
      const path = current.dataset.path || ''
      const name = current.getText()
      if (!path || name === t('v.common.notSelected')) {
        new Notice(t('v.fore.selectResolveErr'))
        return
      }
      this.onSubmit({ name, path })
      this.close()
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 伏笔侧栏面板 */
export class ForeshadowingView extends ItemView {
  private filters: CardFilters = { status: 'all', query: '' }
  private items: Foreshadowing[] = []
  private store: ForeshadowingStore
  private saveTimer: number | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
    this.store = new ForeshadowingStore(this.app, () => this.plugin.data.settings.foreshadowingFile)
  }

  getViewType(): string {
    return VIEW_TYPE_FORESHADOWING
  }

  getDisplayText(): string {
    return t('ui.outline.foreshadow')
  }

  getIcon(): string {
    return 'message-circle'
  }

  async onOpen(): Promise<void> {
    this.items = await this.store.load()
    this.render()
  }

  async onClose(): Promise<void> {
    // 面板关闭后不能再有待触发的写入
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.contentEl.empty()
  }

  render(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-foreshadowing-view')

    this.renderToolbar(root)

    const visible = this.applyFilters()

    if (visible.length === 0) {
      if (this.items.length === 0) {
        renderEmptyGuide(root, {
          icon: '🔖',
          title: t('fs.title'),
          desc: t('fs.desc'),
          firstStep: t('fs.firstStep')
        })
      } else {
        root.createEl('div', {
          cls: 'mazi-empty-filter',
          text: t('fs.noMatch')
        })
      }
      return
    }

    const list = root.createDiv({ cls: 'mazi-foreshadowing-list' })
    visible.forEach((item) => this.renderCard(list, item))
  }

  private renderToolbar(parent: HTMLElement): void {
    const bar = parent.createDiv({ cls: 'mazi-toolbar' })
    bar.addClass('mazi-foreshadowing-toolbar')

    const search = bar.createEl('input', {
      cls: 'mazi-search',
      attr: { type: 'search', placeholder: t('fs.search') }
    })
    search.value = this.filters.query
    search.addEventListener('input', () => {
      this.filters.query = search.value
      this.render()
    })

    const statusGroup = bar.createDiv({ cls: 'mazi-foreshadowing-status-group' })
    const options: Array<{ key: CardFilters['status']; label: string }> = [
      { key: 'all', label: t('fs.all', { n: this.items.length }) },
      {
        key: 'pending',
        label: t('fs.pending', {
          n: this.items.filter((i) => i.status === 'pending').length
        })
      },
      {
        key: 'resolved',
        label: t('fs.resolved', {
          n: this.items.filter((i) => i.status === 'resolved').length
        })
      }
    ]
    for (const option of options) {
      const button = statusGroup.createEl('button', {
        cls: `mazi-chip${this.filters.status === option.key ? ' is-active' : ''}`,
        text: option.label
      })
      button.addEventListener('click', () => {
        this.filters.status = option.key
        this.render()
      })
    }

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })
    // 右栏直接新建伏笔，不必先去章节大纲登记或选中正文右键
    const newBtn = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(newBtn, 'plus')
    newBtn.setAttribute('aria-label', t('fs.new'))
    newBtn.title = t('fs.newHint')
    newBtn.addEventListener('click', () => this.openNewForeshadowing())
    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', t('fs.reload'))
    refresh.addEventListener('click', () => this.reload())
  }

  /** 右栏「新建伏笔」：描述可手写，来源章节可选（默认带上当前打开的章节） */
  private openNewForeshadowing(): void {
    const active = this.app.workspace.getActiveFile()
    const preset =
      active && this.plugin.isChapterPath(active.path)
        ? { name: active.basename, path: active.path }
        : { name: '', path: '' }
    const modal = new ForeshadowingModal(this.app, {
      heading: t('fs.new'),
      sourceChapter: preset,
      content: '',
      editableContent: true,
      pickChapter: (cb) => {
        new ChapterPickerModal(
          this.app,
          (file: TFile) => cb({ name: file.basename, path: file.path }),
          (path: string) => this.plugin.isChapterPath(path),
          this.plugin.chapterRootPath()
        ).open()
      }
    })
    modal.submitHandler = (item) => {
      this.items = [item, ...this.items]
      this.render()
      void this.scheduleSave()
    }
    modal.open()
  }

  private renderCard(parent: HTMLElement, item: Foreshadowing): void {
    const card = parent.createDiv({
      cls: `mazi-foreshadowing-card${item.status === 'resolved' ? ' is-resolved' : ''}`
    })

    const statusDot = card.createDiv({
      cls: `mazi-foreshadowing-status${item.status === 'resolved' ? ' is-resolved' : ''}`
    })

    const body = card.createDiv({ cls: 'mazi-foreshadowing-card-body' })
    body.createEl('div', { cls: 'mazi-foreshadowing-quote', text: item.content })

    if (item.note) {
      body.createEl('div', { cls: 'mazi-foreshadowing-note', text: item.note })
    }

    const meta = body.createDiv({ cls: 'mazi-foreshadowing-meta' })
    const source = meta.createEl('span', { cls: 'mazi-foreshadowing-meta-source' })
    source.createEl('button', {
      cls: 'mazi-link-button',
      text: t('v.fore.from', { chapter: item.chapter })
    }).addEventListener('click', () => this.openChapter(item.chapterPath))
    meta.createEl('span', { text: formatDate(item.createdAt) })

    if (item.status === 'resolved' && item.resolvedChapter) {
      const resolved = body.createDiv({ cls: 'mazi-foreshadowing-resolved' })
      const resolvedBtn = resolved.createEl('button', {
        cls: 'mazi-link-button',
        text: t('v.fore.resolvedAt', { chapter: item.resolvedChapter })
      })
      resolvedBtn.addEventListener('click', () =>
        this.openChapter(item.resolvedChapterPath)
      )
      resolved.createEl('span', { text: formatDate(item.resolvedAt) })
    }

    const actions = card.createDiv({ cls: 'mazi-foreshadowing-card-actions' })
    this.addActionButton(actions, item)
    this.addDeleteButton(actions, item)
  }

  private addActionButton(parent: HTMLElement, item: Foreshadowing): void {
    const isPending = item.status === 'pending'
    const btn = parent.createEl('button', {
      cls: 'mod-cta',
      text: isPending ? t('v.fore.resolved') : t('v.fore.reopen')
    })
    btn.addEventListener('click', () => {
      if (isPending) {
        new MarkResolvedModal(
          this.app,
          item,
          (chapter) => {
            item.status = 'resolved'
            item.resolvedChapter = chapter.name
            item.resolvedChapterPath = chapter.path
            item.resolvedAt = new Date().toISOString()
            this.render()
            void this.scheduleSave()
          },
          (path: string) => this.plugin.isChapterPath(path),
          this.plugin.chapterRootPath()
        ).open()
      } else {
        item.status = 'pending'
        item.resolvedChapter = ''
        item.resolvedChapterPath = ''
        item.resolvedAt = ''
        this.render()
        void this.scheduleSave()
      }
    })
  }

  private addDeleteButton(parent: HTMLElement, item: Foreshadowing): void {
    const btn = parent.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(btn, 'trash-2')
    btn.setAttribute('aria-label', t('v.fore.deleteOne'))
    btn.addEventListener('click', async () => {
      await this.store.remove(item.id)
      await this.reload()
    })
  }

  private openChapter(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path)
    if (file instanceof TFile) {
      void this.app.workspace.getLeaf(false).openFile(file)
    } else {
      new Notice(t('v.common.chapterNotFound', { path }))
    }
  }

  private applyFilters(): Foreshadowing[] {
    const query = this.filters.query.trim().toLowerCase()
    return this.items.filter((item) => {
      if (this.filters.status !== 'all' && item.status !== this.filters.status) return false
      if (!query) return true
      const haystack = [
        item.content,
        item.note,
        item.chapter,
        item.resolvedChapter
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  }

  /** 供外部（右键菜单）插入后，刷新面板 */
  async reload(): Promise<void> {
    this.items = await this.store.load()
    this.render()
  }

  async scheduleSave(): Promise<void> {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(async () => {
      await this.store.save(this.items)
      this.items = await this.store.load()
      this.render()
    }, 200)
  }

  /** 注册到右键菜单的入口：从章节正文选文字加入 */
  static registerEditorMenu(
    plugin: MaziPlugin,
    store: ForeshadowingStore
  ): void {
    plugin.registerEvent(
      plugin.app.workspace.on('editor-menu', (menu, editor, view) => {
        const selection = editor.getSelection()
        const file = view.file
        if (!selection.trim() || !file) return

        menu.addItem((item) => {
          item.setTitle(t('v.fore.add'))
          item.setIcon('message-circle')
          item.onClick(() => {
            const modal = new ForeshadowingModal(plugin.app, {
              heading: t('v.fore.add'),
              sourceChapter: { name: file.basename, path: file.path },
              content: selection
            })
            modal.submitHandler = async (foreshadowing) => {
              await store.upsert(foreshadowing)
              new Notice(t('v.fore.added'))
              plugin.refreshViews()
            }
            modal.open()
          })
        })
      })
    )
  }
}
