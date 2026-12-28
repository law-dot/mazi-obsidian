import { App, Modal, Notice, TFile } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { diffLines, diffStats, diffTruncated } from '../utils/diff'
import type { SnapshotMeta } from '../snapshotStore'

export class SnapshotModal extends Modal {
  private listEl!: HTMLElement
  private diffEl!: HTMLElement
  private selected: SnapshotMeta | null = null

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private file: TFile
  ) {
    super(app)
    this.titleEl.setText(t('ui.snap.title', { name: file.basename }))
  }

  async onOpen(): Promise<void> {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.setCssProps({ '--mazi-width': '80vw' })
    modalEl.addClass('mazi-v-width')
    modalEl.setCssProps({ '--mazi-max-width': '1100px' })
    modalEl.addClass('mazi-v-max-width')
    modalEl.setCssProps({ '--mazi-height': '80vh' })
    modalEl.addClass('mazi-v-height')
    contentEl.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-gap': '10px' })
    contentEl.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-gap')

    // 顶部信息
    const info = contentEl.createDiv()
    info.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)' })
    info.addClass('mazi-v-font-size', 'mazi-v-color')
    info.textContent = t('ui.snap.chapterPath', { path: this.file.path })

    // 主体：左列表 + 右 diff
    const body = contentEl.createDiv()
    body.setCssProps({ '--mazi-display': 'flex', '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-gap': '12px' })
    body.addClass('mazi-v-display', 'mazi-v-flex', 'mazi-v-min-height', 'mazi-v-gap')

    // 左：快照列表
    const left = body.createDiv()
    left.setCssProps({ '--mazi-flex': '0 0 280px', '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-overflow': 'hidden' })
    left.addClass('mazi-v-flex', 'mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-overflow')
    const leftHeader = left.createDiv()
    leftHeader.textContent = t('ui.snap.list')
    leftHeader.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    leftHeader.addClass('mazi-v-padding', 'mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-border-bottom')
    this.listEl = left.createDiv()
    this.listEl.setCssProps({ '--mazi-flex': '1', '--mazi-overflow': 'auto' })
    this.listEl.addClass('mazi-v-flex', 'mazi-v-overflow')

    // 右：diff 视图
    const right = body.createDiv()
    right.setCssProps({ '--mazi-flex': '1', '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-overflow': 'hidden' })
    right.addClass('mazi-v-flex', 'mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-overflow')
    const rightHeader = right.createDiv()
    rightHeader.textContent = t('ui.snap.compare')
    rightHeader.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    rightHeader.addClass('mazi-v-padding', 'mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-border-bottom')
    this.diffEl = right.createDiv()
    this.diffEl.setCssProps({ '--mazi-flex': '1', '--mazi-overflow': 'auto', '--mazi-font-family': 'var(--font-monospace)', '--mazi-font-size': '12px' })
    this.diffEl.addClass('mazi-v-flex', 'mazi-v-overflow', 'mazi-v-font-family', 'mazi-v-font-size')

    // 底部按钮
    const footer = contentEl.createDiv()
    footer.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'space-between', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding-top': '8px', '--mazi-border-top': '1px solid var(--background-modifier-border)' })
    footer.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding-top', 'mazi-v-border-top')

    const hintEl = footer.createDiv()
    hintEl.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-faint)' })
    hintEl.addClass('mazi-v-font-size', 'mazi-v-color')
    hintEl.textContent = t('ui.snap.max')

    const btnGroup = footer.createDiv()
    btnGroup.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px' })
    btnGroup.addClass('mazi-v-display', 'mazi-v-gap')

    const deleteBtn = btnGroup.createEl('button', { text: t('ui.snap.deleteSelected') })
    deleteBtn.addEventListener('click', () => void this.onDelete())

    const restoreBtn = btnGroup.createEl('button', { text: t('ui.snap.restore') })
    restoreBtn.className = 'mod-cta'
    restoreBtn.addEventListener('click', () => void this.onRestore())

    await this.refresh()
  }

  private async refresh(): Promise<void> {
    const store = this.plugin.snapshotStore!
    const list = await store.list(this.file.path)
    this.listEl.empty()

    if (list.length === 0) {
      this.listEl.createDiv({ cls: 'mazi-v-padding mazi-v-text-align mazi-v-color mazi-v-font-size',
        text: t('ui.snap.empty')
      }).setCssProps({ '--mazi-padding': '20px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-faint)', '--mazi-font-size': '12px' })
      this.diffEl.empty()
      return
    }

    for (const meta of list) {
      const row = this.listEl.createDiv()
      const isSelected = this.selected?.path === meta.path
      row.style.cssText = `padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--background-modifier-border);font-size:12px;${
        isSelected ? 'background:var(--interactive-accent);color:var(--text-on-accent);' : ''
      }`
      const time = row.createDiv()
      time.textContent = this.formatTime(meta.ts)
      time.setCssProps({ '--mazi-font-weight': '500' })
      time.addClass('mazi-v-font-weight')
      const detail = row.createDiv()
      detail.textContent = t('ui.snap.bytes', { n: meta.size })
      detail.setCssProps({ '--mazi-font-size': '11px', '--mazi-opacity': '0.7', '--mazi-margin-top': '2px' })
      detail.addClass('mazi-v-font-size', 'mazi-v-opacity', 'mazi-v-margin-top')

      row.addEventListener('click', () => {
        this.selected = meta
        void this.refresh()
        void this.renderDiff(meta)
      })
    }

    // 默认选中第一个
    if (!this.selected && list.length > 0) {
      this.selected = list[0]
      await this.renderDiff(list[0])
    }
  }

  private async renderDiff(meta: SnapshotMeta): Promise<void> {
    this.diffEl.empty()
    const store = this.plugin.snapshotStore!
    const [oldText, newText] = await Promise.all([
      store.read(meta.path),
      this.app.vault.read(this.file)
    ])

    if (oldText === newText) {
      this.diffEl.createDiv({ cls: 'mazi-v-padding mazi-v-text-align mazi-v-color',
        text: t('ui.snap.identical')
      }).setCssProps({ '--mazi-padding': '20px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-success)' })
      return
    }

    const diff = diffLines(oldText, newText)
    const { added, removed } = diffStats(diff)

    const summary = this.diffEl.createDiv()
    summary.setCssProps({ '--mazi-padding': '8px 12px', '--mazi-background': 'var(--background-secondary)', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    summary.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-border-bottom')
    const addedEl = summary.createEl('span', { text: t('ui.snap.addedLines', { n: added }) })
    addedEl.setCssProps({ '--mazi-color': 'var(--text-success)' })
    addedEl.addClass('mazi-v-color')
    summary.createEl('span', { text: ' · ' })
    const removedEl = summary.createEl('span', { text: t('ui.snap.removedLines', { n: removed }) })
    removedEl.setCssProps({ '--mazi-color': 'var(--text-error)' })
    removedEl.addClass('mazi-v-color')

    // 超大差异已退化为整段替换，逐行对比没有意义，明确提示用户
    if (diffTruncated(oldText, newText)) {
      const notice = this.diffEl.createDiv({
        text: t('ui.snap.tooDifferent')
      })
      notice.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-background': 'var(--background-modifier-warning)', '--mazi-color': 'var(--text-warning)', '--mazi-font-size': '12px' })
      notice.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-size')
      return
    }

    const linesEl = this.diffEl.createDiv()
    linesEl.setCssProps({ '--mazi-padding': '4px 0' })
    linesEl.addClass('mazi-v-padding')

    for (const line of diff) {
      const row = linesEl.createDiv()
      row.setCssProps({ '--mazi-padding': '1px 12px', '--mazi-white-space': 'pre-wrap', '--mazi-word-break': 'break-all', '--mazi-line-height': '1.5' })
      row.addClass('mazi-v-padding', 'mazi-v-white-space', 'mazi-v-word-break', 'mazi-v-line-height')
      if (line.op === 'add') {
        row.setCssProps({ '--mazi-background': 'rgba(46,160,67,0.15)' })
        row.addClass('mazi-v-background')
        row.setCssProps({ '--mazi-color': 'var(--text-success)' })
        row.addClass('mazi-v-color')
        row.textContent = `+ ${line.text}`
      } else if (line.op === 'del') {
        row.setCssProps({ '--mazi-background': 'rgba(248,81,73,0.12)' })
        row.addClass('mazi-v-background')
        row.setCssProps({ '--mazi-color': 'var(--text-error)' })
        row.addClass('mazi-v-color')
        row.textContent = `- ${line.text}`
      } else {
        row.setCssProps({ '--mazi-color': 'var(--text-faint)' })
        row.addClass('mazi-v-color')
        row.textContent = `  ${line.text}`
      }
    }
  }

  private async onDelete(): Promise<void> {
    if (!this.selected) {
      new Notice(t('ui.snap.selectFirst'))
      return
    }
    const ok = confirm(t('ui.snap.confirmDelete', { time: this.formatTime(this.selected.ts) }))
    if (!ok) return
    await this.plugin.snapshotStore!.remove(this.selected.path)
    new Notice(t('ui.snap.deleted'))
    this.selected = null
    this.diffEl.empty()
    await this.refresh()
  }

  private async onRestore(): Promise<void> {
    if (!this.selected) {
      new Notice(t('ui.snap.selectFirst'))
      return
    }
    const ok = confirm(
      t('ui.snap.confirmRestore', { time: this.formatTime(this.selected.ts) })
    )
    if (!ok) return
    // 恢复前给当前版本打一次快照（保险）
    await this.plugin.snapshotStore!.snapshot(this.file)
    await this.plugin.snapshotStore!.restore(this.file, this.selected.path)
    new Notice(t('ui.snap.restored'))
    this.close()
  }

  private formatTime(ts: number): string {
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
