import { App, ItemView, Modal, Notice, setIcon, Setting, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { genId, Timeline, TimelineNode, TimelineStore } from '../timelineStore'

export const VIEW_TYPE_TIMELINE = 'mazi-timeline'

/** 节点的新增与编辑弹窗 */
class TimelineNodeModal extends Modal {
  private title: string
  private desc: string

  constructor(
    app: App,
    private options: {
      heading: string
      initial: { title: string; desc: string }
      onSubmit: (value: { title: string; desc: string }) => void
    }
  ) {
    super(app)
    this.title = options.initial.title
    this.desc = options.initial.desc
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.addClass('mazi-timeline-node-modal')
    titleEl.setText(this.options.heading)

    new Setting(contentEl)
      .setName(t('v.tl.nodeTitle'))
      .setDesc(t('v.tl.nodeTitlePlaceholder'))
      .addText((text) =>
        text
          .setPlaceholder(t('v.tl.nodeTitleExample'))
          .setValue(this.title)
          .onChange((value) => (this.title = value))
      )

    new Setting(contentEl).setName(t('v.tl.desc')).addTextArea((area) =>
      area
        .setPlaceholder(t('v.tl.descPlaceholder'))
        .setValue(this.desc)
        .onChange((value) => (this.desc = value))
    )

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const confirm = footer.createEl('button', { cls: 'mod-cta', text: t('v.common.ok') })
    confirm.addEventListener('click', () => {
      if (!this.title.trim()) {
        new Notice(t('v.tl.titleRequired'))
        return
      }
      this.options.onSubmit({ title: this.title.trim(), desc: this.desc.trim() })
      this.close()
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 简单确认框，替代 Element Plus 的 MessageBox */
class ConfirmModal extends Modal {
  constructor(
    app: App,
    private message: string,
    private onConfirm: () => void
  ) {
    super(app)
  }

  onOpen(): void {
    this.contentEl.createEl('p', { text: this.message })
    const footer = this.contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    const confirm = footer.createEl('button', { cls: 'mod-warning', text: t('common.delete') })
    confirm.addEventListener('click', () => {
      this.onConfirm()
      this.close()
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/**
 * 时间线视图：多条时间线横向排列，每条按顺序展示节点。
 * 行为对齐 51mazi：标题可直接改、节点可增删改、重名拦截、自动保存。
 */
export class TimelineView extends ItemView {
  private timelines: Timeline[] = []
  private store: TimelineStore
  private saveTimer: number | null = null
  private dragState: { timeline: Timeline; index: number } | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
    this.store = new TimelineStore(this.app, () => this.plugin.data.settings.timelineFile)
  }

  getViewType(): string {
    return VIEW_TYPE_TIMELINE
  }

  getDisplayText(): string {
    return t('v.label.timeline')
  }

  getIcon(): string {
    return 'calendar'
  }

  async onOpen(): Promise<void> {
    this.timelines = await this.store.load()
    this.render()
  }

  async onClose(): Promise<void> {
    // 关闭后不能再有待触发的时间线写入
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.contentEl.empty()
  }

  render(): void {
    const root = this.contentEl
    root.empty()
    root.addClass('mazi-timeline-view')

    this.renderToolbar(root)

    if (this.timelines.length === 0) {
      const empty = root.createDiv({ cls: 'mazi-empty-state' })
      empty.createEl('div', { text: t('v.tl.empty') })
      const button = empty.createEl('button', { cls: 'mod-cta', text: t('v.tl.new') })
      button.addEventListener('click', () => this.addTimeline())
      return
    }

    const columns = root.createDiv({ cls: 'mazi-timeline-columns' })
    this.timelines.forEach((timeline, index) => {
      this.renderColumn(columns, timeline, index)
    })
  }

  private renderToolbar(parent: HTMLElement): void {
    const bar = parent.createDiv({ cls: 'mazi-toolbar' })
    bar.createEl('div', {
      cls: 'mazi-count',
      text: t('v.tl.count', { n: this.timelines.length })
    })

    const actions = bar.createDiv({ cls: 'mazi-toolbar-actions' })
    const refresh = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(refresh, 'refresh-cw')
    refresh.setAttribute('aria-label', t('fs.reload'))
    refresh.addEventListener('click', () => {
      void this.reload()
    })

    const add = actions.createEl('button', { cls: 'mod-cta', text: t('v.tl.new') })
    add.addEventListener('click', () => this.addTimeline())
  }

  private renderColumn(parent: HTMLElement, timeline: Timeline, index: number): void {
    const column = parent.createDiv({ cls: 'mazi-timeline-column' })

    const head = column.createDiv({ cls: 'mazi-timeline-head' })
    const title = head.createDiv({ cls: 'mazi-timeline-title', text: timeline.title })
    title.setAttribute('title', t('v.tl.clickRename'))
    title.addEventListener('click', () => this.editTitle(head, index))

    const remove = head.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(remove, 'trash-2')
    remove.setAttribute('aria-label', t('v.tl.deleteOne'))
    remove.addEventListener('click', () => {
      new ConfirmModal(this.app, t('v.tl.confirmDelete', { name: timeline.title }), () => {
        this.timelines.splice(index, 1)
        this.render()
        this.scheduleSave()
      }).open()
    })

    const rail = column.createDiv({ cls: 'mazi-timeline-rail' })
    if (timeline.nodes.length === 0) {
      rail.createDiv({ cls: 'mazi-empty-hint', text: t('v.tl.noNodes') })
    }

    timeline.nodes.forEach((node, nodeIndex) => {
      this.renderNode(rail, timeline, node, nodeIndex)
    })
    this.bindRailDnD(rail, timeline)

    const addNode = column.createEl('button', { cls: 'mazi-add-node', text: t('v.tl.addNode') })
    addNode.addEventListener('click', () => this.editNode(timeline, -1))
  }

  private renderNode(
    parent: HTMLElement,
    timeline: Timeline,
    node: TimelineNode,
    nodeIndex: number
  ): void {
    const item = parent.createDiv({ cls: 'mazi-timeline-item' })
    item.setAttribute('draggable', 'true')
    item.createDiv({ cls: 'mazi-timeline-dot' })

    item.addEventListener('dragstart', (event) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.mazi-timeline-node-actions')) {
        event.preventDefault()
        return
      }
      this.dragState = { timeline, index: nodeIndex }
      item.addClass('is-dragging')
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', node.title)
      }
    })

    item.addEventListener('dragend', () => {
      item.removeClass('is-dragging')
      this.dragState = null
      this.clearDropMarks(parent)
    })

    const card = item.createDiv({ cls: 'mazi-timeline-card' })
    card.createDiv({ cls: 'mazi-timeline-node-title', text: node.title })
    if (node.desc) {
      card.createDiv({ cls: 'mazi-timeline-node-desc', text: node.desc })
    }

    const actions = card.createDiv({ cls: 'mazi-timeline-node-actions' })
    const edit = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(edit, 'pencil')
    edit.setAttribute('aria-label', t('v.tl.editNode'))
    edit.addEventListener('click', () => this.editNode(timeline, nodeIndex))

    const remove = actions.createEl('button', { cls: 'mazi-icon-button' })
    setIcon(remove, 'x')
    remove.setAttribute('aria-label', t('v.tl.deleteNode'))
    remove.addEventListener('click', () => {
      new ConfirmModal(this.app, t('v.tl.confirmDeleteNode', { name: node.title }), () => {
        timeline.nodes.splice(nodeIndex, 1)
        this.render()
        this.scheduleSave()
      }).open()
    })
  }

  /** 拖拽排序：在同一列内按鼠标位置插入节点 */
  private bindRailDnD(rail: HTMLElement, timeline: Timeline): void {
    rail.addEventListener('dragover', (event) => {
      if (!this.dragState || this.dragState.timeline !== timeline) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      this.clearDropMarks(rail)

      const index = this.computeInsertIndex(rail, event.clientY)
      const items = Array.from(rail.querySelectorAll<HTMLElement>('.mazi-timeline-item'))
      const marker = items[index]
      if (marker) marker.addClass('is-drop-before')
      else rail.addClass('is-drop-end')
    })

    rail.addEventListener('dragleave', (event) => {
      if (event.target === rail) this.clearDropMarks(rail)
    })

    rail.addEventListener('drop', (event) => {
      const state = this.dragState
      if (!state || state.timeline !== timeline) return
      event.preventDefault()
      this.clearDropMarks(rail)

      let target = this.computeInsertIndex(rail, event.clientY)
      if (target > state.index) target -= 1
      this.dragState = null

      if (target !== state.index) {
        const [moved] = timeline.nodes.splice(state.index, 1)
        timeline.nodes.splice(target, 0, moved)
        this.render()
        this.scheduleSave()
      }
    })
  }

  private computeInsertIndex(rail: HTMLElement, clientY: number): number {
    const items = Array.from(rail.querySelectorAll<HTMLElement>('.mazi-timeline-item'))
    for (let index = 0; index < items.length; index += 1) {
      const rect = items[index].getBoundingClientRect()
      if (clientY < rect.top + rect.height / 2) return index
    }
    return items.length
  }

  private clearDropMarks(rail: HTMLElement): void {
    rail.removeClass('is-drop-end')
    rail.querySelectorAll('.mazi-timeline-item').forEach((element) => {
      element.classList.remove('is-drop-before')
    })
  }

  private editTitle(head: HTMLElement, index: number): void {
    const timeline = this.timelines[index]
    head.empty()

    const input = head.createEl('input', {
      cls: 'mazi-timeline-title-input',
      attr: { type: 'text', value: timeline.title, maxlength: '20' }
    })
    input.focus()
    input.select()

    let committed = false
    const commit = (): void => {
      if (committed) return
      committed = true
      const value = input.value.trim()
      if (value) {
        timeline.title = value
        this.scheduleSave()
      }
      this.render()
    }

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        commit()
      } else if (event.key === 'Escape') {
        committed = true
        this.render()
      }
    })
    input.addEventListener('blur', () => {
      if (!committed) commit()
    })
  }

  private editNode(timeline: Timeline, nodeIndex: number): void {
    const existing = nodeIndex >= 0 ? timeline.nodes[nodeIndex] : null
    new TimelineNodeModal(this.app, {
      heading: existing ? t('v.tl.editNode') : t('v.tl.doAddNode'),
      initial: {
        title: existing?.title ?? t('v.tl.nodeOrdinal', { n: timeline.nodes.length + 1 }),
        desc: existing?.desc ?? ''
      },
      onSubmit: (value) => {
        const duplicated = timeline.nodes.some(
          (node, index) => index !== nodeIndex && node.title.trim() === value.title
        )
        if (duplicated) {
          new Notice(t('v.tl.duplicateNode'))
          return
        }
        if (existing) {
          existing.title = value.title
          existing.desc = value.desc
        } else {
          timeline.nodes.push({ id: genId(), title: value.title, desc: value.desc })
        }
        this.render()
        this.scheduleSave()
      }
    }).open()
  }

  private addTimeline(): void {
    this.timelines.push({
      id: genId(),
      title: t('v.tl.defaultName', { n: this.timelines.length + 1 }),
      nodes: []
    })
    this.render()
    this.scheduleSave()
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      void this.store
        .save(this.timelines)
        .catch((error) => new Notice(t('v.tl.saveFailed', { msg: (error as Error).message })))
    }, 400)
  }

  private async reload(): Promise<void> {
    this.timelines = await this.store.load()
    this.render()
    new Notice(t('v.tl.reloaded'))
  }
}
