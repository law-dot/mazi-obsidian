import { App, Modal, setIcon } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import { VIEW_TYPE_CARDS } from '../views/cardsView'
import { VIEW_TYPE_GRAPH } from '../views/graphView'
import { VIEW_TYPE_TIMELINE } from '../views/timelineView'
import { VIEW_TYPE_FORESHADOWING } from '../views/foreshadowingView'
import { VIEW_TYPE_SNOWFLAKE_TREE } from '../views/snowflakeTreeView'
import { VIEW_TYPE_CHAPTER_TREE } from '../views/chapterTreeView'
import { VIEW_TYPE_OUTLINE } from '../views/outlineView'
import { VIEW_TYPE_OUTLINE_NOTE } from '../views/outlineNoteView'
import { VIEW_TYPE_DICTIONARY } from '../views/dictionaryView'
import { VIEW_TYPE_ORG_CHART } from '../views/orgChartView'
import { VIEW_TYPE_EVENT } from '../views/eventView'
import { VIEW_TYPE_SCENE } from '../views/sceneView'
import { VIEW_TYPE_ITEM } from '../views/itemView'
import { VIEW_TYPE_CHARACTER_STATE } from '../views/characterStateView'
import { VIEW_TYPE_CHAPTER_META } from '../views/chapterMetaView'
import { VIEW_TYPE_INSPIRATION } from '../views/inspirationView'
import { VIEW_TYPE_CONSISTENCY } from '../views/consistencyView'
import { VIEW_TYPE_BEAT_SHEET } from '../views/beatSheetView'
import { VIEW_TYPE_RECYCLE_BIN } from '../views/recycleBinView'
import { VIEW_TYPE_MAP } from '../views/mapView'
import { VIEW_TYPE_HOME } from '../views/homeView'
import { SnippetManagerModal } from './snippetModal'
import { LinkScanModal } from './linkScanModal'

/** 左侧图标点开的快捷面板：从这里进入各个功能 */
export class MaziMenuModal extends Modal {
  constructor(app: App, private plugin: MaziPlugin) {
    super(app)
  }

  onOpen(): void {
    this.contentEl.addClass('mazi-menu-modal')
    this.titleEl.setText(t('h.brand'))

    const list = this.contentEl.createDiv({ cls: 'mazi-menu' })

    // ===== 常驻区：高频工作台，永远置顶，不参与流程排序 =====
    this.addSection(list, t('ui.menu.common'), t('ui.menu.commonDesc'))
    this.addItem(list, 'home', t('v.label.home'), t('ui.menu.homeDesc'), VIEW_TYPE_HOME)
    this.addItem(list, 'book-open', t('v.label.chapterTree'), t('ui.menu.treeDesc'), VIEW_TYPE_CHAPTER_TREE)
    this.addItem(list, 'lightbulb', t('s.sl.inspirationFile'), t('ui.menu.inspDesc'), VIEW_TYPE_INSPIRATION, 'right')

    // ===== ① 构思立意：动笔前，先把故事想清楚 =====
    this.addSection(list, t('ui.menu.s1'), t('ui.menu.s1Desc'))
    this.addItem(list, 'git-fork', t('ui.menu.snowflake'), t('ui.menu.snowflakeDesc'), VIEW_TYPE_SNOWFLAKE_TREE)
    this.addItem(list, 'git-branch', t('s.sl.beatSheetFile'), t('ui.menu.beatDesc'), VIEW_TYPE_BEAT_SHEET, 'right')

    // ===== ② 规划大纲：把构思落成结构 =====
    this.addSection(list, t('ui.menu.s2'), t('ui.menu.s2Desc'))
    this.addItem(list, 'list', t('v.label.outline'), t('ui.menu.outlineDesc'), VIEW_TYPE_OUTLINE)
    this.addItem(list, 'list-tree', t('v.label.outlineNote'), t('ui.menu.outlineNoteDesc'), VIEW_TYPE_OUTLINE_NOTE)
    this.addItem(list, 'calendar', t('v.label.timeline'), t('ui.menu.timelineDesc'), VIEW_TYPE_TIMELINE)

    // ===== ③ 搭建设定：把世界和人填满 =====
    this.addSection(list, t('ui.menu.s3'), t('ui.menu.s3Desc'))
    this.addItem(list, 'library', t('s.head.dictionary'), t('ui.menu.dictDesc'), VIEW_TYPE_DICTIONARY)
    this.addItem(list, 'users', t('v.label.cards'), t('ui.menu.cardsDesc'), VIEW_TYPE_CARDS)
    this.addItem(list, 'network', t('v.label.orgChart'), t('ui.menu.orgDesc'), VIEW_TYPE_ORG_CHART)
    this.addItem(list, 'git-fork', t('v.label.graph'), t('ui.menu.graphDesc'), VIEW_TYPE_GRAPH)
    this.addItem(list, 'map', t('ui.menu.scene'), t('ui.menu.sceneDesc'), VIEW_TYPE_SCENE)
    this.addItem(list, 'map-pin', t('ui.menu.map'), t('ui.menu.mapDesc'), VIEW_TYPE_MAP, 'right')
    this.addItem(list, 'gem', t('ui.menu.item'), t('ui.menu.itemDesc'), VIEW_TYPE_ITEM)
    this.addItem(list, 'sparkle', t('ui.menu.event'), t('ui.menu.eventDesc'), VIEW_TYPE_EVENT)

    // ===== ④ 写作正文：真正码字时用 =====
    this.addSection(list, t('ui.menu.s4'), t('ui.menu.s4Desc'))
    this.addItem(
      list,
      'message-square-text',
      t('ui.menu.snippet'),
      t('ui.menu.snippetDesc'),
      '',
      'tab',
      () => new SnippetManagerModal(this.app, this.plugin).open()
    )
    this.addItem(
      list,
      'link',
      t('ui.menu.linkScan'),
      t('ui.menu.linkScanDesc'),
      '',
      'tab',
      () => new LinkScanModal(this.app, this.plugin).open()
    )

    // ===== ⑤ 追踪校验：边写边查，别写崩 =====
    this.addSection(list, t('ui.menu.s5'), t('ui.menu.s5Desc'))
    this.addItem(list, 'message-circle', t('v.label.foreshadowing'), t('ui.menu.foreDesc'), VIEW_TYPE_FORESHADOWING, 'right')
    this.addItem(list, 'activity', t('v.label.characterState'), t('ui.menu.charStateDesc'), VIEW_TYPE_CHARACTER_STATE)
    this.addItem(list, 'table-2', t('v.label.chapterMeta'), t('ui.menu.metaDesc'), VIEW_TYPE_CHAPTER_META)
    this.addItem(list, 'shield-alert', t('v.label.consistency'), t('ui.menu.consistencyDesc'), VIEW_TYPE_CONSISTENCY, 'right')

    // ===== ⑥ 收尾输出：成稿之后 =====
    this.addSection(list, t('ui.menu.s6'), t('ui.menu.s6Desc'))
    this.addItem(
      list,
      'package',
      t('ui.menu.export'),
      t('ui.menu.exportDesc'),
      '',
      'tab',
      () => void this.plugin.exportWholeBook()
    )
    this.addItem(list, 'trash', t('s.pl.recycleBinRoot'), t('ui.menu.binDesc'), VIEW_TYPE_RECYCLE_BIN, 'right')

    const footer = this.contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const create = footer.createEl('button', { cls: 'mod-cta', text: t('ui.char.new') })
    create.addEventListener('click', () => {
      this.close()
      this.plugin.openCharacter(null)
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }

  /** 流程分组标题：让 23 个入口按写作动线分段，新手一眼看懂先干什么 */
  private addSection(parent: HTMLElement, title: string, desc: string): void {
    const section = parent.createDiv({ cls: 'mazi-menu-section' })
    section.createEl('span', { cls: 'mazi-menu-section-title', text: title })
    section.createEl('span', { cls: 'mazi-menu-section-desc', text: desc })
  }

  private addItem(
    parent: HTMLElement,
    icon: string,
    title: string,
    desc: string,
    viewType: string,
    location: 'tab' | 'right' = 'tab',
    onClick?: () => void
  ): void {
    const row = parent.createDiv({ cls: 'mazi-menu-item' })

    const iconEl = row.createDiv({ cls: 'mazi-menu-icon' })
    setIcon(iconEl, icon)

    const text = row.createDiv({ cls: 'mazi-menu-text' })
    text.createDiv({ cls: 'mazi-menu-title', text: title })
    text.createDiv({ cls: 'mazi-menu-desc', text: desc })

    row.addEventListener('click', () => {
      this.close()
      if (onClick) {
        onClick()
        return
      }
      void this.plugin.activateView(viewType, location)
    })
  }
}
