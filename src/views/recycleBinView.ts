import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import type { RecycledItem } from '../recycleBinStore'

export const VIEW_TYPE_RECYCLE_BIN = 'mazi-recycle-bin'

export class RecycleBinView extends ItemView {
  private plugin: MaziPlugin
  private bodyEl!: HTMLElement
  private summaryEl!: HTMLElement
  private timer: number | null = null

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_RECYCLE_BIN
  }
  getDisplayText(): string {
    return t('s.pl.recycleBinRoot')
  }
  getIcon(): string {
    return 'trash'
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    ;(root.parentElement as HTMLElement).setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%' })
    ;(root.parentElement as HTMLElement).addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height')
    root.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-padding': '0' })
    root.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-padding')

    const toolbar = root.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    toolbar.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom')

    const title = toolbar.createDiv()
    title.textContent = t('v.bin.title')
    title.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '15px', '--mazi-flex': '1' })
    title.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-flex')

    const hint = toolbar.createEl('span', { text: t('v.bin.keepForever') })
    hint.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)' })
    hint.addClass('mazi-v-font-size', 'mazi-v-color')

    const refreshBtn = toolbar.createEl('button', { text: t('common.refresh') })
    refreshBtn.setCssProps({ '--mazi-padding': '3px 8px', '--mazi-font-size': '12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-secondary)', '--mazi-cursor': 'pointer' })
    refreshBtn.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor')
    refreshBtn.addEventListener('click', () => void this.renderBody())

    const emptyBtn = toolbar.createEl('button', { text: t('v.bin.empty') })
    emptyBtn.setCssProps({ '--mazi-padding': '3px 8px', '--mazi-font-size': '12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'transparent', '--mazi-color': 'var(--text-error)', '--mazi-cursor': 'pointer' })
    emptyBtn.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-cursor')
    emptyBtn.addEventListener('click', () => {
      const ok = confirm(t('v.bin.emptyConfirm'))
      if (!ok) return
      void this.plugin.recycleBinStore!.empty().then((n: number) => {
        new Notice(t('v.bin.purgedCount', { n }))
        void this.renderBody()
      })
    })

    this.summaryEl = root.createDiv()
    this.summaryEl.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'repeat(3,1fr)', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-font-size': '12px' })
    this.summaryEl.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-font-size')

    this.bodyEl = root.createDiv()
    this.bodyEl.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto', '--mazi-padding': '12px' })
    this.bodyEl.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow', 'mazi-v-padding')

    const binRoot = this.plugin.data.settings.recycleBinRoot || '小说/回收站'
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile && f.path.startsWith(binRoot + '/')) {
          this.debouncedRender()
        }
      })
    )
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        if (f instanceof TFile && f.path.startsWith(binRoot + '/')) {
          this.debouncedRender()
        }
      })
    )

    await this.renderBody()
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }

  private debouncedRender(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.renderBody(), 200)
  }

  private async renderBody(): Promise<void> {
    this.bodyEl.empty()

    const store = this.plugin.recycleBinStore!
    const items = await store.list()

    // 汇总卡
    let totalBytes = 0
    for (const it of items) totalBytes += it.size
    this.summaryEl.empty()
    const cards = [
      { label: t('v.bin.items'), value: `${items.length}` },
      { label: t('v.bin.size'), value: this.formatSize(totalBytes) },
      { label: t('v.bin.retention'), value: t('v.bin.forever') }
    ]
    for (const c of cards) {
      const card = this.summaryEl.createDiv()
      card.setCssProps({ '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-padding': '8px 12px', '--mazi-text-align': 'center' })
      card.addClass('mazi-v-background', 'mazi-v-border-radius', 'mazi-v-padding', 'mazi-v-text-align')
      card.createDiv({ cls: 'mazi-v-font-weight mazi-v-font-size', text: c.value }).setCssProps({ '--mazi-font-weight': '700', '--mazi-font-size': '16px' })
      card.createDiv({ cls: 'mazi-v-font-size mazi-v-color mazi-v-margin-top', text: c.label }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px' })
    }

    if (items.length === 0) {
      this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-text-align mazi-v-color mazi-v-font-size',
        text: t('v.bin.emptyState')
      }).setCssProps({ '--mazi-padding': '40px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px' })
      return
    }

    // 按卷分组
    const groups = new Map<string, RecycledItem[]>()
    for (const it of items) {
      const k = it.volume || t('v.bin.uncategorized')
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push(it)
    }

    for (const [vol, list] of groups) {
      const h = this.bodyEl.createDiv()
      h.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-margin': '14px 0 6px', '--mazi-color': 'var(--text-muted)', '--mazi-letter-spacing': '0.3px' })
      h.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin', 'mazi-v-color', 'mazi-v-letter-spacing')
      h.textContent = t('v.bin.volumeItems', { vol, n: list.length })

      for (const it of list) {
        this.renderCard(it)
      }
    }
  }

  private renderCard(item: RecycledItem): void {
    const card = this.bodyEl.createDiv()
    card.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '10px', '--mazi-padding': '10px 12px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-primary)', '--mazi-margin-bottom': '6px', '--mazi-cursor': 'pointer', '--mazi-transition': 'box-shadow 0.15s' })
    card.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-margin-bottom', 'mazi-v-cursor', 'mazi-v-transition')
    card.addEventListener('mouseenter', () => ((card.setCssProps({ '--mazi-box-shadow': '0 2px 8px rgba(0,0,0,0.08)' }), card.addClass('mazi-v-box-shadow'))))
    card.addEventListener('mouseleave', () => card.removeClass('mazi-v-box-shadow'))
    card.addEventListener('click', () => {
      const file = this.app.vault.getAbstractFileByPath(item.path)
      if (file instanceof TFile) void this.app.workspace.getLeaf(true).openFile(file)
    })

    // 图标
    const icon = card.createDiv()
    icon.textContent = '📄'
    icon.setCssProps({ '--mazi-font-size': '20px' })
    icon.addClass('mazi-v-font-size')

    // 主信息
    const main = card.createDiv()
    main.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '0' })
    main.addClass('mazi-v-flex', 'mazi-v-min-width')

    const nameRow = main.createDiv()
    nameRow.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px' })
    nameRow.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap')
    const nameEl = nameRow.createEl('span', { text: item.name })
    nameEl.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
    nameEl.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')

    const badge = nameRow.createEl('span', { text: t('v.bin.kept') })
    badge.setCssProps({ '--mazi-font-size': '10px', '--mazi-padding': '1px 6px', '--mazi-border-radius': '8px', '--mazi-background': 'rgba(56,139,253,0.2)', '--mazi-color': 'var(--text-faint)' })
    badge.addClass('mazi-v-font-size', 'mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color')

    const meta = main.createDiv()
    meta.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '2px' })
    meta.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
    const delTime = new Date(item.deletedAt).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
    meta.textContent = t('v.bin.deletedAt', { time: delTime, size: this.formatSize(item.size) })

    // 操作按钮
    const btnGroup = card.createDiv()
    btnGroup.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '4px', '--mazi-flex-shrink': '0' })
    btnGroup.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-flex-shrink')
    const btnStyle =
      'padding:3px 8px;font-size:11px;border:1px solid var(--background-modifier-border);border-radius:4px;background:transparent;cursor:pointer;'

    const restoreBtn = btnGroup.createEl('button', { text: t('v.bin.restore') })
    restoreBtn.style.cssText = btnStyle
    restoreBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      void this.restoreItem(item)
    })

    const delBtn = btnGroup.createEl('button', { text: t('v.bin.purge') })
    delBtn.style.cssText = btnStyle + 'color:var(--text-error);'
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const ok = confirm(t('v.bin.confirmPurge', { name: item.name }))
      if (!ok) return
      void this.plugin.recycleBinStore!.remove(item).then(() => {
        new Notice(t('v.bin.purged'))
        void this.renderBody()
      })
    })
  }

  private async restoreItem(item: RecycledItem): Promise<void> {
    const store = this.plugin.recycleBinStore!
    const result = await store.restore(item)
    if (result === 'ok') {
      new Notice(t('v.bin.restoredTo', { path: item.originalPath }))
      void this.renderBody()
    } else if (result === 'exists') {
      const overwrite = confirm(
        t('v.bin.confirmOverwrite', { path: item.originalPath })
      )
      if (!overwrite) return
      // 先删现有，再恢复，避免同名文件冲突
      const existing = this.app.vault.getAbstractFileByPath(item.originalPath)
      if (existing) {
        await this.plugin.withDeleteBypass(() => this.app.vault.delete(existing))
      }
      const r2 = await store.restore(item)
      if (r2 === 'ok') {
        new Notice(t('v.bin.restoredOver'))
        void this.renderBody()
      }
    } else {
      new Notice(t('v.bin.fileLost'))
      void this.renderBody()
    }
  }

  private formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }
}
