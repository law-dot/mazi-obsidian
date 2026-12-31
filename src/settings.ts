import { effectiveWordCountField } from './utils/wordCount'
import { App, Notice, PluginSettingTab, Setting } from 'obsidian'
import type MaziPlugin from './main'
import type { ProjectMode } from './project'
import { t, type LanguagePreference } from './i18n'
import { effectiveExportChapterPrefix } from './exporter'
import { aiText } from './i18n/aiPrompts'
import { chatComplete, isLocalEndpoint } from './aiClient'
import { ensureMemoryFile } from './aiMemoryStore'
import { ProjectWizardModal } from './ui/projectWizardModal'
import { ResetProjectModal } from './ui/resetProjectModal'
import { PROJECT_FOLDER_KEYS, SYSTEM_FILE_KEYS } from './project'

export interface MaziSettings {
  /** 角色笔记所在目录，留空表示全库扫描 */
  characterFolder: string
  /** 素材目录（头像 / 插图 / 图片），初始化时建立，供角色头像选择器优先使用 */
  assetFolder: string
  /** 新建角色笔记时追加的正文小标题 */
  bodyHeading: string
  /** 时间线数据所在的 Markdown 笔记 */
  timelineFile: string
  /** 伏笔数据所在的 Markdown 笔记 */
  foreshadowingFile: string
  /** 雪花画布结构数据所在的 Markdown 笔记 */
  snowflakeFile: string
  /** 雪花画布 Obsidian Canvas 文件 */
  snowflakeCanvasFile: string
  /** 雪花画布新建手稿时存放的目录 */
  snowflakeFolder: string
  /** 章节树根目录（书籍目录，其下子文件夹=卷，卷里的 .md=章节） */
  chapterRoot: string
  /** 字数字段名 */
  wordCountField: string
  /** 大纲根目录（其下按卷分文件夹，每卷里每章一个 .md） */
  outlineRoot: string
  /** 词条根目录（所有设定/词条存放的文件夹） */
  dictionaryRoot: string
  /** 事件根目录 */
  eventRoot: string
  /** 场景根目录 */
  sceneRoot: string
  /** 物品根目录 */
  itemRoot: string
  /** 角色状态时间线数据所在的 Markdown 笔记 */
  characterStateFile: string
  /** 码字统计数据所在的 Markdown 笔记 */
  writingStatsFile: string
  /** 每日目标字数 */
  dailyGoal: number
  /** 首页「今日概览」的项目名，用于显示「开始本项目第 X 天」 */
  projectName: string
  /** 项目开始日期 YYYY-MM-DD，留空则用今天作为第 1 天 */
  projectStartDate: string
  /** 灵感速记数据所在的 Markdown 笔记 */
  inspirationFile: string
  /** 今日待办数据所在的 Markdown 笔记 */
  todoFile: string
  beatSheetFile: string
  recycleBinRoot: string
  /** 章节历史快照存放目录（vault 内，可被同步；卸载插件不会丢失） */
  snapshotRoot: string
  exportRoot: string
  exportIndentSpaces: number
  exportChapterPrefix: string
  mapRoot: string
  /** 是否在正文输入时弹出角色/场景/常用语补全 */
  completionEnabled: boolean
  /** 触发补全所需的最少字数 */
  completionMinChars: number
  /** 常用语补全库文件 */
  snippetFile: string
  /** 无感引导：是否弹出轻提示（关闭后只保留折叠的选填字段，不弹任何提示） */
  guidanceHints: boolean
  /** 启动 Obsidian 时是否自动打开写作首页 */
  openHomeOnStartup: boolean
  /** 是否在 Obsidian 原生文件管理器里标注章节字数与文件夹汇总 */
  showExplorerWordCount: boolean
  /** 是否在底部状态栏常驻显示当前章节的角色/场景/物品上下文 */
  writingContextBar: boolean
  /** 项目根目录：初始化向导生成路径的模板 + 清空时的删除边界 */
  projectRoot: string
  /** 插件系统数据文件集中存放的目录 */
  systemRoot: string
  /** 全书总字数目标（0 表示不设） */
  totalWordGoal: number
  /** 计划章节数（0 表示不设） */
  plannedChapters: number
  /** 体验模式 / 正式写作；正式模式下清空需要更强的确认 */
  projectMode: ProjectMode
  /** 是否已跑过初始化向导 */
  projectInitialized: boolean
  /** 打开插件系统数据文件时给一次「请勿手动编辑」提示 */
  warnOnSystemFileOpen: boolean
  /** 在左侧文件管理器里隐藏系统数据目录节点（默认关闭，避免找不到数据） */
  hideSystemFolder: boolean
  /** 界面语言：默认跟随 Obsidian 应用语言；可固定为中文或英文。只影响界面文字，不改任何数据契约 */
  language: LanguagePreference
  /** 用户是否显式在下拉里选过语言；未选过时默认跟随系统，避免旧配置把 zh 钉死 */
  languageExplicit?: boolean

  // ===== AI 接入（1.1.0 第一步：最小可验证闭环）=====
  /** AI 面板是否启用。关闭时侧栏不发起任何网络请求 */
  aiEnabled: boolean
  /** OpenAI 兼容端点的 base URL（不带 /chat/completions 也可，内部自动拼） */
  aiBaseUrl: string
  /** 模型名称，如 glm-4.5-flash */
  aiModel: string
  /** Key 在 Obsidian SecretStorage 里的 id（小写字母数字+连字符）；Key 本身不落 data.json */
  aiSecretName: string
  /** 采样温度 */
  aiTemperature: number
  /** 单次最大输出 token */
  aiMaxOutputTokens: number
  // ===== AI 记忆（v1.6.0）=====
  /** 是否把项目记忆文件注入每轮对话 */
  aiMemoryEnabled: boolean
  /** 项目记忆文件路径（库内相对路径） */
  aiMemoryPath: string
  /** 长对话滑出上下文后，是否额外调一次模型生成早期对话摘要 */
  aiSummaryEnabled: boolean
  /** AI 每轮回复后自动生成「记忆提案」等待你确认写入（默认开启，写入仍需确认） */
  aiMemoryAutoSuggest: boolean
  /** 预留：将来开放卷大纲概要/情节/状态的 L1 自动落库，当前未实现 */
  aiWriteOutlineL1: boolean
  /** 预留：将来开放角色/场景/物品/伏笔的 L2 候选确认落库，当前未实现 */
  aiWriteCardsL2: boolean
  // ===== 联网搜索（v1.5.0 → v1.5.3 插件侧检索）=====
  /** 是否允许互联网档启用联网搜索。默认关闭，关闭时任何档位都不联网 */
  aiWebEnabled: boolean
  /** 检索引擎：sogou（免费默认）/ so / duckduckgo / tavily / bocha */
  aiWebProvider: string
  /** Tavily Key 在 SecretStorage 里的 id */
  aiTavilySecretName: string
  /** 博查 Key 在 SecretStorage 里的 id */
  aiBochaSecretName: string
}

export const DEFAULT_SETTINGS: MaziSettings = {
  characterFolder: '小说/角色',
  assetFolder: '小说/04-素材',
  bodyHeading: '生平',
  timelineFile: '小说/时间线.md',
  foreshadowingFile: '小说/伏笔.md',
  snowflakeFile: '小说/雪花.md',
  snowflakeCanvasFile: '小说/雪花.canvas',
  snowflakeFolder: '小说/雪花',
  chapterRoot: '小说/正文',
  wordCountField: '字数',
  outlineRoot: '小说/大纲',
  dictionaryRoot: '小说/设定',
  eventRoot: '小说/事件',
  sceneRoot: '小说/场景',
  itemRoot: '小说/物品',
  characterStateFile: '小说/角色状态.md',
  writingStatsFile: '小说/码字统计.md',
  dailyGoal: 1000,
  projectName: '示例项目',
  projectStartDate: '',
  inspirationFile: '小说/灵感速记.md',
  todoFile: '小说/今日待办.md',
  beatSheetFile: '小说/故事节拍.md',
  recycleBinRoot: '小说/回收站',
  snapshotRoot: '小说/快照',
  exportRoot: '小说/导出',
  exportIndentSpaces: 2,
  exportChapterPrefix: '第 ',
  mapRoot: '小说/地图',
  completionEnabled: true,
  completionMinChars: 2,
  snippetFile: '小说/补全短语.md',
  guidanceHints: true,
  openHomeOnStartup: true,
  showExplorerWordCount: true,
  writingContextBar: true,
  projectRoot: '小说',
  systemRoot: '小说/_系统数据',
  totalWordGoal: 300000,
  plannedChapters: 100,
  projectMode: 'trial',
  projectInitialized: false,
  warnOnSystemFileOpen: true,
  hideSystemFolder: false,
  language: 'auto',
  languageExplicit: false,
  aiEnabled: false,
  aiBaseUrl: '',
  aiModel: '',
  aiSecretName: 'mazi-ai-key',
  aiTemperature: 0.3,
  aiMaxOutputTokens: 1800,
  aiMemoryEnabled: true,
  aiMemoryPath: '',
  aiSummaryEnabled: true,
  aiMemoryAutoSuggest: true,
  aiWriteOutlineL1: false,
  aiWriteCardsL2: false,
  aiWebEnabled: false,
  aiWebProvider: 'sogou',
  aiTavilySecretName: 'mazi-tavily-key',
  aiBochaSecretName: 'mazi-bocha-key'
}

export class MaziSettingTab extends PluginSettingTab {
  private saveTimer: number | null = null

  constructor(app: App, private plugin: MaziPlugin) {
    super(app, plugin)
  }

  /** 输入型设置防抖保存：避免每敲一个字符都写一次 data.json */
  private save(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      void this.plugin.savePluginData()
    }, 300)
  }

  /** 离开设置页时保证最后一次输入已落盘 */
  hide(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    void this.plugin.savePluginData()
    super.hide()
  }

  display(): void {
    // 进入设置页时先按 Obsidian 应用语言校准一次（仅 auto / 默认模式会变化）
    if (this.plugin.applyLanguagePreference(false)) {
      this.plugin.refreshViews()
    }
    const { containerEl } = this
    containerEl.empty()
    const s = this.plugin.data.settings

    new Setting(containerEl)
      .setName(t('lang.name'))
      .setDesc(t('lang.desc'))
      .addDropdown((d) =>
        d
          .addOption('auto', t('lang.auto'))
          .addOption('zh', t('lang.zh'))
          .addOption('en', t('lang.en'))
          .setValue(s.language || 'auto')
          .onChange((v) => {
            s.language = v === 'en' || v === 'zh' ? v : 'auto'
            s.languageExplicit = true
            void this.plugin.savePluginData()
            // 立即应用语言并重绘设置页 + 已打开的面板
            this.plugin.applyLanguagePreference(false)
            this.display()
            this.plugin.refreshViews()
            new Notice(t('lang.switched'))
          })
      )

    new Setting(containerEl).setName(t("s.head.project")).setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        t("s.intro.project")
    })
    containerEl.createEl('div', {
      cls: 'mazi-settings-status',
      text: t('s.status.line', {
        initialized: s.projectInitialized ? t('s.status.initialized') : t('s.status.notInitialized'),
        mode: s.projectMode === 'formal' ? t('s.mode.formal') : t('s.mode.trial'),
        root: s.projectRoot || '小说'
      })
    })

    new Setting(containerEl)
      .setName(t("s.init.name"))
      .setDesc(
        t("s.init.desc")
      )
      .addButton((b) =>
        b.setButtonText(t("s.init.open")).setCta().onClick(() => {
          new ProjectWizardModal(this.app, this.plugin).open()
        })
      )

    new Setting(containerEl)
      .setName(t("s.reset.name"))
      .setDesc(
        t("s.reset.desc")
      )
      .addButton((b) =>
        b.setButtonText(t("s.reset.button")).setWarning().onClick(() => {
          new ResetProjectModal(this.app, this.plugin).open()
        })
      )

    new Setting(containerEl)
      .setName(t("s.goal.total.name"))
      .setDesc(t("s.goal.total.desc"))
      .addText((text) => {
        text.inputEl.type = 'number'
        text.inputEl.min = '0'
        text.setPlaceholder('300000')
          .setValue(String(s.totalWordGoal ?? 0))
          .onChange((v) => {
            const n = Number(v)
            s.totalWordGoal = Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
            this.save()
            this.plugin.refreshWritingStatsViews()
          })
      })

    new Setting(containerEl)
      .setName(t("s.goal.chapters.name"))
      .setDesc(t("s.goal.chapters.desc"))
      .addText((text) => {
        text.inputEl.type = 'number'
        text.inputEl.min = '0'
        text.setPlaceholder('100')
          .setValue(String(s.plannedChapters ?? 0))
          .onChange((v) => {
            const n = Number(v)
            s.plannedChapters = Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
            this.save()
            this.plugin.refreshWritingStatsViews()
          })
      })

    new Setting(containerEl)
      .setName(t("s.mode.name"))
      .setDesc(t("s.mode.desc"))
      .addDropdown((d) =>
        d
          .addOption('trial', t("s.mode.trial"))
          .addOption('formal', t("s.mode.formal"))
          .setValue(s.projectMode === 'formal' ? 'formal' : 'trial')
          .onChange((v) => {
            s.projectMode = v === 'formal' ? 'formal' : 'trial'
            this.save()
            this.plugin.refreshWritingStatsViews()
          })
      )

    new Setting(containerEl).setName(t("s.head.system")).setHeading()

    new Setting(containerEl)
      .setName(t("s.sys.warn.name"))
      .setDesc(t("s.sys.warn.desc"))
      .addToggle((toggle) =>
        toggle.setValue(s.warnOnSystemFileOpen !== false).onChange((value) => {
          s.warnOnSystemFileOpen = value
          this.save()
        })
      )

    new Setting(containerEl)
      .setName(t("s.sys.hide.name"))
      .setDesc(
          t("s.sys.hide.desc")
      )
      .addToggle((toggle) =>
        toggle.setValue(s.hideSystemFolder === true).onChange((value) => {
          s.hideSystemFolder = value
          this.save()
          this.plugin.applySystemFolderVisibility()
        })
      )

    new Setting(containerEl)
      .setName(t("s.sys.organize.name"))
      .setDesc(
        t("s.sys.organize.desc")
      )
      .addButton((b) =>
        b.setButtonText(t("s.sys.organize.btn")).onClick(() => {
          void this.plugin.projectService.organizeSystemFiles().then((n) => {
            this.plugin.refreshWritingStatsViews()
            this.display()
          })
        })
      )

    new Setting(containerEl)
      .setName(t("s.sys.guide.name"))
      .setDesc(
        t("s.sys.guide.desc")
      )
      .addButton((b) =>
        b.setButtonText(t("s.sys.guide.open")).onClick(() => {
          void this.plugin.projectService.openSystemReadme()
        })
      )
      .addButton((b) =>
        b.setButtonText(t("s.sys.guide.regen")).onClick(() => {
          void this.plugin.projectService.writeSystemReadme(true).then((r) => {
            new Notice(
              r === 'skipped'
                ? t('s.sys.guide.notInit')
                : t('s.sys.guide.updated'),
              5000
            )
          })
        })
      )

    const pathsDetails = containerEl.createEl('details', { cls: 'mazi-settings-paths' })
    pathsDetails.createEl('summary', { text: t("s.paths.summary") })
    const ul = pathsDetails.createEl('ul')
    for (const key of PROJECT_FOLDER_KEYS) {
      ul.createEl('li', {
        text: `${t(`s.pl.${key}`)}：${(s[key] as string) || t('s.path.unset')}`
      })
    }
    for (const key of SYSTEM_FILE_KEYS) {
      ul.createEl('li', {
        text: `${t(`s.sl.${key}`)}：${(s[key] as string) || t('s.path.unset')}`
      })
    }

    new Setting(containerEl)
      .setName(t("s.folder.char.name"))
      .setDesc(t("s.folder.char.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.char"))
          .setValue(this.plugin.data.settings.characterFolder)
          .onChange(async (value) => {
            this.plugin.data.settings.characterFolder = value.trim()
            this.save()
            this.plugin.refreshViews()
          })
      )

    new Setting(containerEl)
      .setName(t("s.folder.asset.name"))
      .setDesc(t("s.folder.asset.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.asset"))
          .setValue(this.plugin.data.settings.assetFolder)
          .onChange(async (value) => {
            this.plugin.data.settings.assetFolder = value.trim()
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.bodyHeading.name"))
      .setDesc(t("s.bodyHeading.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t('s.bodyHeading.default'))
          .setValue(this.plugin.data.settings.bodyHeading)
          .onChange(async (value) => {
            this.plugin.data.settings.bodyHeading = value.trim() || '生平'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.timeline.name"))
      .setDesc(t("s.file.timeline.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.timeline"))
          .setValue(this.plugin.data.settings.timelineFile)
          .onChange(async (value) => {
            this.plugin.data.settings.timelineFile = value.trim() || '小说/时间线.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.fore.name"))
      .setDesc(t("s.file.fore.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.fore"))
          .setValue(this.plugin.data.settings.foreshadowingFile)
          .onChange(async (value) => {
            this.plugin.data.settings.foreshadowingFile =
              value.trim() || '小说/伏笔.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.snow.name"))
      .setDesc(t("s.file.snow.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.snow"))
          .setValue(this.plugin.data.settings.snowflakeFile)
          .onChange(async (value) => {
            this.plugin.data.settings.snowflakeFile =
              value.trim() || '小说/雪花.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.folder.snow.name"))
      .setDesc(t("s.folder.snow.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.snowFolder"))
          .setValue(this.plugin.data.settings.snowflakeFolder)
          .onChange(async (value) => {
            this.plugin.data.settings.snowflakeFolder =
              value.trim() || '小说/雪花'
            this.save()
          })
      )

    new Setting(containerEl).setName(t("s.head.chapterTree")).setHeading()

    new Setting(containerEl)
      .setName(t("s.folder.chapterRoot.name"))
      .setDesc(t("s.folder.chapterRoot.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.chapterRoot"))
          .setValue(this.plugin.data.settings.chapterRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.chapterRoot =
              value.trim() || '小说/正文'
            this.save()
            this.plugin.refreshViews()
            this.plugin.refreshExplorerBadges()
          })
      )

    new Setting(containerEl)
      .setName(t("s.wordField.name"))
      .setDesc(t("s.wordField.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t('s.wordField.ph'))
          .setValue(this.plugin.data.settings.wordCountField)
          .onChange(async (value) => {
            this.plugin.data.settings.wordCountField =
              effectiveWordCountField(value)
            this.save()
            this.plugin.refreshExplorerBadges()
          })
      )

    new Setting(containerEl)
      .setName(t("s.explorer.wc.name"))
      .setDesc(
        t("s.explorer.wc.desc")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.showExplorerWordCount !== false)
          .onChange((value) => {
            this.plugin.data.settings.showExplorerWordCount = value
            this.save()
            this.plugin.refreshExplorerBadges()
          })
      )

    new Setting(containerEl)
      .setName(t("s.statusbar.name"))
      .setDesc(
        t("s.statusbar.desc")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.writingContextBar !== false)
          .onChange((value) => {
            this.plugin.data.settings.writingContextBar = value
            this.save()
            void this.plugin.writingContextBar.update()
          })
      )

    new Setting(containerEl).setName(t("s.head.dictionary")).setHeading()

    new Setting(containerEl)
      .setName(t("s.folder.dict.name"))
      .setDesc(t("s.folder.dict.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.dict"))
          .setValue(this.plugin.data.settings.dictionaryRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.dictionaryRoot =
              value.trim() || '小说/设定'
            this.save()
          })
      )

    new Setting(containerEl).setName(t("s.head.events")).setHeading()

    new Setting(containerEl)
      .setName(t("s.folder.event.name"))
      .setDesc(t("s.folder.event.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.event"))
          .setValue(this.plugin.data.settings.eventRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.eventRoot = value.trim() || '小说/事件'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.folder.scene.name"))
      .setDesc(t("s.folder.scene.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.scene"))
          .setValue(this.plugin.data.settings.sceneRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.sceneRoot = value.trim() || '小说/场景'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.folder.item.name"))
      .setDesc(t("s.folder.item.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.item"))
          .setValue(this.plugin.data.settings.itemRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.itemRoot = value.trim() || '小说/物品'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.charState.name"))
      .setDesc(t("s.file.charState.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.charState"))
          .setValue(this.plugin.data.settings.characterStateFile)
          .onChange(async (value) => {
            this.plugin.data.settings.characterStateFile =
              value.trim() || '小说/角色状态.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.stats.name"))
      .setDesc(t("s.file.stats.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.stats"))
          .setValue(this.plugin.data.settings.writingStatsFile)
          .onChange(async (value) => {
            this.plugin.data.settings.writingStatsFile =
              value.trim() || '小说/码字统计.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.dailyGoal.name"))
      .setDesc(t("s.dailyGoal.desc"))
      .addText((text) => {
        text.inputEl.type = 'number'
        text
          .setPlaceholder('1000')
          .setValue(String(this.plugin.data.settings.dailyGoal))
          .onChange(async (value) => {
            const n = Number(value)
            this.plugin.data.settings.dailyGoal = n > 0 ? n : 1000
            this.save()
          })
      })

    new Setting(containerEl)
      .setName(t("s.projectName.name"))
      .setDesc(t("s.projectName.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.projectName"))
          .setValue(this.plugin.data.settings.projectName)
          .onChange(async (value) => {
            this.plugin.data.settings.projectName = value.trim() || '示例项目'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.startDate.name"))
      .setDesc(t("s.startDate.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.startDate"))
          .setValue(this.plugin.data.settings.projectStartDate)
          .onChange(async (value) => {
            const v = value.trim()
            this.plugin.data.settings.projectStartDate = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.insp.name"))
      .setDesc(t("s.file.insp.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.insp"))
          .setValue(this.plugin.data.settings.inspirationFile)
          .onChange(async (value) => {
            this.plugin.data.settings.inspirationFile =
              value.trim() || '小说/灵感速记.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.todo.name"))
      .setDesc(t("s.file.todo.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.todo"))
          .setValue(this.plugin.data.settings.todoFile)
          .onChange(async (value) => {
            this.plugin.data.settings.todoFile =
              value.trim() || '小说/今日待办.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.file.beats.name"))
      .setDesc(t("s.file.beats.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.beats"))
          .setValue(this.plugin.data.settings.beatSheetFile)
          .onChange(async (value) => {
            this.plugin.data.settings.beatSheetFile =
              value.trim() || '小说/故事节拍.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.folder.bin.name"))
      .setDesc(t("s.folder.bin.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.bin"))
          .setValue(this.plugin.data.settings.recycleBinRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.recycleBinRoot =
              value.trim() || '小说/回收站'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.folder.snap.name"))
      .setDesc(t("s.folder.snap.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.snap"))
          .setValue(this.plugin.data.settings.snapshotRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.snapshotRoot =
              value.trim() || '小说/快照'
            this.save()
          })
      )

    new Setting(containerEl).setName(t("s.head.export")).setHeading()

    new Setting(containerEl)
      .setName(t("s.folder.export.name"))
      .setDesc(t("s.folder.export.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.export"))
          .setValue(this.plugin.data.settings.exportRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.exportRoot =
              value.trim() || '小说/导出'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.indent.name"))
      .setDesc(t("s.indent.desc"))
      .addText((text) => {
        text.inputEl.type = 'number'
        text
          .setPlaceholder('2')
          .setValue(String(this.plugin.data.settings.exportIndentSpaces))
          .onChange(async (value) => {
            const n = Number(value)
            this.plugin.data.settings.exportIndentSpaces =
              Number.isFinite(n) && n >= 0 ? Math.floor(n) : 2
            this.save()
          })
      })

    new Setting(containerEl)
      .setName(t("s.chapterPrefix.name"))
      .setDesc(t("s.chapterPrefix.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t('s.chapterPrefix.ph'))
          .setValue(effectiveExportChapterPrefix(this.plugin.data.settings.exportChapterPrefix))
          .onChange(async (value) => {
            this.plugin.data.settings.exportChapterPrefix = value
            this.save()
          })
      )

    new Setting(containerEl).setName(t("s.head.map")).setHeading()

    new Setting(containerEl)
      .setName(t("s.folder.map.name"))
      .setDesc(t("s.folder.map.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.map"))
          .setValue(this.plugin.data.settings.mapRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.mapRoot =
              value.trim() || '小说/地图'
            this.save()
            this.plugin.refreshViews()
          })
      )

    new Setting(containerEl).setName(t("s.head.completion")).setHeading()

    new Setting(containerEl)
      .setName(t("s.completion.enabled.name"))
      .setDesc(t("s.completion.enabled.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.completionEnabled !== false)
          .onChange(async (value) => {
            this.plugin.data.settings.completionEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.completion.min.name"))
      .setDesc(t("s.completion.min.desc"))
      .addText((text) => {
        text.inputEl.type = 'number'
        text
          .setPlaceholder('2')
          .setValue(String(this.plugin.data.settings.completionMinChars ?? 2))
          .onChange(async (value) => {
            const n = Number(value)
            this.plugin.data.settings.completionMinChars =
              Number.isFinite(n) && n >= 1 ? Math.floor(n) : 2
            this.save()
          })
      })

    new Setting(containerEl)
      .setName(t("s.completion.snippet.name"))
      .setDesc(t("s.completion.snippet.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("s.ph.snippet"))
          .setValue(this.plugin.data.settings.snippetFile)
          .onChange(async (value) => {
            this.plugin.data.settings.snippetFile =
              value.trim() || '小说/补全短语.md'
            this.save()
            this.plugin.refreshCompletionIndex()
          })
      )

    new Setting(containerEl).setName(t("s.head.guidance")).setHeading()

    new Setting(containerEl)
      .setName(t("s.guidance.name"))
      .setDesc(
        t("s.guidance.desc")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.guidanceHints !== false)
          .onChange(async (value) => {
            this.plugin.data.settings.guidanceHints = value
            this.save()
          })
      )

    new Setting(containerEl).setName(t("s.head.home")).setHeading()

    new Setting(containerEl)
      .setName(t("s.home.startup.name"))
      .setDesc(
        t("s.home.startup.desc")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.openHomeOnStartup !== false)
          .onChange(async (value) => {
            this.plugin.data.settings.openHomeOnStartup = value
            this.save()
          })
      )

    new Setting(containerEl).setName(t("s.head.ai")).setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        t("s.ai.intro")
    })

    new Setting(containerEl)
      .setName(t("s.ai.enabled.name"))
      .setDesc(t("s.ai.enabled.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.ai.url.name"))
      .setDesc(t("s.ai.url.desc"))
      .addText((text) => {
        text.inputEl.setCssProps({ '--mazi-width': '320px' })
        text.inputEl.addClass('mazi-v-width')
        text
          .setPlaceholder('https://open.bigmodel.cn/api/paas/v4')
          .setValue(this.plugin.data.settings.aiBaseUrl)
          .onChange(async (value) => {
            this.plugin.data.settings.aiBaseUrl = value.trim()
            this.save()
          })
      })

    new Setting(containerEl)
      .setName(t("s.ai.model.name"))
      .setDesc(t("s.ai.model.desc"))
      .addText((text) =>
        text
          .setPlaceholder('glm-4.5-flash')
          .setValue(this.plugin.data.settings.aiModel)
          .onChange(async (value) => {
            this.plugin.data.settings.aiModel = value.trim()
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('API Key')
      .setDesc(
        t("s.ai.key.desc")
      )
      .addText((text) => {
        text.inputEl.type = 'password'
        text.inputEl.setCssProps({ '--mazi-width': '260px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder(t("s.ph.key"))
        text.inputEl.dataset.maziAiKey = '1'
      })
      .addButton((btn) =>
        btn.setButtonText(t("s.ai.key.save")).onClick(async () => {
          const input = containerEl.querySelector<HTMLInputElement>(
            'input[data-mazi-ai-key="1"]'
          )
          const key = input?.value.trim() ?? ''
          if (!key) {
            new Notice(t("s.ai.key.empty"))
            return
          }
          const id = this.plugin.data.settings.aiSecretName || 'mazi-ai-key'
          try {
            this.app.secretStorage.setSecret(id, key)
            if (input) input.value = ''
            new Notice(t("s.ai.key.saved"))
          } catch (err) {
            new Notice(t('s.ai.key.fail', { msg: (err as Error).message }))
          }
        })
      )

    new Setting(containerEl)
      .setName(t("s.ai.params.name"))
      .setDesc(t("s.ai.params.desc"))
      .addText((text) => {
        text.inputEl.type = 'number'
        text.setPlaceholder('0.3')
        text.setValue(String(this.plugin.data.settings.aiTemperature))
        text.onChange(async (value) => {
          const n = Number(value)
          this.plugin.data.settings.aiTemperature =
            Number.isFinite(n) ? Math.min(2, Math.max(0, n)) : 0.3
          this.save()
        })
      })
      .addText((text) => {
        text.inputEl.type = 'number'
        text.inputEl.setCssProps({ '--mazi-width': '90px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder('1800')
        text.setValue(String(this.plugin.data.settings.aiMaxOutputTokens))
        text.onChange(async (value) => {
          const n = Number(value)
          this.plugin.data.settings.aiMaxOutputTokens =
            Number.isFinite(n) && n >= 256 ? Math.floor(n) : 1800
          this.save()
        })
      })

    new Setting(containerEl)
      .setName(t("s.ai.test.name"))
      .setDesc(
        t("s.ai.test.desc")
      )
      .addButton((btn) =>
        btn.setButtonText(t("s.ai.test.btn")).onClick(async () => {
          const s = this.plugin.data.settings
          if (!s.aiBaseUrl.trim()) {
            new Notice(t("s.ai.test.noUrl"))
            return
          }
          if (!s.aiModel.trim()) {
            new Notice(t("s.ai.test.noModel"))
            return
          }
          const key = this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
          if (!key && !isLocalEndpoint(s.aiBaseUrl)) {
            new Notice(t("s.ai.test.noKey"))
            return
          }
          btn.setDisabled(true)
          btn.setButtonText(t("s.ai.test.running"))
          try {
            const reply = await chatComplete(
              {
                apiBaseUrl: s.aiBaseUrl,
                model: s.aiModel,
                temperature: s.aiTemperature,
                maxOutputTokens: 64
              },
              key,
              [
                { role: 'system', content: aiText('只回答 OK。', 'Reply OK only.') },
                { role: 'user', content: aiText('连接测试', 'Connection test') }
              ]
            )
            new Notice(t('s.ai.test.ok', { reply: reply.slice(0, 60) }))
          } catch (err) {
            new Notice(t('s.ai.test.fail', { msg: (err as Error).message }), 8000)
          } finally {
            btn.setDisabled(false)
            btn.setButtonText(t("s.ai.test.btn"))
          }
        })
      )

    // ===== AI 记忆（v1.6.0）=====
    new Setting(containerEl).setName(t("s.head.memory")).setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        t("s.memory.intro")
    })

    new Setting(containerEl)
      .setName(t("s.memory.enabled.name"))
      .setDesc(t("s.memory.enabled.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiMemoryEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiMemoryEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.memory.path.name"))
      .setDesc(t("s.memory.path.desc"))
      .addText((text) => {
        text.inputEl.setCssProps({ '--mazi-width': '240px' })
        text.inputEl.addClass('mazi-v-width')
        const sysRoot = (this.plugin.data.settings.systemRoot || '').trim()
        const defaultPath = sysRoot ? `${sysRoot}/AI数据/AI记忆.md` : 'AI数据/AI记忆.md'
        text.setPlaceholder(defaultPath)
        text.setValue(this.plugin.data.settings.aiMemoryPath || '')
        text.onChange((value) => {
          this.plugin.data.settings.aiMemoryPath = value.trim()
          this.save()
        })
      })
      .addButton((btn) =>
        btn.setButtonText(t("s.memory.open")).onClick(async () => {
          // 先落盘再创建，避免刚改完路径就点「打开」拿到旧值
          await this.plugin.savePluginData()
          const file = await ensureMemoryFile(this.plugin)
          if (!file) {
            new Notice(t("s.memory.failed"))
            return
          }
          await this.app.workspace.getLeaf(false).openFile(file)
        })
      )

    new Setting(containerEl)
      .setName(t("s.memory.summary.name"))
      .setDesc(
        t("s.memory.summary.desc")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiSummaryEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiSummaryEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.memory.suggest.name"))
      .setDesc(
        t("s.memory.suggest.desc")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiMemoryAutoSuggest === true)
          .onChange((value) => {
            this.plugin.data.settings.aiMemoryAutoSuggest = value
            this.save()
          })
      )

    // ===== AI 写权限：逐步开放，先预留开关 =====
    new Setting(containerEl).setName(t("s.head.permissions")).setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        t("s.permissions.intro")
    })

    new Setting(containerEl)
      .setName(t("s.perm.l1.name"))
      .setDesc(t("s.perm.l1.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(false)
          .setDisabled(true)
      )

    new Setting(containerEl)
      .setName(t("s.perm.l2.name"))
      .setDesc(t("s.perm.l2.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(false)
          .setDisabled(true)
      )

    // ===== 联网搜索（v1.5.3 插件侧检索）=====
    new Setting(containerEl).setName(t("s.head.web")).setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        t("s.web.intro")
    })

    new Setting(containerEl)
      .setName(t("s.web.enabled.name"))
      .setDesc(t("s.web.enabled.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiWebEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiWebEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName(t("s.web.engine.name"))
      .setDesc(
        t("s.web.engine.desc")
      )
      .addDropdown((dd) =>
        dd
          .addOption('sogou', t("s.web.sogou"))
          .addOption('so', t("s.web.so"))
          .addOption('duckduckgo', t("s.web.ddg"))
          .addOption('tavily', t("s.web.tavily"))
          .addOption('bocha', t("s.web.bocha"))
          .setValue(this.plugin.data.settings.aiWebProvider || 'sogou')
          .onChange((value) => {
            this.plugin.data.settings.aiWebProvider = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('Tavily API Key')
      .setDesc(t("s.web.tavily.desc"))
      .addText((text) => {
        text.inputEl.type = 'password'
        text.inputEl.setCssProps({ '--mazi-width': '260px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder(t("s.ph.key"))
        text.inputEl.dataset.maziTavilyKey = '1'
      })
      .addButton((btn) =>
        btn.setButtonText(t("s.ai.key.save")).onClick(() => {
          const input = containerEl.querySelector<HTMLInputElement>(
            'input[data-mazi-tavily-key="1"]'
          )
          const key = input?.value.trim() ?? ''
          if (!key) {
            new Notice(t("s.web.tavily.empty"))
            return
          }
          try {
            this.app.secretStorage.setSecret(
              this.plugin.data.settings.aiTavilySecretName || 'mazi-tavily-key',
              key
            )
            if (input) input.value = ''
            new Notice(t("s.web.tavily.saved"))
          } catch (err) {
            new Notice(t('s.ai.key.fail', { msg: (err as Error).message }))
          }
        })
      )

    new Setting(containerEl)
      .setName(t("s.web.bocha.name"))
      .setDesc(t("s.web.bocha.desc"))
      .addText((text) => {
        text.inputEl.type = 'password'
        text.inputEl.setCssProps({ '--mazi-width': '260px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder(t("s.ph.key"))
        text.inputEl.dataset.maziBochaKey = '1'
      })
      .addButton((btn) =>
        btn.setButtonText(t("s.ai.key.save")).onClick(() => {
          const input = containerEl.querySelector<HTMLInputElement>(
            'input[data-mazi-bocha-key="1"]'
          )
          const key = input?.value.trim() ?? ''
          if (!key) {
            new Notice(t("s.web.bocha.empty"))
            return
          }
          try {
            this.app.secretStorage.setSecret(
              this.plugin.data.settings.aiBochaSecretName || 'mazi-bocha-key',
              key
            )
            if (input) input.value = ''
            new Notice(t("s.web.bocha.saved"))
          } catch (err) {
            new Notice(t('s.ai.key.fail', { msg: (err as Error).message }))
          }
        })
      )
  }
}
