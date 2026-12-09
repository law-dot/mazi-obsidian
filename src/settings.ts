import { App, Notice, PluginSettingTab, Setting } from 'obsidian'
import type MaziPlugin from './main'
import type { ProjectMode } from './project'
import { chatComplete, isLocalEndpoint } from './aiClient'
import { ensureMemoryFile } from './aiMemoryStore'
import { ProjectWizardModal } from './ui/projectWizardModal'
import { ResetProjectModal } from './ui/resetProjectModal'
import {
  PROJECT_FOLDER_LABELS,
  PROJECT_FOLDER_KEYS,
  SYSTEM_FILE_LABELS,
  SYSTEM_FILE_KEYS
} from './project'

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
    const { containerEl } = this
    containerEl.empty()
    const s = this.plugin.data.settings

    new Setting(containerEl).setName('项目与初始化').setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        '首次使用建议先点「打开初始化向导」，一次建齐全部项目文件夹；' +
        '熟悉功能后可随意试用，准备正式写作时再用「清空并重来」重置。' +
        '这两项只在这里操作，首页不放按钮，插件也不会自动改动库内内容。' +
        '想看完整手册，点下方「系统数据」区的「打开使用说明」。'
    })
    containerEl.createEl('div', {
      cls: 'mazi-settings-status',
      text:
        `当前：${s.projectInitialized ? '已初始化' : '尚未初始化'} · ` +
        `${s.projectMode === 'formal' ? '正式写作' : '体验模式'} · ` +
        `根目录「${s.projectRoot || '小说'}」`
    })

    new Setting(containerEl)
      .setName('初始化 / 修改项目规划')
      .setDesc(
        '首次使用会一次建齐全部项目文件夹，并把插件的系统数据文件集中到一个目录；' +
          '已初始化后再次打开只修改规划信息，不会移动或删除已有内容。'
      )
      .addButton((b) =>
        b.setButtonText('打开初始化向导').setCta().onClick(() => {
          new ProjectWizardModal(this.app, this.plugin).open()
        })
      )

    new Setting(containerEl)
      .setName('清空项目并重新初始化')
      .setDesc(
        '试用结束后一键清空全部项目内容，再进入初始化向导正式开写。' +
          '执行前会列出真实清单并要求确认；文件进入操作系统回收站，仍可找回。'
      )
      .addButton((b) =>
        b.setButtonText('清空并重来').setWarning().onClick(() => {
          new ResetProjectModal(this.app, this.plugin).open()
        })
      )

    new Setting(containerEl)
      .setName('全书总字数目标')
      .setDesc('写作首页「全书规划完成度」的目标值。0 表示不设目标。')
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
      .setName('计划章节数')
      .setDesc('写作首页显示「已写 N / 计划 M 章」。0 表示不设计划。')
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
      .setName('项目模式')
      .setDesc('体验模式用于随意试用；切到正式写作后，清空重置需要输入项目名二次确认。')
      .addDropdown((d) =>
        d
          .addOption('trial', '体验模式')
          .addOption('formal', '正式写作')
          .setValue(s.projectMode === 'formal' ? 'formal' : 'trial')
          .onChange((v) => {
            s.projectMode = v === 'formal' ? 'formal' : 'trial'
            this.save()
            this.plugin.refreshWritingStatsViews()
          })
      )

    new Setting(containerEl).setName('系统数据（插件维护，请勿手动编辑）').setHeading()

    new Setting(containerEl)
      .setName('打开系统数据文件时提醒')
      .setDesc('误打开插件数据笔记时给一次提示，避免把内部 JSON 数据块改坏。')
      .addToggle((toggle) =>
        toggle.setValue(s.warnOnSystemFileOpen !== false).onChange((value) => {
          s.warnOnSystemFileOpen = value
          this.save()
        })
      )

    new Setting(containerEl)
      .setName('在文件管理器中隐藏系统数据目录')
      .setDesc(
          '默认关闭（数据仍可同步、可查看）。开启后左侧文件树不再显示该系统目录，' +
          '以及「AI数据」目录（含 AI对话、记忆、分析报告）；这些文件仍保留在库内、仍可被搜索，需要查看时关掉开关即可。' +
          '此功能依赖 Obsidian 文件树结构，客户端升级后失效会自动跳过。'
      )
      .addToggle((toggle) =>
        toggle.setValue(s.hideSystemFolder === true).onChange((value) => {
          s.hideSystemFolder = value
          this.save()
          this.plugin.applySystemFolderVisibility()
        })
      )

    new Setting(containerEl)
      .setName('整理系统数据文件')
      .setDesc(
        '把散落在项目根目录的系统数据文件移动到系统数据目录（移动而非复制，数据不丢）。' +
          '初始化向导首次运行时会自动做一次，这里供老项目手动执行。'
      )
      .addButton((b) =>
        b.setButtonText('整理到统一目录').onClick(() => {
          void this.plugin.projectService.organizeSystemFiles().then((n) => {
            this.plugin.refreshWritingStatsViews()
            this.display()
          })
        })
      )

    new Setting(containerEl)
      .setName('示例导览与使用说明')
      .setDesc(
        '打开项目根目录的「示例导览.md」：示例内容导览、目录地图、面板功能、命令与设置速查、常见问题都合并在这一篇里。' +
          '重新生成会恢复为最新版（会覆盖你写在该文档里的批注）。'
      )
      .addButton((b) =>
        b.setButtonText('打开使用说明').onClick(() => {
          void this.plugin.projectService.openSystemReadme()
        })
      )
      .addButton((b) =>
        b.setButtonText('重新生成说明').onClick(() => {
          void this.plugin.projectService.writeSystemReadme(true).then((r) => {
            new Notice(
              r === 'skipped'
                ? '未生成使用说明：请先运行初始化向导'
                : '使用说明已更新为最新版',
              5000
            )
          })
        })
      )

    const pathsDetails = containerEl.createEl('details', { cls: 'mazi-settings-paths' })
    pathsDetails.createEl('summary', { text: '查看项目目录与系统数据文件路径' })
    const ul = pathsDetails.createEl('ul')
    for (const key of PROJECT_FOLDER_KEYS) {
      ul.createEl('li', {
        text: `${PROJECT_FOLDER_LABELS[key]}：${(s[key] as string) || '（未设置）'}`
      })
    }
    for (const key of SYSTEM_FILE_KEYS) {
      ul.createEl('li', {
        text: `${SYSTEM_FILE_LABELS[key]}：${(s[key] as string) || '（未设置）'}`
      })
    }

    new Setting(containerEl)
      .setName('角色目录')
      .setDesc('角色笔记存放的文件夹。留空则在整库范围内查找所有角色。')
      .addText((text) =>
        text
          .setPlaceholder('小说/角色')
          .setValue(this.plugin.data.settings.characterFolder)
          .onChange(async (value) => {
            this.plugin.data.settings.characterFolder = value.trim()
            this.save()
            this.plugin.refreshViews()
          })
      )

    new Setting(containerEl)
      .setName('素材目录')
      .setDesc('存放头像、插图等图片的文件夹。初始化项目时自动建立；选择角色头像时会优先列出此目录内的图片。')
      .addText((text) =>
        text
          .setPlaceholder('小说/04-素材')
          .setValue(this.plugin.data.settings.assetFolder)
          .onChange(async (value) => {
            this.plugin.data.settings.assetFolder = value.trim()
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('正文小标题')
      .setDesc('新建角色笔记时，正文区使用的标题名。')
      .addText((text) =>
        text
          .setPlaceholder('生平')
          .setValue(this.plugin.data.settings.bodyHeading)
          .onChange(async (value) => {
            this.plugin.data.settings.bodyHeading = value.trim() || '生平'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('时间线文件')
      .setDesc('时间线数据保存在这个笔记的 mazi-timeline 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/时间线.md')
          .setValue(this.plugin.data.settings.timelineFile)
          .onChange(async (value) => {
            this.plugin.data.settings.timelineFile = value.trim() || '小说/时间线.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('伏笔文件')
      .setDesc('伏笔数据保存在这个笔记的 mazi-foreshadowing 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/伏笔.md')
          .setValue(this.plugin.data.settings.foreshadowingFile)
          .onChange(async (value) => {
            this.plugin.data.settings.foreshadowingFile =
              value.trim() || '小说/伏笔.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('雪花手稿结构文件（旧版）')
      .setDesc('旧版雪花画布的节点树存于这个笔记；当前「雪花写作」卡片保存在雪花.md 的块里，此项仅用于旧数据迁移兜底。')
      .addText((text) =>
        text
          .setPlaceholder('小说/雪花.md')
          .setValue(this.plugin.data.settings.snowflakeFile)
          .onChange(async (value) => {
            this.plugin.data.settings.snowflakeFile =
              value.trim() || '小说/雪花.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('雪花手稿目录（旧版）')
      .setDesc('旧版雪花画布里新建的 Markdown 手稿放在这里；当前「雪花写作」不使用此目录。')
      .addText((text) =>
        text
          .setPlaceholder('小说/雪花')
          .setValue(this.plugin.data.settings.snowflakeFolder)
          .onChange(async (value) => {
            this.plugin.data.settings.snowflakeFolder =
              value.trim() || '小说/雪花'
            this.save()
          })
      )

    new Setting(containerEl).setName('章节树').setHeading()

    new Setting(containerEl)
      .setName('章节根目录')
      .setDesc('小说正文存放的文件夹。其下每个子文件夹=一卷，卷内每个 .md=一章。')
      .addText((text) =>
        text
          .setPlaceholder('小说/正文')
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
      .setName('字数字段名')
      .setDesc('字数统计写入章节 frontmatter 的字段名。')
      .addText((text) =>
        text
          .setPlaceholder('字数')
          .setValue(this.plugin.data.settings.wordCountField)
          .onChange(async (value) => {
            this.plugin.data.settings.wordCountField =
              value.trim() || '字数'
            this.save()
            this.plugin.refreshExplorerBadges()
          })
      )

    new Setting(containerEl)
      .setName('文件管理器显示章节数字数')
      .setDesc(
        '在左侧文件树的章节文件旁显示字数、卷文件夹旁显示「N 章 · M 字」，章节根目录显示全书汇总。' +
          '读取章节 frontmatter 的字数字段，不重复读取全文；字数写入后约 1–3 秒更新。' +
          '该功能依赖 Obsidian 文件树结构，升级后若失效会自动跳过，不影响其他功能。'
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
      .setName('状态栏显示本章上下文')
      .setDesc(
        '在 Obsidian 底部状态栏常驻显示当前章节登记的角色 / 场景 / 物品，点一下直接打开对应笔记。' +
          '写作时不用切到首页就能看到本章相关设定；关闭后状态栏不再显示。'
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

    new Setting(containerEl).setName('设定/词条').setHeading()

    new Setting(containerEl)
      .setName('词条根目录')
      .setDesc('所有设定/词条存放的文件夹。')
      .addText((text) =>
        text
          .setPlaceholder('小说/设定')
          .setValue(this.plugin.data.settings.dictionaryRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.dictionaryRoot =
              value.trim() || '小说/设定'
            this.save()
          })
      )

    new Setting(containerEl).setName('事件 / 场景 / 物品').setHeading()

    new Setting(containerEl)
      .setName('事件目录')
      .setDesc('事件面板的 Markdown 笔记存放在这里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/事件')
          .setValue(this.plugin.data.settings.eventRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.eventRoot = value.trim() || '小说/事件'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('场景目录')
      .setDesc('场景面板的 Markdown 笔记存放在这里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/场景')
          .setValue(this.plugin.data.settings.sceneRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.sceneRoot = value.trim() || '小说/场景'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('物品目录')
      .setDesc('物品面板的 Markdown 笔记存放在这里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/物品')
          .setValue(this.plugin.data.settings.itemRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.itemRoot = value.trim() || '小说/物品'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('角色状态文件')
      .setDesc('角色状态时间线数据保存在这个笔记的 mazi-character-state 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/角色状态.md')
          .setValue(this.plugin.data.settings.characterStateFile)
          .onChange(async (value) => {
            this.plugin.data.settings.characterStateFile =
              value.trim() || '小说/角色状态.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('码字统计文件')
      .setDesc('码字统计数据保存在这个笔记的 mazi-writing-stats 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/码字统计.md')
          .setValue(this.plugin.data.settings.writingStatsFile)
          .onChange(async (value) => {
            this.plugin.data.settings.writingStatsFile =
              value.trim() || '小说/码字统计.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('每日目标字数')
      .setDesc('写作首页的码字进度区用它计算今日目标完成度。默认 1000 字。')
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
      .setName('项目名')
      .setDesc('首页「今日概览」会显示「开始《项目名》第 X 天」。')
      .addText((text) =>
        text
          .setPlaceholder('示例项目')
          .setValue(this.plugin.data.settings.projectName)
          .onChange(async (value) => {
            this.plugin.data.settings.projectName = value.trim() || '示例项目'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('项目开始日期')
      .setDesc('格式 YYYY-MM-DD，用于计算「第 X 天」。留空则以你第一次打开首页那天作为第 1 天。')
      .addText((text) =>
        text
          .setPlaceholder('例如 2026-01-01')
          .setValue(this.plugin.data.settings.projectStartDate)
          .onChange(async (value) => {
            const v = value.trim()
            this.plugin.data.settings.projectStartDate = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('灵感速记文件')
      .setDesc('灵感卡片数据保存在这个笔记的 mazi-inspirations 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/灵感速记.md')
          .setValue(this.plugin.data.settings.inspirationFile)
          .onChange(async (value) => {
            this.plugin.data.settings.inspirationFile =
              value.trim() || '小说/灵感速记.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('今日待办文件')
      .setDesc('首页「今日待办」数据保存在这个笔记的 mazi-todos 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/今日待办.md')
          .setValue(this.plugin.data.settings.todoFile)
          .onChange(async (value) => {
            this.plugin.data.settings.todoFile =
              value.trim() || '小说/今日待办.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('故事节拍文件')
      .setDesc('故事节拍表数据保存在这个笔记的 mazi-beats 代码块里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/故事节拍.md')
          .setValue(this.plugin.data.settings.beatSheetFile)
          .onChange(async (value) => {
            this.plugin.data.settings.beatSheetFile =
              value.trim() || '小说/故事节拍.md'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('回收站目录')
      .setDesc('删除章节时移到这里（不直接彻底删除）。')
      .addText((text) =>
        text
          .setPlaceholder('小说/回收站')
          .setValue(this.plugin.data.settings.recycleBinRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.recycleBinRoot =
              value.trim() || '小说/回收站'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('历史快照目录')
      .setDesc('章节版本快照存放在这里（位于库内，可被同步；卸载插件不会丢失）。')
      .addText((text) =>
        text
          .setPlaceholder('小说/快照')
          .setValue(this.plugin.data.settings.snapshotRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.snapshotRoot =
              value.trim() || '小说/快照'
            this.save()
          })
      )

    new Setting(containerEl).setName('导出').setHeading()

    new Setting(containerEl)
      .setName('导出目录')
      .setDesc('按卷导出的 .txt 文件存放在这里。')
      .addText((text) =>
        text
          .setPlaceholder('小说/导出')
          .setValue(this.plugin.data.settings.exportRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.exportRoot =
              value.trim() || '小说/导出'
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('首行缩进空格数')
      .setDesc('设为 0 表示不缩进。网文通常 2 个全角空格。')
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
      .setName('章节标题前缀')
      .setDesc('如 "第 "，导出后变成 "第 1 章 章节名"。')
      .addText((text) =>
        text
          .setPlaceholder('第 ')
          .setValue(this.plugin.data.settings.exportChapterPrefix)
          .onChange(async (value) => {
            this.plugin.data.settings.exportChapterPrefix = value
            this.save()
          })
      )

    new Setting(containerEl).setName('地图').setHeading()

    new Setting(containerEl)
      .setName('地图目录')
      .setDesc('存放 .excalidraw.md 地图文件的文件夹。插件启动时会自动扫描。')
      .addText((text) =>
        text
          .setPlaceholder('小说/地图')
          .setValue(this.plugin.data.settings.mapRoot)
          .onChange(async (value) => {
            this.plugin.data.settings.mapRoot =
              value.trim() || '小说/地图'
            this.save()
            this.plugin.refreshViews()
          })
      )

    new Setting(containerEl).setName('输入补全').setHeading()

    new Setting(containerEl)
      .setName('启用输入补全')
      .setDesc('在正文里输入角色名、场景名、物品名、词条名或常用语时弹出候选。')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.completionEnabled !== false)
          .onChange(async (value) => {
            this.plugin.data.settings.completionEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('最少触发字数')
      .setDesc('输入几个字后才开始匹配。默认 2，设得太小会频繁弹窗。')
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
      .setName('常用语补全库')
      .setDesc('在正文里选中文字后右键「加入补全」，内容会写进这个笔记。')
      .addText((text) =>
        text
          .setPlaceholder('小说/补全短语.md')
          .setValue(this.plugin.data.settings.snippetFile)
          .onChange(async (value) => {
            this.plugin.data.settings.snippetFile =
              value.trim() || '小说/补全短语.md'
            this.save()
            this.plugin.refreshCompletionIndex()
          })
      )

    new Setting(containerEl).setName('写作引导').setHeading()

    new Setting(containerEl)
      .setName('启用无感引导轻提示')
      .setDesc(
        '保存角色等操作后，用几秒后自动消失的小提示给出写作建议（如名字太像、人物弧线）。' +
          '不抢焦点、不阻断写作，每条都能「不再提示」。关闭后只保留折叠的选填字段，不弹任何提示。'
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.guidanceHints !== false)
          .onChange(async (value) => {
            this.plugin.data.settings.guidanceHints = value
            this.save()
          })
      )

    new Setting(containerEl).setName('写作首页').setHeading()

    new Setting(containerEl)
      .setName('启动时打开写作首页')
      .setDesc(
        '每次打开 Obsidian 时自动显示写作首页（当前章节的进度、人物、伏笔聚合在一页）。' +
          '关闭后仍可通过左侧羽毛图标或命令「打开写作首页」进入。'
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.openHomeOnStartup !== false)
          .onChange(async (value) => {
            this.plugin.data.settings.openHomeOnStartup = value
            this.save()
          })
      )

    new Setting(containerEl).setName('AI 接入（实验性 · 默认关闭）').setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        '第一步只做「接入验证」：填好地址、模型、Key，点「测试连接」能收到回答即成功。' +
        '此阶段 AI 面板只做纯对话，不检索你的小说、不读写任何笔记。' +
        'API Key 存在 Obsidian 的 SecretStorage 中，不会写进插件的 data.json；' +
        '只有你显式启用并填了地址才会发起网络请求，关闭开关即完全不联网。'
    })

    new Setting(containerEl)
      .setName('启用 AI 接入')
      .setDesc('关闭时 AI 面板不会发起任何请求。默认关闭。')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('API 地址')
      .setDesc('OpenAI 兼容端点，例如 https://open.bigmodel.cn/api/paas/v4（可不带 /chat/completions）。')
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
      .setName('模型名称')
      .setDesc('例如 glm-4.5-flash。填错会返回空回答或模型不存在的错误。')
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
        'Key 存进 Obsidian SecretStorage，不写进 data.json。先填 Key 再点「保存 Key」；' +
          '本地端点（localhost / 127.0.0.1）可留空。'
      )
      .addText((text) => {
        text.inputEl.type = 'password'
        text.inputEl.setCssProps({ '--mazi-width': '260px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder('粘贴 Key 后点右侧按钮保存')
        text.inputEl.dataset.maziAiKey = '1'
      })
      .addButton((btn) =>
        btn.setButtonText('保存 Key').onClick(async () => {
          const input = containerEl.querySelector<HTMLInputElement>(
            'input[data-mazi-ai-key="1"]'
          )
          const key = input?.value.trim() ?? ''
          if (!key) {
            new Notice('请先粘贴 Key')
            return
          }
          const id = this.plugin.data.settings.aiSecretName || 'mazi-ai-key'
          try {
            this.app.secretStorage.setSecret(id, key)
            if (input) input.value = ''
            new Notice('API Key 已存入 Obsidian SecretStorage（未写进 data.json）')
          } catch (err) {
            new Notice(`保存 Key 失败：${(err as Error).message}`)
          }
        })
      )

    new Setting(containerEl)
      .setName('温度 / 最大输出')
      .setDesc('温度越低回答越稳定；长回答可调大最大输出。')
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
      .setName('测试连接')
      .setDesc(
        '发送一句「只回答 OK」验证地址 / 模型 / Key 是否配置正确。不写入任何笔记。'
      )
      .addButton((btn) =>
        btn.setButtonText('测试').onClick(async () => {
          const s = this.plugin.data.settings
          if (!s.aiBaseUrl.trim()) {
            new Notice('请先填写 API 地址')
            return
          }
          if (!s.aiModel.trim()) {
            new Notice('请先填写模型名称')
            return
          }
          const key = this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
          if (!key && !isLocalEndpoint(s.aiBaseUrl)) {
            new Notice('请先保存 API Key（本地端点可留空）')
            return
          }
          btn.setDisabled(true)
          btn.setButtonText('测试中…')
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
                { role: 'system', content: '只回答 OK。' },
                { role: 'user', content: '连接测试' }
              ]
            )
            new Notice(`连接成功：${reply.slice(0, 60)}`)
          } catch (err) {
            new Notice(`连接失败：${(err as Error).message}`, 8000)
          } finally {
            btn.setDisabled(false)
            btn.setButtonText('测试')
          }
        })
      )

    // ===== AI 记忆（v1.6.0）=====
    new Setting(containerEl).setName('AI 记忆（防止多轮后失忆）').setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        '项目记忆是一份库内 Markdown，每次对话都会注入，用来记住你的长期偏好、文风禁忌、既定设定和已否决的方案；' +
        '会话摘要只在该话题的早期消息滑出上下文（最近 20 条）后才会生成。' +
        '会话变长后，如果你问到「之前/上次/记不记得」，插件会自动回查当前话题的早期消息和 AI数据/AI对话/*.md 历史话题；' +
        '记忆变长时还会给出压缩候选，确认后才替换。这些资料不做向量化，只按文本拼进 system，成本可控且随时可以手改。'
    })

    new Setting(containerEl)
      .setName('启用项目记忆')
      .setDesc('关闭后不注入记忆文件，也不会自动创建它。默认开启。')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiMemoryEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiMemoryEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('记忆文件路径')
      .setDesc('库内相对路径，默认 <系统数据目录>/AI数据/AI记忆.md（留空即跟随系统数据目录）；也可以指向你自己的长期设定笔记。')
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
        btn.setButtonText('打开').onClick(async () => {
          // 先落盘再创建，避免刚改完路径就点「打开」拿到旧值
          await this.plugin.savePluginData()
          const file = await ensureMemoryFile(this.plugin)
          if (!file) {
            new Notice('记忆文件创建失败，请检查路径是否合法')
            return
          }
          await this.app.workspace.getLeaf(false).openFile(file)
        })
      )

    new Setting(containerEl)
      .setName('启用会话摘要')
      .setDesc(
        '某话题的早期消息累计滑出上下文 6 条以上时，额外调用一次模型把旧消息压缩成摘要（≤300 字），' +
          '之后每轮与项目记忆一起注入。失败会静默跳过，不影响正常回答。默认开启。'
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
      .setName('AI 自动提议写入记忆')
      .setDesc(
        '每轮 AI 回复后，额外调一次模型判断本轮是否有值得记住的偏好/设定/禁忌，最多提议 3 条。' +
          '不会自动写入，需要你点「确认写入」按钮才会追加到记忆文件对应分区（去重）。' +
          '提案失败静默跳过。默认开启。'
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
    new Setting(containerEl).setName('AI 写权限（预留开关）').setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        '写权限按级别逐步开放。当前只开放「记忆文件」：AI 给提案、你点确认后由插件写入；' +
        '其它范围先预留开关且固定关闭，当前版本不会执行，后续实现后才会生效。' +
        '正文、雪花卡、大纲笔记行、块ID 与卷章删除属于人工独占范围，不提供自动写入。'
    })

    new Setting(containerEl)
      .setName('L1：自动更新卷大纲状态')
      .setDesc('预留（未实现）。将来用于概要/情节/状态与 frontmatter 自动落库，当前固定关闭。')
      .addToggle((toggle) =>
        toggle
          .setValue(false)
          .setDisabled(true)
      )

    new Setting(containerEl)
      .setName('L2：设定卡候选确认写入')
      .setDesc('预留（未实现）。将来用于角色/场景/物品/事件/伏笔的候选确认落库，当前固定关闭。')
      .addToggle((toggle) =>
        toggle
          .setValue(false)
          .setDisabled(true)
      )

    // ===== 联网搜索（v1.5.3 插件侧检索）=====
    new Setting(containerEl).setName('联网搜索（互联网档）').setHeading()
    containerEl.createEl('div', {
      cls: 'mazi-settings-intro',
      text:
        '插件先自己检索网页，把标题、链接、摘要注入本轮上下文，回答末尾的来源清单也由插件生成，' +
        '不再依赖模型自带的联网能力（免费模型也能用）。' +
        '搜狗免费、国内可直连且相关性最好，默认选它；360 搜索作为备选；' +
        'DuckDuckGo 免费但多数国内网络需要代理；' +
        'Tavily / 博查需要单独 Key（Key 存 SecretStorage，不写进 data.json）。' +
        '默认关闭；只有切到「互联网」档且打开此开关才会发起检索。'
    })

    new Setting(containerEl)
      .setName('启用联网搜索')
      .setDesc('关闭时互联网档也不会联网，AI 会提示你先开启。默认关闭。')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.data.settings.aiWebEnabled === true)
          .onChange((value) => {
            this.plugin.data.settings.aiWebEnabled = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('检索引擎')
      .setDesc(
        '搜狗免 Key、国内可用且相关性最好；360 搜索作备选；DuckDuckGo 需海外网络。' +
          '搜狗触发验证码或返回空结果时会自动改用 360，并在面板里提示。'
      )
      .addDropdown((dd) =>
        dd
          .addOption('sogou', '搜狗 · 免费（推荐）')
          .addOption('so', '360 搜索 · 免费')
          .addOption('duckduckgo', 'DuckDuckGo · 免费（需海外网络）')
          .addOption('tavily', 'Tavily · 需 Key（有免费额度）')
          .addOption('bocha', '博查 · 需 Key')
          .setValue(this.plugin.data.settings.aiWebProvider || 'sogou')
          .onChange((value) => {
            this.plugin.data.settings.aiWebProvider = value
            this.save()
          })
      )

    new Setting(containerEl)
      .setName('Tavily API Key')
      .setDesc('只在引擎选 Tavily 时需要。Key 存 SecretStorage，不写进 data.json；已保存则留空。')
      .addText((text) => {
        text.inputEl.type = 'password'
        text.inputEl.setCssProps({ '--mazi-width': '260px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder('粘贴 Key 后点右侧按钮保存')
        text.inputEl.dataset.maziTavilyKey = '1'
      })
      .addButton((btn) =>
        btn.setButtonText('保存 Key').onClick(() => {
          const input = containerEl.querySelector<HTMLInputElement>(
            'input[data-mazi-tavily-key="1"]'
          )
          const key = input?.value.trim() ?? ''
          if (!key) {
            new Notice('请先粘贴 Tavily Key')
            return
          }
          try {
            this.app.secretStorage.setSecret(
              this.plugin.data.settings.aiTavilySecretName || 'mazi-tavily-key',
              key
            )
            if (input) input.value = ''
            new Notice('Tavily Key 已存入 SecretStorage')
          } catch (err) {
            new Notice(`保存 Key 失败：${(err as Error).message}`)
          }
        })
      )

    new Setting(containerEl)
      .setName('博查 API Key')
      .setDesc('只在引擎选博查时需要。Key 存 SecretStorage，不写进 data.json；已保存则留空。')
      .addText((text) => {
        text.inputEl.type = 'password'
        text.inputEl.setCssProps({ '--mazi-width': '260px' })
        text.inputEl.addClass('mazi-v-width')
        text.setPlaceholder('粘贴 Key 后点右侧按钮保存')
        text.inputEl.dataset.maziBochaKey = '1'
      })
      .addButton((btn) =>
        btn.setButtonText('保存 Key').onClick(() => {
          const input = containerEl.querySelector<HTMLInputElement>(
            'input[data-mazi-bocha-key="1"]'
          )
          const key = input?.value.trim() ?? ''
          if (!key) {
            new Notice('请先粘贴博查 Key')
            return
          }
          try {
            this.app.secretStorage.setSecret(
              this.plugin.data.settings.aiBochaSecretName || 'mazi-bocha-key',
              key
            )
            if (input) input.value = ''
            new Notice('博查 Key 已存入 SecretStorage')
          } catch (err) {
            new Notice(`保存 Key 失败：${(err as Error).message}`)
          }
        })
      )
  }
}
