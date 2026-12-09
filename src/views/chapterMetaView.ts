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
    container.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-min-height': '0' })
    container.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-min-height')

    // 顶栏
    const toolbar = container.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-align-items': 'center' })
    toolbar.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-align-items')

    const title = toolbar.createEl('strong', { text: '📊 章节元数据' })
    title.setCssProps({ '--mazi-font-size': '16px', '--mazi-margin-right': 'auto' })
    title.addClass('mazi-v-font-size', 'mazi-v-margin-right')

    const refreshBtn = toolbar.createEl('button', { text: '↻ 刷新' })
    refreshBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    refreshBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    refreshBtn.addEventListener('click', () => this.debouncedScan())

    // 统计
    this.statsEl = container.createDiv()
    this.statsEl.setCssProps({ '--mazi-padding': '6px 12px', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    this.statsEl.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-border-bottom')

    // 警报横幅
    this.alertEl = container.createDiv()

    // Tab 栏
    this.tabBarEl = container.createDiv()
    this.tabBarEl.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '0', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-padding': '0 12px' })
    this.tabBarEl.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-border-bottom', 'mazi-v-padding')
    this.buildTab('matrix', '👥 角色矩阵')
    this.buildTab('pov', '👁 POV 分布')
    this.buildTab('props', '🏞 场景 / 物品')

    // 主体
    this.bodyEl = container.createDiv()
    this.bodyEl.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto' })
    this.bodyEl.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow')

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
    tab.setCssProps({ '--mazi-padding': '8px 14px', '--mazi-font-size': '13px', '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-cursor': 'pointer', '--mazi-border-bottom': '2px solid transparent', '--mazi-color': 'var(--text-muted)' })
    tab.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border', 'mazi-v-background', 'mazi-v-cursor', 'mazi-v-border-bottom', 'mazi-v-color')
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
    banner.setCssProps({ '--mazi-margin': '8px 12px', '--mazi-padding': '8px 12px', '--mazi-background': 'var(--background-modifier-error)', '--mazi-border-left': '3px solid var(--text-error)', '--mazi-border-radius': '4px', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-normal)' })
    banner.addClass('mazi-v-margin', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-left', 'mazi-v-border-radius', 'mazi-v-font-size', 'mazi-v-color')

    const title = banner.createEl('div', {
      text: `⚠️ ${silent.length} 位角色已 ${SILENT_THRESHOLD}+ 章未出场`
    })
    title.setCssProps({ '--mazi-font-weight': '600', '--mazi-margin-bottom': '4px' })
    title.addClass('mazi-v-font-weight', 'mazi-v-margin-bottom')

    const list = banner.createDiv()
    list.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '10px', '--mazi-flex-wrap': 'wrap' })
    list.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-flex-wrap')
    for (const s of silent.slice(0, 8)) {
      list.createEl('span', {
        text: `${s.name} · ${s.absent} 章未出场${s.lastOrder > 0 ? `（最后在 #${s.lastOrder}）` : '（从未出场）'}`
      }).setCssProps({ '--mazi-color': 'var(--text-muted)' })
      list.createEl('span', {
        text: `${s.name} · ${s.absent} 章未出场${s.lastOrder > 0 ? `（最后在 #${s.lastOrder}）` : '（从未出场）'}`
      }).addClass('mazi-v-color')
    }
    if (silent.length > 8) {
      list.createEl('span', { text: `+${silent.length - 8} 更多` }).setCssProps({ '--mazi-color': 'var(--text-faint)' })
      list.createEl('span', { text: `+${silent.length - 8} 更多` }).addClass('mazi-v-color')
    }
  }

  private renderBody(): void {
    if (!this.bodyEl) return
    this.bodyEl.empty()
    this.refreshTabBar()

    if (this.metas.length === 0) {
      const empty = this.bodyEl.createDiv()
      empty.setCssProps({ '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)', '--mazi-padding': '40px 20px', '--mazi-font-size': '14px', '--mazi-white-space': 'pre-line' })
      empty.addClass('mazi-v-text-align', 'mazi-v-color', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-white-space')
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
      empty.setCssProps({ '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)', '--mazi-padding': '40px 20px', '--mazi-font-size': '14px', '--mazi-white-space': 'pre-line' })
      empty.addClass('mazi-v-text-align', 'mazi-v-color', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-white-space')
      empty.textContent =
        '还没有任何章节填写出场角色\n在章节 frontmatter 里加 characters: [李云飞, 林夕]\n或用命令「编辑当前章节元数据」'
      return
    }

    const wrapper = this.bodyEl.createDiv()
    wrapper.setCssProps({ '--mazi-padding': '12px', '--mazi-overflow': 'auto' })
    wrapper.addClass('mazi-v-padding', 'mazi-v-overflow')

    const table = wrapper.createEl('table')
    table.setCssProps({ '--mazi-border-collapse': 'collapse', '--mazi-font-size': '11px', '--mazi-table-layout': 'fixed' })
    table.addClass('mazi-v-border-collapse', 'mazi-v-font-size', 'mazi-v-table-layout')

    // 表头
    const thead = table.createEl('thead')
    const headRow = thead.createEl('tr')
    const nameTh = headRow.createEl('th', { text: '角色' })
    nameTh.setCssProps({ '--mazi-position': 'sticky', '--mazi-left': '0', '--mazi-background': 'var(--background-primary)', '--mazi-text-align': 'left', '--mazi-padding': '6px 8px', '--mazi-border-bottom': '2px solid var(--background-modifier-border)', '--mazi-min-width': '120px', '--mazi-z-index': '2' })
    nameTh.addClass('mazi-v-position', 'mazi-v-left', 'mazi-v-background', 'mazi-v-text-align', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-min-width', 'mazi-v-z-index')
    for (const m of this.metas) {
      const th = headRow.createEl('th', { text: String(m.order) })
      th.setCssProps({ '--mazi-width': '22px', '--mazi-padding': '4px 2px', '--mazi-text-align': 'center', '--mazi-font-weight': '400', '--mazi-color': 'var(--text-faint)', '--mazi-border-bottom': '2px solid var(--background-modifier-border)' })
      th.addClass('mazi-v-width', 'mazi-v-padding', 'mazi-v-text-align', 'mazi-v-font-weight', 'mazi-v-color', 'mazi-v-border-bottom')
      th.title = `${m.volume} · ${m.chapter}`
    }

    // 主体
    const tbody = table.createEl('tbody')
    for (const name of characters) {
      const tr = tbody.createEl('tr')
      const nameCell = tr.createEl('td', { text: name })
      nameCell.setCssProps({ '--mazi-position': 'sticky', '--mazi-left': '0', '--mazi-background': 'var(--background-primary)', '--mazi-padding': '4px 8px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-font-weight': '500', '--mazi-z-index': '1', '--mazi-white-space': 'nowrap', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-max-width': '120px' })
      nameCell.addClass('mazi-v-position', 'mazi-v-left', 'mazi-v-background', 'mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-font-weight', 'mazi-v-z-index', 'mazi-v-white-space', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-max-width')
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
          td.setCssProps({ '--mazi-box-shadow': 'inset 0 0 0 2px var(--interactive-accent)' })
          td.addClass('mazi-v-box-shadow')
          td.setCssProps({ '--mazi-background': 'var(--interactive-accent)' })
          td.addClass('mazi-v-background')
        }
        td.title = `${m.volume} · ${m.chapter}${appeared ? '\n✓ 出场' : ''}${isPov ? '\n👁 POV' : ''}`
        td.addEventListener('click', () => {
          this.app.workspace.openLinkText(m.file.path, '', false)
        })
      }
    }

    // 图例
    const legend = wrapper.createDiv()
    legend.setCssProps({ '--mazi-margin-top': '12px', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-display': 'flex', '--mazi-gap': '14px' })
    legend.addClass('mazi-v-margin-top', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-display', 'mazi-v-gap')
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
    wrapper.setCssProps({ '--mazi-padding': '16px' })
    wrapper.addClass('mazi-v-padding')

    if (povCount.size === 0) {
      wrapper.createEl('div', {
        text: '还没有任何章节标注 POV 视角。在章节 frontmatter 里加 pov: 李云飞。'
      }).setCssProps({ '--mazi-color': 'var(--text-muted)', '--mazi-text-align': 'center', '--mazi-padding': '40px' })
      wrapper.createEl('div', {
        text: '还没有任何章节标注 POV 视角。在章节 frontmatter 里加 pov: 李云飞。'
      }).addClass('mazi-v-color', 'mazi-v-text-align', 'mazi-v-padding')
      return
    }

    const sorted = Array.from(povCount.entries()).sort((a, b) => b[1] - a[1])
    const total = this.metas.length
    const max = sorted[0]?.[1] || 1

    const povHeading = new Setting(wrapper).setName('各角色 POV 章节数').setHeading()
    povHeading.settingEl.setCssProps({ '--mazi-padding': '0', '--mazi-border': 'none', '--mazi-margin': '0 0 12px 0' })
    povHeading.settingEl.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-margin')

    const colors = ['#5B8FF9', '#5AD8A6', '#F6BD16', '#E8684A', '#945FB9', '#36CFC9', '#5D7092']
    sorted.forEach(([name, count], idx) => {
      const row = wrapper.createDiv()
      row.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '10px', '--mazi-margin-bottom': '8px' })
      row.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-bottom')
      row.createEl('span', { text: name }).setCssProps({ '--mazi-min-width': '80px', '--mazi-font-size': '13px' })
      row.createEl('span', { text: name }).addClass('mazi-v-min-width', 'mazi-v-font-size')
      const bar = row.createDiv()
      bar.setCssProps({ '--mazi-flex': '1', '--mazi-height': '18px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '3px', '--mazi-position': 'relative', '--mazi-overflow': 'hidden' })
      bar.addClass('mazi-v-flex', 'mazi-v-height', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-position', 'mazi-v-overflow')
      const fill = bar.createDiv()
      const pct = (count / total) * 100
      fill.style.cssText = `height:100%;width:${(count / max) * 100}%;background:${colors[idx % colors.length]};transition:width 200ms;`
      row.createEl('span', {
        text: `${count} 章 (${pct.toFixed(1)}%)`
      }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-min-width': '90px', '--mazi-text-align': 'right' })
      row.createEl('span', {
        text: `${count} 章 (${pct.toFixed(1)}%)`
      }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-min-width', 'mazi-v-text-align')
    })

    if (unassigned > 0) {
      wrapper.createEl('div', {
        text: `⚠️ ${unassigned} 章未标注 POV（${((unassigned / total) * 100).toFixed(1)}%）`
      }).setCssProps({ '--mazi-margin-top': '16px', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)' })
      wrapper.createEl('div', {
        text: `⚠️ ${unassigned} 章未标注 POV（${((unassigned / total) * 100).toFixed(1)}%）`
      }).addClass('mazi-v-margin-top', 'mazi-v-font-size', 'mazi-v-color')
    }
  }

  /** 场景 / 物品使用情况 */
  private renderProps(): void {
    const wrapper = this.bodyEl.createDiv()
    wrapper.setCssProps({ '--mazi-padding': '16px' })
    wrapper.addClass('mazi-v-padding')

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
      section.setCssProps({ '--mazi-margin-bottom': '24px' })
      section.addClass('mazi-v-margin-bottom')
      const groupHeading = new Setting(section).setName(`${icon} ${title}`).setHeading()
      groupHeading.settingEl.setCssProps({ '--mazi-padding': '0', '--mazi-border': 'none', '--mazi-margin': '0 0 10px 0' })
      groupHeading.settingEl.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-margin')

      if (sorted.length === 0) {
        section.createEl('div', { text: '暂无数据' }).setCssProps({ '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px' })
        section.createEl('div', { text: '暂无数据' }).addClass('mazi-v-color', 'mazi-v-font-size')
        return
      }

      const grid = section.createDiv()
      grid.setCssProps({ '--mazi-display': 'grid', '--mazi-grid-template-columns': 'repeat(auto-fill,minmax(200px,1fr))', '--mazi-gap': '8px' })
      grid.addClass('mazi-v-display', 'mazi-v-grid-template-columns', 'mazi-v-gap')

      for (const [name, chapters] of sorted) {
        const card = grid.createDiv()
        card.setCssProps({ '--mazi-padding': '8px 10px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-secondary)', '--mazi-cursor': 'pointer' })
        card.addClass('mazi-v-padding', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-cursor')
        card.title = chapters.map((m) => `#${m.order} ${m.chapter}`).join('\n')
        card.addEventListener('click', () => {
          this.app.workspace.openLinkText(chapters[0].file.path, '', false)
        })
        card.createEl('div', { text: name }).setCssProps({ '--mazi-font-size': '13px', '--mazi-font-weight': '500', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
        card.createEl('div', { text: name }).addClass('mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')
        card.createEl('div', {
          text: `${chapters.length} 章 · 最近 #${chapters[chapters.length - 1].order}`
        }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px' })
        card.createEl('div', {
          text: `${chapters.length} 章 · 最近 #${chapters[chapters.length - 1].order}`
        }).addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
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
