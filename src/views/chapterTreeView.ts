import { effectiveWordCountField } from '../utils/wordCount'
import {
  App,
  FuzzySuggestModal,
  ItemView,
  Menu,
  Modal,
  Notice,
  setIcon,
  TFile,
  TFolder,
  WorkspaceLeaf
} from 'obsidian'
import { getLanguage, t } from '../i18n'
import type MaziPlugin from '../main'
import { TextPromptModal } from '../ui/textPromptModal'
import { LinkScanModal } from '../ui/linkScanModal'
import {
  ensureVolumeOutline,
  isVolumeOutlinePath,
  readVolumeOutlineMap,
  removeChapterFromVolume,
  removeVolumeOutlineDir,
  renameChapterInVolume,
  renameVolumeOutlineDir,
  reorderVolumeOutline,
  writeChapterOutlineToVolume
} from '../utils/volumeOutline'
import {
  chapterTitle,
  formatChapterName,
  formatVolumeName,
  normalizeChapterName,
  normalizeVolumeName,
  nextOrder,
  parseName
} from '../utils/chapterNaming'
import {
  moveChapterToVolume,
  reorderChapterFiles,
  reorderVolumeFolders,
  renumberWholeBook,
  type RenumberMode
} from '../utils/chapterReorder'

export const VIEW_TYPE_CHAPTER_TREE = 'mazi-chapter-tree'

interface Volume {
  folder: TFolder
  chapters: TFile[]
  collapsed: boolean
}

/** 从字符串开头提取数字，用于自然排序 */
function leadingNumber(name: string): number {
  const m = name.match(/^(\d+)/)
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER
}

function naturalCompare(a: string, b: string): number {
  const na = leadingNumber(a)
  const nb = leadingNumber(b)
  if (na !== nb) return na - nb
  return a.localeCompare(b, 'zh-CN')
}

/** 批量操作确认弹窗 */
class ConfirmModal extends Modal {
  constructor(
    app: App,
    private message: string,
    private confirmText: string,
    private onConfirm: () => void
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    titleEl.setText(t('common.confirm'))
    contentEl.createEl('p', { text: this.message })
    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const ok = footer.createEl('button', { cls: 'mod-cta', text: this.confirmText })
    ok.addEventListener('click', () => {
      this.close()
      this.onConfirm()
    })
  }
}

/** 全书重新编号：选择章节编号模式 */
class RenumberBookModal extends Modal {
  constructor(app: App, private volumeCount: number, private onPick: (mode: RenumberMode) => void) {
    super(app)
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    titleEl.setText(t('ct.renumberBook'))
    contentEl.createEl('p', {
      cls: 'mazi-muted',
      text: t('ct.renumberBook.intro', { n: this.volumeCount })
    })

    const opt = (
      title: string,
      desc: string,
      mode: RenumberMode
    ) => {
      const card = contentEl.createDiv()
      card.setCssProps({ '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-padding': '12px', '--mazi-margin-top': '10px', '--mazi-cursor': 'pointer' })
      card.addClass('mazi-v-border', 'mazi-v-border-radius', 'mazi-v-padding', 'mazi-v-margin-top', 'mazi-v-cursor')
      const titleEl = card.createDiv()
      titleEl.textContent = title
      titleEl.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '14px', '--mazi-margin-bottom': '4px' })
      titleEl.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin-bottom')
      const d = card.createDiv()
      d.textContent = desc
      d.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-line-height': '1.5' })
      d.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-line-height')
      const pick = () => {
        this.close()
        this.onPick(mode)
      }
      card.addEventListener('click', pick)
      card.addEventListener('mouseenter', () => {
        card.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
        card.addClass('mazi-v-background')
      })
      card.addEventListener('mouseleave', () => {
        card.setCssProps({ '--mazi-background': 'none' })
        card.addClass('mazi-v-background')
      })
      return card
    }

    opt(
      t('ct.mode.continuous'),
      t('ct.mode.continuousDesc'),
      'global'
    )
    opt(
      t('ct.mode.perVolume'),
      t('ct.mode.perVolumeDesc'),
      'perVolume'
    )

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
  }
}

/** 新建卷弹窗 */
class NewVolumeModal extends Modal {
  private draftName = ''

  constructor(
    app: App,
    private rootPath: string,
    private volumes: TFolder[],
    private onSubmit: (name: string) => void
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    titleEl.setText(t('ct.newVolume'))

    const hint = contentEl.createEl('p', {
      cls: 'mazi-muted',
      text: t('ct.target', { path: this.rootPath })
    })

    const input = contentEl.createEl('input', {
      type: 'text',
      cls: 'mazi-volume-input',
      placeholder: t('ct.newVolume.placeholder')
    })
    input.setCssProps({ '--mazi-width': '100%' })
    input.addClass('mazi-v-width')
    input.focus()

    // 用户只填标题；序号与「第X卷」按已有卷的最大编号派生，避免跳号时错位
    const nextNum = nextOrder(this.volumes.map((v) => v.name))
    const preview = contentEl.createDiv()
    preview.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '4px' })
    preview.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    const updateName = () => {
      const title = input.value.trim()
      this.draftName = formatVolumeName(nextNum, title, getLanguage())
      preview.textContent = t('ct.willSaveAs', { name: this.draftName })
    }
    input.select()
    input.addEventListener('input', updateName)
    updateName()

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.submit()
    })

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: t('common.create') })
    save.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const name = this.draftName.trim()
    if (!name) {
      new Notice(t('ct.newVolume.validate'))
      return
    }
    this.onSubmit(name)
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 新建章节弹窗 */
/** 新建章节提交的数据 */
export interface NewChapterDraft {
  name: string
  pov: string
  characters: string[]
  scenes: string[]
  items: string[]
  summary: string
}

class NewChapterModal extends Modal {
  private draft: NewChapterDraft = {
    name: '',
    pov: '',
    characters: [],
    scenes: [],
    items: [],
    summary: ''
  }

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private volumePath: string,
    private existingChapterNames: string[],
    private onSubmit: (draft: NewChapterDraft) => void
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this
    titleEl.setText(t('ct.newChapter'))
    contentEl.setCssProps({ '--mazi-min-width': '480px' })
    contentEl.addClass('mazi-v-min-width')

    contentEl.createEl('p', {
      cls: 'mazi-muted',
      text: t('ct.target', { path: this.volumePath })
    })

    // 章节名：用户只填标题，序号与「第X章」按卷内已有最大编号派生
    const nameLabel = contentEl.createEl('label', { text: t('ct.newChapter.label') })
    nameLabel.setCssProps({ '--mazi-display': 'block', '--mazi-font-size': '13px', '--mazi-margin-top': '8px', '--mazi-margin-bottom': '4px' })
    nameLabel.addClass('mazi-v-display', 'mazi-v-font-size', 'mazi-v-margin-top', 'mazi-v-margin-bottom')
    const nameInput = contentEl.createEl('input', {
      type: 'text',
      cls: 'mazi-chapter-input',
      placeholder: t('ct.newChapter.placeholder')
    })
    nameInput.setCssProps({ '--mazi-width': '100%', '--mazi-padding': '6px 10px', '--mazi-font-size': '14px' })
    nameInput.addClass('mazi-v-width', 'mazi-v-padding', 'mazi-v-font-size')
    const nextNum = nextOrder(this.existingChapterNames)
    nameInput.value = t('ct.newChapter.default')
    const preview = contentEl.createDiv()
    preview.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '4px' })
    preview.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    const updateName = () => {
      const title = nameInput.value.trim() || t('ct.newChapter.default')
      this.draft.name = formatChapterName(nextNum, title, getLanguage())
      preview.textContent = t('ct.willSaveAs', { name: this.draft.name })
    }
    nameInput.select()
    nameInput.addEventListener('input', updateName)
    updateName()
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) this.submit()
    })

    // 候选列表
    const allCharacters = this.plugin.store?.list().map((c) => c.name) || []
    const allScenes = (await this.plugin.sceneStore?.scan())?.map((s) => s.name) || []
    const allItems = (await this.plugin.itemStore?.scan())?.map((i) => i.name) || []

    // 通用字段渲染
    const addField = (
      label: string,
      placeholder: string,
      candidates: string[],
      onInput: (v: string) => void,
      initial = ''
    ) => {
      const lbl = contentEl.createEl('label', { text: label })
      lbl.setCssProps({ '--mazi-display': 'block', '--mazi-font-size': '13px', '--mazi-margin-top': '10px', '--mazi-margin-bottom': '4px' })
      lbl.addClass('mazi-v-display', 'mazi-v-font-size', 'mazi-v-margin-top', 'mazi-v-margin-bottom')
      const listId = 'mazi-nc-' + Math.random().toString(36).slice(2, 6)
      const input = contentEl.createEl('input', { type: 'text', placeholder })
      input.setCssProps({ '--mazi-width': '100%', '--mazi-padding': '6px 10px', '--mazi-font-size': '13px' })
      input.addClass('mazi-v-width', 'mazi-v-padding', 'mazi-v-font-size')
      input.setAttribute('list', listId)
      input.value = initial
      input.addEventListener('input', () => onInput(input.value))
      const dl = contentEl.createEl('datalist')
      dl.id = listId
      for (const c of candidates) dl.createEl('option', { value: c })
    }

    addField(t('ct.field.pov'), t('ct.field.pov.placeholder'), allCharacters, (v) => (this.draft.pov = v))
    addField(t('common.characters'), t('ct.field.chars.placeholder'), allCharacters, (v) => {
      this.draft.characters = v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    })
    addField(t('common.scenes'), t('ct.field.comma'), allScenes, (v) => {
      this.draft.scenes = v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    })
    addField(t('common.items'), t('ct.field.comma'), allItems, (v) => {
      this.draft.items = v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    })

    // 本章概要（写进正文的章节设定区块）
    const sumLabel = contentEl.createEl('label', { text: t('ct.field.summary') })
    sumLabel.setCssProps({ '--mazi-display': 'block', '--mazi-font-size': '13px', '--mazi-margin-top': '10px', '--mazi-margin-bottom': '4px' })
    sumLabel.addClass('mazi-v-display', 'mazi-v-font-size', 'mazi-v-margin-top', 'mazi-v-margin-bottom')
    const summary = contentEl.createEl('textarea', { placeholder: t('ct.field.summary.placeholder') })
    summary.setCssProps({ '--mazi-width': '100%', '--mazi-padding': '6px 10px', '--mazi-font-size': '13px', '--mazi-min-height': '60px', '--mazi-font-family': 'inherit' })
    summary.addClass('mazi-v-width', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-min-height', 'mazi-v-font-family')
    summary.addEventListener('input', () => (this.draft.summary = summary.value))

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '14px' })
    footer.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: t('common.create') })
    save.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const name = this.draft.name.trim()
    if (!name) {
      new Notice(t('ct.newChapter.validate'))
      return
    }
    this.onSubmit({ ...this.draft, name })
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 选择卷（当前没有卷时提示先建卷） */
class PickVolumeModal extends FuzzySuggestModal<TFolder> {
  constructor(app: App, volumes: TFolder[], private onPick: (v: TFolder) => void) {
    super(app)
    this.volumes = volumes
  }
  private volumes: TFolder[]

  getItems(): TFolder[] {
    return this.volumes
  }
  getItemText(item: TFolder): string {
    return item.path
  }
  onChooseItem(item: TFolder): void {
    this.onPick(item)
  }
}

export class ChapterTreeView extends ItemView {
  private volumes: Volume[] = []
  private collapsed = new Set<string>()
  private refreshDebounce: number | null = null
  private unbindVault: (() => void) | null = null

  // 拖拽状态
  private draggedFile: TFile | null = null
  private dragSourceVolume: Volume | null = null
  private draggedVolume: Volume | null = null
  private dropIndicator: HTMLDivElement | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return VIEW_TYPE_CHAPTER_TREE
  }
  getDisplayText(): string {
    return t('ct.title')
  }
  getIcon(): string {
    return 'book-open'
  }

  async onOpen(): Promise<void> {
    try {
      this.bindVault()
      this.scanAndRender()
    } catch (err) {
      console.error('[chapter-tree] onOpen FAILED', err)
      const errDiv = this.contentEl.createDiv({ cls: 'mazi-error-panel' })
      errDiv.setCssProps({ '--mazi-padding': '20px' })
      errDiv.addClass('mazi-v-padding')
      errDiv.setCssProps({ '--mazi-color': 'var(--text-error)' })
      errDiv.addClass('mazi-v-color')
      errDiv.textContent = t('ct.err.load', { msg: (err as Error).message })
    }
  }

  async onClose(): Promise<void> {
    if (this.unbindVault) {
      this.unbindVault()
      this.unbindVault = null
    }
    if (this.refreshDebounce !== null) window.clearTimeout(this.refreshDebounce)
    this.contentEl.empty()
  }

  // ---------- Vault 事件监听 ----------

  private bindVault(): void {
    const vault = this.app.vault
    const onRefresh = () => this.scheduleRefresh()
    vault.on('create', onRefresh)
    vault.on('delete', onRefresh)
    vault.on('rename', onRefresh)
    vault.on('modify', (file) => {
      // 只有章节文件改动才需要刷新（因为可能要更新字数）
      if (file instanceof TFile && file.extension === 'md' && this.isChapterFile(file.path)) {
        this.scheduleRefresh()
      }
    })
    this.unbindVault = () => {
      vault.off('create', onRefresh)
      vault.off('delete', onRefresh)
      vault.off('rename', onRefresh)
    }
  }

  private scheduleRefresh(): void {
    if (this.refreshDebounce) window.clearTimeout(this.refreshDebounce)
    this.refreshDebounce = window.setTimeout(() => this.scanAndRender(), 300)
  }

  private isChapterFile(path: string): boolean {
    const root = this.plugin.chapterRootPath()
    return (
      path.startsWith(`${root}/`) &&
      path.endsWith('.md') &&
      !isVolumeOutlinePath(path, root)
    )
  }

  // ---------- 扫描 + 渲染 ----------

  private scanAndRender(): void {
    try {
      // 与文件树 / 首页共用统计服务；invalidate 后再 get，保证卷汇总是最新的
      this.plugin.chapterStats.invalidate()
      void this.plugin.chapterStats
        .get()
        .then(() => this._scanAndRender())
        .catch((err) => {
          console.warn('[chapter-tree] 章节统计失败，退回不含字数的渲染', err)
          this._scanAndRender()
        })
    } catch (err) {
      console.error('[chapter-tree] scanAndRender FAILED', err)
    }
  }

  private _scanAndRender(): void {
    const rootPath = this.plugin.chapterRootPath()
    const root = this.app.vault.getAbstractFileByPath(rootPath)

    this.volumes = []

    if (root instanceof TFolder) {
      // 扫描子文件夹 = 卷
      const folders = root.children.filter((c) => c instanceof TFolder) as TFolder[]
      folders.sort((a, b) => naturalCompare(a.name, b.name))

      for (const folder of folders) {
        // 卷大纲.md 是设定文件，不是章节，不能出现在章节列表里
        const chapters = folder.children
          .filter(
            (c): c is TFile =>
              c instanceof TFile &&
              c.extension === 'md' &&
              !isVolumeOutlinePath(c.path, rootPath)
          )
        chapters.sort((a, b) => naturalCompare(a.name, b.name))
        this.volumes.push({
          folder,
          chapters,
          collapsed: this.collapsed.has(folder.path)
        })
      }
    }

    this.render()
  }

  private render(): void {
    const root = this.contentEl
    root.empty()

    // 顶部工具栏 —— 全 inline style
    const top = root.createDiv()
    top.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '10px', '--mazi-padding': '12px 16px', '--mazi-border-bottom': '1px solid var(--background-modifier-border-hover)', '--mazi-background': 'var(--background-secondary)' })
    top.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-background')
    const title = top.createEl('div')
    title.textContent = t('ct.header')
    title.setCssProps({ '--mazi-font-weight': '700', '--mazi-font-size': '16px', '--mazi-color': 'var(--text-normal)' })
    title.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-color')
    const snap = this.plugin.chapterStats.peek()
    if (snap && snap.chapters > 0) {
      const sum = top.createEl('div')
      sum.textContent = t('ct.header.stats', { volumes: this.volumes.length, chapters: snap.chapters, words: snap.words.toLocaleString() })
      sum.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-left': '12px', '--mazi-white-space': 'nowrap' })
      sum.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-left', 'mazi-v-white-space')
    }
    const actions = top.createDiv()
    actions.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-margin-left': 'auto' })
    actions.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-margin-left')

    const mkBtn = (text: string): HTMLButtonElement => {
      const b = actions.createEl('button', { text })
      b.setCssProps({ '--mazi-padding': '6px 14px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--interactive-normal)', '--mazi-color': 'var(--text-normal)', '--mazi-cursor': 'pointer', '--mazi-font-size': '14px' })
      b.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-font-size')
      b.addEventListener('mouseenter', () => { b.setCssProps({ '--mazi-background': 'var(--interactive-hover)' })
      b.addClass('mazi-v-background') })
      b.addEventListener('mouseleave', () => { b.setCssProps({ '--mazi-background': 'var(--interactive-normal)' })
      b.addClass('mazi-v-background') })
      return b
    }

    const addVolBtn = mkBtn(t('ct.btn.newVolume'))
    addVolBtn.addEventListener('click', () => this.createVolume())

    const addChBtn = mkBtn(t('ct.btn.newChapter'))
    addChBtn.addEventListener('click', () => this.createChapterInActiveVolume())

    const refreshBtn = mkBtn(t('common.refreshLong'))
    refreshBtn.addEventListener('click', () => this.scanAndRender())

    const expandAllBtn = mkBtn(t('ct.btn.expandAll'))
    expandAllBtn.title = t('ct.btn.expandAll.desc')
    expandAllBtn.addEventListener('click', () => {
      this.collapsed.clear()
      for (const vol of this.volumes) vol.collapsed = false
      this.render()
    })

    const collapseAllBtn = mkBtn(t('ct.btn.collapseAll'))
    collapseAllBtn.title = t('ct.btn.collapseAll.desc')
    collapseAllBtn.addEventListener('click', () => {
      for (const vol of this.volumes) {
        this.collapsed.add(vol.folder.path)
        vol.collapsed = true
      }
      this.render()
    })

    const renumberAllBtn = mkBtn(t('ct.btn.renumberBook'))
    renumberAllBtn.title = t('ct.btn.renumberBook.desc')
    renumberAllBtn.addEventListener('click', () => this.renumberBook())

    const linkBtn = mkBtn(t('ct.btn.scanLinks'))
    linkBtn.title = t('ct.btn.scanLinks.desc')
    linkBtn.addEventListener('click', () => {
      new LinkScanModal(this.app, this.plugin).open()
    })

    // 空态
    if (this.volumes.length === 0) {
      const empty = root.createDiv()
      empty.setCssProps({ '--mazi-padding': '60px 20px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-faint)' })
      empty.addClass('mazi-v-padding', 'mazi-v-text-align', 'mazi-v-color')
      empty.createEl('div', { cls: 'mazi-v-font-size mazi-v-margin-bottom mazi-v-color', text: t('ct.empty') }).setCssProps({ '--mazi-font-size': '18px', '--mazi-margin-bottom': '10px', '--mazi-color': 'var(--text-muted)' })
      empty.createEl('p', { cls: 'mazi-v-font-size',
        text: t('ct.empty.hint')
      }).setCssProps({ '--mazi-font-size': '14px' })
      return
    }

    // 卷列表容器
    const list = root.createDiv()
    list.setCssProps({ '--mazi-padding': '6px 0' })
    list.addClass('mazi-v-padding')
    for (const vol of this.volumes) {
      this.renderVolume(list, vol)
    }
  }

  private renderVolume(parent: HTMLElement, vol: Volume): void {
    const row = parent.createDiv()
    row.draggable = true
    row.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-padding': '6px 12px', '--mazi-cursor': 'grab', '--mazi-border-radius': '4px' })
    row.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-cursor', 'mazi-v-border-radius')

    // 卷拖拽排序（整卷移动，章节随卷文件夹一起走，不需要改章节名）
    row.addEventListener('dragstart', (e) => {
      // 从按钮开始拖的场景不成立，但保险起见跳过交互控件
      if ((e.target as HTMLElement).closest('button')) {
        e.preventDefault()
        return
      }
      this.draggedVolume = vol
      this.draggedFile = null
      row.setCssProps({ '--mazi-opacity': '0.4' })
      row.addClass('mazi-v-opacity')
      e.dataTransfer?.setData('text/plain', vol.folder.path)
    })
    row.addEventListener('dragend', () => {
      row.setCssProps({ '--mazi-opacity': '1' })
      row.addClass('mazi-v-opacity')
      this.clearDropIndicator()
      this.draggedVolume = null
    })
    row.addEventListener('dragover', (e) => {
      e.preventDefault()
      if (!this.draggedVolume || this.draggedVolume === vol) return
      const rect = row.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      this.showDropIndicator(parent, row, before)
    })
    row.addEventListener('dragleave', (e) => {
      if (!row.contains(e.relatedTarget as Node)) this.clearDropIndicator()
    })
    row.addEventListener('drop', (e) => {
      e.preventDefault()
      if (!this.draggedVolume || this.draggedVolume === vol) { this.clearDropIndicator(); return }
      const rect = row.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      const dragged = this.draggedVolume
      this.clearDropIndicator()
      void this.reorderVolumes(dragged, vol, before)
    })

    const collapseBtn = row.createEl('button')
    collapseBtn.textContent = vol.collapsed ? '▶' : '▼'
    collapseBtn.setCssProps({ '--mazi-width': '22px', '--mazi-height': '22px', '--mazi-font-size': '11px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-faint)', '--mazi-cursor': 'pointer', '--mazi-padding': '0', '--mazi-flex-shrink': '0' })
    collapseBtn.addClass('mazi-v-width', 'mazi-v-height', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-padding', 'mazi-v-flex-shrink')
    collapseBtn.addEventListener('mouseenter', () => { collapseBtn.setCssProps({ '--mazi-color': 'var(--interactive-accent)' })
    collapseBtn.addClass('mazi-v-color') })
    collapseBtn.addEventListener('mouseleave', () => { collapseBtn.setCssProps({ '--mazi-color': 'var(--text-faint)' })
    collapseBtn.addClass('mazi-v-color') })
    collapseBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      // 同步两处状态：Set 是跨重扫的持久源，vol.collapsed 是本帧渲染依据。
      // 之前只改 Set 就 render，vol.collapsed 仍是旧值，导致按钮看似无反应。
      const next = !vol.collapsed
      vol.collapsed = next
      if (next) this.collapsed.add(vol.folder.path)
      else this.collapsed.delete(vol.folder.path)
      collapseBtn.textContent = next ? '▶' : '▼'
      this.render()
    })

    const volName = row.createDiv()
    volName.textContent = vol.folder.name
    volName.title = vol.folder.path
    volName.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '15px', '--mazi-color': 'var(--text-normal)', '--mazi-flex': '1', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
    volName.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-flex', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')

    const count = row.createDiv()
    const volStat = this.plugin.chapterStats.peek()?.folders.get(vol.folder.path)
    count.textContent =
      volStat && volStat.chapters > 0
        ? t('ct.vol.stats', { chapters: vol.chapters.length, words: volStat.words.toLocaleString() })
        : t('common.chapterCount', { n: vol.chapters.length })
    count.title = t('ct.vol.stat')
    count.setCssProps({ '--mazi-font-size': '13px', '--mazi-color': 'var(--text-faint)', '--mazi-white-space': 'nowrap' })
    count.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-white-space')

    const mkIconBtn = (emoji: string, title: string, onClick: () => void): HTMLButtonElement => {
      const b = row.createEl('button')
      b.textContent = emoji
      b.title = title
      b.setCssProps({ '--mazi-width': '26px', '--mazi-height': '26px', '--mazi-font-size': '14px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-muted)', '--mazi-cursor': 'pointer', '--mazi-border-radius': '4px', '--mazi-display': 'inline-flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'center' })
      b.addClass('mazi-v-width', 'mazi-v-height', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-border-radius', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content')
      b.addEventListener('mouseenter', () => { b.setCssProps({ '--mazi-color': 'var(--text-normal)' })
      b.addClass('mazi-v-color'); b.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
      b.addClass('mazi-v-background') })
      b.addEventListener('mouseleave', () => { b.setCssProps({ '--mazi-color': 'var(--text-muted)' })
      b.addClass('mazi-v-color'); b.setCssProps({ '--mazi-background': 'none' })
      b.addClass('mazi-v-background') })
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
      return b
    }

    mkIconBtn('＋', t('ct.vol.newChapter'), () => this.createChapterInVolume(vol.folder))
    mkIconBtn('🔢', t('ct.vol.renumber'), () =>
      this.renumberVolume(vol)
    )
    mkIconBtn('📄', t('ct.vol.openOutline'), () => {
      void (async () => {
        try {
          const outline = await ensureVolumeOutline(this.app, vol.folder.path)
          await this.app.workspace.getLeaf(false).openFile(outline)
        } catch (err) {
          new Notice(t('common.err.open', { msg: (err as Error).message }))
        }
      })()
    })
    mkIconBtn('📦', t('ct.vol.export'), () => this.exportVolume(vol.folder))
    mkIconBtn('✎', t('ct.vol.rename'), () => this.renameVolume(vol.folder))
    mkIconBtn('🗑', t('ct.vol.delete'), () => this.deleteVolume(vol.folder))

    if (!vol.collapsed) {
      const chList = parent.createDiv()
      chList.setCssProps({ '--mazi-position': 'relative' })
      chList.addClass('mazi-v-position')
      chList.dataset.volumePath = vol.folder.path
      for (const ch of vol.chapters) {
        this.renderChapter(chList, ch, vol)
      }
    }
  }

  private renderChapter(parent: HTMLElement, file: TFile, vol: Volume): void {
    const row = parent.createDiv()
    row.draggable = true
    row.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '6px', '--mazi-padding': '4px 12px 4px 44px', '--mazi-cursor': 'grab', '--mazi-border-radius': '4px', '--mazi-transition': 'background 120ms', '--mazi-position': 'relative' })
    row.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-cursor', 'mazi-v-border-radius', 'mazi-v-transition', 'mazi-v-position')

    // 拖拽事件
    row.addEventListener('dragstart', (e) => {
      this.draggedFile = file
      this.dragSourceVolume = vol
      row.setCssProps({ '--mazi-opacity': '0.4' })
      row.addClass('mazi-v-opacity')
      e.dataTransfer?.setData('text/plain', file.path)
    })
    row.addEventListener('dragend', () => {
      row.setCssProps({ '--mazi-opacity': '1' })
      row.addClass('mazi-v-opacity')
      this.clearDropIndicator()
      this.draggedFile = null
      this.dragSourceVolume = null
    })
    row.addEventListener('dragover', (e) => {
      e.preventDefault()
      if (!this.draggedFile || this.draggedFile === file) return
      const rect = row.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      this.showDropIndicator(parent, row, before)
    })
    row.addEventListener('dragleave', (e) => {
      // 只有真正离开整个 row 才隐藏
      if (!row.contains(e.relatedTarget as Node)) {
        this.clearDropIndicator()
      }
    })
    row.addEventListener('drop', (e) => {
      e.preventDefault()
      if (!this.draggedFile || this.draggedFile === file) { this.clearDropIndicator(); return }
      const rect = row.getBoundingClientRect()
      const before = e.clientY < rect.top + rect.height / 2
      const dragged = this.draggedFile
      const srcVol = this.dragSourceVolume
      this.clearDropIndicator()
      if (srcVol && srcVol.folder.path !== vol.folder.path) {
        // 跨卷：移动文件 + 迁移大纲设定 + 两卷分别重排
        void this.moveChapterAcrossVolumes(srcVol, vol, dragged, file, before)
      } else {
        void this.reorderChapters(vol, dragged, file, before)
      }
    })

    const bullet = row.createEl('span')
    bullet.textContent = '•'
    bullet.setCssProps({ '--mazi-color': 'var(--background-modifier-border)', '--mazi-font-size': '11px', '--mazi-width': '12px', '--mazi-text-align': 'center', '--mazi-flex-shrink': '0' })
    bullet.addClass('mazi-v-color', 'mazi-v-font-size', 'mazi-v-width', 'mazi-v-text-align', 'mazi-v-flex-shrink')

    const name = row.createDiv()
    name.textContent = file.basename
    name.title = file.path
    name.setCssProps({ '--mazi-font-size': '14px', '--mazi-color': 'var(--text-normal)', '--mazi-flex': '1', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
    name.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-flex', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')
    name.addEventListener('click', () => {
      void this.app.workspace.getLeaf(false).openFile(file)
    })

    // 字数
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
    const field = effectiveWordCountField(this.plugin.data.settings.wordCountField)
    const storedWc = fm?.[field] as number | undefined

    const wcEl = row.createDiv()
    wcEl.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-flex-shrink': '0' })
    wcEl.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-flex-shrink')
    if (storedWc != null && storedWc > 0) {
      wcEl.textContent = t('h.plan.words', { n: storedWc.toLocaleString() })
    } else {
      wcEl.textContent = '…'
      void this.computeWordCount(file).then((wc) => {
        wcEl.textContent = t('h.plan.words', { n: wc.toLocaleString() })
      })
    }

    const mkIconBtn = (emoji: string, title: string, onClick: () => void): HTMLButtonElement => {
      const b = row.createEl('button')
      b.textContent = emoji
      b.title = title
      // 纯图标按钮补 aria-label，读屏与悬停提示都能说明用途；留 2px 间距降低误触
      b.setAttribute('aria-label', title)
      b.setAttribute('type', 'button')
      b.setCssProps({ '--mazi-width': '26px', '--mazi-height': '26px', '--mazi-margin-left': '2px', '--mazi-font-size': '13px', '--mazi-background': 'none', '--mazi-border': 'none', '--mazi-color': 'var(--text-faint)', '--mazi-cursor': 'pointer', '--mazi-border-radius': '4px', '--mazi-display': 'inline-flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'center', '--mazi-opacity': '0' })
      b.addClass('mazi-v-width', 'mazi-v-height', 'mazi-v-margin-left', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-border', 'mazi-v-color', 'mazi-v-cursor', 'mazi-v-border-radius', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-opacity')
      b.addEventListener('mouseenter', () => { b.setCssProps({ '--mazi-color': 'var(--text-normal)' })
      b.addClass('mazi-v-color'); b.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
      b.addClass('mazi-v-background') })
      b.addEventListener('mouseleave', () => { b.setCssProps({ '--mazi-color': 'var(--text-faint)' })
      b.addClass('mazi-v-color'); b.setCssProps({ '--mazi-background': 'none' })
      b.addClass('mazi-v-background') })
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
      return b
    }

    const renameBtn = mkIconBtn('✎', t('common.rename'), () => this.renameChapter(file))
    const metaBtn = mkIconBtn('📋', t('ct.chapter.meta'), () => {
      // 动态 import 避免循环依赖
      import('../ui/chapterMetaModal').then(({ ChapterMetaModal }) => {
        new ChapterMetaModal(this.app, this.plugin, file).open()
      })
    })
    const historyBtn = mkIconBtn('⏱', t('common.history'), () => {
      import('../ui/snapshotModal').then(({ SnapshotModal }) => {
        new SnapshotModal(this.app, this.plugin, file).open()
      })
    })
    const delBtn = mkIconBtn('🗑', t('common.moveToTrash'), () => this.deleteChapter(file))

    // hover 效果 + 显示操作按钮
    row.addEventListener('mouseenter', () => {
      // 用主题变量而非硬编码深色，避免浅色主题下 hover 变成突兀的黑块
      row.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
      row.addClass('mazi-v-background')
      row.setCssProps({ '--mazi-cursor': 'grab' })
      row.addClass('mazi-v-cursor')
      renameBtn.setCssProps({ '--mazi-opacity': '1' })
      renameBtn.addClass('mazi-v-opacity')
      metaBtn.setCssProps({ '--mazi-opacity': '1' })
      metaBtn.addClass('mazi-v-opacity')
      historyBtn.setCssProps({ '--mazi-opacity': '1' })
      historyBtn.addClass('mazi-v-opacity')
      delBtn.setCssProps({ '--mazi-opacity': '1' })
      delBtn.addClass('mazi-v-opacity')
    })
    row.addEventListener('mouseleave', () => {
      row.setCssProps({ '--mazi-background': 'none' })
      row.addClass('mazi-v-background')
      row.setCssProps({ '--mazi-cursor': 'default' })
      row.addClass('mazi-v-cursor')
      renameBtn.setCssProps({ '--mazi-opacity': '0' })
      renameBtn.addClass('mazi-v-opacity')
      metaBtn.setCssProps({ '--mazi-opacity': '0' })
      metaBtn.addClass('mazi-v-opacity')
      historyBtn.setCssProps({ '--mazi-opacity': '0' })
      historyBtn.addClass('mazi-v-opacity')
      delBtn.setCssProps({ '--mazi-opacity': '0' })
      delBtn.addClass('mazi-v-opacity')
    })

    // 右键菜单：历史版本 / 移到回收站（与 hover 按钮等价，显式入口）
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const menu = new Menu()
      menu.addItem((item) => {
        item
          .setTitle(t('common.history'))
          .setIcon('history')
          .onClick(() => {
            import('../ui/snapshotModal').then(({ SnapshotModal }) => {
              new SnapshotModal(this.app, this.plugin, file).open()
            })
          })
      })
      menu.addItem((item) => {
        item
          .setTitle(t('common.moveToTrash'))
          .setIcon('trash')
          .setSection('danger')
          .onClick(() => void this.deleteChapter(file))
      })
      menu.showAtMouseEvent(e)
    })
  }

  // ---------- 拖拽辅助 ----------

  private showDropIndicator(parent: HTMLElement, targetRow: HTMLElement, before: boolean): void {
    this.clearDropIndicator()
    const indicator = parent.createDiv()
    indicator.setCssProps({ '--mazi-height': '3px', '--mazi-background': 'var(--interactive-accent)', '--mazi-border-radius': '2px', '--mazi-margin': '0 12px' })
    indicator.addClass('mazi-v-height', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-margin')
    if (before) {
      targetRow.before(indicator)
    } else {
      targetRow.after(indicator)
    }
    this.dropIndicator = indicator
  }

  private clearDropIndicator(): void {
    if (this.dropIndicator && this.dropIndicator.parentNode) {
      this.dropIndicator.parentNode.removeChild(this.dropIndicator)
    }
    this.dropIndicator = null
  }

  /** 重排同卷内章节：把 dragged 插到 target 的 before/after 位置，然后批量重命名 */
  private async reorderChapters(
    vol: Volume,
    dragged: TFile,
    target: TFile,
    before: boolean
  ): Promise<void> {
    const arr = [...vol.chapters]
    const draggedIdx = arr.indexOf(dragged)
    if (draggedIdx < 0) return
    arr.splice(draggedIdx, 1)

    const targetIdx = arr.indexOf(target)
    if (targetIdx < 0) return
    const insertIdx = before ? targetIdx : targetIdx + 1
    arr.splice(insertIdx, 0, dragged)

    const oldIdx = draggedIdx
    const newIdx = insertIdx > draggedIdx ? insertIdx - 1 : insertIdx
    if (oldIdx === newIdx) return

    try {
      // 两阶段重命名 + 卷大纲重建统一交给公共工具。
      // 单向方案：章节树是转换后的唯一维护真源，重排只影响章节自身，不回写大纲笔记。
      const volPath = vol.folder.path
      await reorderChapterFiles(this.app, volPath, arr)
      new Notice(t('ct.chapter.orderUpdated'))
    } catch (err) {
      new Notice(t('ct.err.sort', { msg: (err as Error).message }))
      await this.scanAndRender()
    }
  }

  /** 按当前显示顺序把本卷章节重排为连续编号，消除跳号（复用拖拽的两阶段重命名 + 大纲同步） */
  private renumberVolume(vol: Volume): void {
    const ordered = [...vol.chapters]
    if (ordered.length < 2) {
      new Notice(t('ct.vol.tooFew'))
      return
    }
    const hasGap = ordered.some((f, i) => parseName(f.basename).order !== i + 1)
    const msg = hasGap
      ? t('ct.renumberVol.gaps', { name: vol.folder.name, n: ordered.length })
      : t('ct.renumberVol.continuous', { name: vol.folder.name, n: ordered.length })
    new ConfirmModal(this.app, msg, t('common.renumber'), () => {
      void this.doRenumberVolume(vol, ordered)
    }).open()
  }

  private async doRenumberVolume(vol: Volume, ordered: TFile[]): Promise<void> {
    try {
      const result = await reorderChapterFiles(this.app, vol.folder.path, ordered)
      if (!result) {
        new Notice(t('ct.vol.noChange'))
        return
      }
      new Notice(t('ct.renumberVol.done', { n: result.length }))
      await this.scanAndRender()
    } catch (err) {
      new Notice(t('ct.renumberVol.failed', { msg: (err as Error).message }))
      await this.scanAndRender()
    }
  }

  /** 全书重新编号：先选模式，再确认（会批量改卷名 + 章名 + 同步大纲） */
  private renumberBook(): void {
    if (this.volumes.length === 0) {
      new Notice(t('ct.vol.noneToRenumber'))
      return
    }
    new RenumberBookModal(this.app, this.volumes.length, (mode) => {
      const modeLabel = mode === 'global' ? t('ct.mode.continuousShort') : t('ct.mode.perVolumeShort')
      const totalChapters = this.volumes.reduce((n, v) => n + v.chapters.length, 0)
      const msg =
        t('ct.renumberBook.introLine', { volumes: this.volumes.length, mode: modeLabel, chapters: totalChapters }) +
        t('ct.renumberBook.confirm')
      new ConfirmModal(this.app, msg, t('ct.renumberBook.start'), () => {
        void this.doRenumberBook(mode)
      }).open()
    }).open()
  }

  private async doRenumberBook(mode: RenumberMode): Promise<void> {
    try {
      const result = await renumberWholeBook({
        app: this.app,
        volumes: this.volumes.map((v) => ({ folder: v.folder, chapters: v.chapters })),
        mode
      })
      new Notice(
        t('ct.renumberBook.done', { volumes: result.volumesRenamed, chapters: result.chaptersRenamed })
      )
      await this.scanAndRender()
    } catch (err) {
      new Notice(t('ct.renumberBook.failed', { msg: (err as Error).message }))
      await this.scanAndRender()
    }
  }

  /** 卷拖动排序：把 dragged 卷插到 target 卷的 before/after 位置，然后卷文件夹整体重排 */
  private async reorderVolumes(dragged: Volume, target: Volume, before: boolean): Promise<void> {
    const arr = [...this.volumes]
    const from = arr.indexOf(dragged)
    if (from < 0) return
    arr.splice(from, 1)
    const targetIdx = arr.indexOf(target)
    if (targetIdx < 0) return
    const insertIdx = before ? targetIdx : targetIdx + 1
    arr.splice(insertIdx, 0, dragged)

    const oldOrder = this.volumes.map((v) => v.folder.path).join('|')
    const newOrder = arr.map((v) => v.folder.path).join('|')
    if (oldOrder === newOrder) return

    try {
      await reorderVolumeFolders(
        this.app,
        arr.map((v) => v.folder)
      )
      new Notice(t('ct.vol.orderUpdated'))
      await this.scanAndRender()
    } catch (err) {
      new Notice(t('ct.err.sortVolume', { msg: (err as Error).message }))
      await this.scanAndRender()
    }
  }

  /** 章节跨卷移动：构造目标卷插入顺序与源卷剩余，交给公共工具搬迁文件与大纲设定 */
  private async moveChapterAcrossVolumes(
    srcVol: Volume,
    dstVol: Volume,
    file: TFile,
    target: TFile,
    before: boolean
  ): Promise<void> {
    const targetArr = [...dstVol.chapters]
    const targetIdx = targetArr.indexOf(target)
    const insertIdx = targetIdx < 0 ? targetArr.length : before ? targetIdx : targetIdx + 1
    targetArr.splice(insertIdx, 0, file)

    const sourceRemaining = srcVol.chapters.filter((f) => f !== file)

    // 起始序号：按当前卷首章的编号推断（全书连续模式的卷首 >1，每卷独立模式 = 1）
    const firstOrder = (arr: TFile[]) =>
      arr.length ? parseName(arr[0].basename).order || 1 : 1
    const targetStartOrder = firstOrder(dstVol.chapters)
    const sourceStartOrder = firstOrder(sourceRemaining)

    try {
      await moveChapterToVolume({
        app: this.app,
        file,
        sourceFolder: srcVol.folder,
        targetFolder: dstVol.folder,
        targetOrdered: targetArr,
        targetStartOrder,
        sourceRemaining,
        sourceStartOrder
      })
      new Notice(t('ct.chapter.moved'))
      await this.scanAndRender()
    } catch (err) {
      new Notice(t('ct.err.move', { msg: (err as Error).message }))
      await this.scanAndRender()
    }
  }

  // ---------- 字数 ----------

  private async computeWordCount(file: TFile): Promise<number> {
    try {
      const text = await this.app.vault.read(file)
      // 去掉 frontmatter
      const body = text.replace(/^---[\s\S]*?---\s*/, '')
      // 去掉 markdown 标记后算字符数（中文按字算）
      const plain = body
        .replace(/```[\s\S]*?```/g, '') // 代码块
        .replace(/`[^`]*`/g, '')        // 行内代码
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // 图片
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // 链接保留文字
        .replace(/[#>*_`~\-|]/g, '')    // 标记符号
        .replace(/\s+/g, '')            // 空白
      return plain.length
    } catch {
      return 0
    }
  }

  // ---------- 新建卷 ----------

  async createVolume(): Promise<void> {
    const rootPath = this.plugin.chapterRootPath()
    const rootFolder = this.app.vault.getAbstractFileByPath(rootPath)
    const volumes = rootFolder instanceof TFolder
      ? (rootFolder.children.filter((c) => c instanceof TFolder) as TFolder[])
      : []

    if (!(rootFolder instanceof TFolder)) {
      // 根目录不存在，先创建
      await this.ensureDirectory(rootPath)
    }

    new NewVolumeModal(this.app, rootPath, volumes, async (name) => {
      try {
        const folderPath = `${rootPath}/${name}`
        await this.app.vault.createFolder(folderPath)
        // 每卷一个「大纲.md」，集中放本卷章节设定
        try {
          await ensureVolumeOutline(this.app, folderPath)
        } catch (outlineErr) {
          console.warn('[chapter-tree] 创建卷大纲失败（不影响建卷）', outlineErr)
        }
        new Notice(t('ct.vol.created', { name }))
        this.scanAndRender()
      } catch (err) {
        new Notice(t('common.err.create', { msg: (err as Error).message }))
      }
    }).open()
  }

  // ---------- 新建章节 ----------

  async createChapterInActiveVolume(): Promise<void> {
    if (this.volumes.length === 0) {
      new Notice(t('ct.chapter.needVolume'))
      return
    }
    if (this.volumes.length === 1) {
      this.createChapterInVolume(this.volumes[0].folder)
      return
    }
    new PickVolumeModal(this.app, this.volumes.map((v) => v.folder), (v) => {
      this.createChapterInVolume(v)
    }).open()
  }

  async createChapterInVolume(volumeFolder: TFolder): Promise<void> {
    const root = this.plugin.chapterRootPath()
    const existingNames = volumeFolder.children
      .filter(
        (c): c is TFile =>
          c instanceof TFile &&
          c.extension === 'md' &&
          !isVolumeOutlinePath(c.path, root)
      )
      .map((c) => c.basename)
      .sort((a, b) => naturalCompare(a, b))

    new NewChapterModal(this.app, this.plugin, volumeFolder.path, existingNames, async (draft) => {
      try {
        const name = draft.name
        const filePath = `${volumeFolder.path}/${name}.md`
        let finalPath = filePath
        let idx = 2
        while (this.app.vault.getAbstractFileByPath(finalPath)) {
          finalPath = `${volumeFolder.path}/${name} ${idx}.md`
          idx += 1
        }
        const strippedTitle = chapterTitle(name)
        // 正文只有标题与正文：设定不进正文，导出成书不会带上大纲内容
        const content = `# ${strippedTitle}\n\n`
        const file = await this.app.vault.create(finalPath, content)

        // 写入中文章节元数据 frontmatter
        try {
          await this.app.fileManager.processFrontMatter(file, (fm) => {
            // 「章节」字段与批量转章节 / 示例数据统一，导出时优先取纯标题
            fm['章节'] = strippedTitle
            fm['出场角色'] = draft.characters
            fm['涉及场景'] = draft.scenes
            fm['涉及物品'] = draft.items
            fm['视角'] = draft.pov
          })
        } catch (fmErr) {
          console.warn('[chapter-tree] 写入章节元数据失败（不影响创建）', fmErr)
        }

        // 概要等设定写进本卷「大纲.md」，并给正文加一条卷级路标链接
        try {
          await writeChapterOutlineToVolume(this.app, file, {
            summary: draft.summary.trim(),
            plot: '- ',
            foreshadow: '- ',
            status: '未开始'
          })
        } catch (outlineErr) {
          console.warn('[chapter-tree] 写入卷大纲失败（不影响创建）', outlineErr)
        }

        new Notice(t('ct.chapter.created'))
        this.scanAndRender()
        await this.app.workspace.getLeaf(false).openFile(file)
      } catch (err) {
        new Notice(t('common.err.create', { msg: (err as Error).message }))
      }
    }).open()
  }

  // ---------- 重命名 ----------

  async renameVolume(folder: TFolder): Promise<void> {
    const siblings = folder.parent
      ? folder.parent.children.filter((c): c is TFolder => c instanceof TFolder)
      : []
    const idx = siblings.findIndex((f) => f.path === folder.path) + 1
    const parsed = parseName(folder.name)
    new TextPromptModal(this.app, {
      title: t('ct.vol.rename'),
      label: t('ct.rename.volumeLabel'),
      defaultValue: parsed.title || folder.name,
      submitText: t('common.rename'),
      onSubmit: (input) => {
        // 序号保留原有的（不可修改），用户输入只作为标题（即使粘贴带序号也剥离）
        const order = parsed.order || idx || 1
        const newName = normalizeVolumeName(parseName(input.trim()).title, order, getLanguage())
        if (!input.trim() || newName === folder.name) return
        const newPath = `${folder.parent?.path ?? ''}/${newName}`.replace(/^\/+/, '')
        if (this.app.vault.getAbstractFileByPath(newPath)) {
          new Notice(t('ct.rename.volumeExists'))
          return
        }
        const oldVolumeName = folder.name
        void this.app.vault
          .rename(folder, newPath)
          .then(async () => {
            // 同步大纲目录下的卷子目录，避免设定失联
            try {
              await renameVolumeOutlineDir(this.app, oldVolumeName, newName)
            } catch (err) {
              console.warn('[chapter-tree] 同步大纲卷目录名失败', err)
            }
            this.scanAndRender()
          })
          .catch((err) => new Notice(t('common.err.rename', { msg: (err as Error).message })))
      }
    }).open()
  }

  async renameChapter(file: TFile): Promise<void> {
    const parsed = parseName(file.basename)
    new TextPromptModal(this.app, {
      title: t('ct.rename.chapter'),
      label: t('ct.rename.chapterLabel'),
      defaultValue: parsed.title || file.basename,
      submitText: t('common.rename'),
      onSubmit: (input) => {
        // 序号保留原有的（不可修改），用户输入只作为标题（即使粘贴带序号也剥离）
        const order = parsed.order || 1
        const newName = normalizeChapterName(parseName(input.trim().replace(/\.md$/i, '')).title, order, getLanguage())
        if (!input.trim() || newName === file.basename) return
        const newPath = `${file.parent?.path ?? ''}/${newName}.md`.replace(/^\/+/, '')
        if (this.app.vault.getAbstractFileByPath(newPath)) {
          new Notice(t('ct.rename.chapterExists'))
          return
        }
        const oldBasename = file.basename
        const parentPath = file.parent?.path ?? ''
        void (async () => {
          try {
            await this.app.vault.rename(file, newPath)
            // 兜底：Obsidian 通常会自动更新大纲里的 wiki 链接，没跟上时按旧名修正一次
            if (parentPath) {
              await renameChapterInVolume(this.app, parentPath, oldBasename, newName)
            }
            this.scanAndRender()
          } catch (err) {
            new Notice(t('common.err.rename', { msg: (err as Error).message }))
          }
        })()
      }
    }).open()
  }

  // ---------- 导出 ----------

  async exportVolume(folder: TFolder): Promise<void> {
    try {
      const exportRoot = this.plugin.data.settings.exportRoot || '小说/导出'
      const outputPath = `${exportRoot}/${folder.name}.txt`
      const opts = this.plugin.buildExportOpts()
      const r = await this.plugin.exporter.exportVolume(
        folder.path,
        outputPath,
        opts
      )
      this.plugin.notifyExportDone(
        outputPath,
        t('ct.export.done', { name: folder.name, chapters: r.chapterCount, words: r.wordCount })
      )
    } catch (err) {
      new Notice(t('ct.export.failed', { msg: (err as Error).message }))
    }
  }

  // ---------- 删除 ----------

  async deleteVolume(folder: TFolder): Promise<void> {
    const confirmed = confirm(
      t('ct.vol.confirmDelete', { name: folder.name }) +
        t('ct.vol.deleteWarn')
    )
    if (!confirmed) return
    try {
      // 先把卷里所有章节移到回收站
      const recurseDelete = async (folderPath: string) => {
        const f = this.app.vault.getAbstractFileByPath(folderPath)
        if (!f || !('children' in f)) return
        for (const child of (f as { children: unknown[] }).children) {
          const item = child as { type?: string; path?: string }
          if (item.type === 'file' && item.path!.endsWith('.md')) {
            const tf = this.app.vault.getAbstractFileByPath(item.path!)
            if (tf instanceof TFile) {
              await this.plugin.recycleBinStore!.moveToBin(tf)
            }
          } else if (item.type === 'folder') {
            await recurseDelete(item.path!)
          }
        }
      }
      await recurseDelete(folder.path)
      // 同步把大纲目录里本卷的设定文件也移入回收站（正文目录里已不含大纲）
      try {
        await removeVolumeOutlineDir(this.app, folder.name, async (f) => {
          await this.plugin.recycleBinStore!.moveToBin(f as TFile)
        })
      } catch (err) {
        console.warn('[chapter-tree] 清理大纲目录卷文件失败', err)
      }
      // 删清空的卷目录
      await this.app.vault.delete(folder, true)
      this.collapsed.delete(folder.path)
      this.scanAndRender()
    } catch (err) {
      new Notice(t('common.err.delete', { msg: (err as Error).message }))
    }
  }

  async deleteChapter(file: TFile): Promise<void> {
    const confirmed = confirm(
      t('ct.chapter.confirmDelete', { name: file.basename })
    )
    if (!confirmed) return
    try {
      // 卷大纲里移除本章段落（设定不留在卷里变成孤儿）
      try {
        await removeChapterFromVolume(this.app, file)
      } catch (outlineErr) {
        console.warn('[chapter-tree] 移除卷大纲段落失败（不影响删除）', outlineErr)
      }
      await this.plugin.recycleBinStore!.moveToBin(file)
      this.scanAndRender()
    } catch (err) {
      new Notice(t('common.err.delete', { msg: (err as Error).message }))
    }
  }

  // ---------- 工具 ----------

  private async ensureDirectory(dirPath: string): Promise<void> {
    const segments = dirPath.split('/').filter(Boolean)
    let current = ''
    for (const seg of segments) {
      current = current ? `${current}/${seg}` : seg
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current)
      }
    }
  }
}
