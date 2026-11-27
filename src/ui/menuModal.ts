import { App, Modal, setIcon } from 'obsidian'
import type MaziPlugin from '../main'
import { VIEW_TYPE_CARDS } from '../views/cardsView'
import { VIEW_TYPE_GRAPH } from '../views/graphView'
import { VIEW_TYPE_TIMELINE } from '../views/timelineView'
import { VIEW_TYPE_FORESHADOWING } from '../views/foreshadowingView'
import { VIEW_TYPE_SNOWFLAKE } from '../views/snowflakeView'
import { VIEW_TYPE_SNOWFLAKE_BOARD } from '../views/snowflakeBoardView'
import { VIEW_TYPE_SNOWFLAKE_TREE } from '../views/snowflakeTreeView'
import { VIEW_TYPE_CHAPTER_TREE } from '../views/chapterTreeView'
import { VIEW_TYPE_OUTLINE } from '../views/outlineView'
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
    this.titleEl.setText('码字助手')

    const list = this.contentEl.createDiv({ cls: 'mazi-menu' })

    // ===== 常驻区：高频工作台，永远置顶，不参与流程排序 =====
    this.addSection(list, '常用工作台', '打开就在这里，随时可用')
    this.addItem(list, 'home', '写作首页', '当前章节进度 + 码字统计（今日新增/目标/趋势）+ 人物伏笔，打开就能接着写', VIEW_TYPE_HOME)
    this.addItem(list, 'book-open', '章节树', '卷/章管理，新建/重命名/删除，拖拽排序', VIEW_TYPE_CHAPTER_TREE)
    this.addItem(list, 'lightbulb', '灵感速记', '卡片式记录，按时间分组，标签筛选，置顶/复制', VIEW_TYPE_INSPIRATION, 'right')

    // ===== ① 构思立意：动笔前，先把故事想清楚 =====
    this.addSection(list, '① 构思立意', '动笔前 · 先把故事想清楚')
    this.addItem(list, 'sparkles', '雪花画布', '大画布 + 父子嵌套 + 每张卡片对应一篇手稿', VIEW_TYPE_SNOWFLAKE)
    this.addItem(list, 'layout-dashboard', '雪花软木板', '卡片自由拖动 · 叠放置顶 · 网状关联（内容存于雪花.md 的块）', VIEW_TYPE_SNOWFLAKE_BOARD)
    this.addItem(list, 'git-fork', '雪花四向树', '上父下子左右同级 · 逐层折叠展开 · 自动布局，嵌套再多也清晰', VIEW_TYPE_SNOWFLAKE_TREE)
    this.addItem(list, 'git-branch', '故事节拍表', 'Blake Snyder 14 节拍 · 三幕结构可视化', VIEW_TYPE_BEAT_SHEET, 'right')

    // ===== ② 规划大纲：把构思落成结构 =====
    this.addSection(list, '② 规划大纲', '定结构 · 每一章写什么')
    this.addItem(list, 'list', '章节大纲', '章节正文看板，写概要/情节/伏笔，状态筛选', VIEW_TYPE_OUTLINE)
    this.addItem(list, 'calendar', '时间线', '多条故事线并行，节点可拖动排序', VIEW_TYPE_TIMELINE)

    // ===== ③ 搭建设定：把世界和人填满 =====
    this.addSection(list, '③ 搭建设定', '填世界 · 人、物、地点、关系')
    this.addItem(list, 'library', '设定/词条', '世界观词条库，按分类浏览、搜索、右键新建', VIEW_TYPE_DICTIONARY)
    this.addItem(list, 'users', '角色卡片', '卡片浏览，按性别、定位、标签筛选', VIEW_TYPE_CARDS)
    this.addItem(list, 'network', '组织架构', '树形组织图，折叠展开，节点关联角色', VIEW_TYPE_ORG_CHART)
    this.addItem(list, 'git-fork', '关系图谱', '白板式人物关系网，点头像看详情', VIEW_TYPE_GRAPH)
    this.addItem(list, 'map', '场景面板', '分类/时段/氛围/关联角色/地图坐标', VIEW_TYPE_SCENE)
    this.addItem(list, 'map-pin', '地图面板', '基于 Excalidraw · 手绘风格 · 多层级世界/国家/城市/场景地图', VIEW_TYPE_MAP, 'right')
    this.addItem(list, 'gem', '物品面板', '武器/防具/功法/丹药/法宝，持有者与能力一览', VIEW_TYPE_ITEM)
    this.addItem(list, 'sparkle', '事件面板', '时序/列表双模式，右键快速改状态，涉及人物/地点', VIEW_TYPE_EVENT)

    // ===== ④ 写作正文：真正码字时用 =====
    this.addSection(list, '④ 写作正文', '码字中 · 让正文写得更快更准')
    this.addItem(
      list,
      'message-square-text',
      '常用语补全',
      '选中正文右键加入 · 输入前两字自动弹出 · 角色/场景/物品名同步补全',
      '',
      'tab',
      () => new SnippetManagerModal(this.app, this.plugin).open()
    )
    this.addItem(
      list,
      'link',
      '正文转链接',
      '把已建立的角色/场景/物品名批量转成链接，改名自动同步',
      '',
      'tab',
      () => new LinkScanModal(this.app, this.plugin).open()
    )

    // ===== ⑤ 追踪校验：边写边查，别写崩 =====
    this.addSection(list, '⑤ 追踪校验', '边写边查 · 别把设定写崩')
    this.addItem(list, 'message-circle', '伏笔面板', '选中文本右键加入，集中管理回收状态', VIEW_TYPE_FORESHADOWING, 'right')
    this.addItem(list, 'activity', '角色状态', '按章节追踪修为/伤势/物品/关系/位置变化', VIEW_TYPE_CHARACTER_STATE)
    this.addItem(list, 'table-2', '章节元数据', '角色矩阵热力图 / POV 分布 / 场景物品使用 / 未出场提醒', VIEW_TYPE_CHAPTER_META)
    this.addItem(list, 'shield-alert', '一致性检查', '伏笔超期/角色未登记/时间线冲突/章节信息缺失', VIEW_TYPE_CONSISTENCY, 'right')

    // ===== ⑥ 收尾输出：成稿之后 =====
    this.addSection(list, '⑥ 收尾输出', '成稿后 · 交付与整理')
    this.addItem(
      list,
      'package',
      '导出全书为 txt',
      '把全部章节按卷拼成一个纯文本 txt，保存到导出目录',
      '',
      'tab',
      () => void this.plugin.exportWholeBook()
    )
    this.addItem(list, 'trash', '章节回收站', '右键菜单移入 · 永久保留 · 支持恢复/彻底删除', VIEW_TYPE_RECYCLE_BIN, 'right')

    const footer = this.contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    const create = footer.createEl('button', { cls: 'mod-cta', text: '新建角色' })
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
