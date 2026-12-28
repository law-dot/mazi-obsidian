import { ItemView, WorkspaceLeaf, setIcon, Notice } from 'obsidian'
import { t } from '../i18n'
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
    return t('v.map.title')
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
    header.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'space-between', '--mazi-padding': '12px 16px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    header.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-padding', 'mazi-v-border-bottom')

    const title = header.createDiv()
    title.createDiv({
      cls: 'mazi-view-title mazi-v-font-size',
      text: t('v.map.title')
    }).setCssProps({ '--mazi-font-size': '16px' })
    title.createDiv({
      cls: 'mazi-view-subtitle mazi-v-font-size mazi-v-color mazi-v-margin-top',
      text: t('v.map.subtitle')
    }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px' })

    const actions = header.createDiv()
    actions.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px' })
    actions.addClass('mazi-v-display', 'mazi-v-gap')

    const newBtn = actions.createEl('button', { text: t('v.map.new') })
    newBtn.setCssProps({ '--mazi-padding': '6px 12px', '--mazi-border-radius': '6px', '--mazi-background': 'var(--interactive-accent)', '--mazi-color': 'var(--text-on-accent)', '--mazi-border': 'none', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px' })
    newBtn.addClass('mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-border', 'mazi-v-cursor', 'mazi-v-font-size')
    newBtn.addEventListener('click', () => {
      this.openCreateModal()
    })

    const refreshBtn = actions.createEl('button', { text: '↻' })
    refreshBtn.setCssProps({ '--mazi-padding': '6px 10px', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px' })
    refreshBtn.addClass('mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-border', 'mazi-v-cursor', 'mazi-v-font-size')
    refreshBtn.title = t('v.common.refreshPlain')
    refreshBtn.addEventListener('click', () => void this.render())

    // Excalidraw 检测横幅
    const store = this.plugin.mapStore
    if (!store.isExcalidrawAvailable()) {
      const warn = container.createDiv()
      warn.setCssProps({ '--mazi-margin': '12px', '--mazi-padding': '10px 12px', '--mazi-background': 'rgba(230,170,80,0.1)', '--mazi-border': '1px solid rgba(230,170,80,0.3)', '--mazi-border-radius': '6px', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-warning)' })
      warn.addClass('mazi-v-margin', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size', 'mazi-v-color')
      warn.textContent =
        t('v.map.noExcalidraw')
    }

    // 地图目录信息
    const rootInfo = container.createDiv()
    rootInfo.setCssProps({ '--mazi-padding': '8px 16px', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    rootInfo.addClass('mazi-v-padding', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-border-bottom')
    rootInfo.textContent =
      t('v.map.rootDir', { dir: this.plugin.data.settings.mapRoot || '小说/地图' })

    // 地图树
    const body = container.createDiv({ cls: 'mazi-map-body' })
    body.setCssProps({ '--mazi-flex': '1', '--mazi-overflow-y': 'auto', '--mazi-padding': '8px' })
    body.addClass('mazi-v-flex', 'mazi-v-overflow-y', 'mazi-v-padding')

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
        text: t('v.common.loadFailed', { msg: (err as Error).message })
      })
    }
  }

  private renderEmptyState(parent: HTMLElement): void {
    const empty = parent.createDiv()
    empty.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-align-items': 'center', '--mazi-justify-content': 'center', '--mazi-padding': '40px 20px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)' })
    empty.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-padding', 'mazi-v-text-align', 'mazi-v-color')

    empty.createDiv({ cls: 'mazi-v-font-size',
      text: '🗺'
    }).setCssProps({ '--mazi-font-size': '40px' })

    empty.createDiv({ cls: 'mazi-v-margin-top mazi-v-font-size mazi-v-color',
      text: t('v.map.empty')
    }).setCssProps({ '--mazi-margin-top': '12px', '--mazi-font-size': '15px', '--mazi-color': 'var(--text-normal)' })

    empty.createDiv({ cls: 'mazi-v-margin-top mazi-v-font-size',
      text: t('v.map.emptyTip')
    }).setCssProps({ '--mazi-margin-top': '4px', '--mazi-font-size': '12px' })

    // 示例层级提示
    const tips = empty.createDiv()
    tips.setCssProps({ '--mazi-margin-top': '20px', '--mazi-padding': '12px 16px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '8px', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-text-align': 'left', '--mazi-max-width': '280px' })
    tips.addClass('mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-text-align', 'mazi-v-max-width')
    tips.createDiv({ cls: 'mazi-v-margin-bottom mazi-v-font-weight mazi-v-color', text: t('v.map.hierarchyTip') }).setCssProps({ '--mazi-margin-bottom': '4px', '--mazi-font-weight': '600', '--mazi-color': 'var(--text-muted)' })
    tips.createDiv({
      text: t('v.map.hierarchyExample')
    })
    tips.createDiv({ cls: 'mazi-v-margin-top',
      text: t('v.map.pinTip')
    }).setCssProps({ '--mazi-margin-top': '4px' })
  }

  private renderMapNode(
    parent: HTMLElement,
    meta: MapMeta,
    depth: number
  ): void {
    const row = parent.createDiv({ cls: 'mazi-map-row' })
    row.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '8px 12px', '--mazi-border-radius': '6px', '--mazi-cursor': 'pointer', '--mazi-transition': 'background 0.12s' })
    row.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-cursor', 'mazi-v-transition')
    row.style.paddingLeft = `${12 + depth * 20}px`
    row.addEventListener('mouseenter', () => {
      row.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
      row.addClass('mazi-v-background')
    })
    row.addEventListener('mouseleave', () => {
      row.removeClass('mazi-v-background')
    })

    // 类型图标
    const iconEl = row.createDiv()
    iconEl.setCssProps({ '--mazi-font-size': '18px', '--mazi-flex-shrink': '0' })
    iconEl.addClass('mazi-v-font-size', 'mazi-v-flex-shrink')
    iconEl.textContent = MAP_TYPE_ICONS[meta.mapType]

    // 文字区
    const text = row.createDiv()
    text.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '0' })
    text.addClass('mazi-v-flex', 'mazi-v-min-width')
    const nameLine = text.createDiv({ text: meta.displayName })
    nameLine.setCssProps({ '--mazi-font-size': '14px', '--mazi-font-weight': '500', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
    nameLine.addClass('mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')

    const metaLine = text.createDiv()
    metaLine.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '1px', '--mazi-overflow': 'hidden', '--mazi-text-overflow': 'ellipsis', '--mazi-white-space': 'nowrap' })
    metaLine.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-overflow', 'mazi-v-text-overflow', 'mazi-v-white-space')
    metaLine.textContent = t('v.map.pinSummary', { type: MAP_TYPE_LABELS[meta.mapType], n: meta.pinCount })

    // 路径 tooltip
    text.title = meta.path

    // 操作按钮（hover 时高亮显示，常态半透明）
    const actions = row.createDiv()
    actions.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '4px', '--mazi-opacity': '0.4', '--mazi-transition': 'opacity 0.15s' })
    actions.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-opacity', 'mazi-v-transition')
    const showActions = () => ((actions.setCssProps({ '--mazi-opacity': '1' }), actions.addClass('mazi-v-opacity')))
    const hideActions = () => ((actions.setCssProps({ '--mazi-opacity': '0.4' }), actions.addClass('mazi-v-opacity')))
    row.addEventListener('mouseenter', showActions)
    row.addEventListener('mouseleave', hideActions)

    const makeBtn = (
      emoji: string,
      title: string,
      onClick: () => void
    ) => {
      const btn = actions.createEl('button')
      btn.setCssProps({ '--mazi-width': '28px', '--mazi-height': '28px', '--mazi-border': 'none', '--mazi-background': 'transparent', '--mazi-border-radius': '4px', '--mazi-cursor': 'pointer', '--mazi-color': 'var(--text-muted)', '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-justify-content': 'center', '--mazi-font-size': '15px', '--mazi-line-height': '1' })
      btn.addClass('mazi-v-width', 'mazi-v-height', 'mazi-v-border', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-cursor', 'mazi-v-color', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-justify-content', 'mazi-v-font-size', 'mazi-v-line-height')
      btn.textContent = emoji
      btn.title = title
      btn.addEventListener('mouseenter', () => {
        btn.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
        btn.addClass('mazi-v-background')
        btn.setCssProps({ '--mazi-color': 'var(--text-normal)' })
        btn.addClass('mazi-v-color')
      })
      btn.addEventListener('mouseleave', () => {
        btn.setCssProps({ '--mazi-background': 'transparent' })
        btn.addClass('mazi-v-background')
        btn.setCssProps({ '--mazi-color': 'var(--text-muted)' })
        btn.addClass('mazi-v-color')
      })
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        onClick()
      })
      return btn
    }

    makeBtn('🌐', t('v.map.open'), () => {
      void this.plugin.mapStore.openMap(meta.path)
    })

    makeBtn('📌', t('v.map.addPin'), () => {
      new MapPinModal(this.app, this.plugin, meta, () => void this.render()).open()
    })

    makeBtn('➕', t('v.map.newChild'), () => {
      this.openCreateModal(meta.path, 'country')
    })

    makeBtn('✏️', t('v.map.editMeta'), () => {
      new MapEditModal(this.app, this.plugin, meta, () => void this.render()).open()
    })

    makeBtn('🗑', t('v.map.delete'), () => {
      if (
        confirm(
          t('v.map.confirmDelete', { name: meta.displayName, path: meta.path, childPart: meta.children.length > 0 ? t('v.map.childWarning', { n: meta.children.length }) : '' })
        )
      ) {
        void this.plugin.mapStore.deleteMap(meta.path).then(() => {
          new Notice(t('ui.snap.deleted'))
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
          new Notice(t('v.map.created', { path }))
          if (result.openAfterCreate) {
            await this.plugin.mapStore.openMap(path)
          }
          await this.render()
        } catch (err) {
          new Notice(t('v.common.createFailed', { msg: (err as Error).message }))
        }
      }
    ).open()
  }
}
