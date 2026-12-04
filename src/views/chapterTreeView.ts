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
    titleEl.setText('请确认')
    contentEl.createEl('p', { text: this.message })
    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: '取消' })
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
    titleEl.setText('全书重新编号')
    contentEl.createEl('p', {
      cls: 'mazi-muted',
      text: `将把全书 ${this.volumeCount} 卷的卷序号重排为 001、002、003…（连续）。章节编号请选择一种模式：`
    })

    const opt = (
      title: string,
      desc: string,
      mode: RenumberMode
    ) => {
      const card = contentEl.createDiv()
      card.style.cssText =
        'border:1px solid var(--background-modifier-border);border-radius:6px;padding:12px;margin-top:10px;cursor:pointer;'
      const t = card.createDiv()
      t.textContent = title
      t.style.cssText = 'font-weight:600;font-size:14px;margin-bottom:4px;'
      const d = card.createDiv()
      d.textContent = desc
      d.style.cssText = 'font-size:12px;color:var(--text-muted);line-height:1.5;'
      const pick = () => {
        this.close()
        this.onPick(mode)
      }
      card.addEventListener('click', pick)
      card.addEventListener('mouseenter', () => {
        card.style.background = 'var(--background-modifier-hover)'
      })
      card.addEventListener('mouseleave', () => {
        card.style.background = 'none'
      })
      return card
    }

    opt(
      '① 全书连续编号',
      '章节序号跨卷累加，全书唯一：第一卷 001–010，第二卷 011–020…（长篇小说通用）',
      'global'
    )
    opt(
      '② 每卷独立编号',
      '每卷章节都从 001 重起：第一卷 001–010，第二卷 001–015…',
      'perVolume'
    )

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: '取消' })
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
    titleEl.setText('新建卷')

    const hint = contentEl.createEl('p', {
      cls: 'mazi-muted',
      text: `目标：${this.rootPath}/`
    })

    const input = contentEl.createEl('input', {
      type: 'text',
      cls: 'mazi-volume-input',
      placeholder: '例如：大赵风云起'
    })
    input.style.width = '100%'
    input.focus()

    // 用户只填标题；序号与「第X卷」按已有卷的最大编号派生，避免跳号时错位
    const nextNum = nextOrder(this.volumes.map((v) => v.name))
    const preview = contentEl.createDiv()
    preview.style.cssText = 'font-size:12px;color:var(--text-faint);margin-top:4px;'
    const updateName = () => {
      const title = input.value.trim()
      this.draftName = formatVolumeName(nextNum, title)
      preview.textContent = `将保存为：${this.draftName}`
    }
    input.select()
    input.addEventListener('input', updateName)
    updateName()

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.submit()
    })

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: '取消' })
    cancel.addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: '创建' })
    save.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const name = this.draftName.trim()
    if (!name) {
      new Notice('请输入卷名')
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
    titleEl.setText('新建章节')
    contentEl.style.minWidth = '480px'

    contentEl.createEl('p', {
      cls: 'mazi-muted',
      text: `目标：${this.volumePath}/`
    })

    // 章节名：用户只填标题，序号与「第X章」按卷内已有最大编号派生
    const nameLabel = contentEl.createEl('label', { text: '章节名 *' })
    nameLabel.style.cssText = 'display:block;font-size:13px;margin-top:8px;margin-bottom:4px;'
    const nameInput = contentEl.createEl('input', {
      type: 'text',
      cls: 'mazi-chapter-input',
      placeholder: '例如：旧书阁'
    })
    nameInput.style.cssText = 'width:100%;padding:6px 10px;font-size:14px;'
    const nextNum = nextOrder(this.existingChapterNames)
    nameInput.value = '新章节'
    const preview = contentEl.createDiv()
    preview.style.cssText = 'font-size:12px;color:var(--text-faint);margin-top:4px;'
    const updateName = () => {
      const title = nameInput.value.trim() || '新章节'
      this.draft.name = formatChapterName(nextNum, title)
      preview.textContent = `将保存为：${this.draft.name}`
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
      lbl.style.cssText = 'display:block;font-size:13px;margin-top:10px;margin-bottom:4px;'
      const listId = 'mazi-nc-' + Math.random().toString(36).slice(2, 6)
      const input = contentEl.createEl('input', { type: 'text', placeholder })
      input.style.cssText = 'width:100%;padding:6px 10px;font-size:13px;'
      input.setAttribute('list', listId)
      input.value = initial
      input.addEventListener('input', () => onInput(input.value))
      const dl = contentEl.createEl('datalist')
      dl.id = listId
      for (const c of candidates) dl.createEl('option', { value: c })
    }

    addField('视角（POV）', '本章从哪个角色的视角叙述，如：李云飞', allCharacters, (v) => (this.draft.pov = v))
    addField('出场角色', '逗号分隔，如：李云飞, 林夕', allCharacters, (v) => {
      this.draft.characters = v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    })
    addField('涉及场景', '逗号分隔', allScenes, (v) => {
      this.draft.scenes = v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    })
    addField('涉及物品', '逗号分隔', allItems, (v) => {
      this.draft.items = v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    })

    // 本章概要（写进正文的章节设定区块）
    const sumLabel = contentEl.createEl('label', { text: '本章概要（可选，写入章节设定）' })
    sumLabel.style.cssText = 'display:block;font-size:13px;margin-top:10px;margin-bottom:4px;'
    const summary = contentEl.createEl('textarea', { placeholder: '一句话概括这一章发生什么' })
    summary.style.cssText = 'width:100%;padding:6px 10px;font-size:13px;min-height:60px;font-family:inherit;'
    summary.addEventListener('input', () => (this.draft.summary = summary.value))

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:14px;'
    const cancel = footer.createEl('button', { text: '取消' })
    cancel.addEventListener('click', () => this.close())
    const save = footer.createEl('button', { cls: 'mod-cta', text: '创建' })
    save.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const name = this.draft.name.trim()
    if (!name) {
      new Notice('请输入章节名')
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
    return '章节树'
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
      errDiv.style.padding = '20px'
      errDiv.style.color = 'var(--text-error)'
      errDiv.textContent = `章节树加载失败：${(err as Error).message}`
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
    top.style.cssText = 'display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--background-modifier-border-hover);background:var(--background-secondary);'
    const title = top.createEl('div')
    title.textContent = '📖 章节树'
    title.style.cssText = 'font-weight:700;font-size:16px;color:var(--text-normal);'
    const snap = this.plugin.chapterStats.peek()
    if (snap && snap.chapters > 0) {
      const sum = top.createEl('div')
      sum.textContent = `共 ${this.volumes.length} 卷 · ${snap.chapters} 章 · ${snap.words.toLocaleString()} 字`
      sum.style.cssText = 'font-size:12px;color:var(--text-muted);margin-left:12px;white-space:nowrap;'
    }
    const actions = top.createDiv()
    actions.style.cssText = 'display:flex;gap:8px;margin-left:auto;'

    const mkBtn = (text: string): HTMLButtonElement => {
      const b = actions.createEl('button', { text })
      b.style.cssText = 'padding:6px 14px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--interactive-normal);color:var(--text-normal);cursor:pointer;font-size:14px;'
      b.addEventListener('mouseenter', () => { b.style.background = 'var(--interactive-hover)' })
      b.addEventListener('mouseleave', () => { b.style.background = 'var(--interactive-normal)' })
      return b
    }

    const addVolBtn = mkBtn('＋ 新建卷')
    addVolBtn.addEventListener('click', () => this.createVolume())

    const addChBtn = mkBtn('＋ 新建章节')
    addChBtn.addEventListener('click', () => this.createChapterInActiveVolume())

    const refreshBtn = mkBtn('⟳ 刷新')
    refreshBtn.addEventListener('click', () => this.scanAndRender())

    const expandAllBtn = mkBtn('⊞ 全部展开')
    expandAllBtn.title = '一键展开所有卷'
    expandAllBtn.addEventListener('click', () => {
      this.collapsed.clear()
      for (const vol of this.volumes) vol.collapsed = false
      this.render()
    })

    const collapseAllBtn = mkBtn('⊟ 全部收拢')
    collapseAllBtn.title = '一键收拢所有卷'
    collapseAllBtn.addEventListener('click', () => {
      for (const vol of this.volumes) {
        this.collapsed.add(vol.folder.path)
        vol.collapsed = true
      }
      this.render()
    })

    const renumberAllBtn = mkBtn('🔢 全书重新编号')
    renumberAllBtn.title = '按当前卷顺序与章顺序，统一重排卷序号与章节序号'
    renumberAllBtn.addEventListener('click', () => this.renumberBook())

    const linkBtn = mkBtn('🔍 扫描转链接')
    linkBtn.title = '扫描正文，把已建立的角色/场景/物品名转成链接'
    linkBtn.addEventListener('click', () => {
      new LinkScanModal(this.app, this.plugin).open()
    })

    // 空态
    if (this.volumes.length === 0) {
      const empty = root.createDiv()
      empty.style.cssText = 'padding:60px 20px;text-align:center;color:var(--text-faint);'
      empty.createEl('div', { text: '📭 还没有卷' }).style.cssText = 'font-size:18px;margin-bottom:10px;color:var(--text-muted);'
      empty.createEl('p', {
        text: '点上方「＋ 新建卷」创建第一卷'
      }).style.cssText = 'font-size:14px;'
      return
    }

    // 卷列表容器
    const list = root.createDiv()
    list.style.cssText = 'padding:6px 0;'
    for (const vol of this.volumes) {
      this.renderVolume(list, vol)
    }
  }

  private renderVolume(parent: HTMLElement, vol: Volume): void {
    const row = parent.createDiv()
    row.draggable = true
    row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px 12px;cursor:grab;border-radius:4px;'

    // 卷拖拽排序（整卷移动，章节随卷文件夹一起走，不需要改章节名）
    row.addEventListener('dragstart', (e) => {
      // 从按钮开始拖的场景不成立，但保险起见跳过交互控件
      if ((e.target as HTMLElement).closest('button')) {
        e.preventDefault()
        return
      }
      this.draggedVolume = vol
      this.draggedFile = null
      row.style.opacity = '0.4'
      e.dataTransfer?.setData('text/plain', vol.folder.path)
    })
    row.addEventListener('dragend', () => {
      row.style.opacity = '1'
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
    collapseBtn.style.cssText = 'width:22px;height:22px;font-size:11px;background:none;border:none;color:var(--text-faint);cursor:pointer;padding:0;flex-shrink:0;'
    collapseBtn.addEventListener('mouseenter', () => { collapseBtn.style.color = 'var(--interactive-accent)' })
    collapseBtn.addEventListener('mouseleave', () => { collapseBtn.style.color = 'var(--text-faint)' })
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
    volName.style.cssText = 'font-weight:600;font-size:15px;color:var(--text-normal);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'

    const count = row.createDiv()
    const volStat = this.plugin.chapterStats.peek()?.folders.get(vol.folder.path)
    count.textContent =
      volStat && volStat.chapters > 0
        ? `${vol.chapters.length} 章 · ${volStat.words.toLocaleString()} 字`
        : `${vol.chapters.length} 章`
    count.title = '本卷章节数与总字数'
    count.style.cssText = 'font-size:13px;color:var(--text-faint);white-space:nowrap;'

    const mkIconBtn = (emoji: string, title: string, onClick: () => void): HTMLButtonElement => {
      const b = row.createEl('button')
      b.textContent = emoji
      b.title = title
      b.style.cssText = 'width:26px;height:26px;font-size:14px;background:none;border:none;color:var(--text-muted);cursor:pointer;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;'
      b.addEventListener('mouseenter', () => { b.style.color = 'var(--text-normal)'; b.style.background = 'var(--background-modifier-hover)' })
      b.addEventListener('mouseleave', () => { b.style.color = 'var(--text-muted)'; b.style.background = 'none' })
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
      return b
    }

    mkIconBtn('＋', '在此卷下新建章节', () => this.createChapterInVolume(vol.folder))
    mkIconBtn('🔢', '重新编号：消除本卷跳号（按当前顺序重排为 001、002…）', () =>
      this.renumberVolume(vol)
    )
    mkIconBtn('📄', '打开本卷大纲（通看整卷设定）', () => {
      void (async () => {
        try {
          const outline = await ensureVolumeOutline(this.app, vol.folder.path)
          await this.app.workspace.getLeaf(false).openFile(outline)
        } catch (err) {
          new Notice(`打开失败：${(err as Error).message}`)
        }
      })()
    })
    mkIconBtn('📦', '导出本卷为 txt', () => this.exportVolume(vol.folder))
    mkIconBtn('✎', '重命名卷', () => this.renameVolume(vol.folder))
    mkIconBtn('🗑', '删除卷（含所有章节）', () => this.deleteVolume(vol.folder))

    if (!vol.collapsed) {
      const chList = parent.createDiv()
      chList.style.cssText = 'position:relative;'
      chList.dataset.volumePath = vol.folder.path
      for (const ch of vol.chapters) {
        this.renderChapter(chList, ch, vol)
      }
    }
  }

  private renderChapter(parent: HTMLElement, file: TFile, vol: Volume): void {
    const row = parent.createDiv()
    row.draggable = true
    row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 12px 4px 44px;cursor:grab;border-radius:4px;transition:background 120ms;position:relative;'

    // 拖拽事件
    row.addEventListener('dragstart', (e) => {
      this.draggedFile = file
      this.dragSourceVolume = vol
      row.style.opacity = '0.4'
      e.dataTransfer?.setData('text/plain', file.path)
    })
    row.addEventListener('dragend', () => {
      row.style.opacity = '1'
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
    bullet.style.cssText = 'color:var(--background-modifier-border);font-size:11px;width:12px;text-align:center;flex-shrink:0;'

    const name = row.createDiv()
    name.textContent = file.basename
    name.title = file.path
    name.style.cssText = 'font-size:14px;color:var(--text-normal);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
    name.addEventListener('click', () => {
      void this.app.workspace.getLeaf(false).openFile(file)
    })

    // 字数
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
    const field = this.plugin.data.settings.wordCountField || '字数'
    const storedWc = fm?.[field] as number | undefined

    const wcEl = row.createDiv()
    wcEl.style.cssText = 'font-size:12px;color:var(--text-muted);flex-shrink:0;'
    if (storedWc != null && storedWc > 0) {
      wcEl.textContent = `${storedWc.toLocaleString()} 字`
    } else {
      wcEl.textContent = '…'
      void this.computeWordCount(file).then((wc) => {
        wcEl.textContent = `${wc.toLocaleString()} 字`
      })
    }

    const mkIconBtn = (emoji: string, title: string, onClick: () => void): HTMLButtonElement => {
      const b = row.createEl('button')
      b.textContent = emoji
      b.title = title
      // 纯图标按钮补 aria-label，读屏与悬停提示都能说明用途；留 2px 间距降低误触
      b.setAttribute('aria-label', title)
      b.setAttribute('type', 'button')
      b.style.cssText = 'width:26px;height:26px;margin-left:2px;font-size:13px;background:none;border:none;color:var(--text-faint);cursor:pointer;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;opacity:0;'
      b.addEventListener('mouseenter', () => { b.style.color = 'var(--text-normal)'; b.style.background = 'var(--background-modifier-hover)' })
      b.addEventListener('mouseleave', () => { b.style.color = 'var(--text-faint)'; b.style.background = 'none' })
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
      return b
    }

    const renameBtn = mkIconBtn('✎', '重命名', () => this.renameChapter(file))
    const metaBtn = mkIconBtn('📋', '章节信息（出场角色/视角/场景/物品）', () => {
      // 动态 import 避免循环依赖
      import('../ui/chapterMetaModal').then(({ ChapterMetaModal }) => {
        new ChapterMetaModal(this.app, this.plugin, file).open()
      })
    })
    const historyBtn = mkIconBtn('⏱', '历史版本', () => {
      import('../ui/snapshotModal').then(({ SnapshotModal }) => {
        new SnapshotModal(this.app, this.plugin, file).open()
      })
    })
    const delBtn = mkIconBtn('🗑', '移到回收站', () => this.deleteChapter(file))

    // hover 效果 + 显示操作按钮
    row.addEventListener('mouseenter', () => {
      // 用主题变量而非硬编码深色，避免浅色主题下 hover 变成突兀的黑块
      row.style.background = 'var(--background-modifier-hover)'
      row.style.cursor = 'grab'
      renameBtn.style.opacity = '1'
      metaBtn.style.opacity = '1'
      historyBtn.style.opacity = '1'
      delBtn.style.opacity = '1'
    })
    row.addEventListener('mouseleave', () => {
      row.style.background = 'none'
      row.style.cursor = 'default'
      renameBtn.style.opacity = '0'
      metaBtn.style.opacity = '0'
      historyBtn.style.opacity = '0'
      delBtn.style.opacity = '0'
    })

    // 右键菜单：历史版本 / 移到回收站（与 hover 按钮等价，显式入口）
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const menu = new Menu()
      menu.addItem((item) => {
        item
          .setTitle('历史版本')
          .setIcon('history')
          .onClick(() => {
            import('../ui/snapshotModal').then(({ SnapshotModal }) => {
              new SnapshotModal(this.app, this.plugin, file).open()
            })
          })
      })
      menu.addItem((item) => {
        item
          .setTitle('移到回收站')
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
    indicator.style.cssText = 'height:3px;background:var(--interactive-accent);border-radius:2px;margin:0 12px;'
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
      new Notice('章节顺序已更新')
    } catch (err) {
      new Notice(`排序失败：${(err as Error).message}`)
      await this.scanAndRender()
    }
  }

  /** 按当前显示顺序把本卷章节重排为连续编号，消除跳号（复用拖拽的两阶段重命名 + 大纲同步） */
  private renumberVolume(vol: Volume): void {
    const ordered = [...vol.chapters]
    if (ordered.length < 2) {
      new Notice('本卷不足两章，无需重排')
      return
    }
    const hasGap = ordered.some((f, i) => parseName(f.basename).order !== i + 1)
    const msg = hasGap
      ? `本卷「${vol.folder.name}」共 ${ordered.length} 章，编号存在跳号或重复。将按当前显示顺序重排为 001、002、003…（章节标题保留，正文与大纲设定不变）。是否继续？`
      : `本卷「${vol.folder.name}」共 ${ordered.length} 章，编号已连续。仍要按当前顺序重新编号吗？`
    new ConfirmModal(this.app, msg, '重新编号', () => {
      void this.doRenumberVolume(vol, ordered)
    }).open()
  }

  private async doRenumberVolume(vol: Volume, ordered: TFile[]): Promise<void> {
    try {
      const result = await reorderChapterFiles(this.app, vol.folder.path, ordered)
      if (!result) {
        new Notice('编号已连续，无需改动')
        return
      }
      new Notice(`已重新编号 ${result.length} 章`)
      await this.scanAndRender()
    } catch (err) {
      new Notice(`重新编号失败：${(err as Error).message}`)
      await this.scanAndRender()
    }
  }

  /** 全书重新编号：先选模式，再确认（会批量改卷名 + 章名 + 同步大纲） */
  private renumberBook(): void {
    if (this.volumes.length === 0) {
      new Notice('还没有卷，无需重编号')
      return
    }
    new RenumberBookModal(this.app, this.volumes.length, (mode) => {
      const modeLabel = mode === 'global' ? '全书连续编号' : '每卷独立编号'
      const totalChapters = this.volumes.reduce((n, v) => n + v.chapters.length, 0)
      const msg =
        `将按当前卷顺序把 ${this.volumes.length} 卷重排为连续卷号，并按「${modeLabel}」重排 ${totalChapters} 章。` +
        `章节标题保留，正文与各卷大纲设定不变；此操作会批量重命名文件并同步大纲链接。是否继续？`
      new ConfirmModal(this.app, msg, '开始重编号', () => {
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
        `全书重编号完成：卷 ${result.volumesRenamed} 个 · 章 ${result.chaptersRenamed} 章`
      )
      await this.scanAndRender()
    } catch (err) {
      new Notice(`全书重编号失败：${(err as Error).message}`)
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
      new Notice('卷顺序已更新')
      await this.scanAndRender()
    } catch (err) {
      new Notice(`卷排序失败：${(err as Error).message}`)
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
      new Notice('章节已移动到目标卷')
      await this.scanAndRender()
    } catch (err) {
      new Notice(`跨卷移动失败：${(err as Error).message}`)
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
        new Notice(`已创建卷：${name}`)
        this.scanAndRender()
      } catch (err) {
        new Notice(`创建失败：${(err as Error).message}`)
      }
    }).open()
  }

  // ---------- 新建章节 ----------

  async createChapterInActiveVolume(): Promise<void> {
    if (this.volumes.length === 0) {
      new Notice('还没有卷，请先创建卷')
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

        new Notice('已创建章节')
        this.scanAndRender()
        await this.app.workspace.getLeaf(false).openFile(file)
      } catch (err) {
        new Notice(`创建失败：${(err as Error).message}`)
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
      title: '重命名卷',
      label: '卷名（只填标题，序号不变）',
      defaultValue: parsed.title || folder.name,
      submitText: '重命名',
      onSubmit: (input) => {
        // 序号保留原有的（不可修改），用户输入只作为标题（即使粘贴带序号也剥离）
        const order = parsed.order || idx || 1
        const newName = normalizeVolumeName(parseName(input.trim()).title, order)
        if (!input.trim() || newName === folder.name) return
        const newPath = `${folder.parent?.path ?? ''}/${newName}`.replace(/^\/+/, '')
        if (this.app.vault.getAbstractFileByPath(newPath)) {
          new Notice('重命名失败：目标卷已存在')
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
          .catch((err) => new Notice(`重命名失败：${(err as Error).message}`))
      }
    }).open()
  }

  async renameChapter(file: TFile): Promise<void> {
    const parsed = parseName(file.basename)
    new TextPromptModal(this.app, {
      title: '重命名章节',
      label: '章节名（只填标题，序号不变）',
      defaultValue: parsed.title || file.basename,
      submitText: '重命名',
      onSubmit: (input) => {
        // 序号保留原有的（不可修改），用户输入只作为标题（即使粘贴带序号也剥离）
        const order = parsed.order || 1
        const newName = normalizeChapterName(parseName(input.trim().replace(/\.md$/i, '')).title, order)
        if (!input.trim() || newName === file.basename) return
        const newPath = `${file.parent?.path ?? ''}/${newName}.md`.replace(/^\/+/, '')
        if (this.app.vault.getAbstractFileByPath(newPath)) {
          new Notice('重命名失败：目标章节已存在')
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
            new Notice(`重命名失败：${(err as Error).message}`)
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
        `导出成功：${folder.name} · ${r.chapterCount} 章 · ${r.wordCount} 字`
      )
    } catch (err) {
      new Notice(`导出失败：${(err as Error).message}`)
    }
  }

  // ---------- 删除 ----------

  async deleteVolume(folder: TFolder): Promise<void> {
    const confirmed = confirm(
      `确定删除卷「${folder.name}」吗？\n` +
        '卷内所有 .md（章节与本卷「大纲.md」）会先移到插件回收站，可恢复；图片等其它附件会随卷目录一起永久删除，请先自行备份。'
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
      new Notice(`删除失败：${(err as Error).message}`)
    }
  }

  async deleteChapter(file: TFile): Promise<void> {
    const confirmed = confirm(
      `确定删除章节「${file.basename}」吗？\n它会先移到回收站。`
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
      new Notice(`删除失败：${(err as Error).message}`)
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
