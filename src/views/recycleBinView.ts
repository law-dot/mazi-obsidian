import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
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
    return '章节回收站'
  }
  getIcon(): string {
    return 'trash'
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    ;(root.parentElement as HTMLElement).style.cssText =
      'display:flex;flex-direction:column;height:100%;'
    root.style.cssText = 'display:flex;flex-direction:column;height:100%;padding:0;'

    const toolbar = root.createDiv()
    toolbar.style.cssText =
      'display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);'

    const title = toolbar.createDiv()
    title.textContent = '🗑 章节回收站'
    title.style.cssText = 'font-weight:600;font-size:15px;flex:1;'

    const binDays = this.plugin.data.settings.recycleBinDays
    const daysLabel = binDays === 0 ? '永不自动清理' : `${binDays} 天后自动清理`
    const hint = toolbar.createEl('span', { text: daysLabel })
    hint.style.cssText = 'font-size:11px;color:var(--text-faint);'

    const refreshBtn = toolbar.createEl('button', { text: '↻ 刷新' })
    refreshBtn.style.cssText =
      'padding:3px 8px;font-size:12px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--background-secondary);cursor:pointer;'
    refreshBtn.addEventListener('click', () => void this.renderBody())

    const emptyBtn = toolbar.createEl('button', { text: '清空回收站' })
    emptyBtn.style.cssText =
      'padding:3px 8px;font-size:12px;border:1px solid var(--background-modifier-border);border-radius:4px;background:transparent;color:var(--text-error);cursor:pointer;'
    emptyBtn.addEventListener('click', () => {
      const ok = confirm('确定清空回收站吗？所有章节将被彻底删除，无法恢复。')
      if (!ok) return
      void this.plugin.recycleBinStore!.empty().then((n: number) => {
        new Notice(`已彻底删除 ${n} 项`)
        void this.renderBody()
      })
    })

    this.summaryEl = root.createDiv()
    this.summaryEl.style.cssText =
      'display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);font-size:12px;'

    this.bodyEl = root.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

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
    let expired = 0
    const days = this.plugin.data.settings.recycleBinDays
    for (const it of items) {
      totalBytes += it.size
      if (days > 0 && Date.now() - it.deletedAt > days * 86400000) expired++
    }
    this.summaryEl.empty()
    const cards = [
      { label: '回收项目', value: `${items.length}` },
      { label: '占用空间', value: this.formatSize(totalBytes) },
      { label: days === 0 ? '清理策略' : `已过期`, value: days === 0 ? '永不' : `${expired} 项` }
    ]
    for (const c of cards) {
      const card = this.summaryEl.createDiv()
      card.style.cssText =
        'background:var(--background-secondary);border-radius:6px;padding:8px 12px;text-align:center;'
      card.createDiv({ text: c.value }).style.cssText =
        'font-weight:700;font-size:16px;'
      card.createDiv({ text: c.label }).style.cssText =
        'font-size:11px;color:var(--text-muted);margin-top:2px;'
    }

    if (items.length === 0) {
      this.bodyEl.createDiv({
        text: '回收站空无一物。删除章节时会自动移到这里。'
      }).style.cssText =
        'padding:40px;text-align:center;color:var(--text-muted);font-size:13px;'
      return
    }

    // 按卷分组
    const groups = new Map<string, RecycledItem[]>()
    for (const it of items) {
      const k = it.volume || '（未分类）'
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push(it)
    }

    for (const [vol, list] of groups) {
      const h = this.bodyEl.createDiv()
      h.style.cssText =
        'font-weight:600;font-size:13px;margin:14px 0 6px;color:var(--text-muted);letter-spacing:0.3px;'
      h.textContent = `📂 ${vol} · ${list.length} 项`

      for (const it of list) {
        this.renderCard(it)
      }
    }
  }

  private renderCard(item: RecycledItem): void {
    const store = this.plugin.recycleBinStore!
    const remaining = store.remainingDays(item)
    const isExpired = remaining !== Infinity && remaining <= 0
    const isPermanent = remaining === Infinity

    const card = this.bodyEl.createDiv()
    card.style.cssText = `display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-primary);margin-bottom:6px;cursor:pointer;transition:box-shadow 0.15s;${
      isExpired ? 'border-color:rgba(248,81,73,0.4);' : ''
    }`
    card.addEventListener('mouseenter', () => (card.style.boxShadow = '0 2px 8px rgba(0,0,0,0.08)'))
    card.addEventListener('mouseleave', () => (card.style.boxShadow = ''))
    card.addEventListener('click', () => {
      const file = this.app.vault.getAbstractFileByPath(item.path)
      if (file instanceof TFile) void this.app.workspace.getLeaf(true).openFile(file)
    })

    // 图标
    const icon = card.createDiv()
    icon.textContent = isExpired ? '💀' : isPermanent ? '💾' : '📄'
    icon.style.fontSize = '20px'

    // 主信息
    const main = card.createDiv()
    main.style.cssText = 'flex:1;min-width:0;'

    const nameRow = main.createDiv()
    nameRow.style.cssText = 'display:flex;align-items:center;gap:8px;'
    const nameEl = nameRow.createEl('span', { text: item.name })
    nameEl.style.cssText =
      'font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'

    // 剩余天数徽章
    if (isExpired) {
      const badge = nameRow.createEl('span', { text: '已过期' })
      badge.style.cssText =
        'font-size:10px;padding:1px 6px;border-radius:8px;background:rgba(248,81,73,0.2);color:var(--text-error);'
    } else if (isPermanent) {
      const badge = nameRow.createEl('span', { text: '永久保留' })
      badge.style.cssText =
        'font-size:10px;padding:1px 6px;border-radius:8px;background:rgba(56,139,253,0.2);color:var(--text-faint);'
    } else {
      const badge = nameRow.createEl('span', {
        text: remaining === 0 ? '今日过期' : `${remaining} 天后清理`
      })
      badge.style.cssText = `font-size:10px;padding:1px 6px;border-radius:8px;${
        remaining <= 3
          ? 'background:rgba(248,81,73,0.15);color:var(--text-error);'
          : remaining <= 7
            ? 'background:rgba(255,193,0,0.15);color:#d29922;'
            : 'background:var(--background-secondary);color:var(--text-muted);'
      }`
    }

    const meta = main.createDiv()
    meta.style.cssText =
      'font-size:11px;color:var(--text-faint);margin-top:2px;'
    const delTime = new Date(item.deletedAt).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
    meta.textContent = `删除于 ${delTime} · ${this.formatSize(item.size)}`

    // 操作按钮
    const btnGroup = card.createDiv()
    btnGroup.style.cssText = 'display:flex;gap:4px;flex-shrink:0;'
    const btnStyle =
      'padding:3px 8px;font-size:11px;border:1px solid var(--background-modifier-border);border-radius:4px;background:transparent;cursor:pointer;'

    const restoreBtn = btnGroup.createEl('button', { text: '恢复' })
    restoreBtn.style.cssText = btnStyle
    restoreBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      void this.restoreItem(item)
    })

    const delBtn = btnGroup.createEl('button', { text: '彻底删除' })
    delBtn.style.cssText = btnStyle + 'color:var(--text-error);'
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const ok = confirm(`彻底删除「${item.name}」？此操作无法撤销。`)
      if (!ok) return
      void store.remove(item).then(() => {
        new Notice('已彻底删除')
        void this.renderBody()
      })
    })
  }

  private async restoreItem(item: RecycledItem): Promise<void> {
    const store = this.plugin.recycleBinStore!
    const result = await store.restore(item)
    if (result === 'ok') {
      new Notice(`已恢复到 ${item.originalPath}`)
      void this.renderBody()
    } else if (result === 'exists') {
      const overwrite = confirm(
        `目标路径已存在同名文件：\n${item.originalPath}\n\n是否覆盖现有文件？`
      )
      if (!overwrite) return
      // 先删现有，再恢复。绕过删除拦截，避免覆盖操作又往回收站塞一条垃圾记录
      const existing = this.app.vault.getAbstractFileByPath(item.originalPath)
      if (existing) {
        await this.plugin.withDeleteBypass(() => this.app.vault.delete(existing))
      }
      const r2 = await store.restore(item)
      if (r2 === 'ok') {
        new Notice('已覆盖恢复')
        void this.renderBody()
      }
    } else {
      new Notice('文件已丢失，无法恢复')
      void this.renderBody()
    }
  }

  private formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }
}
