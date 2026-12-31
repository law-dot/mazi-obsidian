import { effectiveWordCountField } from './utils/wordCount'
import { getLanguage as getObsidianLanguage, Menu, Notice, Plugin, setTooltip, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from 'obsidian'
import { DEFAULT_SETTINGS, MaziSettingTab, type MaziSettings } from './settings'
import { getLanguage as getUiLanguage, resolveLanguagePreference, setLanguage, t } from './i18n'
import { AiChatStore } from './aiChatStore'
import { ensureMemoryFile, type AiChatSummary } from './aiMemoryStore'
import { isAiChatPath } from './utils/aiChatPath'
import { listFilesUnder } from './utils/vaultScope'
import {
  isAiDataPath, aiDataRoot, aiChatFolder, aiMemoryFilePath,
  AI_DATA_LEAF, AI_MEMORY_LEAF,
  LEGACY_AI_CHAT_FOLDER, LEGACY_AI_MEMORY_FILE, ensureFolder
} from './utils/aiPaths'
import { CharacterStore } from './store'
import { ForeshadowingStore } from './foreshadowingStore'
import { DictionaryStore } from './dictionaryStore'
import { CardsView, VIEW_TYPE_CARDS } from './views/cardsView'
import { GraphView, VIEW_TYPE_GRAPH } from './views/graphView'
import { TimelineView, VIEW_TYPE_TIMELINE } from './views/timelineView'
import {
  ForeshadowingView,
  VIEW_TYPE_FORESHADOWING
} from './views/foreshadowingView'
import { SnowflakeView, VIEW_TYPE_SNOWFLAKE } from './views/snowflakeView'
import { SnowflakeBoardView, VIEW_TYPE_SNOWFLAKE_BOARD } from './views/snowflakeBoardView'
import { SnowflakeTreeView, VIEW_TYPE_SNOWFLAKE_TREE } from './views/snowflakeTreeView'
import { SnowflakeStore } from './snowflakeStore'
import { SnowflakeBoardStore } from './snowflakeBoardStore'
import { OutlineNoteStore } from './outlineNoteStore'
import {
  hasSnowflakeToMigrate,
  migrateSnowflakeBoard
} from './utils/snowflakeMigration'
import { generateSnowflakeSkeleton as appendSnowflakeSkeleton } from './utils/snowflakeSkeleton'
import { ChapterTreeView, VIEW_TYPE_CHAPTER_TREE } from './views/chapterTreeView'
import { OutlineView, VIEW_TYPE_OUTLINE } from './views/outlineView'
import { OutlineNoteView, VIEW_TYPE_OUTLINE_NOTE } from './views/outlineNoteView'
import { DictionaryView, VIEW_TYPE_DICTIONARY } from './views/dictionaryView'
import { OrgChartView, VIEW_TYPE_ORG_CHART } from './views/orgChartView'
import { EventView, VIEW_TYPE_EVENT } from './views/eventView'
import { SceneView, VIEW_TYPE_SCENE } from './views/sceneView'
import { ItemView, VIEW_TYPE_ITEM } from './views/itemView'
import { EventStore } from './eventStore'
import { SceneStore, ItemStore } from './sceneItemStore'
import { CharacterStateStore } from './characterStateStore'
import {
  CharacterStateView,
  VIEW_TYPE_CHARACTER_STATE
} from './views/characterStateView'
import { ChapterMetaStore } from './chapterMetaStore'
import {
  ChapterMetaView,
  VIEW_TYPE_CHAPTER_META
} from './views/chapterMetaView'
import { ChapterMetaModal } from './ui/chapterMetaModal'
import {
  hasAnythingToMigrate,
  migrateToVolumeOutlines,
  notifyMigrationResult,
  relocateVolumeOutlines
} from './utils/outlineMigration'
import {
  configureVolumeOutlineRoot,
  configureVolumeOutlineVault,
  isVolumeOutlinePath,
  removeChapterFromVolume
} from './utils/volumeOutline'
import { WritingStatsStore } from './writingStatsStore'
import {
  writeChapterWordCount,
  countWords
} from './utils/wordCount'
import { InspirationStore } from './inspirationStore'
import { TodoStore } from './todoStore'
import {
  InspirationView,
  VIEW_TYPE_INSPIRATION
} from './views/inspirationView'
import { InspirationModal } from './ui/inspirationModal'
import { SnapshotStore } from './snapshotStore'
import { SnapshotModal } from './ui/snapshotModal'
import {
  ConsistencyView,
  VIEW_TYPE_CONSISTENCY
} from './views/consistencyView'
import {
  BeatSheetView,
  VIEW_TYPE_BEAT_SHEET
} from './views/beatSheetView'
import { RecycleBinStore } from './recycleBinStore'
import {
  RecycleBinView,
  VIEW_TYPE_RECYCLE_BIN
} from './views/recycleBinView'
import {
  Exporter,
  DEFAULT_EXPORT_OPTIONS,
  effectiveExportChapterPrefix,
  effectiveExportChapterSuffix
} from './exporter'
import { MapStore } from './mapStore'
import { MapView, VIEW_TYPE_MAP } from './views/mapView'
import { SnippetStore } from './snippetStore'
import { MaziCompletionSuggest } from './ui/completionSuggest'
import { SnippetManagerModal } from './ui/snippetModal'
import { LinkScanModal } from './ui/linkScanModal'
import type { Character } from './types'
import { CharacterModal } from './ui/characterModal'
import { MaziMenuModal } from './ui/menuModal'
import { HomeView, VIEW_TYPE_HOME } from './views/homeView'
import { NavHistory, type NavEntry } from './utils/navHistory'
import { ChapterStatsService } from './utils/chapterStats'
import { ExplorerWordCountBadge } from './explorerBadge'
import { ProjectService } from './projectService'
import { ProjectWizardModal } from './ui/projectWizardModal'
import { ResetProjectModal } from './ui/resetProjectModal'
import { normalizeVaultPath, systemFilePaths, systemReadmePath } from './project'
import { WritingContextBar } from './utils/writingContextBar'
import { setEmptyGuideCompactProvider } from './utils/emptyGuide'
import { chapterTitle, formatChapterName, parseName } from './utils/chapterNaming'
import { AiChatView, VIEW_TYPE_AI_CHAT } from './views/aiChatView'

/** 视图 type → 文案 key，用于导航面包屑与返回按钮（随界面语言切换） */
const VIEW_LABELS: Record<string, string> = {
  [VIEW_TYPE_HOME]: 'v.label.home',
  [VIEW_TYPE_CHAPTER_TREE]: 'v.label.chapterTree',
  [VIEW_TYPE_OUTLINE]: 'v.label.outline',
  [VIEW_TYPE_OUTLINE_NOTE]: 'v.label.outlineNote',
  [VIEW_TYPE_CARDS]: 'v.label.cards',
  [VIEW_TYPE_GRAPH]: 'v.label.graph',
  [VIEW_TYPE_TIMELINE]: 'v.label.timeline',
  [VIEW_TYPE_FORESHADOWING]: 'v.label.foreshadowing',
  [VIEW_TYPE_SNOWFLAKE]: 'v.label.snowflake',
  [VIEW_TYPE_SNOWFLAKE_BOARD]: 'v.label.snowflakeBoard',
  [VIEW_TYPE_SNOWFLAKE_TREE]: 'v.label.snowflakeTree',
  [VIEW_TYPE_DICTIONARY]: 'v.label.dictionary',
  [VIEW_TYPE_ORG_CHART]: 'v.label.orgChart',
  [VIEW_TYPE_EVENT]: 'v.label.event',
  [VIEW_TYPE_SCENE]: 'v.label.scene',
  [VIEW_TYPE_ITEM]: 'v.label.item',
  [VIEW_TYPE_CHARACTER_STATE]: 'v.label.characterState',
  [VIEW_TYPE_CHAPTER_META]: 'v.label.chapterMeta',
  [VIEW_TYPE_INSPIRATION]: 'v.label.inspiration',
  [VIEW_TYPE_CONSISTENCY]: 'v.label.consistency',
  [VIEW_TYPE_BEAT_SHEET]: 'v.label.beatSheet',
  [VIEW_TYPE_RECYCLE_BIN]: 'v.label.recycleBin',
  [VIEW_TYPE_MAP]: 'v.label.map',
  [VIEW_TYPE_AI_CHAT]: 'v.label.aiChat'
}
const viewLabel = (type: string): string => t(VIEW_LABELS[type] ?? type)

/** 命令 id → 文案 key：切语言时同步命令面板已注册命令的显示名 */
const COMMAND_NAME_KEYS: Record<string, string> = {
  'record-writing-snapshot': 'm.cmd.recordSnapshot',
  'clean-orphan-snapshots': 'm.cmd.cleanOrphanSnapshots',
  'open-inspiration': 'm.cmd.openInspiration',
  'quick-inspiration': 'm.cmd.quickInspiration',
  'view-chapter-snapshots': 'm.cmd.viewChapterSnapshots',
  'manual-chapter-snapshot': 'm.cmd.manualChapterSnapshot',
  'open-snippets': 'm.cmd.manageSnippets',
  'scan-links': 'm.cmd.scanLinks',
  'open-consistency': 'm.cmd.openConsistency',
  'open-beat-sheet': 'm.cmd.openBeatSheet',
  'open-recycle-bin': 'm.cmd.openRecycleBin',
  'open-ai-chat': 'm.cmd.openAiChat',
  'open-ai-memory': 'm.cmd.openAiMemory',
  'export-current-volume': 'm.cmd.exportVolume',
  'export-whole-book': 'm.cmd.exportBook',
  'open-map-view': 'm.cmd.openMap',
  'open-home': 'm.cmd.openHome',
  'nav-back': 'm.cmd.navBack',
  'nav-forward': 'm.cmd.navForward',
  'new-character': 'm.cmd.newCharacter',
  'open-character-cards': 'm.cmd.openCards',
  'open-relationship-graph': 'm.cmd.openGraph',
  'open-timeline': 'm.cmd.openTimeline',
  'open-foreshadowing': 'm.cmd.openForeshadowing',
  'open-snowflake-tree': 'm.cmd.openSnowflakeTree',
  'generate-snowflake-skeleton': 'm.cmd.generateSnowflakeSkeleton',
  'open-chapter-tree': 'm.cmd.openChapterTree',
  'open-outline': 'm.cmd.openOutline',
  'open-outline-note': 'm.cmd.openOutlineNote',
  'migrate-to-volume-outlines': 'm.cmd.migrateVolumeOutlines',
  'migrate-snowflake-board': 'm.cmd.migrateSnowflakeBoard',
  'repair-snowflake-block-ids': 'm.cmd.repairSnowflakeIds',
  'open-dictionary': 'm.cmd.openDictionary',
  'open-org-chart': 'm.cmd.openOrgChart',
  'open-event': 'm.cmd.openEvent',
  'open-scene': 'm.cmd.openScene',
  'open-item': 'm.cmd.openItem',
  'open-character-state': 'm.cmd.openCharacterState',
  'open-chapter-meta': 'm.cmd.openChapterMeta',
  'edit-current-chapter-meta': 'm.cmd.editChapterMeta',
  'open-system-readme': 'm.cmd.openSystemReadme',
  'refresh-system-readme': 'm.cmd.refreshSystemReadme',
  'init-project': 'm.cmd.initProject',
  'reset-project': 'm.cmd.resetProject'
}

/** 这些设置项都是 vault 内路径，读写时统一规范化，避免尾部斜杠导致匹配失效 */
const PATH_SETTING_KEYS = [
  'characterFolder', 'timelineFile', 'foreshadowingFile', 'snowflakeFile',
  'snowflakeCanvasFile', 'snowflakeFolder', 'chapterRoot', 'outlineRoot',
  'dictionaryRoot', 'eventRoot', 'sceneRoot', 'itemRoot', 'characterStateFile',
  'writingStatsFile', 'inspirationFile', 'todoFile', 'beatSheetFile',
  'recycleBinRoot', 'snapshotRoot', 'exportRoot', 'mapRoot', 'snippetFile',
  'projectRoot', 'systemRoot', 'aiMemoryPath'
] as const

export interface PluginData {
  settings: MaziSettings
  /** 关系图谱里每个角色节点的坐标，按角色名索引 */
  positions: Record<string, { x: number; y: number }>
  /** 无感引导的运行态：用户选择"不再提示"的条目 */
  guidance: {
    /** 已忽略的相似名称对，key 为排序后的 "a|b" */
    dismissedNamePairs: string[]
    /** 已忽略的术语揭示 id，如 "want-need" */
    dismissedTerms: string[]
  }
  /** 写作首页记住的「上次停在这一章」，用于上下文跟随 */
  lastChapterPath?: string
  /** 项目开始日期自动锚点：项目开始日期留空时，记下首次打开首页那天 */
  projectStartAuto?: string
  /** 旧插件目录里的历史快照是否已迁入库内（成功后只做一次，避免清理后重启又复活） */
  legacySnapshotMigrated?: boolean
  /** 旧大纲文件是否已并入章节正文（v0.0.52 架构升级，只做一次） */
  outlineMigratedV2?: boolean
  /** 设定是否已从正文搬到各卷「大纲.md」（v0.0.54 架构升级，只做一次） */
  outlineMigratedV3?: boolean
  /** 卷大纲是否已从正文目录搬到「大纲目录」（v0.0.55 位置修正，只做一次） */
  outlineRelocatedV4?: boolean
  /** 雪花数据是否已从 v1（每节点一个 md）搬到 v2（单 md 块结构），只做一次 */
  snowflakeBoardMigrated?: boolean
  /** 写作首页「待补全清单」里用户选择「不再提醒」的任务 id */
  dismissedCompletionTasks?: string[]
  /** 旧版 AI 历史对话（v1.1.3~1.1.5 存 data.json）。v1.2.0 起只作迁移读取源，成功后清空 */
  aiChatSessions?: import('./aiClient').AiChatSession[]
  /** AI 助手当前会话 id：v1.2.0 起指向「AI对话/」里的 .md（id 仍是时间戳字符串） */
  aiChatActiveId?: string
  /** AI 对话历史是否已从 data.json 迁到库内「AI对话/」md（v1.2.0，只做一次） */
  aiChatMigratedToMd?: boolean
  /** AI 取用资料的范围：当前文档 / 全库 / 互联网（v1.4.0，默认全库） */
  aiScope?: 'document' | 'vault' | 'web'
  /** 「当前文档」档用户手动指定的笔记路径（空＝自动跟随最近打开的笔记） */
  aiScopeDocPath?: string
  /** 是否手动指定过；true 时不再自动跟随。点「恢复自动跟随」会清掉 */
  aiScopeDocManual?: boolean
  /** v1.6.0：各会话的早期对话摘要（按会话 id），md 仍是对话唯一真源 */
  aiChatSummaries?: Record<string, AiChatSummary>
  /** v1.9.0：AI 产物是否已从库根迁入 AI数据/（对话+记忆，只做一次，成功才写） */
  aiDataMigratedV2?: boolean
  /** v1.23.0：AI 产物是否已从库根 AI数据/ 迁入 <systemRoot>/AI数据/（只做一次，成功才写） */
  aiDataMigratedV3?: boolean
}

export default class MaziPlugin extends Plugin {
  private ribbonEl: HTMLElement | null = null
  data: PluginData = {
    settings: { ...DEFAULT_SETTINGS },
    positions: {},
    guidance: { dismissedNamePairs: [], dismissedTerms: [] },
    lastChapterPath: '',
    projectStartAuto: '',
    legacySnapshotMigrated: false,
    outlineMigratedV2: false,
    outlineMigratedV3: false,
    outlineRelocatedV4: false,
    snowflakeBoardMigrated: false,
    dismissedCompletionTasks: [],
    aiChatSessions: [],
    aiChatActiveId: '',
    aiChatMigratedToMd: false,
    aiScope: 'vault',
    aiScopeDocPath: '',
    aiScopeDocManual: false,
    aiChatSummaries: {},
    aiDataMigratedV2: false,
    aiDataMigratedV3: false
  }
  store!: CharacterStore
  foreshadowingStore!: ForeshadowingStore
  dictionaryStore!: DictionaryStore
  eventStore!: EventStore
  sceneStore!: SceneStore
  itemStore!: ItemStore
  characterStateStore!: CharacterStateStore
  chapterMetaStore!: ChapterMetaStore
  writingStatsStore!: WritingStatsStore
  inspirationStore!: InspirationStore
  todoStore!: TodoStore
  snapshotStore!: SnapshotStore
  recycleBinStore!: RecycleBinStore
  /** 雪花 v2：单 md 块结构，块 ID 即卡片 ID（P1 数据层） */
  snowflakeBoardStore!: SnowflakeBoardStore
  /** P7：幕布式大纲笔记（大纲目录下的「大纲笔记/」子目录，每篇一个 md） */
  outlineNoteStore!: OutlineNoteStore
  /** v1.2.0：AI 对话历史，库根「AI对话/」一会话一 md（md 是唯一真源） */
  aiChatStore!: AiChatStore
  exporter!: Exporter
  mapStore!: MapStore
  snippetStore!: SnippetStore
  completionSuggest!: MaziCompletionSuggest
  /** 底部状态栏「本章上下文」常驻条 */
  writingContextBar!: WritingContextBar
  /** 文件树 / 章节树 / 首页共用的章节统计（一次遍历，带缓存） */
  chapterStats!: ChapterStatsService
  /** Obsidian 原生文件管理器里的字数标注 */
  explorerBadge!: ExplorerWordCountBadge
  /** 初始化 / 系统数据整理 / 清空重置 */
  projectService!: ProjectService
  /** 本次会话已提示过的系统数据文件，避免反复弹 Notice */
  private readonly warnedSystemFiles = new Set<string>()
  /** AI 对话历史迁移的 in-flight 去重：定时器与视图打开可能同时触发 */
  private aiChatMigration: Promise<void> | null = null
  /** v1.9.0：AI 数据目录迁移的 in-flight 去重 */
  private aiDataMigration: Promise<void> | null = null
  /**
   * v1.4.1：用户最近一次打开的库内正文笔记路径（运行期内存，不落 data.json）。
   * AI「当前文档」档靠它自动定位——打开 AI 面板时 getActiveFile() 往往已是面板本身，
   * 因此由 file-open / active-leaf-change 持续记录，而非进入面板那一刻抓一次。
   */
  lastOpenedNotePath = ''
  /**
   * 本次会话已就「首次打开无元数据章节」弹过补填窗的章节路径。
   * 用户取消后不再反复骚扰；保存成功后章节自带元数据，后续自然不会再命中。
   */
  private readonly metaPromptedChapters = new Set<string>()

  /** 视图导航历史：支撑「返回上一处」与面包屑 */
  readonly navHistory = new NavHistory()
  private suppressNavPush = false

  /** 卸载标记：所有延迟回调执行前先检查，避免卸载后继续写文件 / 打开面板 */
  private _unloaded = false
  /** 全新安装（首次加载时还没有 data.json）：只弹一次插件设置页 */
  private isFreshInstall = false
  /** 所有延迟任务句柄，onunload 统一清理 */
  private readonly timers = new Set<number>()
  private navHistoryUnsubscribe: (() => void) | null = null
  /** 字数字段定时器：按章节 path 独立防抖 */
  private readonly wordCountTimers = new Map<string, number>()
  /** 章节版本快照定时器：按章节 path 独立 30 秒防抖 */
  private readonly chapterSnapshotTimers = new Map<string, number>()
  /** 正文 H1 标题联动定时器：按章节 path 独立防抖 */
  private readonly titleSyncTimers = new Map<string, number>()
  /** 全库总字数快照：聚合值只需一个全局定时器 */
  private statsTimer: number | null = null
  private statsTask: (() => Promise<void>) | null = null
  /**
   * 下次快照是否来自章节结构变化（新建/删除/批量导入）。
   * 消费式标记：写快照时读出并清零，供「今日新增」标注「含导入」使用。
   */
  private pendingStructuralMark = false
  /**
   * 全书字数基线：path -> 实时正文字数。启动时 / 章节结构变化后全量重建一次，
   * 编辑时只对当前章做「新字数 - 旧字数」的增量更新，不再每次遍历读全书。
   */
  private readonly wordBaseline = new Map<string, number>()
  private wordBaselineTotal = 0
  private wordBaselineReady = false
  private wordBaselineBuilding: Promise<void> | null = null
  private completionTimer: number | null = null
  private editorTimer: number | null = null
  private settingTab: MaziSettingTab | null = null

  async onload(): Promise<void> {
    await this.loadPluginData()
    // 界面语言：默认跟随 Obsidian 应用语言；仅显式选过中文/英文的用户固定取值
    setLanguage(resolveLanguagePreference(this.data.settings.language, getObsidianLanguage()))
    // 卷大纲集中在「大纲目录」下：<outlineRoot>/<卷>/大纲.md。
    // 所有卷大纲读写都靠这个注入值定位，改动设置后需重启插件才生效。
    configureVolumeOutlineRoot(this.data.settings.outlineRoot || '小说/01-大纲')
    configureVolumeOutlineVault(this.app.vault)
    this.store = new CharacterStore(this.app, () => this.data.settings)
    this.foreshadowingStore = new ForeshadowingStore(
      this.app,
      () => this.data.settings.foreshadowingFile
    )
    this.dictionaryStore = new DictionaryStore(this.app, () => ({
      dictionaryRoot: this.data.settings.dictionaryRoot
    }))
    this.eventStore = new EventStore(this.app, () => ({
      eventRoot: this.data.settings.eventRoot
    }))
    this.sceneStore = new SceneStore(this.app, () => this.data.settings.sceneRoot)
    this.itemStore = new ItemStore(this.app, () => this.data.settings.itemRoot)
    this.characterStateStore = new CharacterStateStore(
      this.app,
      () => this.data.settings.characterStateFile
    )
    this.chapterMetaStore = new ChapterMetaStore(
      this.app,
      () => this.data.settings.chapterRoot
    )
    this.writingStatsStore = new WritingStatsStore(
      this.app,
      () => this.data.settings.writingStatsFile,
      () => this.data.settings.dailyGoal
    )
    this.inspirationStore = new InspirationStore(
      this.app,
      () => this.data.settings.inspirationFile
    )
    this.todoStore = new TodoStore(
      this.app,
      () => this.data.settings.todoFile
    )
    this.snapshotStore = new SnapshotStore(
      this.app,
      () => this.data.settings.snapshotRoot,
      `${this.app.vault.configDir}/plugins/${this.manifest.id}/snapshots`
    )
    this.recycleBinStore = new RecycleBinStore(
      this.app,
      () => this.data.settings.recycleBinRoot,
      () => this.data.settings.chapterRoot
    )
    this.snowflakeBoardStore = new SnowflakeBoardStore(
      this.app,
      () => this.data.settings.snowflakeFile
    )
    this.outlineNoteStore = new OutlineNoteStore(
      this.app,
      () => this.outlineNoteDirPath()
    )
    this.aiChatStore = new AiChatStore(
      this.app,
      () => normalizeVaultPath(this.data.settings.systemRoot || '')
    )
    // v1.6.0：项目记忆文件不存在时按模板创建；关闭记忆则不主动建文件
    if (this.data.settings.aiMemoryEnabled) void ensureMemoryFile(this)
    this.exporter = new Exporter(this.app, () => this.data.settings.projectName)
    this.mapStore = new MapStore(
      this.app,
      () => this.data.settings.mapRoot || '小说/地图',
      () => this.data.settings.sceneRoot || '小说/场景'
    )
    this.snippetStore = new SnippetStore(
      this.app,
      () => this.data.settings.snippetFile || '小说/补全短语.md'
    )
    this.completionSuggest = new MaziCompletionSuggest(this.app, this)
    this.registerEditorSuggest(this.completionSuggest)

    // 空状态引导卡按项目模式分级：正式写作→精简占位，体验模式→完整教学引导
    setEmptyGuideCompactProvider(() => this.data.settings.projectMode === 'formal')

    // v1.4.1：持续记录用户最近打开的库内笔记，供 AI「当前文档」档自动定位。
    // 只认「非内部路径的 md」；AI 面板打开时 activeFile 已变成面板本身，这里不会被污染。
    const trackOpenedNote = (file: { path?: string; extension?: string } | null): void => {
      if (this._unloaded || !file?.path) return
      if (file.extension && file.extension !== 'md') return
      if (this.isInternalPath(file.path)) return
      if (isAiChatPath(file.path)) return
      this.lastOpenedNotePath = file.path
    }
    this.registerEvent(
      this.app.workspace.on('file-open', (file) => trackOpenedNote(file))
    )
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => {
        trackOpenedNote(this.app.workspace.getActiveFile())
      })
    )

    // 底部状态栏「本章上下文」：写作时就近看到当前章节的角色/场景/物品
    this.writingContextBar = new WritingContextBar(this)
    // 切换文件 / 切换标签页时刷新上下文条
    this.registerEvent(
      this.app.workspace.on('file-open', () => this.writingContextBar.schedule())
    )
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () =>
        this.writingContextBar.schedule()
      )
    )
    // 章节元数据（frontmatter）改动后，metadataCache 更新会触发此事件
    this.registerEvent(
      this.app.metadataCache.on('changed', (file) => {
        const root = this.chapterRootPath()
        if (file.path.startsWith(`${root}/`)) this.writingContextBar.schedule()
      })
    )

    // 章节统计：优先读 frontmatter 字数字段，文件树标注与后续首页统计共用
    this.chapterStats = new ChapterStatsService(
      this.app,
      () => this.chapterRootPath(),
      () => effectiveWordCountField(this.data.settings.wordCountField),
      (path) => this.isInternalPath(path) || isVolumeOutlinePath(path, this.chapterRootPath())
    )
    this.projectService = new ProjectService(this)
    this.explorerBadge = new ExplorerWordCountBadge(
      this.app,
      this,
      this.chapterStats,
      () => this.data.settings.showExplorerWordCount !== false,
      () => this.chapterRootPath(),
      () => normalizeVaultPath(this.data.settings.systemRoot || ''),
      () => this.data.settings.hideSystemFolder === true,
      () => this.warnSystemFolderClick(),
      // v1.23.0：AI 产物收进 <systemRoot>/AI数据/；同时列库根 AI数据 兼容迁移前残留
      () => [
        normalizeVaultPath(aiDataRoot(this.data.settings.systemRoot || '')),
        AI_DATA_LEAF
      ]
    )

    // 补全索引：启动后构建一次，卡片或常用语变化时延迟重建
    this.app.workspace.onLayoutReady(() => {
      if (this._unloaded) return
      void this.refreshCompletionIndex()
      this.writingContextBar.schedule()
      // 导航历史变化时刷新标题栏；保存退订函数，onunload 时解绑
      this.navHistoryUnsubscribe = this.navHistory.onChange(() =>
        this.refreshHeaderNav()
      )
      // 写作首页作为默认落地页；activateView 会检测已存在则不重复打开
      if (this.data.settings.openHomeOnStartup !== false) {
        void this.activateView(VIEW_TYPE_HOME)
      }
      // 会话恢复等情况下，给已经打开着的面板补上返回按钮
      this.later(() => this.refreshHeaderNav(), 300)
      // 文件树此时已渲染，启动字数标注（内部还有 200ms 首次刷新延迟）
      this.explorerBadge.start()
      // 把旧插件目录里的历史快照迁入库内（只复制、不删除原件）
      this.later(() => void this.migrateLegacySnapshots(), 6000)
      // v0.0.55：先把 0.0.54 误放在正文目录的卷大纲搬到「大纲目录」，再做正文区块迁移
      this.later(() => void this.relocateOutlinesV4(), 7000)
      this.later(() => void this.migrateOutlinesV3(), 8000)
      // v0.0.58：雪花 v1（每节点一个 md）→ v2（单 md 块结构），只复制不删除
      this.later(() => void this.migrateSnowflakeBoardV2(), 9000)
      // v1.2.0：AI 对话历史从 data.json 迁到库根「AI对话/」一会话一 md
      this.later(() => void this.migrateAiChatToMd(), 10000)
      // v1.9.0：AI 产物统一迁入 AI数据/（对话+记忆），排在 md 迁移之后
      this.later(() => void this.migrateAiDataV2(), 11000)
      // 应用「在文件管理器隐藏系统数据目录」开关（文件树此时已渲染）
      this.applySystemFolderVisibility()
    })

    // 新装插件第一次使用：只打开本插件的设置页。
    // 用户看过设置后自行决定初始化 / 清空 / 改路径，插件不自动改动库内任何内容。
    if (this.isFreshInstall) {
      this.later(() => {
        if (this._unloaded) return
        this.openPluginSettings()
      }, 1800)
    }

    // 误打开系统数据文件时给一次提示（每个文件每次会话只提示一次）
    this.registerEvent(
      this.app.workspace.on('file-open', (file) => {
        if (this._unloaded || !file) return
        if (this.data.settings.warnOnSystemFileOpen === false) return
        if (!this.isSystemFilePath(file.path)) return
        if (this.warnedSystemFiles.has(file.path)) return
        this.warnedSystemFiles.add(file.path)
        new Notice(
          t('m.msg.systemFile'),
          8000
        )
      })
    )

    // 首次打开「无元数据」章节（多见于从大纲联动创建）时，弹窗引导补填元数据。
    // 大纲创建只写标题；章节树创建的章节四个字段齐全，不会命中。
    this.registerEvent(
      this.app.workspace.on('file-open', (file) => {
        void this.maybePromptChapterMeta(file)
      })
    )
    const isCompletionSource = (path: string): boolean => {
      const settings = this.data.settings
      // 插件自己生成的快照 / 回收站 / 导出文件不参与补全索引，
      // 否则「角色目录留空=全库扫描」时每 30 秒一次快照都会触发全量重建
      if (this.isInternalPath(path)) return false
      // 角色目录留空表示全库扫描，任何 md 变化都可能影响补全
      if (!(settings.characterFolder || '').trim()) return path.endsWith('.md')
      const roots = [
        settings.characterFolder,
        settings.sceneRoot,
        settings.itemRoot,
        settings.dictionaryRoot
      ]
        .map((item) => (item || '').trim())
        .filter(Boolean)
      if (roots.some((root) => path.startsWith(`${root}/`))) return true
      return path === (settings.snippetFile || '小说/补全短语.md')
    }
    const scheduleCompletionRefresh = (file?: TAbstractFile) => {
      if (this._unloaded) return
      if (file?.path && !isCompletionSource(file.path)) return
      this.clearTimer(this.completionTimer)
      this.completionTimer = this.later(() => {
        this.completionTimer = null
        void this.refreshCompletionIndex()
      }, 600)
    }
    this.registerEvent(this.app.vault.on('create', scheduleCompletionRefresh))
    this.registerEvent(this.app.vault.on('modify', scheduleCompletionRefresh))
    this.registerEvent(this.app.vault.on('delete', scheduleCompletionRefresh))
    this.registerEvent(this.app.vault.on('rename', scheduleCompletionRefresh))

    // 章节的新建 / 删除 / 重命名会让字数基线与章节统计的文件集合失效。
    // 除失效缓存外，还要延迟重记一次快照：否则批量/外部建章后首页「全书总字数」
    // 必须手动点「↻ 重算」才对齐（v0.0.72 评审发现的问题）。
    const invalidateOnStructure = (file: TAbstractFile, oldPath?: string) => {
      if (this._unloaded) return
      const isChapter =
        (!!file.path && this.isChapterPath(file.path)) ||
        (!!oldPath && this.isChapterPath(oldPath))
      if (!isChapter) return
      // 章节改名 / 移动时，把快照目录跟着改，否则旧目录会变成堆在快照根目录的孤儿
      if (
        oldPath &&
        file.path &&
        this.isChapterPath(oldPath) &&
        this.isChapterPath(file.path)
      ) {
        void this.snapshotStore.renameChapterDir(oldPath, file.path)
      }
      this.chapterStats?.invalidate()
      this.invalidateWordBaseline()
      // 打上结构变化标记：这次快照带来的字数变化属于「导入/建章」，不是手写
      this.pendingStructuralMark = true
      // 复用共享的 1800ms 防抖：批量建章只重写一次今日快照，再刷新首页
      this.scheduleStatsSnapshot(() => this.recordSnapshot())
    }
    this.registerEvent(this.app.vault.on('create', invalidateOnStructure))
    this.registerEvent(this.app.vault.on('delete', invalidateOnStructure))
    this.registerEvent(this.app.vault.on('rename', invalidateOnStructure))

    // 删除策略（0.0.56 起）：不再劫持 Obsidian 的底层删除 API。
    // 系统删除键 / 原生右键删除完全交还 Obsidian；想进插件回收站时用右键菜单
    // 「移到回收站（码字助手）」显式操作。回收站里的文件永久保留，由用户决定何时清理。
    this.registerFileMenu()

    this.registerView(VIEW_TYPE_HOME, (leaf) => new HomeView(leaf, this))
    this.registerView(VIEW_TYPE_CARDS, (leaf) => new CardsView(leaf, this))
    this.registerView(VIEW_TYPE_GRAPH, (leaf) => new GraphView(leaf, this))
    this.registerView(VIEW_TYPE_TIMELINE, (leaf) => new TimelineView(leaf, this))
    this.registerView(VIEW_TYPE_FORESHADOWING, (leaf) => new ForeshadowingView(leaf, this))
    this.registerView(VIEW_TYPE_SNOWFLAKE, (leaf) => new SnowflakeView(leaf, this))
    this.registerView(VIEW_TYPE_SNOWFLAKE_BOARD, (leaf) => new SnowflakeBoardView(leaf, this))
    this.registerView(VIEW_TYPE_SNOWFLAKE_TREE, (leaf) => new SnowflakeTreeView(leaf, this))
    this.registerView(VIEW_TYPE_CHAPTER_TREE, (leaf) => new ChapterTreeView(leaf, this))
    this.registerView(VIEW_TYPE_OUTLINE, (leaf) => new OutlineView(leaf, this))
    this.registerView(VIEW_TYPE_OUTLINE_NOTE, (leaf) => new OutlineNoteView(leaf, this))
    this.registerView(VIEW_TYPE_DICTIONARY, (leaf) => new DictionaryView(leaf, this))
    this.registerView(VIEW_TYPE_ORG_CHART, (leaf) => new OrgChartView(leaf, this))
    this.registerView(VIEW_TYPE_EVENT, (leaf) => new EventView(leaf, this))
    this.registerView(VIEW_TYPE_SCENE, (leaf) => new SceneView(leaf, this))
    this.registerView(VIEW_TYPE_ITEM, (leaf) => new ItemView(leaf, this))
    this.registerView(
      VIEW_TYPE_CHARACTER_STATE,
      (leaf) => new CharacterStateView(leaf, this)
    )
    this.registerView(
      VIEW_TYPE_CHAPTER_META,
      (leaf) => new ChapterMetaView(leaf, this)
    )
    this.registerView(
      VIEW_TYPE_INSPIRATION,
      (leaf) => new InspirationView(leaf, this)
    )
    this.registerView(
      VIEW_TYPE_CONSISTENCY,
      (leaf) => new ConsistencyView(leaf, this)
    )
    this.registerView(
      VIEW_TYPE_BEAT_SHEET,
      (leaf) => new BeatSheetView(leaf, this)
    )
    this.registerView(
      VIEW_TYPE_RECYCLE_BIN,
      (leaf) => new RecycleBinView(leaf, this)
    )
    this.registerView(VIEW_TYPE_MAP, (leaf) => new MapView(leaf, this))
    this.registerView(VIEW_TYPE_AI_CHAT, (leaf) => new AiChatView(leaf, this))

    // 右键菜单：选中正文文字 → 加入伏笔
    ForeshadowingView.registerEditorMenu(this, this.foreshadowingStore)

    // 监听 1：编辑器内容变化（用户输入立即触发，不等自动保存）
    // 与监听 2 共享同一个全库字数防抖任务，一次输入只做一次全库读取。
    this.registerEvent(
      this.app.workspace.on('editor-change', (editor, view) => {
        if (this._unloaded) return
        const file = view.file
        if (!file || !this.isChapterPath(file.path)) return
        this.clearTimer(this.editorTimer)
        this.editorTimer = this.later(() => {
          this.editorTimer = null
          const content = editor.getValue()
          this.scheduleStatsSnapshot(() =>
            this.recordSnapshotWithEditor(content, file)
          )
        }, 1500)
      })
    )

    // 监听 2：文件 modify（处理非编辑器来源的修改）
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (this._unloaded || !(f instanceof TFile)) return
        if (!this.isChapterPath(f.path)) return

        // 字数字段：按章节独立防抖，连续改多章不会再只更新最后一章
        this.clearTimer(this.wordCountTimers.get(f.path) ?? null)
        this.wordCountTimers.set(
          f.path,
          this.later(() => {
            this.wordCountTimers.delete(f.path)
            void (async () => {
              // 新架构：字数只写在正文本身，大纲即正文里的区块，无需回填到别的文件
              await writeChapterWordCount(
                this.app,
                f,
                effectiveWordCountField(this.data.settings.wordCountField)
              )
            })()
          }, 1500)
        )

        // 正文 H1 标题联动：用户在正文改了 # 标题，就同步改章节文件名。
        // 卷大纲里的章节标题是 wiki 链接，由 Obsidian 自动跟随改名；
        // 独立更长防抖；改名后文件名标题与 H1 一致，自然不再触发，不会循环。
        this.scheduleTitleSync(f)

        // 全库总字数快照：与 editor-change 共享防抖（后触发者覆盖前者）。
        // 外部修改只重读这一个文件做增量；编辑器来源由 recordSnapshotWithEditor 用实时内容算。
        this.scheduleStatsSnapshot(() => this.recordSnapshot(f))

        // 版本快照：每章独立 30 秒防抖
        this.clearTimer(this.chapterSnapshotTimers.get(f.path) ?? null)
        this.chapterSnapshotTimers.set(
          f.path,
          this.later(() => {
            this.chapterSnapshotTimers.delete(f.path)
            void this.snapshotStore.snapshot(f)
          }, 30_000)
        )
      })
    )

    // 手动命令：立即记录码字快照
    this.addCommand({
      id: 'record-writing-snapshot',
      name: t('m.cmd.recordSnapshot'),
      callback: () => {
        void (async () => {
          await this.recordSnapshot()
          new Notice(t('m.msg.snapshotRecorded'))
        })()
      }
    })

    // 清理孤儿快照目录：只列出并确认，绝不自动删用户的历史版本
    this.addCommand({
      id: 'clean-orphan-snapshots',
      name: t('m.cmd.cleanOrphanSnapshots'),
      callback: () => void this.cleanOrphanSnapshots()
    })

    // 灵感速记：打开面板
    this.addCommand({
      id: 'open-inspiration',
      name: t('m.cmd.openInspiration'),
      // 走统一的 activateView：已有同面板则激活复用，不重复开新标签
      callback: () => void this.activateView(VIEW_TYPE_INSPIRATION, 'right')
    })

    // 灵感速记：快速记录（弹窗，可绑全局快捷键）
    this.addCommand({
      id: 'quick-inspiration',
      name: t('m.cmd.quickInspiration'),
      callback: () => {
        new InspirationModal(this.app, null, ({ content, tags }) => {
          void this.inspirationStore!.add(content, tags).then(() => {
            new Notice(t('m.msg.inspirationRecorded'))
          })
        }).open()
      }
    })

    // 章节版本快照：查看当前章节历史
    this.addCommand({
      id: 'view-chapter-snapshots',
      name: t('m.cmd.viewChapterSnapshots'),
      callback: () => {
        const file = this.app.workspace.getActiveFile()
        if (!file) {
          new Notice(t('m.msg.noActiveFile'))
          return
        }
        const root = this.chapterRootPath()
        if (!file.path.startsWith(root + '/')) {
          new Notice(t('m.msg.notInChapterRoot'))
          return
        }
        new SnapshotModal(this.app, this, file).open()
      }
    })

    // 章节版本快照：手动给当前章节打一次快照
    this.addCommand({
      id: 'manual-chapter-snapshot',
      name: t('m.cmd.manualChapterSnapshot'),
      callback: () => {
        void (async () => {
          const file = this.app.workspace.getActiveFile()
          if (!file) return
          const root = this.chapterRootPath()
          if (!file.path.startsWith(root + '/')) {
            new Notice(t('m.msg.notInChapterRoot'))
            return
          }
          const ok = await this.snapshotStore!.snapshot(file)
          new Notice(ok ? t('m.msg.snapshotSaved') : t('m.msg.snapshotUnchanged'))
        })()
      }
    })

    // 编辑器右键菜单：查看历史版本
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor, view) => {
        const file = view.file
        if (!file) return
        const root = this.chapterRootPath()
        if (!file.path.startsWith(root + '/')) return

        const selected = editor.getSelection().trim()
        if (selected) {
          menu.addItem((item) => {
            item
              .setTitle(t('m.msg.addToSnippets'))
              .setIcon('sparkles')
              .onClick(() => {
                void (async () => {
                  const added = await this.snippetStore.add(selected)
                  new Notice(added ? t('m.msg.snippetAdded') : t('m.msg.snippetExists'))
                  this.refreshCompletionIndex()
                })()
              })
          })
        }

        menu.addItem((item) => {
          item
            .setTitle(t('m.msg.viewHistory'))
            .setIcon('history')
            .onClick(() => {
              new SnapshotModal(this.app, this, file).open()
            })
        })
        menu.addItem((item) => {
          item
            .setTitle(t('m.msg.saveSnapshot'))
            .setIcon('save')
            .onClick(() => {
              void this.snapshotStore!.snapshot(file).then((ok) => {
                new Notice(ok ? t('m.msg.snapshotSaved') : t('m.msg.snapshotUnchanged'))
              })
            })
        })
      })
    )

    // 常用语补全库：管理入口
    this.addCommand({
      id: 'open-snippets',
      name: t('m.cmd.manageSnippets'),
      callback: () => {
        new SnippetManagerModal(this.app, this).open()
      }
    })

    // 把正文中已登记的角色/场景/物品名转成链接
    this.addCommand({
      id: 'scan-links',
      name: t('m.cmd.scanLinks'),
      callback: () => {
        new LinkScanModal(this.app, this).open()
      }
    })

    // 一致性检查：打开面板
    this.addCommand({
      id: 'open-consistency',
      name: t('m.cmd.openConsistency'),
      callback: () => void this.activateView(VIEW_TYPE_CONSISTENCY, 'right')
    })

    // 故事节拍表：打开面板
    this.addCommand({
      id: 'open-beat-sheet',
      name: t('m.cmd.openBeatSheet'),
      callback: () => void this.activateView(VIEW_TYPE_BEAT_SHEET, 'right')
    })

    // 章节回收站：打开面板
    this.addCommand({
      id: 'open-recycle-bin',
      name: t('m.cmd.openRecycleBin'),
      callback: () => void this.activateView(VIEW_TYPE_RECYCLE_BIN, 'right')
    })

    // AI 助手（1.1.0 接入验证）：打开纯对话面板
    this.addCommand({
      id: 'open-ai-chat',
      name: t('m.cmd.openAiChat'),
      callback: () => void this.activateView(VIEW_TYPE_AI_CHAT, 'right')
    })

    // v1.6.0：打开（必要时创建）项目记忆文件
    this.addCommand({
      id: 'open-ai-memory',
      name: t('m.cmd.openAiMemory'),
      callback: () => {
        void (async () => {
          const file = await ensureMemoryFile(this)
          if (!file) {
            new Notice(t('m.msg.memoryFail'))
            return
          }
          await this.app.workspace.getLeaf(false).openFile(file)
        })()
      }
    })

    // 导出当前卷（基于当前激活的章节文件所在卷）
    this.addCommand({
      id: 'export-current-volume',
      name: t('m.cmd.exportVolume'),
      callback: () => {
        void (async () => {
          const active = this.app.workspace.getActiveFile()
          const chapterRoot = this.chapterRootPath()
          if (active && active.path.startsWith(chapterRoot + '/')) {
            const rel = active.path.slice(chapterRoot.length + 1)
            const parts = rel.split('/')
            if (parts.length >= 2) {
              const vol = parts[0]
              const output = `${this.data.settings.exportRoot || '小说/导出'}/${vol}.txt`
              try {
                const opts = this.buildExportOpts()
                const r = await this.exporter.exportVolume(
                  `${chapterRoot}/${vol}`,
                  output,
                  opts
                )
                this.notifyExportDone(
                  output,
                  t('m.export.ok', { vol, chapters: r.chapterCount, words: r.wordCount })
                )
              } catch (err) {
                new Notice(t('m.export.fail', { msg: (err as Error).message }))
              }
            }
          } else {
            new Notice(t('m.export.noActiveChapter'))
          }
        })()
      }
    })

    // 导出全书
    this.addCommand({
      id: 'export-whole-book',
      name: t('m.cmd.exportBook'),
      callback: () => void this.exportWholeBook()
    })

    // 打开地图面板
    this.addCommand({
      id: 'open-map-view',
      name: t('m.cmd.openMap'),
      callback: () => {
        void this.activateView(VIEW_TYPE_MAP, 'right')
      }
    })

    // 启动时补算所有章节字数（字数字段缺失或为 0 的）
    this.later(() => void this.refreshAllWordCounts(), 3000)

    // 左侧羽毛图标：直接打开写作首页（首页里有「全部功能」进入菜单）
    this.ribbonEl = this.addRibbonIcon('feather', t('m.ribbon.home'), () => {
      void this.activateView(VIEW_TYPE_HOME)
    })

    this.addCommand({
      id: 'open-home',
      name: t('m.cmd.openHome'),
      callback: () => void this.activateView(VIEW_TYPE_HOME)
    })

    this.addCommand({
      id: 'nav-back',
      name: t('m.cmd.navBack'),
      checkCallback: (checking) => {
        const can = this.navHistory.canBack()
        if (!checking && can) void this.goBack()
        return can
      }
    })
    this.addCommand({
      id: 'nav-forward',
      name: t('m.cmd.navForward'),
      checkCallback: (checking) => {
        const can = this.navHistory.canForward()
        if (!checking && can) void this.goForward()
        return can
      }
    })

    this.addCommand({
      id: 'new-character',
      name: t('m.cmd.newCharacter'),
      callback: () => this.openCharacter(null)
    })
    this.addCommand({
      id: 'open-character-cards',
      name: t('m.cmd.openCards'),
      callback: () => void this.activateView(VIEW_TYPE_CARDS)
    })
    this.addCommand({
      id: 'open-relationship-graph',
      name: t('m.cmd.openGraph'),
      callback: () => void this.activateView(VIEW_TYPE_GRAPH)
    })
    this.addCommand({
      id: 'open-timeline',
      name: t('m.cmd.openTimeline'),
      callback: () => void this.activateView(VIEW_TYPE_TIMELINE)
    })
    this.addCommand({
      id: 'open-foreshadowing',
      name: t('m.cmd.openForeshadowing'),
      callback: () => void this.activateView(VIEW_TYPE_FORESHADOWING, 'right')
    })
    this.addCommand({
      id: 'open-snowflake-tree',
      name: t('m.cmd.openSnowflakeTree'),
      callback: () => void this.activateView(VIEW_TYPE_SNOWFLAKE_TREE)
    })
    this.addCommand({
      id: 'generate-snowflake-skeleton',
      name: t('m.cmd.generateSnowflakeSkeleton'),
      callback: () => void this.generateSnowflakeSkeleton()
    })
    this.addCommand({
      id: 'open-chapter-tree',
      name: t('m.cmd.openChapterTree'),
      callback: () => void this.activateView(VIEW_TYPE_CHAPTER_TREE)
    })
    this.addCommand({
      id: 'open-outline',
      name: t('m.cmd.openOutline'),
      callback: () => void this.activateView(VIEW_TYPE_OUTLINE)
    })
    this.addCommand({
      id: 'open-outline-note',
      name: t('m.cmd.openOutlineNote'),
      callback: () => void this.activateView(VIEW_TYPE_OUTLINE_NOTE)
    })
    this.addCommand({
      id: 'migrate-to-volume-outlines',
      name: t('m.cmd.migrateVolumeOutlines'),
      callback: () => {
        void (async () => {
          const outlineRoot = this.data.settings.outlineRoot || '小说/01-大纲'
          const chapterRoot = this.chapterRootPath()
          configureVolumeOutlineRoot(outlineRoot)
          // 先把 0.0.54 误放在正文目录的卷大纲搬到「大纲目录」
          const moved = await relocateVolumeOutlines(this.app, chapterRoot, outlineRoot)
          if (moved.failed === 0) {
            this.data.outlineRelocatedV4 = true
            await this.savePluginData()
          }
          if (!(await hasAnythingToMigrate(this.app, chapterRoot, outlineRoot))) {
            new Notice(
              moved.moved > 0
                ? t('m.outline.relocatedNone', { n: moved.moved })
                : t('m.outline.nothingToMigrate')
            )
            return
          }
          const ok = confirm(
            t('m.outline.migrateConfirm')
          )
          if (!ok) return
          const result = await migrateToVolumeOutlines(this.app, chapterRoot, outlineRoot)
          notifyMigrationResult(result)
          if (result.failed === 0) {
            this.data.outlineMigratedV3 = true
            await this.savePluginData()
          }
        })()
      }
    })
    this.addCommand({
      id: 'migrate-snowflake-board',
      name: t('m.cmd.migrateSnowflakeBoard'),
      callback: () => {
        void (async () => {
          const ok = confirm(
            t('m.snow.migrateConfirm')
          )
          if (ok) await this.migrateSnowflakeBoardV2(true)
        })()
      }
    })
    this.addCommand({
      id: 'repair-snowflake-block-ids',
      name: t('m.cmd.repairSnowflakeIds'),
      callback: () => {
        void (async () => {
          const result = await this.snowflakeBoardStore.repairOrphans()
          new Notice(
            result.reattached + result.dropped === 0
              ? t('m.snow.noIdsToRepair')
              : t('m.snow.repairDone', { reattached: result.reattached, dropped: result.dropped })
          )
        })()
      }
    })
    this.addCommand({
      id: 'open-dictionary',
      name: t('m.cmd.openDictionary'),
      callback: () => void this.activateView(VIEW_TYPE_DICTIONARY)
    })
    this.addCommand({
      id: 'open-org-chart',
      name: t('m.cmd.openOrgChart'),
      callback: () => void this.activateView(VIEW_TYPE_ORG_CHART)
    })
    this.addCommand({
      id: 'open-event',
      name: t('m.cmd.openEvent'),
      callback: () => void this.activateView(VIEW_TYPE_EVENT)
    })
    this.addCommand({
      id: 'open-scene',
      name: t('m.cmd.openScene'),
      callback: () => void this.activateView(VIEW_TYPE_SCENE)
    })
    this.addCommand({
      id: 'open-item',
      name: t('m.cmd.openItem'),
      callback: () => void this.activateView(VIEW_TYPE_ITEM)
    })
    this.addCommand({
      id: 'open-character-state',
      name: t('m.cmd.openCharacterState'),
      callback: () => void this.activateView(VIEW_TYPE_CHARACTER_STATE)
    })
    this.addCommand({
      id: 'open-chapter-meta',
      name: t('m.cmd.openChapterMeta'),
      callback: () => void this.activateView(VIEW_TYPE_CHAPTER_META)
    })
    this.addCommand({
      id: 'edit-current-chapter-meta',
      name: t('m.cmd.editChapterMeta'),
      callback: () => {
        const file = this.app.workspace.getActiveFile()
        if (!file) {
          new Notice(t('m.msg.noActiveFile'))
          return
        }
        const root = this.chapterRootPath()
        if (!file.path.startsWith(root + '/')) {
          new Notice(t('m.msg.notInChapterDir', { root }))
          return
        }
        new ChapterMetaModal(this.app, this, file).open()
      }
    })

    this.addCommand({
      id: 'open-system-readme',
      name: t('m.cmd.openSystemReadme'),
      callback: () => void this.projectService.openSystemReadme()
    })

    this.addCommand({
      id: 'refresh-system-readme',
      name: t('m.cmd.refreshSystemReadme'),
      callback: () => {
        void this.projectService.writeSystemReadme(true).then((r) => {
          new Notice(
            r === 'skipped'
              ? t('m.msg.readmeNotGenerated')
              : t('m.msg.readmeUpdated'),
            5000
          )
        })
      }
    })

    this.addCommand({
      id: 'init-project',
      name: t('m.cmd.initProject'),
      callback: () => new ProjectWizardModal(this.app, this).open()
    })

    this.addCommand({
      id: 'reset-project',
      name: t('m.cmd.resetProject'),
      callback: () => new ResetProjectModal(this.app, this).open()
    })

    this.settingTab = new MaziSettingTab(this.app, this)
    this.addSettingTab(this.settingTab)
    // Obsidian 切换应用语言没有公开事件；低频检测 auto 模式下的语言变化并即时同步界面
    this.applyLanguagePreference()
    this.registerInterval(window.setInterval(() => this.applyLanguagePreference(), 2000))
  }

  /** 按当前 language 设置同步界面语言；返回是否发生了实际切换 */
  applyLanguagePreference(redrawOnChange = true): boolean {
    const target = resolveLanguagePreference(
      this.data.settings.language,
      getObsidianLanguage()
    )
    const changed = getUiLanguage() !== target
    if (changed) setLanguage(target)
    if (changed && redrawOnChange) {
      this.refreshViews()
      this.refreshHeaderNav()
      this.writingContextBar?.schedule()
      this.syncCommandNames()
      this.settingTab?.display()
    }
    return changed
  }

  /** Obsidian 不会自动重绘命令名与功能图标提示，切语言时手动同步 */
  private syncCommandNames(): void {
    const appCommands = (this.app as unknown as { commands?: unknown }).commands
    if (appCommands && typeof appCommands === 'object') {
      const registry = (appCommands as { commands?: unknown }).commands
      if (registry && typeof registry === 'object') {
        const map = registry as Record<string, unknown>
        for (const [id, key] of Object.entries(COMMAND_NAME_KEYS)) {
          const cmd = map[`${this.manifest.id}:${id}`]
          if (cmd && typeof cmd === 'object' && 'name' in cmd) {
            ;(cmd as { name: unknown }).name = t(key)
          }
        }
      }
    }
    if (this.ribbonEl) setTooltip(this.ribbonEl, t('m.ribbon.home'), { placement: 'right' })
  }

  /** 基线代数：重建期间若结构变化，丢弃这次结果重新来过 */
  private wordBaselineGeneration = 0

  /** 章节结构（新建/删除/重命名/切换根目录）变化后调用，下次快照全量重建一次 */
  private invalidateWordBaseline(): void {
    this.wordBaselineReady = false
    this.wordBaselineGeneration++
  }

  /**
   * 确保全书字数基线就绪：只在首次或结构变化后全量读一次磁盘。
   * 并发调用共享同一次重建；期间发生结构变化则丢弃旧结果重试。
   */
  private async ensureWordBaseline(): Promise<void> {
    while (!this.wordBaselineReady) {
      if (this._unloaded) return
      if (this.wordBaselineBuilding) {
        await this.wordBaselineBuilding
        continue
      }
      const generation = this.wordBaselineGeneration
      this.wordBaselineBuilding = (async () => {
        // 复用章节统计：它优先读 frontmatter「字数」字段（零文件 IO），缺失才读全文，
        // 且已排除内部目录。与文件树标注 / 首页统计同源，口径一致、避免两套实现。
        // 先失效一次，确保拿到的不是上次渲染留下的旧快照。
        this.chapterStats.invalidate()
        const snap = await this.chapterStats.get()
        if (generation !== this.wordBaselineGeneration || this._unloaded) return
        this.wordBaseline.clear()
        for (const [path, words] of snap.perFile) {
          if (this._unloaded) return
          this.wordBaseline.set(path, words)
        }
        this.wordBaselineTotal = snap.words
        this.wordBaselineReady = true
      })()
      try {
        await this.wordBaselineBuilding
      } finally {
        this.wordBaselineBuilding = null
      }
    }
  }

  /** 单章字数变化：用差值更新基线，返回最新全书总字数 */
  private applyWordDelta(path: string, newWords: number): number {
    const old = this.wordBaseline.get(path) ?? 0
    if (old !== newWords) {
      this.wordBaselineTotal += newWords - old
      this.wordBaseline.set(path, newWords)
    }
    return this.wordBaselineTotal
  }

  /**
   * 写码字统计快照。默认复用内存基线，不再每次遍历读全书：
   * - changedFile：外部修改来源，只读这一章并重算差值
   * - forceRebuild：用户点「重算」时强制全量重建，保证手动触发是真实扫描
   */
  async recordSnapshot(changedFile?: TFile, forceRebuild = false): Promise<void> {
    try {
      if (forceRebuild) this.invalidateWordBaseline()
      await this.ensureWordBaseline()
      if (this._unloaded) return
      let total = this.wordBaselineTotal
      if (changedFile && this.isChapterPath(changedFile.path)) {
        const n = countWords(await this.app.vault.read(changedFile))
        total = this.applyWordDelta(changedFile.path, n)
      }
      // 消费结构变化标记：本次快照是否由建章/删章/批量导入触发
      const structural = this.pendingStructuralMark
      this.pendingStructuralMark = false
      await this.writingStatsStore.recordSnapshot(total, structural)
      // 主动通知所有码字统计视图刷新（metadataCache 可能滞后，绕开它）
      this.refreshWritingStatsViews()
    } catch (err) {
      console.warn('[mazi] 记录码字快照失败', err)
    }
  }

  /** 刷新写作首页（码字统计已迁入其中） */
  refreshWritingStatsViews(): void {
    this.app.workspace.getLeavesOfType(VIEW_TYPE_HOME).forEach((leaf) => {
      ;(leaf.view as HomeView).debouncedRender()
    })
  }

  /**
   * 清理「找不到对应章节」的快照文件夹（章节删除 / 改名残留）。
   * 先扫描并弹确认，用户同意后才删除；只删快照根目录内的目录，不动任何章节正文。
   */
  async cleanOrphanSnapshots(): Promise<void> {
    const files = listFilesUnder(this.app, this.chapterRootPath(), {
      markdownOnly: true
    }).filter((f) => this.isChapterPath(f.path))
    const orphans = await this.snapshotStore.findOrphanDirs(files)
    if (orphans.length === 0) {
      new Notice(t('m.snap.noOrphans'))
      return
    }
    const preview = orphans
      .slice(0, 8)
      .map((p) => p.split('/').pop())
      .join('\n')
    const ok = confirm(
      t('m.snap.orphanConfirm', { n: orphans.length, preview, more: orphans.length > 8 ? '\n…' : '' })
    )
    if (!ok) return
    let removed = 0
    for (const dir of orphans) {
      await this.snapshotStore.removeSnapshotDir(dir)
      removed++
    }
    new Notice(t('m.snap.orphanCleaned', { n: removed }))
  }

  /** 编辑器实时快照：当前章用 editor.getValue()，其余章复用字数基线，只读当前章 */
  async recordSnapshotWithEditor(
    currentContent: string,
    currentFile: TFile
  ): Promise<void> {
    try {
      await this.ensureWordBaseline()
      if (this._unloaded) return
      const total = this.applyWordDelta(
        currentFile.path,
        countWords(currentContent)
      )
      await this.writingStatsStore.recordSnapshot(total)
      this.refreshWritingStatsViews()
    } catch (err) {
      console.warn('[mazi] 编辑器快照失败', err)
    }
  }

  /** 启动时调用：为所有章节补算字数字段（已有且大于 0 的跳过） */
  async refreshAllWordCounts(): Promise<void> {
    try {
      const root = this.chapterRootPath()
      const field = effectiveWordCountField(this.data.settings.wordCountField)
      const files = listFilesUnder(this.app, root, { markdownOnly: true })
        .filter((f) => !isVolumeOutlinePath(f.path, root))
      let updated = 0
      for (const f of files) {
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter
        const existing = Number(fm?.[field]) || 0
        if (existing > 0) continue
        await writeChapterWordCount(this.app, f, field)
        updated++
      }
      if (updated > 0) {
        await this.recordSnapshot()
      }
    } catch (err) {
      console.warn('[mazi] 补算字数失败', err)
    }
  }

  /** 设置项（章节根目录 / 字数字段名 / 显示开关）变化后即时刷新文件树标注 */
  refreshExplorerBadges(): void {
    if (this._unloaded) return
    this.chapterStats?.invalidate()
    this.invalidateWordBaseline() // 章节根目录可能变了，字数基线需重建
    this.explorerBadge?.refresh()
  }

  /** 导出全书为单个 txt。首页按钮 / 命令面板 / 全部功能菜单共用。 */
  async exportWholeBook(): Promise<void> {
    const chapterRoot = this.chapterRootPath()
    // 书名取自项目名，仍是默认值时先提醒确认，避免导出成品书名是《示例项目》
    const projectName = this.data.settings.projectName?.trim() || ''
    if (!projectName || projectName === '示例项目' || projectName === t('s.ph.projectName')) {
      const ok = confirm(
        t('m.export.defaultConfirm')
      )
      if (!ok) return
    }
    const output = `${this.data.settings.exportRoot || '小说/导出'}/全书.txt`
    try {
      const r = await this.exporter.exportWholeBook(
        chapterRoot,
        output,
        this.buildExportOpts()
      )
      this.notifyExportDone(
        output,
        r.chapterCount === 0
          ? t('m.export.noChapters', { root: chapterRoot })
          : t('m.export.bookOk', { volumes: r.volumeCount, chapters: r.chapterCount, words: r.wordCount }),
        r.chapterCount === 0
      )
    } catch (err) {
      new Notice(t('m.export.fail', { msg: (err as Error).message }), 8000)
    }
  }

  /**
   * 导出完成后的统一提示：显示磁盘绝对路径（库内路径用户无法直接定位），
   * 并尽量自动打开成品。warn=true 时只提示不打开（用于 0 章等异常情况）。
   */
  notifyExportDone(output: string, summary: string, warn = false): void {
    let abs = output
    try {
      const adapter = this.app.vault.adapter as { getFullPath?: (p: string) => string }
      if (typeof adapter.getFullPath === 'function') abs = adapter.getFullPath(output)
    } catch {
      // 拿不到绝对路径时退回库内路径
    }
    // Notice 支持换行；拉长显示时间，方便复制路径
    new Notice(`${summary}\n📁 ${abs}`, warn ? 12000 : 16000)
    if (warn) return
    void this.openExportFile(output)
  }

  /** 尽量在 Obsidian 中打开导出的 txt（新标签），失败不影响路径提示 */
  private async openExportFile(output: string): Promise<void> {
    try {
      await this.app.workspace.openLinkText(output, '', true)
    } catch {
      // 某些配置下 txt 无法作为笔记打开；完整路径已在 Notice 中给出
    }
  }

  /** 根据当前设置构建导出选项 */
  buildExportOpts() {
    return {
      ...DEFAULT_EXPORT_OPTIONS,
      indentSpaces: this.data.settings.exportIndentSpaces,
      titlePrefix: effectiveExportChapterPrefix(
        this.data.settings.exportChapterPrefix
      ),
      titleSuffix: effectiveExportChapterSuffix()
    }
  }

  onunload(): void {
    this._unloaded = true

    // 先停文件树标注：断开 observer、清定时器、移除所有注入属性
    this.explorerBadge?.stop()

    // 移除底部状态栏上下文条
    this.writingContextBar?.destroy()

    // 清理全部延迟任务：卸载后不再写快照、补算字数、重建索引或打开面板
    for (const id of this.timers) window.clearTimeout(id)
    this.timers.clear()
    this.wordCountTimers.clear()
    this.chapterSnapshotTimers.clear()
    this.titleSyncTimers.clear()
    this.completionTimer = null
    this.editorTimer = null
    this.statsTimer = null
    this.statsTask = null
    this.wordBaseline.clear()
    this.wordBaselineBuilding = null
    this.navHistoryUnsubscribe?.()
    this.navHistoryUnsubscribe = null

    // 统一 detach 本插件所有视图（含此前遗漏的地图面板）
    for (const type of Object.keys(VIEW_LABELS)) {
      this.app.workspace.detachLeavesOfType(type)
    }

  }

  /**
   * 打开「设置 → 第三方插件 → 本插件」标签页。
   * app.setting 属于客户端内部 API，类型定义里没有声明，这里用 duck typing；
   * 版本差异导致不可用时退回通用设置窗口，不抛错、不阻塞启动。
   */
  private openPluginSettings(): void {
    const app = this.app as unknown as {
      setting?: { open(): void; openTabById(id: string): unknown }
      commands?: { executeCommandById(id: string): boolean }
    }
    try {
      const pane = app.setting
      if (
        pane &&
        typeof pane.open === 'function' &&
        typeof pane.openTabById === 'function'
      ) {
        pane.open()
        pane.openTabById(this.manifest.id)
        return
      }
    } catch (err) {
      console.warn('[mazi] 打开插件设置页失败，回退到通用设置窗口', err)
    }
    try {
      app.commands?.executeCommandById('app:open-settings')
    } catch (err) {
      console.warn('[mazi] 无法打开设置窗口', err)
    }
  }

  async loadPluginData(): Promise<void> {
    const saved = (await this.loadData()) as Partial<PluginData> | null
    // 首次安装时 data.json 尚不存在；此时只引导到设置页，不自动建目录 / 不清内容
    this.isFreshInstall = saved === null
    const settings: MaziSettings = { ...DEFAULT_SETTINGS, ...(saved?.settings ?? {}) }
    // 语言默认「跟随 Obsidian」：旧 data.json 里自动写入的 zh/en 并非用户显式选择，
    // 只有 languageExplicit=true（在下拉里手动选过）才保留固定值。
    if (settings.languageExplicit !== true) settings.language = 'auto'
    this.data = {
      settings,
      positions: saved?.positions ?? {},
      guidance: {
        dismissedNamePairs: saved?.guidance?.dismissedNamePairs ?? [],
        dismissedTerms: saved?.guidance?.dismissedTerms ?? []
      },
      lastChapterPath: saved?.lastChapterPath ?? '',
      projectStartAuto: saved?.projectStartAuto ?? '',
      legacySnapshotMigrated: saved?.legacySnapshotMigrated === true,
      outlineMigratedV2: saved?.outlineMigratedV2 === true,
      outlineMigratedV3: saved?.outlineMigratedV3 === true,
      outlineRelocatedV4: saved?.outlineRelocatedV4 === true,
      snowflakeBoardMigrated: saved?.snowflakeBoardMigrated === true,
      dismissedCompletionTasks: saved?.dismissedCompletionTasks ?? [],
      aiChatSessions: saved?.aiChatSessions ?? [],
      aiChatActiveId: saved?.aiChatActiveId ?? '',
      aiChatMigratedToMd: saved?.aiChatMigratedToMd === true,
      aiScope: saved?.aiScope ?? 'vault',
      aiScopeDocPath: saved?.aiScopeDocPath ?? '',
      aiScopeDocManual: saved?.aiScopeDocManual === true,
      aiChatSummaries: saved?.aiChatSummaries ?? {},
      aiDataMigratedV2: saved?.aiDataMigratedV2 === true,
      aiDataMigratedV3: saved?.aiDataMigratedV3 === true
    }
    this.cleanSettings()
  }

  async savePluginData(): Promise<void> {
    this.cleanSettings()
    await this.saveData(this.data)
  }

  openCharacter(character: Character | null): void {
    new CharacterModal(this.app, this, character).open()
  }

  /** 打开「全部功能」菜单（写作首页里的入口调用） */
  openMenu(): void {
    new MaziMenuModal(this.app, this).open()
  }

  /**
   * 角色/伏笔/时间线改动后，让已打开的面板重新读取数据。
   *
   * v1.10.1：每个视图刷新独立容错。**视图渲染属于「事后刷新」，绝不是写入事务的一部分**——
   * 之前某个视图 render 抛错会一路冒泡到调用方（例如 AI 角色写入），把已经成功的写入
   * 误报成「写入失败」。这里逐个隔离，任一面板刷新失败只记日志，不影响其它面板与调用方。
   */
  refreshViews(): void {
    const safe = (label: string, job: () => void): void => {
      try {
        job()
      } catch (err) {
        console.warn(`[mazi] 刷新${label}失败（不影响已写入的数据）`, err)
      }
    }
    safe('补全索引', () => void this.refreshCompletionIndex())
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CARDS)) {
      safe('角色卡片', () => (leaf.view as CardsView).render())
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_GRAPH)) {
      safe('关系图', () => (leaf.view as GraphView).render())
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FORESHADOWING)) {
      safe('伏笔面板', () => void (leaf.view as ForeshadowingView).reload())
    }
    // 时间线视图会在 onOpen 时读取一次，但时间线数据文件没有 vault.on('change') 触发
    // 所以这里只在明确需要时通过 reload 按钮手动刷新
  }

  /** 重建输入补全索引 */
  refreshCompletionIndex(): Promise<void> {
    return this.completionSuggest
      ? this.completionSuggest.refresh()
      : Promise.resolve()
  }

  getPosition(name: string): { x: number; y: number } | undefined {
    return this.data.positions[name]
  }

  setPosition(name: string, position: { x: number; y: number }): void {
    this.data.positions[name] = position
  }

  async savePositions(): Promise<void> {
    await this.savePluginData()
  }

  async activateView(type: string, location: 'tab' | 'right' = 'tab'): Promise<void> {
    // v1.4.1：打开 AI 面板前补记一次当前笔记到 lastOpenedNotePath（内存追踪）。
    // 不再直接写 aiScopeDocPath —— 那个字段只保存用户「手动指定」的覆盖值，
    // 自动跟随由视图每次解析 lastOpenedNotePath / getActiveFile() 得到。
    if (type === VIEW_TYPE_AI_CHAT) {
      const active = this.app.workspace.getActiveFile()
      if (active && !this.isInternalPath(active.path) && active.extension === 'md') {
        this.lastOpenedNotePath = active.path
      }
    }
    // 记录来路。goBack/goForward 触发的激活由 suppressNavPush 抑制，避免栈错乱。
    if (!this.suppressNavPush) {
      this.navHistory.push({ type, label: viewLabel(type) })
    }

    const existing = this.app.workspace.getLeavesOfType(type)
    if (existing.length > 0) {
      // revealLeaf 复用已存在的 leaf：视图 DOM 与滚动位置都保留，实现「跨面板不丢位置」
      await this.app.workspace.revealLeaf(existing[0])
      this.refreshHeaderNav()
      return
    }
    let leaf: WorkspaceLeaf | null
    if (location === 'right') {
      leaf = this.app.workspace.getRightLeaf(false)
    } else {
      leaf = this.app.workspace.getLeaf('tab')
    }
    if (!leaf) {
      new Notice(t('m.msg.cannotCreateLeaf'))
      return
    }
    await leaf.setViewState({ type, active: true })
    await this.app.workspace.revealLeaf(leaf)
    this.refreshHeaderNav()
  }

  /** 返回上一处面板（对应「返回上一处面板」命令） */
  async goBack(): Promise<void> {
    const target = this.navHistory.back()
    if (!target) return
    await this.activateSuppressed(target.type)
  }

  /** 前进到下一处面板（对应「前进到下一处面板」命令） */
  async goForward(): Promise<void> {
    const target = this.navHistory.forward()
    if (!target) return
    await this.activateSuppressed(target.type)
  }

  /** 从某个具体视图返回它自己的上一处（标题栏返回按钮用） */
  async goBackFrom(type: string): Promise<void> {
    const target = this.navHistory.backFrom(type)
    if (!target) return
    await this.activateSuppressed(target.type)
  }

  /** 不写历史地激活视图（回退/前进专用） */
  private async activateSuppressed(type: string): Promise<void> {
    this.suppressNavPush = true
    try {
      await this.activateView(type)
    } finally {
      this.suppressNavPush = false
    }
    this.refreshHeaderNav()
  }

  /**
   * 给所有已打开的码字助手面板，在 Obsidian 原生标题栏注入「← 返回」按钮与面包屑。
   * 只改 .view-header —— 各视图 onOpen 只清空自己的内容区，不会覆盖这里。
   */
  refreshHeaderNav(): void {
    if (this._unloaded) return
    for (const type of Object.keys(VIEW_LABELS)) {
      for (const leaf of this.app.workspace.getLeavesOfType(type)) {
        const viewEl = (leaf.view as unknown as { containerEl: HTMLElement }).containerEl
        if (!viewEl) continue
        const header = viewEl.querySelector(':scope > .view-header') as HTMLElement | null
        if (!header) continue

        const path = this.navHistory.pathFor(type)
        const prev: NavEntry | null = path.length >= 2 ? path[path.length - 2] : null
        // 面包屑：用最新 VIEW_LABELS 取名字（末段与标签名一致），并折叠相邻重复项，
        // 否则来回切换面板会累积成「写作首页 › 章节树 › 写作首页 › 写作首页」。
        const seq: string[] = []
        for (const e of path) {
          const label = viewLabel(e.type)
          if (seq.length === 0 || seq[seq.length - 1] !== label) seq.push(label)
        }
        const shown = seq.length > 5 ? ['…', ...seq.slice(-4)] : seq
        const crumb = shown.join(' › ') || viewLabel(type)

        let nav = header.querySelector(':scope > .mazi-nav') as HTMLElement | null
        if (!nav) {
          nav = document.createElement('div')
          nav.className = 'mazi-nav'
          header.prepend(nav)
        }
        nav.empty()
        const back = nav.createEl('button', {
          cls: 'mazi-nav-back',
          text: '←'
        })
        nav.createEl('span', { cls: 'mazi-nav-crumb', text: crumb })
        if (prev) {
          back.disabled = false
          back.title = t('m.nav.backTooltip', { label: prev.label, crumb })
          back.addEventListener('click', (ev) => {
            ev.stopPropagation()
            void this.goBackFrom(type)
          })
        } else {
          back.disabled = true
          back.title = t('m.nav.earliest')
        }
      }
    }
  }

  /** 统一登记定时器：卸载后不再执行，且句柄可被 onunload 清理 */
  private later(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      this.timers.delete(id)
      if (!this._unloaded) fn()
    }, ms)
    this.timers.add(id)
    return id
  }

  private clearTimer(id: number | null): void {
    if (id === null) return
    window.clearTimeout(id)
    this.timers.delete(id)
  }

  /**
   * 正文 H1 标题联动（防抖）：读取正文第一个 # 标题，若与文件名标题不同，
   * 则按原序号重新生成章节名，并通过统一联动函数同步大纲名 + chapterPath。
   * 只在 GUIDANCE 允许的正文 md 上生效；改名后文件名标题 == H1，不会重复触发。
   */
  private scheduleTitleSync(file: TFile): void {
    this.clearTimer(this.titleSyncTimers.get(file.path) ?? null)
    this.titleSyncTimers.set(
      file.path,
      this.later(() => {
        this.titleSyncTimers.delete(file.path)
        void this.syncTitleFromContent(file)
      }, 2000)
    )
  }

  private async syncTitleFromContent(file: TFile): Promise<void> {
    if (this._unloaded || !file || !this.isChapterPath(file.path)) return
    try {
      const content = await this.app.vault.read(file)
      // 跳过 frontmatter，取正文第一个一级标题
      const body = content.replace(/^---[\s\S]*?^---\s*\n/, '')
      const m = body.match(/^#\s+([^\n]+)$/m)
      if (!m) return
      const h1 = m[1].trim()
      if (!h1) return
      const currentTitle = chapterTitle(file.basename)
      if (h1 === currentTitle) return // 一致，无需改动

      const parsed = parseName(file.basename)
      const order = parsed.order || 1
      const newName = formatChapterName(order, h1, getUiLanguage())
      if (newName === file.basename) return
      const newPath = `${file.parent?.path ?? ''}/${newName}.md`.replace(/^\/+/, '')
      if (this.app.vault.getAbstractFileByPath(newPath)) return // 重名则跳过，不打断写作
      await this.app.vault.rename(file, newPath)
      new Notice(t('m.msg.titleSynced', { name: newName }))
    } catch (err) {
      // 联动失败不打断写作，仅提示
      new Notice(t('m.msg.titleSyncFail', { msg: (err as Error).message }))
    }
  }

  /** 规范化后的章节根目录：设置里多打一个尾斜杠也不会让所有匹配失效 */
  chapterRootPath(): string {
    return (this.data.settings.chapterRoot || '小说/正文')
      .trim()
      .replace(/^\/+|\/+$/g, '')
  }

  /** P7：大纲笔记目录 = 大纲根目录下的「大纲笔记」/「Outline Notes」子目录（不新增顶层设置项） */
  outlineNoteDirPath(): string {
    const root = this.data.settings.outlineRoot || (getUiLanguage() === 'en' ? 'Novel/01-Outline' : '小说/大纲')
    const zh = normalizeVaultPath(`${root}/大纲笔记`)
    const en = normalizeVaultPath(`${root}/Outline Notes`)
    if (this.app.vault.getAbstractFileByPath(zh)) return zh
    if (this.app.vault.getAbstractFileByPath(en)) return en
    return getUiLanguage() === 'en' ? en : zh
  }

  /** 插件自己生成/管理的数据目录（快照、回收站、导出、系统数据） */
  private internalRoots(): string[] {
    const s = this.data.settings
    return [s.snapshotRoot, s.recycleBinRoot, s.exportRoot, s.systemRoot]
      .map((item) => (item || '').trim().replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
  }

  /** 是否属于插件系统数据文件（使用说明是给人看的文档，不算数据文件） */
  isSystemFilePath(path: string): boolean {
    const p = normalizeVaultPath(path)
    if (!p) return false
    // 打开「说明.md」不该弹「请勿手动编辑」警告
    if (p === systemReadmePath(this.data.settings, getUiLanguage())) return false
    const root = normalizeVaultPath(this.data.settings.systemRoot || '')
    if (root && (p === root || p.startsWith(`${root}/`))) return true
    return systemFilePaths(this.data.settings).includes(p)
  }

  /** 点击系统数据目录文件夹时的警示（每会话一次，受开关控制） */
  warnSystemFolderClick(): void {
    if (this._unloaded) return
    if (this.data.settings.warnOnSystemFileOpen === false) return
    const key = '__system_folder__'
    if (this.warnedSystemFiles.has(key)) return
    this.warnedSystemFiles.add(key)
    new Notice(
      t('m.msg.systemFolder'),
      8000
    )
  }

  /**
   * 首次打开无元数据章节时弹补填窗。
   * - 只处理正文目录下的真实章节；
   * - 已有任一元数据字段（章节树创建 / 已补填过）直接跳过；
   * - 会话内每章只提示一次，取消后不再骚扰（下次开 Obsidian 仍可再提示）；
   * - 受「无感引导」总开关控制，用户可在设置里关闭。
   */
  private async maybePromptChapterMeta(file: TFile | null): Promise<void> {
    if (this._unloaded || !file || !(file instanceof TFile)) return
    if (this.data.settings.guidanceHints === false) return
    if (!this.isChapterPath(file.path)) return
    if (this.metaPromptedChapters.has(file.path)) return

    // 等待 metadataCache 落定，避免刚创建的章节因缓存滞后被误判为「无元数据」
    await new Promise<void>((resolve) => window.setTimeout(resolve, 120))
    if (this._unloaded) return
    if (this.metaPromptedChapters.has(file.path)) return
    // 期间用户可能已切到别的文件，只对当前仍打开的目标弹窗
    if (this.app.workspace.getActiveFile()?.path !== file.path) return

    try {
      if (await this.chapterMetaStore.hasAnyMeta(file)) return
    } catch {
      return
    }
    if (this.metaPromptedChapters.has(file.path)) return
    this.metaPromptedChapters.add(file.path)

    new ChapterMetaModal(
      this.app,
      this,
      file,
      undefined,
      t('m.msg.metaHint')
    ).open()
  }

  /** 应用「在文件管理器隐藏系统数据目录」开关；DOM 标记由文件树模块负责 */
  applySystemFolderVisibility(): void {
    if (this._unloaded) return
    this.explorerBadge?.refresh()
  }

  /** 是否属于插件内部数据，而非用户正文 */
  isInternalPath(path: string): boolean {
    // v1.2.0：AI 对话历史是插件数据，绝不能被当成章节统计 / 快照 / 补全索引
    if (isAiChatPath(path)) return true
    // v1.7.0：AI 数据目录（分析报告等）同样是插件产物，排除出章节/统计/补全
    if (isAiDataPath(path)) return true
    return this.internalRoots().some(
      (root) => path === root || path.startsWith(root + '/')
    )
  }

  /**
   * 是否是需要统计/打快照的真实章节。
   * 关键：内部目录即使被用户配置到正文目录下也必须排除，否则插件会给自己的
   * 快照文件再打快照，30 秒一轮无限增殖；非 md 附件也不该被写 frontmatter。
   */
  isChapterPath(path: string): boolean {
    const root = this.chapterRootPath()
    return (
      path.startsWith(root + '/') &&
      path.toLowerCase().endsWith('.md') &&
      !this.isInternalPath(path) &&
      // 卷里的「大纲.md」是设定文件，不是章节：不统计字数、不打快照、不按 H1 改名
      !isVolumeOutlinePath(path, root)
    )
  }

  /**
   * 关系图 / 角色卡等视图的数据变化过滤：只认相关目录下的 md。
   * 过滤掉码字统计、时间线、伏笔、待办等系统数据的写入（尤其每次编辑停顿的字数写回），
   * 避免这些视图反复重建。includeChapters=true 时同时认章节目录（角色卡的章节反向索引需要）。
   */
  isDataChangeRelevant(path: string, includeChapters = false): boolean {
    const p = normalizeVaultPath(path)
    if (!p || !p.toLowerCase().endsWith('.md') || this.isInternalPath(p)) return false
    // 卷「大纲.md」是设定文件，改动不该触发角色卡 / 关系图等视图重建
    if (isVolumeOutlinePath(p, this.chapterRootPath())) return false
    const settings = this.data.settings
    const roots = [settings.characterFolder, ...(includeChapters ? [settings.chapterRoot] : [])]
      .map((item) => normalizeVaultPath(item || ''))
      .filter(Boolean)
    if (!roots.length) return true // 未配置时宽松放行，避免漏刷新
    return roots.some((root) => p === root || p.startsWith(`${root}/`))
  }

  /**
   * 全库总字数快照：editor-change 与 vault.modify 两条链路共享同一个防抖，
   * 一次输入只做一次全库读取；后触发的任务覆盖前一个，保证用上编辑器里的实时内容。
   */
  private scheduleStatsSnapshot(task: () => Promise<void>): void {
    if (this._unloaded) return
    this.statsTask = task
    this.clearTimer(this.statsTimer)
    this.statsTimer = this.later(() => {
      this.statsTimer = null
      const run = this.statsTask
      this.statsTask = null
      if (run) void run()
    }, 1800)
  }

  /**
   * 兼容旧调用点（回收站彻底删除、项目清理）。
   * 0.0.56 起不再劫持底层删除 API，无需绕过，这里直接执行即可。
   */
  async withDeleteBypass(fn: () => Promise<unknown>): Promise<unknown> {
    return await fn()
  }

  /**
   * 文件管理器右键菜单：正文章节加「移到回收站（码字助手）」入口。
   * 走官方 file-menu 事件，不劫持底层删除 API；系统删除键的删除行为完全交还 Obsidian。
   */
  private registerFileMenu(): void {
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu: Menu, file) => {
        if (!(file instanceof TFile)) return
        if (file.extension !== 'md') return
        const root = this.chapterRootPath()
        if (!file.path.startsWith(root + '/')) return
        // 卷大纲是设定文件，不是章节，不给它加入回收站入口
        if (isVolumeOutlinePath(file.path, root)) return

        menu.addItem((item) => {
          item
            .setTitle(t('m.menu.moveToBin'))
            .setIcon('trash')
            .setSection('danger')
            .onClick(() => void this.moveChapterToBin(file))
        })
      })
    )
  }

  /**
   * 统一的「章节移入回收站」入口，供右键菜单与各面板调用。
   * 先把本章设定从卷大纲移除（否则 moveToBin 的 rename 会把大纲 wiki 链接也带进回收站），
   * 再把章节文件移入回收站。回收站文件永久保留，由用户自行决定何时清理。
   */
  async moveChapterToBin(file: TFile): Promise<void> {
    const ok = confirm(
      t('m.confirm.moveToBin', { name: file.basename })
    )
    if (!ok) return
    try {
      try {
        await removeChapterFromVolume(this.app, file)
      } catch (outlineErr) {
        console.warn('[mazi] 移除卷大纲段落失败（不影响移入回收站）', outlineErr)
      }
      await this.recycleBinStore!.moveToBin(file)
      new Notice(t('m.msg.movedToBin'))
      this.refreshViews()
    } catch (err) {
      new Notice(t('m.msg.moveToBinFail', { msg: (err as Error).message }))
    }
  }

  /** 旧版快照放在插件配置目录里，卸载插件即丢失；启动时复制一份到库内 */
  /**
   * 雪花 v1→v2 迁移：把「每节点一个 md + canvas」复制到单 md 块结构。
   * 只复制不删除，旧手稿与旧块全保留；失败不写标记，下次启动重试。
   */
  private async migrateSnowflakeBoardV2(force = false): Promise<void> {
    if (this._unloaded) return
    if (!force && this.data.snowflakeBoardMigrated) return
    try {
      const structureFile = (this.data.settings.snowflakeFile || '').trim() || '小说/雪花.md'
      const canvasFile = (this.data.settings.snowflakeCanvasFile || '').trim() || '小说/雪花.canvas'
      if (!(await hasSnowflakeToMigrate(this.app, structureFile, this.snowflakeBoardStore))) {
        if (!force) this.data.snowflakeBoardMigrated = true
        await this.savePluginData()
        if (force) new Notice(t('m.snow.noLegacyData'))
        return
      }
      const oldStore = new SnowflakeStore(
        this.app,
        () => structureFile,
        () => canvasFile
      )
      const result = await migrateSnowflakeBoard(this.app, oldStore, this.snowflakeBoardStore)
      if (result.skipped) {
        if (force) new Notice(t('m.snow.noLegacyNodes'))
        return
      }
      this.data.snowflakeBoardMigrated = true
      await this.savePluginData()
      new Notice(
        t('m.snow.migrated', { cards: result.cards, fallback: result.fallbackTitle > 0 ? t('m.snow.migratedFallback', { n: result.fallbackTitle }) : '' }),
        8000
      )
    } catch (err) {
      console.error('[mazi] 雪花 v2 迁移失败', err)
      if (force) new Notice(t('m.snow.migrateFail', { msg: (err as Error).message }))
    }
  }

  /**
   * v1.2.0：AI 对话历史 data.json → 库根「AI对话/」一会话一 md。
   * 迁移成功后清空 data.json 里的旧 messages（只留会话指针），避免双真源；
   * 失败不写标记，下次启动重试。
   */
  async migrateAiChatToMd(): Promise<void> {
    if (this.aiChatMigration) return this.aiChatMigration
    this.aiChatMigration = this.doMigrateAiChatToMd()
    return this.aiChatMigration
  }

  private async doMigrateAiChatToMd(): Promise<void> {
    if (this._unloaded || this.data.aiChatMigratedToMd) return
    const legacy = this.data.aiChatSessions ?? []
    if (!legacy.length) {
      this.data.aiChatMigratedToMd = true
      await this.savePluginData()
      return
    }
    try {
      const created = await this.aiChatStore.migrateFromJson(legacy)
      // 清空旧副本：md 已是唯一真源（迁移按 id 幂等，失败不会写标记）
      this.data.aiChatSessions = []
      this.data.aiChatMigratedToMd = true
      await this.savePluginData()
      if (created > 0) {
        new Notice(
          t('m.ai.chatMigrated', { n: created }),
          8000
        )
      }
    } catch (err) {
      console.error('[mazi] AI 对话历史迁移失败', err)
    }
  }

  /**
   * v1.23.0：把 AI 产物从库根迁到 `<systemRoot>/AI数据/`，兼容三种历史布局：
   * - v1.8 及以前：库根 `AI对话/` + `AI记忆.md`
   * - v1.9~1.22：库根 `AI数据/`（内含 AI对话/、AI记忆.md、分析报告/）
   * - 已是新位置：无事可做，直接打 marker
   *
   * 安全策略：
   * - 单飞（aiDataMigration 字段防重入）+ 幂等（marker 成功后只跑一次）；
   * - 先复制全部文件到新路径并逐字节校验，全部成功后才把旧文件移进回收站（可恢复，不硬删）；
   * - 目标已存在且内容不同时保留内容更丰富的一方，避免启动期 ensureMemoryFile
   *   先建了空模板、随后迁移覆盖掉用户真实记忆；
   * - 任何一步失败都不写 marker，旧文件保持不动，下次启动重试；
   * - 用户自定义记忆路径（非旧默认值）一律不动，尊重用户。
   */
  async migrateAiDataV2(): Promise<void> {
    if (this.aiDataMigration) return this.aiDataMigration
    this.aiDataMigration = this.doMigrateAiDataV3()
    return this.aiDataMigration
  }

  private async doMigrateAiDataV3(): Promise<void> {
    if (this._unloaded || this.data.aiDataMigratedV3) return

    const newRoot = aiDataRoot(normalizeVaultPath(this.data.settings.systemRoot || ''))
    const legacyRoot = this.app.vault.getAbstractFileByPath(AI_DATA_LEAF)
    const legacyChat = this.app.vault.getAbstractFileByPath(LEGACY_AI_CHAT_FOLDER)
    const legacyMemory = this.app.vault.getAbstractFileByPath(LEGACY_AI_MEMORY_FILE)

    const jobs: { file: TFile; target: string }[] = []
    const samePath = (a: string, b: string) =>
      normalizeVaultPath(a) === normalizeVaultPath(b)

    // 递归清理空的旧目录（自底向上：子目录先清，父目录随之变空再清）。
    // 只动确实为空的文件夹，不碰残留的非 md 文件，也不碰新数据目录及其子目录。
    const trashEmptyFolders: (f: TAbstractFile | null) => Promise<void> = async (folder) => {
      if (!(folder instanceof TFolder)) return
      const p = normalizeVaultPath(folder.path)
      if (p === newRoot || p.startsWith(`${newRoot}/`)) return
      for (const child of [...folder.children]) {
        if (child instanceof TFolder) await trashEmptyFolders(child)
      }
      if (folder.children.length === 0) await this.app.fileManager.trashFile(folder)
    }

    // 来源 A：库根 AI数据/（v1.9~1.22）。仅当新旧根不同路径时才收，避免自我复制+自我删除
    if (legacyRoot instanceof TFolder && !samePath(legacyRoot.path, newRoot)) {
      for (const child of [...legacyRoot.children]) {
        if (child instanceof TFile) {
          jobs.push({ file: child, target: `${newRoot}/${child.name}` })
        } else if (child instanceof TFolder) {
          for (const f of [...child.children]) {
            if (f instanceof TFile && f.extension === 'md') {
              jobs.push({ file: f, target: `${newRoot}/${child.name}/${f.name}` })
            }
          }
        }
      }
    }
    // 来源 B：更早的库根 AI对话/（v1.8 及以前）
    if (legacyChat instanceof TFolder && !samePath(legacyChat.path, `${newRoot}/${LEGACY_AI_CHAT_FOLDER}`)) {
      for (const child of [...legacyChat.children]) {
        if (child instanceof TFile && child.extension === 'md') {
          jobs.push({ file: child, target: `${newRoot}/${LEGACY_AI_CHAT_FOLDER}/${child.name}` })
        }
      }
    }
    // 来源 C：更早的库根 AI记忆.md（v1.8 及以前）
    if (legacyMemory instanceof TFile && !samePath(legacyMemory.path, `${newRoot}/${AI_MEMORY_LEAF}`)) {
      jobs.push({ file: legacyMemory, target: `${newRoot}/${AI_MEMORY_LEAF}` })
    }

    // 无可迁移内容：仍递归清掉可能残留的空壳目录，再打标记（V2 也标记，V3 已涵盖其布局）
    if (jobs.length === 0) {
      for (const root of [legacyRoot, legacyChat]) await trashEmptyFolders(root)
      this.data.aiDataMigratedV3 = true
      this.data.aiDataMigratedV2 = true
      await this.savePluginData()
      return
    }

    const moved: TFile[] = []
    try {
      for (const { file, target } of jobs) {
        const content = await this.app.vault.read(file)
        const existing = this.app.vault.getAbstractFileByPath(target)
        if (existing instanceof TFile) {
          const back = await this.app.vault.read(existing)
          if (back !== content) {
            // 保留内容更丰富的一方；源更丰富则覆写目标后再校验
            if (content.length > back.length) {
              await this.app.vault.modify(existing, content)
              const verify = await this.app.vault.read(existing)
              if (verify !== content) throw new Error(t('m.ai.verifyOverwriteFail', { target }))
            }
          }
        } else {
          const parent = target.slice(0, target.lastIndexOf('/'))
          await ensureFolder(this.app, parent)
          const created = await this.app.vault.create(target, content)
          const back = await this.app.vault.read(created)
          if (back !== content) throw new Error(t('m.ai.verifyCopyFail', { target }))
        }
        moved.push(file)
      }

      // 全部复制+校验成功，才把旧文件移进回收站（可恢复）
      for (const file of moved) {
        await this.app.fileManager.trashFile(file)
      }
      // 旧目录递归清理空壳（含嵌套子目录），不碰残留的非 md 文件
      for (const root of [legacyRoot, legacyChat]) await trashEmptyFolders(root)

      // 同步配置：旧默认记忆路径改为动态默认（空串 = 跟随 systemRoot）
      const memRaw = (this.data.settings.aiMemoryPath || '').trim()
      if (!memRaw || memRaw === LEGACY_AI_MEMORY_FILE || memRaw === `${AI_DATA_LEAF}/${AI_MEMORY_LEAF}`) {
        this.data.settings.aiMemoryPath = ''
      }
      this.data.aiDataMigratedV3 = true
      this.data.aiDataMigratedV2 = true
      await this.savePluginData()

      if (moved.length > 0) {
        new Notice(t('m.ai.dataMigrated', { n: moved.length, root: normalizeVaultPath(newRoot) }), 8000)
      }
    } catch (err) {
      // 失败不写 marker：旧文件仍在，下次启动重试；新文件保留（幂等跳过，不会重复）
      console.error('[mazi] AI 数据目录迁移失败', err)
      new Notice(t('m.ai.dataMigrateFail', { msg: (err as Error).message }), 8000)
    }
  }

  /**
   * 雪花十步法骨架（P6b）：只追加空卡模板，不覆盖已有内容。
   * 命令与两个 v2 视图的「十步骨架」按钮共用此方法。
   */
  async generateSnowflakeSkeleton(): Promise<void> {
    if (this._unloaded) return
    try {
      const board = await this.snowflakeBoardStore.load()
      if (board.cards.length > 0) {
        const ok = confirm(
          t('m.snow.skeletonConfirm', { n: board.cards.length })
        )
        if (!ok) return
      }
      const result = await appendSnowflakeSkeleton(this.snowflakeBoardStore)
      new Notice(
        t('m.snow.skeletonDone', { n: result.added }),
        6000
      )
      await this.activateView(VIEW_TYPE_SNOWFLAKE_TREE)
    } catch (err) {
      console.error('[mazi] 雪花骨架生成失败', err)
      new Notice(t('m.snow.skeletonFail', { msg: (err as Error).message }))
    }
  }

  private async migrateLegacySnapshots(): Promise<void> {
    if (this._unloaded || this.data.legacySnapshotMigrated) return
    try {
      const copied = await this.snapshotStore.migrateLegacy()
      // 只迁移一次：否则用户手动清掉库内副本后，重启又会被旧目录「复活」
      this.data.legacySnapshotMigrated = true
      await this.savePluginData()
      if (copied > 0) {
        new Notice(
          t('m.snap.legacyMigrated', { n: copied, dir: this.data.settings.snapshotRoot || '小说/快照' }),
          8000
        )
      }
    } catch (err) {
      // 失败时不写标记，下次启动自动重试
      console.error('[mazi] 历史快照迁移失败', err)
    }
  }

  /**
   * v0.0.55 位置修正：0.0.54 曾把卷大纲放在正文目录下（<正文>/<卷>/大纲.md），
   * 现在统一搬到大纲目录（<大纲>/<卷>/大纲.md）。只搬插件生成的卷大纲文件，
   * 用 vault.rename 让 wiki 链接自动跟随；成功无失败才写标记，失败下次重试。
   */
  private async relocateOutlinesV4(): Promise<void> {
    if (this._unloaded || this.data.outlineRelocatedV4) return
    const chapterRoot = this.chapterRootPath()
    const outlineRoot = this.data.settings.outlineRoot || '小说/01-大纲'
    try {
      const r = await relocateVolumeOutlines(this.app, chapterRoot, outlineRoot)
      if (r.failed === 0) {
        this.data.outlineRelocatedV4 = true
        await this.savePluginData()
      }
      if (r.moved > 0 || r.failed > 0) {
        const bits = [t('m.outline.relocated', { n: r.moved })]
        if (r.skipped) bits.push(t('m.outline.relocatedSkipped', { n: r.skipped }))
        if (r.failed) bits.push(t('m.outline.relocatedFailed', { n: r.failed }))
        new Notice(bits.join('；'), 10000)
      }
    } catch (err) {
      console.error('[mazi] 卷大纲位置修正失败', err)
    }
  }

  /**
   * v0.0.54 架构升级：每章正文里的「章节设定」区块 → 该卷的「大纲.md」。
   * 正文从此只有正文 + 一条卷级路标链接，导出成书不会再带上设定。
   * 只做一次（data.json 标记）；失败不写标记，下次启动重试。
   */
  private async migrateOutlinesV3(): Promise<void> {
    if (this._unloaded || this.data.outlineMigratedV3) return
    const outlineRoot = this.data.settings.outlineRoot || '小说/01-大纲'
    const chapterRoot = this.chapterRootPath()
    configureVolumeOutlineRoot(outlineRoot)
    if (!(await hasAnythingToMigrate(this.app, chapterRoot, outlineRoot))) {
      // 没有需要迁移的内容也打标记，避免每次启动都扫描
      this.data.outlineMigratedV3 = true
      await this.savePluginData()
      return
    }
    try {
      const result = await migrateToVolumeOutlines(this.app, chapterRoot, outlineRoot)
      if (result.failed === 0) {
        this.data.outlineMigratedV3 = true
        await this.savePluginData()
      }
      if (result.migrated > 0 || result.failed > 0 || result.skippedHasContent > 0) {
        const bits = [t('m.outline.migrated', { n: result.migrated })]
        if (result.legacyMigrated) bits.push(t('m.outline.mergedLegacy', { n: result.legacyMigrated }))
        if (result.skippedHasContent) bits.push(t('m.outline.skippedHasContent', { n: result.skippedHasContent }))
        if (result.failed) bits.push(t('m.outline.migrateFailed', { n: result.failed }))
        new Notice(bits.join('；'), 12000)
      }
    } catch (err) {
      // 失败不写标记，下次启动重试
      console.error('[mazi] 卷大纲迁移失败', err)
    }
  }

  /** 统一规范化所有路径设置，读配置与写配置前后都调用一次 */
  private cleanSettings(): void {
    const settings = this.data.settings as unknown as Record<string, unknown>
    for (const key of PATH_SETTING_KEYS) {
      const value = settings[key]
      if (typeof value === 'string') {
        settings[key] = value
          .trim()
          .replace(/\/{2,}/g, '/')
          .replace(/^\/+|\/+$/g, '')
      }
    }
  }
}
