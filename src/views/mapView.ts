import { ItemView, WorkspaceLeaf, setIcon, Notice } from 'obsidian'
import {
  MAP_TYPE_ICONS,
  MAP_TYPE_LABELS,
  type MapMeta
} from '../mapStore'
import { MapCreateModal, MapEditModal, MapPinModal } from '../ui/mapModal'
import type MaziPlugin from '../main'

export const VIEW_TYPE_MAP = 'mazi-map-view'

/** 地图面板 — 羽毛面板入口，显示地图层级树 */
export class MapView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: MaziPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return VIEW_TYPE_MAP
  }

  getDisplayText(): string {
    return '🗺 地图'
  }

  getIcon(): string {
    return 'map'
  }

  async onOpen(): Promise<void> {
    // 确保地图目录存在
    try {
      const root = this.plugin.data.settings.mapRoot || '小说/地图'
      if (!(await this.app.vault.adapter.exists(root))) {
        await this.app.vault.adapter.mkdir(root).catch(() => {})
      }
    } catch {
      /* ignore */
    }

    await this.render()
  }

  async render(): Promise<void> {
    const container = this.containerEl.children[1]
    container.empty()
    container.addClass('mazi-map-view')

    // 顶部工具栏
    const header = container.createDiv({ cls: 'mazi-map-header' })
    header.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--background-modifier-border);'

    const title = header.createDiv()
    title.createDiv({
      cls: 'mazi-view-title',
      text: '🗺 地图'
    }).style.fontSize = '16px'
    title.createDiv({
      cls: 'mazi-view-subtitle',
      text: '基于 Excalidraw · 手绘风格 · 多层级嵌套'
    }).style.cssText = 'font-size:11px;color:var(--text-muted);margin-top:2px;'

    const actions = header.createDiv()
    actions.style.cssText = 'display:flex;gap:8px;'

    const newBtn = actions.createEl('button', { text: '＋ 新建地图' })
    newBtn.style.cssText =
      'padding:6px 12px;border-radius:6px;background:var(--interactive-accent);color:var(--text-on-accent);border:none;cursor:pointer;font-size:13px;'
    newBtn.addEventListener('click', () => {
      this.openCreateModal()
    })

    const refreshBtn = actions.createEl('button', { text: '↻' })
    refreshBtn.style.cssText =
      'padding:6px 10px;border-radius:6px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);cursor:pointer;font-size:13px;'
    refreshBtn.title = '刷新'
    refreshBtn.addEventListener('click', () => void this.render())

    // Excalidraw 检测横幅
    const store = this.plugin.mapStore
    if (!store.isExcalidrawAvailable()) {
      const warn = container.createDiv()
      warn.style.cssText =
        'margin:12px;padding:10px 12px;background:rgba(230,170,80,0.1);border:1px solid rgba(230,170,80,0.3);border-radius:6px;font-size:12px;color:var(--text-warning);'
      warn.textContent =
        '⚠ 未检测到 Excalidraw 插件。请到社区插件搜索 "Excalidraw" 安装启用后，地图功能可完整使用。'
    }

    // 地图目录信息
    const rootInfo = container.createDiv()
    rootInfo.style.cssText =
      'padding:8px 16px;font-size:12px;color:var(--text-muted);border-bottom:1px solid var(--background-modifier-border);'
    rootInfo.textContent =
      `📁 地图目录：${this.plugin.data.settings.mapRoot || '小说/地图'}`

    // 地图树
    const body = container.createDiv({ cls: 'mazi-map-body' })
    body.style.cssText = 'flex:1;overflow-y:auto;padding:8px;'

    try {
      const tree = await store.getTree()
      if (tree.length === 0) {
        this.renderEmptyState(body)
      } else {
        for (const m of tree) {
          this.renderMapNode(body, m, 0)
        }
      }
    } catch (err) {
      body.createDiv({
        text: `加载失败：${(err as Error).message}`
      })
    }
  }

  private renderEmptyState(parent: HTMLElement): void {
    const empty = parent.createDiv()
    empty.style.cssText =
      'display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 20px;text-align:center;color:var(--text-muted);'

    empty.createDiv({
      text: '🗺'
    }).style.fontSize = '40px'

    empty.createDiv({
      text: '还没有地图'
    }).style.cssText = 'margin-top:12px;font-size:15px;color:var(--text-normal);'

    empty.createDiv({
      text: '点上方「＋ 新建地图」开始绘制'
    }).style.cssText = 'margin-top:4px;font-size:12px;'

    // 示例层级提示
    const tips = empty.createDiv()
    tips.style.cssText =
      'margin-top:20px;padding:12px 16px;background:var(--background-secondary);border-radius:8px;font-size:11px;color:var(--text-faint);text-align:left;max-width:280px;'
    tips.createDiv({ text: '💡 地图层级建议' }).style.cssText =
      'margin-bottom:4px;font-weight:600;color:var(--text-muted);'
    tips.createDiv({
      text: '🌍 世界地图 → 🏛 国家/区域 → 🏙 城市 → 📍 小场景'
    })
    tips.createDiv({
      text: '点击地图行后的 📌，选择场景即可自动添加带链接的钉点，无需手写场景名。'
    }).style.marginTop = '4px'
  }

  private renderMapNode(
    parent: HTMLElement,
    meta: MapMeta,
    depth: number
  ): void {
    const row = parent.createDiv({ cls: 'mazi-map-row' })
    row.style.cssText =
      'display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:6px;cursor:pointer;transition:background 0.12s;'
    row.style.paddingLeft = `${12 + depth * 20}px`
    row.addEventListener('mouseenter', () => {
      row.style.background = 'var(--background-modifier-hover)'
    })
    row.addEventListener('mouseleave', () => {
      row.style.background = ''
    })

    // 类型图标
    const iconEl = row.createDiv()
    iconEl.style.cssText = 'font-size:18px;flex-shrink:0;'
    iconEl.textContent = MAP_TYPE_ICONS[meta.mapType]

    // 文字区
    const text = row.createDiv()
    text.style.cssText = 'flex:1;min-width:0;'
    const nameLine = text.createDiv({ text: meta.displayName })
    nameLine.style.cssText = 'font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'

    const metaLine = text.createDiv()
    metaLine.style.cssText =
      'font-size:11px;color:var(--text-muted);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
    metaLine.textContent = `${MAP_TYPE_LABELS[meta.mapType]} · ${meta.pinCount} 个钉点`

    // 路径 tooltip
    text.title = meta.path

    // 操作按钮（hover 时高亮显示，常态半透明）
    const actions = row.createDiv()
    actions.style.cssText =
      'display:flex;gap:4px;opacity:0.4;transition:opacity 0.15s;'
    const showActions = () => (actions.style.opacity = '1')
    const hideActions = () => (actions.style.opacity = '0.4')
    row.addEventListener('mouseenter', showActions)
    row.addEventListener('mouseleave', hideActions)

    const makeBtn = (
      emoji: string,
      title: string,
      onClick: () => void
    ) => {
      const btn = actions.createEl('button')
      btn.style.cssText =
        'width:28px;height:28px;border:none;background:transparent;border-radius:4px;cursor:pointer;color:var(--text-muted);display:flex;align-items:center;justify-content:center;font-size:15px;line-height:1;'
      btn.textContent = emoji
      btn.title = title
      btn.addEventListener('mouseenter', () => {
        btn.style.background = 'var(--background-modifier-hover)'
        btn.style.color = 'var(--text-normal)'
      })
      btn.addEventListener('mouseleave', () => {
        btn.style.background = 'transparent'
        btn.style.color = 'var(--text-muted)'
      })
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        onClick()
      })
      return btn
    }

    makeBtn('🌐', '打开地图（Excalidraw）', () => {
      void this.plugin.mapStore.openMap(meta.path)
    })

    makeBtn('📌', '添加场景钉点', () => {
      new MapPinModal(this.app, this.plugin, meta, () => void this.render()).open()
    })

    makeBtn('➕', '在这下面新建子地图', () => {
      this.openCreateModal(meta.path, 'country')
    })

    makeBtn('✏️', '编辑元数据', () => {
      new MapEditModal(this.app, this.plugin, meta, () => void this.render()).open()
    })

    makeBtn('🗑', '删除地图', () => {
      if (
        confirm(
          `确定删除地图「${meta.displayName}」吗？\n文件路径：${meta.path}\n${meta.children.length > 0 ? `\n⚠ 它有 ${meta.children.length} 个子地图，删除后子地图会变成顶层地图。` : ''}`
        )
      ) {
        void this.plugin.mapStore.deleteMap(meta.path).then(() => {
          new Notice('已删除')
          void this.render()
        })
      }
    })

    // 主点击：打开地图
    row.addEventListener('click', () => {
      void this.plugin.mapStore.openMap(meta.path)
    })

    // 递归渲染子地图
    if (meta.children.length > 0) {
      for (const child of meta.children) {
        this.renderMapNode(parent, child, depth + 1)
      }
    }
  }

  private openCreateModal(
    parentPath?: string,
    defaultType?: import('../mapStore').MapType
  ): void {
    new MapCreateModal(
      this.app,
      this.plugin,
      parentPath,
      defaultType,
      async (result) => {
        if (!result) return
        try {
          const path = await this.plugin.mapStore.createMap({
            name: result.name,
            mapType: result.mapType,
            parent: result.parentPath || undefined
          })
          new Notice(`地图已创建：${path}`)
          if (result.openAfterCreate) {
            await this.plugin.mapStore.openMap(path)
          }
          await this.render()
        } catch (err) {
          new Notice(`创建失败：${(err as Error).message}`)
        }
      }
    ).open()
  }
}
