import { ItemView, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { InspirationModal } from '../ui/inspirationModal'
import { renderEmptyGuide } from '../utils/emptyGuide'
import type { Inspiration } from '../inspirationStore'

export const VIEW_TYPE_INSPIRATION = 'mazi-inspiration-view'

interface Group {
  label: string
  items: Inspiration[]
}

export class InspirationView extends ItemView {
  private plugin: MaziPlugin
  private bodyEl!: HTMLElement
  private searchInput!: HTMLInputElement
  private tagFilterEl!: HTMLElement
  private keyword = ''
  private activeTag: string | null = null
  private timer: number | null = null

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_INSPIRATION
  }
  getDisplayText(): string {
    return t('s.sl.inspirationFile')
  }
  getIcon(): string {
    return 'lightbulb'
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
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-flex-wrap': 'wrap' })
    toolbar.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-flex-wrap')

    const title = toolbar.createDiv()
    title.textContent = t('v.insp.title')
    title.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '15px', '--mazi-flex': '1' })
    title.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-flex')

    const addBtn = toolbar.createEl('button', { text: t('v.insp.new') })
    addBtn.className = 'mod-cta'
    addBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    addBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    addBtn.addEventListener('click', () => this.openCreate())

    // 搜索
    this.searchInput = toolbar.createEl('input', { type: 'search' }) as HTMLInputElement
    this.searchInput.placeholder = t('v.insp.search')
    this.searchInput.setCssProps({ '--mazi-flex': '0 0 180px', '--mazi-padding': '4px 8px', '--mazi-font-size': '13px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-primary)', '--mazi-color': 'var(--text-normal)' })
    this.searchInput.addClass('mazi-v-flex', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color')
    this.searchInput.addEventListener('input', () => {
      this.keyword = this.searchInput.value.trim()
      this.debouncedRender()
    })

    // 标签筛选行
    this.tagFilterEl = root.createDiv()
    this.tagFilterEl.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '6px', '--mazi-flex-wrap': 'wrap', '--mazi-padding': '8px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    this.tagFilterEl.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-flex-wrap', 'mazi-v-padding', 'mazi-v-border-bottom')

    this.bodyEl = root.createDiv()
    this.bodyEl.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto', '--mazi-padding': '12px' })
    this.bodyEl.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow', 'mazi-v-padding')

    const path = this.plugin.data.settings.inspirationFile || '小说/灵感速记.md'
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile && f.path === path) this.debouncedRender()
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
    this.timer = window.setTimeout(() => void this.renderBody(), 300)
  }

  private openCreate(): void {
    new InspirationModal(this.app, null, ({ content, tags }) => {
      void this.plugin.inspirationStore!.add(content, tags).then(() => {
        new Notice(t('v.insp.saved'))
        this.debouncedRender()
      })
    }).open()
  }

  private openEdit(item: Inspiration): void {
    new InspirationModal(this.app, item, ({ content, tags }) => {
      void this.plugin.inspirationStore!
        .update(item.id, { content, tags })
        .then(() => this.debouncedRender())
    }).open()
  }

  private async renderBody(): Promise<void> {
    this.bodyEl.empty()
    this.tagFilterEl.empty()

    const store = this.plugin.inspirationStore!
    const all = await store.list()
    const tags = await store.allTags()

    // 渲染标签筛选
    if (tags.length > 0) {
      const allBtn = this.tagFilterEl.createEl('button', {
        text: t('v.common.allCount', { n: all.length })
      })
      allBtn.style.cssText = this.tagBtnStyle(this.activeTag === null)
      allBtn.addEventListener('click', () => {
        this.activeTag = null
        void this.renderBody()
      })
      for (const t of tags) {
        const count = all.filter((i) => i.tags.includes(t)).length
        const btn = this.tagFilterEl.createEl('button', { text: `#${t} (${count})` })
        btn.style.cssText = this.tagBtnStyle(this.activeTag === t)
        btn.addEventListener('click', () => {
          this.activeTag = this.activeTag === t ? null : t
          void this.renderBody()
        })
      }
    }

    // 过滤
    let items = all
    if (this.activeTag) items = items.filter((i) => i.tags.includes(this.activeTag!))
    if (this.keyword) {
      const kw = this.keyword.toLowerCase()
      items = items.filter(
        (i) =>
          i.content.toLowerCase().includes(kw) ||
          i.tags.some((t) => t.toLowerCase().includes(kw))
      )
    }

    // 排序：置顶优先，然后按时间倒序
    items.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return b.createdAt - a.createdAt
    })

    if (items.length === 0) {
      if (all.length === 0) {
        renderEmptyGuide(this.bodyEl, {
          icon: '💡',
          title: t('v.insp.empty'),
          desc: t('v.insp.emptyDesc'),
          firstStep: t('v.insp.emptyTip'),
          action: {
            label: t('v.insp.new'),
            onClick: () => this.openCreate()
          }
        })
      } else {
        this.bodyEl.createEl('div', {
          cls: 'mazi-empty-filter',
          text: t('v.insp.noMatch')
        })
      }
      return
    }

    // 分组：置顶 / 今天 / 昨天 / 本周 / 更早
    const groups = this.groupByTime(items)
    for (const g of groups) {
      if (g.items.length === 0) continue
      const h = this.bodyEl.createDiv()
      h.textContent = `${g.label} (${g.items.length})`
      h.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-font-weight': '600', '--mazi-margin': '14px 0 8px', '--mazi-letter-spacing': '0.5px' })
      h.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-font-weight', 'mazi-v-margin', 'mazi-v-letter-spacing')

      const grid = this.bodyEl.createDiv()
      // 侧边栏宽度可变：单列弹性铺满 + minmax(0,1fr) 保证任意窄栏都能收缩，
      // 避免 auto-fill/minmax(220px,...) 在宽栏留空轨道、窄栏溢出遮挡文字。
      grid.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'minmax(0,1fr)', '--mazi-gap': '10px', '--mazi-margin-bottom': '8px' })
      grid.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap', 'mazi-v-margin-bottom')

      for (const item of g.items) {
        this.renderCard(grid, item)
      }
    }
  }

  private tagBtnStyle(active: boolean): string {
    return `padding:3px 10px;font-size:12px;border:1px solid var(--background-modifier-border);border-radius:12px;background:${
      active ? 'var(--interactive-accent)' : 'var(--background-secondary)'
    };color:${active ? 'var(--text-on-accent)' : 'var(--text-normal)'};cursor:pointer;`
  }

  private groupByTime(items: Inspiration[]): Group[] {
    const pinned: Inspiration[] = []
    const today: Inspiration[] = []
    const yesterday: Inspiration[] = []
    const thisWeek: Inspiration[] = []
    const earlier: Inspiration[] = []

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfYesterday = startOfToday - 86400000
    const startOfWeek = startOfToday - ((now.getDay() || 7) - 1) * 86400000

    for (const i of items) {
      if (i.pinned) {
        pinned.push(i)
        continue
      }
      if (i.createdAt >= startOfToday) today.push(i)
      else if (i.createdAt >= startOfYesterday) yesterday.push(i)
      else if (i.createdAt >= startOfWeek) thisWeek.push(i)
      else earlier.push(i)
    }

    return [
      { label: t('v.insp.pin'), items: pinned },
      { label: t('v.insp.today'), items: today },
      { label: t('v.insp.yesterday'), items: yesterday },
      { label: t('v.insp.thisWeek'), items: thisWeek },
      { label: t('v.insp.earlier'), items: earlier }
    ]
  }

  private renderCard(parent: HTMLElement, item: Inspiration): void {
    const card = parent.createDiv()
    card.style.cssText = `position:relative;box-sizing:border-box;min-width:0;max-width:100%;padding:12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-primary);transition:box-shadow 0.15s;${
      item.pinned ? 'border-color:var(--interactive-accent);' : ''
    }`
    card.addEventListener('mouseenter', () => {
      card.setCssProps({ '--mazi-box-shadow': '0 2px 8px rgba(0,0,0,0.1)' })
      card.addClass('mazi-v-box-shadow')
    })
    card.addEventListener('mouseleave', () => {
      card.removeClass('mazi-v-box-shadow')
    })

    // 内容
    const content = card.createDiv()
    content.setCssProps({ '--mazi-font-size': '13px', '--mazi-line-height': '1.6', '--mazi-white-space': 'pre-wrap', '--mazi-word-break': 'break-word', '--mazi-overflow-wrap': 'anywhere', '--mazi-min-width': '0', '--mazi-margin-bottom': '8px' })
    content.addClass('mazi-v-font-size', 'mazi-v-line-height', 'mazi-v-white-space', 'mazi-v-word-break', 'mazi-v-overflow-wrap', 'mazi-v-min-width', 'mazi-v-margin-bottom')
    content.textContent = item.content

    // 标签
    if (item.tags.length > 0) {
      const tagRow = card.createDiv()
      tagRow.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-wrap': 'wrap', '--mazi-gap': '4px', '--mazi-margin-bottom': '8px' })
      tagRow.addClass('mazi-v-display', 'mazi-v-flex-wrap', 'mazi-v-gap', 'mazi-v-margin-bottom')
      for (const t of item.tags) {
        const tag = tagRow.createEl('span', { text: `#${t}` })
        tag.setCssProps({ '--mazi-font-size': '11px', '--mazi-padding': '1px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-color': 'var(--text-muted)', '--mazi-border-radius': '10px' })
        tag.addClass('mazi-v-font-size', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-color', 'mazi-v-border-radius')
        tag.setCssProps({ '--mazi-cursor': 'pointer' })
        tag.addClass('mazi-v-cursor')
        tag.addEventListener('click', () => {
          this.activeTag = t
          void this.renderBody()
        })
      }
    }

    // 底部：时间 + 操作
    const footer = card.createDiv()
    footer.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-flex-wrap': 'wrap', '--mazi-gap': '6px', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)' })
    footer.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-flex-wrap', 'mazi-v-gap', 'mazi-v-font-size', 'mazi-v-color')

    const time = footer.createDiv()
    time.textContent = this.formatTime(item.createdAt)
    time.setCssProps({ '--mazi-flex': '1' })
    time.addClass('mazi-v-flex')

    // 操作按钮
    const btnStyle =
      'padding:2px 6px;font-size:11px;border:none;background:transparent;cursor:pointer;color:var(--text-muted);border-radius:3px;'

    const pinBtn = footer.createEl('button', { text: item.pinned ? '📌' : '📍' })
    pinBtn.style.cssText = btnStyle
    pinBtn.title = item.pinned ? t('v.insp.unpin') : t('v.insp.pinned')
    pinBtn.addEventListener('click', () => {
      void this.plugin.inspirationStore!.togglePin(item.id).then(() => this.debouncedRender())
    })

    const copyBtn = footer.createEl('button', { text: t('v.common.copy') })
    copyBtn.style.cssText = btnStyle
    copyBtn.addEventListener('click', () => {
      void navigator.clipboard.writeText(item.content).then(() => new Notice(t('v.common.copied')))
    })

    const editBtn = footer.createEl('button', { text: t('v.common.edit') })
    editBtn.style.cssText = btnStyle
    editBtn.addEventListener('click', () => this.openEdit(item))

    const delBtn = footer.createEl('button', { text: t('common.delete') })
    delBtn.style.cssText = btnStyle + 'color:var(--text-error);'
    delBtn.addEventListener('click', () => {
      void this.plugin.inspirationStore!.remove(item.id).then(() => {
        new Notice(t('ui.snap.deleted'))
        this.debouncedRender()
      })
    })
  }

  private formatTime(ts: number): string {
    const d = new Date(ts)
    const now = new Date()
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    if (sameDay) return hhmm
    return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`
  }
}
