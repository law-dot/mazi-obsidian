import { ItemView, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian'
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
    return '灵感速记'
  }
  getIcon(): string {
    return 'lightbulb'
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
      'display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);flex-wrap:wrap;'

    const title = toolbar.createDiv()
    title.textContent = '✨ 灵感速记'
    title.style.cssText = 'font-weight:600;font-size:15px;flex:1;'

    const addBtn = toolbar.createEl('button', { text: '＋ 记一笔' })
    addBtn.className = 'mod-cta'
    addBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    addBtn.addEventListener('click', () => this.openCreate())

    // 搜索
    this.searchInput = toolbar.createEl('input', { type: 'search' }) as HTMLInputElement
    this.searchInput.placeholder = '搜索内容或标签...'
    this.searchInput.style.cssText =
      'flex:0 0 180px;padding:4px 8px;font-size:13px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--background-primary);color:var(--text-normal);'
    this.searchInput.addEventListener('input', () => {
      this.keyword = this.searchInput.value.trim()
      this.debouncedRender()
    })

    // 标签筛选行
    this.tagFilterEl = root.createDiv()
    this.tagFilterEl.style.cssText =
      'display:flex;gap:6px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--background-modifier-border);'

    this.bodyEl = root.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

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
        new Notice('灵感已记录')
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
        text: `全部 (${all.length})`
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
          title: '还没有灵感',
          desc: '想到什么就随手记在这里——一句好台词、一个转折、一个画面。别让它溜走。',
          firstStep: '把此刻脑子里刚冒出来的那句话记下来。',
          action: {
            label: '＋ 记一笔',
            onClick: () => this.openCreate()
          }
        })
      } else {
        this.bodyEl.createEl('div', {
          cls: 'mazi-empty-filter',
          text: '没有匹配的灵感，试试换个关键词'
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
      h.style.cssText =
        'font-size:12px;color:var(--text-muted);font-weight:600;margin:14px 0 8px;letter-spacing:0.5px;'

      const grid = this.bodyEl.createDiv()
      // 侧边栏宽度可变：单列弹性铺满 + minmax(0,1fr) 保证任意窄栏都能收缩，
      // 避免 auto-fill/minmax(220px,...) 在宽栏留空轨道、窄栏溢出遮挡文字。
      grid.style.cssText =
        'display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-bottom:8px;'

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
      { label: '📌 置顶', items: pinned },
      { label: '今天', items: today },
      { label: '昨天', items: yesterday },
      { label: '本周', items: thisWeek },
      { label: '更早', items: earlier }
    ]
  }

  private renderCard(parent: HTMLElement, item: Inspiration): void {
    const card = parent.createDiv()
    card.style.cssText = `position:relative;box-sizing:border-box;min-width:0;max-width:100%;padding:12px;border:1px solid var(--background-modifier-border);border-radius:6px;background:var(--background-primary);transition:box-shadow 0.15s;${
      item.pinned ? 'border-color:var(--interactive-accent);' : ''
    }`
    card.addEventListener('mouseenter', () => {
      card.style.boxShadow = '0 2px 8px rgba(0,0,0,0.1)'
    })
    card.addEventListener('mouseleave', () => {
      card.style.boxShadow = ''
    })

    // 内容
    const content = card.createDiv()
    content.style.cssText =
      'font-size:13px;line-height:1.6;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;min-width:0;margin-bottom:8px;'
    content.textContent = item.content

    // 标签
    if (item.tags.length > 0) {
      const tagRow = card.createDiv()
      tagRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;'
      for (const t of item.tags) {
        const tag = tagRow.createEl('span', { text: `#${t}` })
        tag.style.cssText =
          'font-size:11px;padding:1px 8px;background:var(--background-secondary);color:var(--text-muted);border-radius:10px;'
        tag.style.cursor = 'pointer'
        tag.addEventListener('click', () => {
          this.activeTag = t
          void this.renderBody()
        })
      }
    }

    // 底部：时间 + 操作
    const footer = card.createDiv()
    footer.style.cssText =
      'display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:11px;color:var(--text-faint);'

    const time = footer.createDiv()
    time.textContent = this.formatTime(item.createdAt)
    time.style.flex = '1'

    // 操作按钮
    const btnStyle =
      'padding:2px 6px;font-size:11px;border:none;background:transparent;cursor:pointer;color:var(--text-muted);border-radius:3px;'

    const pinBtn = footer.createEl('button', { text: item.pinned ? '📌' : '📍' })
    pinBtn.style.cssText = btnStyle
    pinBtn.title = item.pinned ? '取消置顶' : '置顶'
    pinBtn.addEventListener('click', () => {
      void this.plugin.inspirationStore!.togglePin(item.id).then(() => this.debouncedRender())
    })

    const copyBtn = footer.createEl('button', { text: '复制' })
    copyBtn.style.cssText = btnStyle
    copyBtn.addEventListener('click', () => {
      void navigator.clipboard.writeText(item.content).then(() => new Notice('已复制'))
    })

    const editBtn = footer.createEl('button', { text: '编辑' })
    editBtn.style.cssText = btnStyle
    editBtn.addEventListener('click', () => this.openEdit(item))

    const delBtn = footer.createEl('button', { text: '删除' })
    delBtn.style.cssText = btnStyle + 'color:var(--text-error);'
    delBtn.addEventListener('click', () => {
      void this.plugin.inspirationStore!.remove(item.id).then(() => {
        new Notice('已删除')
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
