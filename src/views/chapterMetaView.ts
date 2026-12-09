import { ItemView, Setting, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { ChapterMeta } from '../chapterMetaStore'

export const VIEW_TYPE_CHAPTER_META = 'mazi-chapter-meta-view'

type TabKind = 'matrix' | 'pov' | 'props'

/** 多少章未出场算「沉寂提醒」 */
const SILENT_THRESHOLD = 10

export class ChapterMetaView extends ItemView {
  plugin: MaziPlugin
  private metas: ChapterMeta[] = []
  private currentTab: TabKind = 'matrix'
  private bodyEl!: HTMLElement
  private alertEl!: HTMLElement
  private tabBarEl!: HTMLElement
  private statsEl!: HTMLElement
  private timer: number | null = null

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() {
    return VIEW_TYPE_CHAPTER_META
  }
  getDisplayText() {
    return '章节元数据'
  }
  getIcon() {
    return 'table-2'
  }

  async onOpen() {
    await this.scan()
    this.render()
  }

  async scan() {
    const store = this.plugin.chapterMetaStore!
    this.metas = await store.scan()
  }

  debouncedScan() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = window.setTimeout(async () => {
      await this.scan()
      this.renderAlert()
      this.renderStats()
      this.renderBody()
    }, 400)
  }

  render(): void {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.style.cssText =
      'display:flex;flex-direction:column;height:100%;min-height:0;'

    // 顶栏
    const toolbar = container.createDiv()
    toolbar.style.cssText =
      'display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);align-items:center;'

    const title = toolbar.createEl('strong', { text: '📊 章节元数据' })
    title.style.cssText = 'font-size:16px;margin-right:auto;'

    const refreshBtn = toolbar.createEl('button', { text: '↻ 刷新' })
    refreshBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    refreshBtn.addEventListener('click', () => this.debouncedScan())

    // 统计
    this.statsEl = container.createDiv()
    this.statsEl.style.cssText =
      'padding:6px 12px;font-size:12px;color:var(--text-muted);border-bottom:1px solid var(--background-modifier-border);'

    // 警报横幅
    this.alertEl = container.createDiv()

    // Tab 栏
    this.tabBarEl = container.createDiv()
    this.tabBarEl.style.cssText =
      'display:flex;gap:0;border-bottom:1px solid var(--background-modifier-border);padding:0 12px;'
    this.buildTab('matrix', '👥 角色矩阵')
    this.buildTab('pov', '👁 POV 分布')
    this.buildTab('props', '🏞 场景 / 物品')

    // 主体
    this.bodyEl = container.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;'

    // 监听章节变化
    const root = this.plugin.chapterRootPath()
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile && f.path.startsWith(root + '/'))
          this.debouncedScan()
      })
    )
    this.registerEvent(
      this.app.vault.on('create', (f) => {
        if (f instanceof TFile && f.path.startsWith(root + '/'))
          this.debouncedScan()
      })
    )
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        if (f instanceof TFile && f.path.startsWith(root + '/'))
          this.debouncedScan()
      })
    )
    this.registerEvent(this.app.vault.on('rename', () => this.debouncedScan()))

    this.renderStats()
    this.renderAlert()
    this.renderBody()
  }

  private buildTab(kind: TabKind, label: string): void {
    const tab = this.tabBarEl.createEl('button', { text: label })
    tab.dataset.tab = kind
    tab.style.cssText =
      'padding:8px 14px;font-size:13px;border:none;background:transparent;cursor:pointer;border-bottom:2px solid transparent;color:var(--text-muted);'
    tab.addEventListener('click', () => {
      this.currentTab = kind
      this.refreshTabBar()
      this.renderBody()
    })
  }

  private refreshTabBar(): void {
    this.tabBarEl.querySelectorAll('button').forEach((b) => {
      const active = (b as HTMLElement).dataset.tab === this.currentTab
      ;(b as HTMLElement).style.borderBottomColor = active
        ? 'var(--interactive-accent)'
        : 'transparent'
      ;(b as HTMLElement).style.color = active
        ? 'var(--text-normal)'
        : 'var(--text-muted)'
      ;(b as HTMLElement).style.fontWeight = active ? '600' : '400'
    })
  }

  private renderStats(): void {
    if (!this.statsEl) return
    const charSet = new Set<string>()
    const sceneSet = new Set<string>()
    const itemSet = new Set<string>()
    let totalWords = 0
    let withMeta = 0
    for (const m of this.metas) {
      m.characters.forEach((c) => charSet.add(c))
      m.scenes.forEach((s) => sceneSet.add(s))
      m.items.forEach((i) => itemSet.add(i))
      totalWords += m.wordCount
      if (m.characters.length || m.scenes.length || m.items.length || m.pov)
        withMeta++
    }
    this.statsEl.textContent = `共 ${this.metas.length} 章 · ${withMeta} 章已填元数据 · ${charSet.size} 角色 · ${sceneSet.size} 场景 · ${itemSet.size} 物品${totalWords ? ` · 总字数 ${totalWords.toLocaleString()}` : ''}`
  }

  /** 未出场提醒：哪些角色已经超过 N 章没出现 */
  private renderAlert(): void {
    if (!this.alertEl) return
    this.alertEl.empty()

    const latest = new Map<string, number>()
    for (const m of this.metas) {
      for (const c of m.characters) {
        latest.set(c, Math.max(latest.get(c) || 0, m.order))
      }
    }
    const total = this.metas.length
    if (total === 0) return

    // 找出在 CharacterStore 里登记过的角色，但已 N 章未出场
    const knownChars = new Set(
      (this.plugin.store?.list() || []).map((c) => c.name)
    )
    const silent: { name: string; absent: number; lastOrder: number }[] = []
    for (const name of knownChars) {
      const last = latest.get(name) ?? 0
      const absent = total - last
      if (absent >= SILENT_THRESHOLD) {
        silent.push({ name, absent, lastOrder: last })
      }
    }
    if (silent.length === 0) return

    silent.sort((a, b) => b.absent - a.absent)

    const banner = this.alertEl.createDiv()
    banner.style.cssText =
      'margin:8px 12px;padding:8px 12px;background:var(--background-modifier-error);border-left:3px solid var(--text-error);border-radius:4px;font-size:12px;color:var(--text-normal);'

    const title = banner.createEl('div', {
      text: `⚠️ ${silent.length} 位角色已 ${SILENT_THRESHOLD}+ 章未出场`
    })
    title.style.cssText = 'font-weight:600;margin-bottom:4px;'

    const list = banner.createDiv()
    list.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;'
    for (const s of silent.slice(0, 8)) {
      list.createEl('span', {
        text: `${s.name} · ${s.absent} 章未出场${s.lastOrder > 0 ? `（最后在 #${s.lastOrder}）` : '（从未出场）'}`
      }).style.cssText = 'color:var(--text-muted);'
    }
    if (silent.length > 8) {
      list.createEl('span', { text: `+${silent.length - 8} 更多` }).style.cssText =
        'color:var(--text-faint);'
    }
  }

  private renderBody(): void {
    if (!this.bodyEl) return
    this.bodyEl.empty()
    this.refreshTabBar()

    if (this.metas.length === 0) {
      const empty = this.bodyEl.createDiv()
      empty.style.cssText =
        'text-align:center;color:var(--text-muted);padding:40px 20px;font-size:14px;white-space:pre-line;'
      empty.textContent =
        '还没有章节\n请先在章节树根目录下创建卷和章节'
      return
    }

    if (this.currentTab === 'matrix') this.renderMatrix()
    else if (this.currentTab === 'pov') this.renderPov()
    else this.renderProps()
  }

  /** 角色 × 章节 矩阵热力图 */
  private renderMatrix(): void {
    const charSet = new Set<string>()
    for (const m of this.metas) m.characters.forEach((c) => charSet.add(c))
    const characters = Array.from(charSet).sort((a, b) => {
      const countA = this.metas.filter((m) => m.characters.includes(a)).length
      const countB = this.metas.filter((m) => m.characters.includes(b)).length
      return countB - countA || a.localeCompare(b, 'zh-Hans-CN')
    })

    if (characters.length === 0) {
      const empty = this.bodyEl.createDiv()
      empty.style.cssText =
        'text-align:center;color:var(--text-muted);padding:40px 20px;font-size:14px;white-space:pre-line;'
      empty.textContent =
        '还没有任何章节填写出场角色\n在章节 frontmatter 里加 characters: [李云飞, 林夕]\n或用命令「编辑当前章节元数据」'
      return
    }

    const wrapper = this.bodyEl.createDiv()
    wrapper.style.cssText = 'padding:12px;overflow:auto;'

    const table = wrapper.createEl('table')
    table.style.cssText =
      'border-collapse:collapse;font-size:11px;table-layout:fixed;'

    // 表头
    const thead = table.createEl('thead')
    const headRow = thead.createEl('tr')
    const nameTh = headRow.createEl('th', { text: '角色' })
    nameTh.style.cssText =
      'position:sticky;left:0;background:var(--background-primary);text-align:left;padding:6px 8px;border-bottom:2px solid var(--background-modifier-border);min-width:120px;z-index:2;'
    for (const m of this.metas) {
      const th = headRow.createEl('th', { text: String(m.order) })
      th.style.cssText =
        'width:22px;padding:4px 2px;text-align:center;font-weight:400;color:var(--text-faint);border-bottom:2px solid var(--background-modifier-border);'
      th.title = `${m.volume} · ${m.chapter}`
    }

    // 主体
    const tbody = table.createEl('tbody')
    for (const name of characters) {
      const tr = tbody.createEl('tr')
      const nameCell = tr.createEl('td', { text: name })
      nameCell.style.cssText =
        'position:sticky;left:0;background:var(--background-primary);padding:4px 8px;border-bottom:1px solid var(--background-modifier-border);font-weight:500;z-index:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px;'
      nameCell.title = name

      const appearCount = this.metas.filter((m) =>
        m.characters.includes(name)
      ).length
      const opacity = (count: number) => Math.min(0.3 + count * 0.1, 1)

      for (const m of this.metas) {
        const appeared = m.characters.includes(name)
        const isPov = m.pov === name
        const td = tr.createEl('td')
        td.style.cssText = `width:22px;height:22px;text-align:center;border-bottom:1px solid var(--background-modifier-border);background:${
          appeared
            ? `rgba(91,143,249,${opacity(appearCount)})`
            : 'transparent'
        };cursor:pointer;`
        if (isPov) {
          td.style.boxShadow = 'inset 0 0 0 2px var(--interactive-accent)'
          td.style.background = 'var(--interactive-accent)'
        }
        td.title = `${m.volume} · ${m.chapter}${appeared ? '\n✓ 出场' : ''}${isPov ? '\n👁 POV' : ''}`
        td.addEventListener('click', () => {
          this.app.workspace.openLinkText(m.file.path, '', false)
        })
      }
    }

    // 图例
    const legend = wrapper.createDiv()
    legend.style.cssText =
      'margin-top:12px;font-size:11px;color:var(--text-muted);display:flex;gap:14px;'
    legend.createEl('span', { text: '🟦 出场（颜色越深出场越多）' })
    legend.createEl('span', { text: '🔵 POV 视角章' })
    legend.createEl('span', { text: '⬜ 未出场' })
  }

  /** POV 视角分布 */
  private renderPov(): void {
    const povCount = new Map<string, number>()
    let unassigned = 0
    for (const m of this.metas) {
      if (m.pov) povCount.set(m.pov, (povCount.get(m.pov) || 0) + 1)
      else unassigned++
    }

    const wrapper = this.bodyEl.createDiv()
    wrapper.style.cssText = 'padding:16px;'

    if (povCount.size === 0) {
      wrapper.createEl('div', {
        text: '还没有任何章节标注 POV 视角。在章节 frontmatter 里加 pov: 李云飞。'
      }).style.cssText = 'color:var(--text-muted);text-align:center;padding:40px;'
      return
    }

    const sorted = Array.from(povCount.entries()).sort((a, b) => b[1] - a[1])
    const total = this.metas.length
    const max = sorted[0]?.[1] || 1

    const povHeading = new Setting(wrapper).setName('各角色 POV 章节数').setHeading()
    povHeading.settingEl.style.cssText =
      'padding:0;border:none;margin:0 0 12px 0;'

    const colors = ['#5B8FF9', '#5AD8A6', '#F6BD16', '#E8684A', '#945FB9', '#36CFC9', '#5D7092']
    sorted.forEach(([name, count], idx) => {
      const row = wrapper.createDiv()
      row.style.cssText =
        'display:flex;align-items:center;gap:10px;margin-bottom:8px;'
      row.createEl('span', { text: name }).style.cssText =
        'min-width:80px;font-size:13px;'
      const bar = row.createDiv()
      bar.style.cssText = `flex:1;height:18px;background:var(--background-secondary);border-radius:3px;position:relative;overflow:hidden;`
      const fill = bar.createDiv()
      const pct = (count / total) * 100
      fill.style.cssText = `height:100%;width:${(count / max) * 100}%;background:${colors[idx % colors.length]};transition:width 200ms;`
      row.createEl('span', {
        text: `${count} 章 (${pct.toFixed(1)}%)`
      }).style.cssText = 'font-size:12px;color:var(--text-muted);min-width:90px;text-align:right;'
    })

    if (unassigned > 0) {
      wrapper.createEl('div', {
        text: `⚠️ ${unassigned} 章未标注 POV（${((unassigned / total) * 100).toFixed(1)}%）`
      }).style.cssText =
        'margin-top:16px;font-size:12px;color:var(--text-muted);'
    }
  }

  /** 场景 / 物品使用情况 */
  private renderProps(): void {
    const wrapper = this.bodyEl.createDiv()
    wrapper.style.cssText = 'padding:16px;'

    const renderGroup = (
      title: string,
      pick: (m: ChapterMeta) => string[],
      icon: string
    ) => {
      const counter = new Map<string, ChapterMeta[]>()
      for (const m of this.metas) {
        for (const name of pick(m)) {
          const arr = counter.get(name) || []
          arr.push(m)
          counter.set(name, arr)
        }
      }
      const sorted = Array.from(counter.entries()).sort(
        (a, b) => b[1].length - a[1].length
      )

      const section = wrapper.createDiv()
      section.style.cssText = 'margin-bottom:24px;'
      const groupHeading = new Setting(section).setName(`${icon} ${title}`).setHeading()
      groupHeading.settingEl.style.cssText = 'padding:0;border:none;margin:0 0 10px 0;'

      if (sorted.length === 0) {
        section.createEl('div', { text: '暂无数据' }).style.cssText =
          'color:var(--text-muted);font-size:12px;'
        return
      }

      const grid = section.createDiv()
      grid.style.cssText =
        'display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;'

      for (const [name, chapters] of sorted) {
        const card = grid.createDiv()
        card.style.cssText =
          'padding:8px 10px;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--background-secondary);cursor:pointer;'
        card.title = chapters.map((m) => `#${m.order} ${m.chapter}`).join('\n')
        card.addEventListener('click', () => {
          this.app.workspace.openLinkText(chapters[0].file.path, '', false)
        })
        card.createEl('div', { text: name }).style.cssText =
          'font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
        card.createEl('div', {
          text: `${chapters.length} 章 · 最近 #${chapters[chapters.length - 1].order}`
        }).style.cssText = 'font-size:11px;color:var(--text-muted);margin-top:2px;'
      }
    }

    renderGroup('场景使用情况', (m) => m.scenes, '🏞')
    renderGroup('物品使用情况', (m) => m.items, '💎')
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.contentEl.empty()
  }
}
