/**
 * 项目结构定义（纯逻辑，不依赖 Obsidian 运行时）。
 *
 * 把「哪些目录属于项目」「哪些文件是插件系统数据」「清空时允许删哪些路径」
 * 集中到一处，避免初始化向导 / 设置页 / 重置流程各写一份名单而漏项或误删。
 * 旧配置的路径仍是完整 vault 路径（如 `小说/伏笔.md`），保持向后兼容；
 * projectRoot 只作为「生成模板」和「重置边界」使用，不在读取时做拼接。
 */
import type { MaziSettings } from './settings'
import type { Language } from './i18n'
import { systemReadmeContentEn } from './i18n/readmeEn'

export type ProjectMode = 'trial' | 'formal'

export const DEFAULT_PROJECT_ROOT = '小说'
/** 系统数据目录名（放在流程末尾，带序号前缀以固定显示顺序） */
export const DEFAULT_SYSTEM_DIR = '11-系统数据'

/** 使用说明文档名：与示例导览合并后，唯一的用户文档放在项目根目录 */
export const SYSTEM_README_NAME = '示例导览.md'
/** 英文界面下同一篇用户文档的文件名（中文名仍是旧项目兼容契约） */
export const SYSTEM_README_NAME_EN = 'Sample Guide.md'
/** 说明文档版本：升级模板后 +1，旧文档会在初始化 / 手动刷新时自动更新 */
export const SYSTEM_README_VERSION = 17

/** 按当前界面语言取唯一用户文档的文件名 */
export function systemReadmeName(lang: Language = 'zh'): string {
  return lang === 'en' ? SYSTEM_README_NAME_EN : SYSTEM_README_NAME
}

/** 旧版导览标题（用于识别插件生成的文档，不碰用户手写笔记） */
export const LEGACY_README_TITLE_RE = /^#\s*🧭\s*(?:示例导览|Sample Walkthrough)/m

/**
 * 使用说明里统一使用的假想示例项目。
 * 说明文档是通用手册，不写入任何用户真实配置（项目名、目标、日期、自定义路径等），
 * 避免私人测试数据被固化进文档、随库同步或分发。
 */
export const EXAMPLE_PROJECT = {
  name: '示例项目',
  mode: '体验模式',
  totalWordGoal: '500,000',
  plannedChapters: '120',
  dailyGoal: '2,000',
  startDate: '2026-01-01'
} as const

/** 插件自己维护的数据文件（用户不需要手写） */
export const SYSTEM_FILE_KEYS = [
  'timelineFile',
  'foreshadowingFile',
  'snowflakeFile',
  'snowflakeCanvasFile',
  'characterStateFile',
  'writingStatsFile',
  'inspirationFile',
  'todoFile',
  'beatSheetFile',
  'snippetFile'
] as const

/**
 * 插件管理的项目目录，按写作流程先后排序（与 buildProjectPaths 的序号前缀一致）。
 * 顺序：大纲 → 设定 → 角色 → 素材 → 正文 → 场景 → 物品 → 事件 → 地图
 *       → 雪花 → 系统数据 → 导出 → 快照 → 回收站
 */
export const PROJECT_FOLDER_KEYS = [
  'outlineRoot',
  'dictionaryRoot',
  'characterFolder',
  'assetFolder',
  'chapterRoot',
  'sceneRoot',
  'itemRoot',
  'eventRoot',
  'mapRoot',
  'snowflakeFolder',
  'systemRoot',
  'exportRoot',
  'snapshotRoot',
  'recycleBinRoot'
] as const

export type SystemFileKey = (typeof SYSTEM_FILE_KEYS)[number]
export type ProjectFolderKey = (typeof PROJECT_FOLDER_KEYS)[number]

/** 每个系统数据文件在界面上的用途说明 */
export const SYSTEM_FILE_LABELS: Record<SystemFileKey, string> = {
  timelineFile: '时间线数据',
  foreshadowingFile: '伏笔数据',
  snowflakeFile: '雪花画布结构',
  snowflakeCanvasFile: '雪花 Canvas 文件',
  characterStateFile: '角色状态时间线',
  writingStatsFile: '码字统计历史',
  inspirationFile: '灵感速记',
  todoFile: '今日待办',
  beatSheetFile: '故事节拍表',
  snippetFile: '常用语补全库'
}

/** 每个系统数据文件应该在哪个面板里修改（写进使用说明） */
export const SYSTEM_FILE_PANELS: Record<SystemFileKey, string> = {
  timelineFile: '时间线面板',
  foreshadowingFile: '伏笔面板',
  snowflakeFile: '雪花画布',
  snowflakeCanvasFile: '雪花画布（同步生成）',
  characterStateFile: '角色状态时间线',
  writingStatsFile: '写作首页（保存章节时自动记录）',
  inspirationFile: '灵感速记 / 首页',
  todoFile: '首页「今日待办」',
  beatSheetFile: '故事节拍表',
  snippetFile: '常用语补全'
}

export const PROJECT_FOLDER_LABELS: Record<ProjectFolderKey, string> = {
  outlineRoot: '大纲',
  dictionaryRoot: '设定词条',
  characterFolder: '角色笔记',
  assetFolder: '素材（头像 / 插图 / 图片）',
  chapterRoot: '正文（卷 / 章）',
  sceneRoot: '场景',
  itemRoot: '物品',
  eventRoot: '事件',
  mapRoot: '地图',
  snowflakeFolder: '雪花手稿',
  systemRoot: '系统数据（插件维护）',
  exportRoot: '导出结果',
  snapshotRoot: '历史快照',
  recycleBinRoot: '章节回收站'
}

/** 去空白、统一斜杠、去掉首尾斜杠；不改变 vault 内相对路径语义 */
export function normalizeVaultPath(path: string): string {
  return (path || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '')
}

/**
 * 项目根目录安全校验：绝不允许把删除边界指向库根、配置目录、
 * 以点开头的隐藏目录或带上级跳转的路径。
 */
export function isSafeProjectRoot(path: string): boolean {
  const p = normalizeVaultPath(path)
  if (!p || p === '.' || p.includes('..') || p.includes(':') || p.startsWith('/')) {
    return false
  }
  const segments = p.split('/')
  if (segments.some((s) => !s || s.startsWith('.') || s === '.')) return false
  const first = segments[0].toLowerCase()
  if (first === 'obsidian' || first.startsWith('.')) return false
  return true
}

/**
 * 新项目英文目录模板：只对「首次初始化」生效，结果写入 settings 后固定下来。
 * 已建项目的路径设置不会被改写（切换界面语言也不会触发目录重命名）。
 * 固定契约名（AI数据、大纲.md、示例导览.md、mazi-* 块标识）不随语言变化。
 */
const EN_FOLDER_SUFFIXES: Record<ProjectFolderKey, string> = {
  outlineRoot: '01-Outline',
  dictionaryRoot: '02-Settings',
  characterFolder: '03-Characters',
  assetFolder: '04-Assets',
  chapterRoot: '05-Chapters',
  sceneRoot: '06-Scenes',
  itemRoot: '07-Items',
  eventRoot: '08-Events',
  mapRoot: '09-Maps',
  snowflakeFolder: '10-Snowflake',
  systemRoot: '11-System Data',
  exportRoot: '12-Export',
  snapshotRoot: '13-Snapshots',
  recycleBinRoot: '14-Recycle Bin'
}

const EN_SYSTEM_FILE_NAMES: Record<SystemFileKey, string> = {
  timelineFile: 'Timeline.md',
  foreshadowingFile: 'Foreshadowing.md',
  snowflakeFile: 'Snowflake.md',
  snowflakeCanvasFile: 'Snowflake.canvas',
  characterStateFile: 'CharacterState.md',
  writingStatsFile: 'WritingStats.md',
  inspirationFile: 'Inspiration.md',
  todoFile: 'Todo.md',
  beatSheetFile: 'BeatSheet.md',
  snippetFile: 'Snippets.md'
}

/**
 * 按项目根目录生成整套路径设置（仅初始化 / 重置时调用）。
 * 目录名带两位数字前缀，按写作流程排序，使文件管理器里自然按序显示；
 * 只影响新项目，旧项目的既有路径设置不会被改写。
 * lang='en' 时生成英文子目录与系统文件名，用于英文界面的新项目初始化。
 */
export function buildProjectPaths(
  root: string,
  systemDir: string = DEFAULT_SYSTEM_DIR,
  lang: Language = 'zh'
): Partial<MaziSettings> {
  const r = normalizeVaultPath(root) || DEFAULT_PROJECT_ROOT
  const effectiveSystemDir = lang === 'en' && systemDir === DEFAULT_SYSTEM_DIR
    ? EN_FOLDER_SUFFIXES.systemRoot
    : normalizeVaultPath(systemDir) || DEFAULT_SYSTEM_DIR
  const sys = `${r}/${effectiveSystemDir}`
  if (lang === 'en') {
    const paths: Record<string, string> = { projectRoot: r, systemRoot: sys }
    for (const key of PROJECT_FOLDER_KEYS) {
      if (key === 'systemRoot') continue
      paths[key] = `${r}/${EN_FOLDER_SUFFIXES[key]}`
    }
    for (const key of SYSTEM_FILE_KEYS) {
      paths[key] = `${sys}/${EN_SYSTEM_FILE_NAMES[key]}`
    }
    return paths as Partial<MaziSettings>
  }
  return {
    projectRoot: r,
    outlineRoot: `${r}/01-大纲`,
    dictionaryRoot: `${r}/02-设定`,
    characterFolder: `${r}/03-角色`,
    assetFolder: `${r}/04-素材`,
    chapterRoot: `${r}/05-正文`,
    sceneRoot: `${r}/06-场景`,
    itemRoot: `${r}/07-物品`,
    eventRoot: `${r}/08-事件`,
    mapRoot: `${r}/09-地图`,
    snowflakeFolder: `${r}/10-雪花`,
    systemRoot: sys,
    exportRoot: `${r}/12-导出`,
    snapshotRoot: `${r}/13-快照`,
    recycleBinRoot: `${r}/14-回收站`,
    timelineFile: `${sys}/时间线.md`,
    foreshadowingFile: `${sys}/伏笔.md`,
    snowflakeFile: `${sys}/雪花.md`,
    snowflakeCanvasFile: `${sys}/雪花.canvas`,
    characterStateFile: `${sys}/角色状态.md`,
    writingStatsFile: `${sys}/码字统计.md`,
    inspirationFile: `${sys}/灵感速记.md`,
    todoFile: `${sys}/今日待办.md`,
    beatSheetFile: `${sys}/故事节拍.md`,
    snippetFile: `${sys}/补全短语.md`
  }
}

export function projectFolderPaths(settings: MaziSettings): string[] {
  const out: string[] = []
  for (const key of PROJECT_FOLDER_KEYS) {
    const p = normalizeVaultPath(String(settings[key] ?? ''))
    if (p) out.push(p)
  }
  return Array.from(new Set(out))
}

export function systemFilePaths(settings: MaziSettings): string[] {
  const out: string[] = []
  for (const key of SYSTEM_FILE_KEYS) {
    const p = normalizeVaultPath(String(settings[key] ?? ''))
    if (p) out.push(p)
  }
  return Array.from(new Set(out))
}

export function isWithinProject(path: string, root: string): boolean {
  const r = normalizeVaultPath(root)
  const p = normalizeVaultPath(path)
  if (!r || !p) return false
  return p === r || p.startsWith(`${r}/`)
}

/**
 * 清空项目时允许删除的路径。
 * 硬性边界：只返回 projectRoot 之内的路径，且绝不返回根目录本身；
 * 这样即使用户把某个路径设置成库外的绝对路径，也不会被误删。
 */
export function resetTargetPaths(settings: MaziSettings): string[] {
  const root = normalizeVaultPath(settings.projectRoot || DEFAULT_PROJECT_ROOT)
  if (!isSafeProjectRoot(root)) return []
  const all = [
    ...projectFolderPaths(settings),
    ...systemFilePaths(settings)
  ]
  const safe = all.filter(
    (p) => p !== root && isWithinProject(p, root) && p.split('/').length >= 2
  )
  // 先删深层，再删浅层（vault.trash(folder) 会递归删除子树）
  return Array.from(new Set(safe)).sort((a, b) => b.length - a.length)
}

/**
 * 使用说明文档的完整路径：与示例导览合并后放在项目根目录，方便用户第一眼看到。
 * 兼容旧配置：老版本把说明放在 systemRoot 下，那里若还留着旧「说明.md」，
 * 会在初始化时由 ProjectService 清理，这里只认新的唯一位置。
 */
export function systemReadmePath(
  settings: Partial<MaziSettings>,
  lang: Language = 'zh'
): string {
  const name = systemReadmeName(lang)
  const s = settings as unknown as Record<string, unknown>
  const root = normalizeVaultPath(String(s.projectRoot ?? ''))
  if (root) return `${root}/${name}`
  // 兜底：老配置缺 projectRoot 时，尝试从章节根反推
  // 兼容老目录「/正文」与新目录「/05-正文」「/05-Chapters」两种结尾
  const chapterRoot = normalizeVaultPath(String(s.chapterRoot ?? ''))
  const chapterMatch = /^(.*\/)(?:\d+-)?(?:正文|Chapters)$/.exec(chapterRoot)
  if (chapterMatch) {
    return `${chapterMatch[1]}${name}`
  }
  return ''
}

/** 读取说明文档自带版本号；旧文档或用户手写笔记返回 0 */
export function readmeDocVersion(content: string): number {
  const m = /^mazi-doc-version:\s*(\d+)\s*$/m.exec(content || '')
  return m ? Number(m[1]) : 0
}

/** 是否由插件生成：避免把用户自己写的笔记当成插件文档覆盖掉 */
export function isGeneratedReadme(content: string): boolean {
  return /^mazi-type:\s*system-readme\s*$/m.test(content || '')
}

/**
 * 生成「通用使用手册」。
 * 全文只用一套假想示例项目与插件默认目录来讲解，绝不读取或写入当前项目的
 * 真实配置（项目名、字数目标、开始日期、自定义路径等），因此：
 * - 任何库生成的说明内容完全相同，不会夹带私人数据；
 * - 文档稳定可分发，用户改设置也不会让说明「过期」；
 * - 想看自己的实际配置，请到插件设置页查看（文中有明确指引）。
 * 用数组逐行拼装：文档里大量 Markdown 行内代码反引号，模板字符串反而难维护。
 */
export function systemReadmeContent(
  pluginVersion = '',
  guideIntro = '',
  lang: Language = 'zh'
): string {
  if (lang === 'en') return systemReadmeContentEn(pluginVersion, guideIntro)
  // 固定用默认目录结构做示例，不读 settings，避免带入用户自定义的私有路径；
  // 英文界面下用英文目录模板，使手册里的路径与新建项目一致。
  const defaults = buildProjectPaths(DEFAULT_PROJECT_ROOT, DEFAULT_SYSTEM_DIR, lang) as unknown as Record<string, string>
  const pathOf = (key: ProjectFolderKey | SystemFileKey): string =>
    normalizeVaultPath(defaults[key] || '')
  const q = (s: string): string => '`' + s + '`'
  const ex = EXAMPLE_PROJECT
  const ver = pluginVersion ? ' v' + pluginVersion : ''

  // guideIntro 是「示例导览」正文（依赖当前项目的真实路径），由调用方生成后传入；
  // 没有示例时传空串，文档就是纯使用手册。两种情况都是同一个文件、同一份 frontmatter。
  const introLines: string[] = guideIntro.trim()
    ? [guideIntro.trim(), '', '---', '']
    : []

  const lines: string[] = [
    '---',
    'mazi-type: system-readme',
    'mazi-doc-version: ' + SYSTEM_README_VERSION,
    '---',
    '',
    ...introLines,
    '## 📖 使用说明（通用手册）',
    '',
    '> [!warning] 系统数据目录是数据区，不要手动改动',
    '> 项目中的「' + q(pathOf('systemRoot')) + '」等目录里的 `.md` / `.canvas` 由插件自动维护，内部含 `mazi-*` JSON 代码块。',
    '> **请通过插件面板修改数据，不要直接改写这些代码块**，否则可能让面板读不出数据。',
    '> 它们仍是普通 Markdown，可被 Obsidian Sync / git / 网盘同步；卸载插件也不会丢失稿件。',
    '',
    '> [!info] 这是一份通用手册，文中全部是示例',
    '> 下文出现的《' + ex.name + '》、字数目标、章节数、日期、目录名**都是演示用的假想示例**，',
    '> 与你的实际项目无关，插件也不会读取或写入你库里的任何项目配置。',
    '> 想知道自己项目的值，请到「设置 → 第三方插件 → 码字助手」查看；',
    '> 本文所有命令、目录结构与操作方式对任何项目都一样适用。',
    '',
    '本篇以虚构的《' + ex.name + '》为例，讲清目录、面板、命令、设置、工作流与排查。',
    '按 `Ctrl+P` 搜「打开使用说明」可随时回来；内容改乱了可在设置页点「重新生成说明」。',
    '',
    '## 目录',
    '',
    '- [[#一、三分钟上手]]',
    '- [[#二、示例项目配置]]',
    '- [[#三、目录地图]]',
    '- [[#四、系统数据文件清单]]',
    '- [[#五、写作首页看什么]]',
    '- [[#六、常用工作流]]',
    '- [[#七、命令速查]]',
    '- [[#八、设置项速查]]',
    '- [[#九、数据安全与备份]]',
    '- [[#十、常见问题]]',
    '',
    '## 一、三分钟上手',
    '',
    '1. **开首页**：`Ctrl+P` → 「打开写作首页」。首页是总驾驶舱，所有全书级信息都在这里。',
    '2. **建章节**：`Ctrl+P` → 「打开章节树」→ 新建卷 → 新建章。正文写在 ' + q(pathOf('chapterRoot') + '/<卷>/<章>.md') + '。',
    '3. **直接写**：保存后字数自动写进 frontmatter，左侧文件管理器立刻显示每章字数、卷汇总和全书汇总。',
    '4. **顺手记**：灵感用「记录灵感」，待办在首页直接勾，伏笔在「伏笔面板」登记、写完再回收。',
    '5. **看进度**：热力图、今日概览、全书规划会随保存自动更新，不用手动刷新。',
    '6. **忘了怎么用**：回到本篇，或在命令面板里搜关键词（所有功能都有对应命令）。',
    '',
    '> [!tip] 先随便试，再正式开写',
    '> 体验模式里可以随意点、随意写。等摸清功能后，用设置页的「清空并重来」重置一次，',
    '> 再跑初始化向导切到正式写作。清空前会列出真实清单，文件进操作系统回收站，仍可找回。',
    '',
    '## 二、示例项目配置',
    '',
    '下表是**演示用的假想示例**，用来说明向导会收集哪些信息、各字段会在哪里用到；',
    '这些数字与你的项目无关，插件也不会把它们写进你的稿子。',
    '',
    '| 项目 | 示例值 |',
    '| --- | --- |',
    '| 项目名 | 《' + ex.name + '》（虚构示例） |',
    '| 项目根目录 | ' + q(DEFAULT_PROJECT_ROOT) + '（默认结构） |',
    '| 项目模式 | ' + ex.mode + '（示例） |',
    '| 全书总字数目标 | ' + ex.totalWordGoal + ' 字（示例） |',
    '| 计划章节数 | ' + ex.plannedChapters + ' 章（示例） |',
    '| 每日目标字数 | ' + ex.dailyGoal + ' 字（示例） |',
    '| 项目开始日期 | ' + ex.startDate + '（示例） |',
    '| 系统数据目录 | ' + q(pathOf('systemRoot')) + '（默认结构） |',
    '',
    '你的真实配置请在「设置 → 第三方插件 → 码字助手 → 项目与初始化」查看或修改；',
    '下面第三章的目录、第四章的文件路径一律用**插件默认目录**举例，若你改过路径，以文件管理器里的实际名称为准。',
    '',
    '## 三、目录地图',
    '',
    '| 目录 | 用途 | 能不能手写 |',
    '| --- | --- | --- |'
  ]

  const editable: Record<ProjectFolderKey, string> = {
    outlineRoot: '✅ 大纲，自由写（「大纲笔记」子目录由插件维护）',
    dictionaryRoot: '✅ 设定词条，自由写',
    characterFolder: '✅ 角色笔记，自由写',
    assetFolder: '✅ 头像 / 插图 / 图片，自由放入',
    chapterRoot: '✅ 正文写这里（卷 = 子文件夹，章 = .md）',
    sceneRoot: '✅ 场景笔记，自由写',
    itemRoot: '✅ 物品笔记，自由写',
    eventRoot: '✅ 事件笔记，自由写',
    mapRoot: '⚙️ 地图数据，插件维护',
    snowflakeFolder: '✅ 雪花手稿，自由写',
    systemRoot: '⚙️ 插件数据，勿手动改动',
    exportRoot: '📤 导出的 .txt，可自由取用',
    snapshotRoot: '⚙️ 章节历史快照，插件维护',
    recycleBinRoot: '⚙️ 右键菜单「移到回收站」的落点，勿手动改写'
  }
  for (const key of PROJECT_FOLDER_KEYS) {
    lines.push('| ' + q(pathOf(key)) + ' | ' + PROJECT_FOLDER_LABELS[key] + ' | ' + editable[key] + ' |')
  }

  lines.push(
    '',
    '## 四、系统数据文件清单',
    '',
    '这些文件里的数据都放在 `mazi-*` 代码块中。**请在对应面板里增删改**，不要直接编辑代码块。',
    '',
    '| 文件 | 存什么 | 在哪儿改 |',
    '| --- | --- | --- |'
  )
  for (const key of SYSTEM_FILE_KEYS) {
    lines.push('| ' + q(pathOf(key)) + ' | ' + SYSTEM_FILE_LABELS[key] + ' | ' + SYSTEM_FILE_PANELS[key] + ' |')
  }
  lines.push(
    '',
    '> [!info] 使用说明在哪？',
    '> 就是你现在看到的这篇——项目根目录下的 `' + DEFAULT_PROJECT_ROOT + '/' + SYSTEM_README_NAME + '`，不在系统数据目录里。',
    '> 不想在左侧文件树里看到系统数据这一坨？',
    '> 设置页「在文件管理器中隐藏系统数据目录」打开即可（默认关闭，怕你找不到数据）。',
    '> 隐藏后仍可用 `Ctrl+P` → 「打开使用说明」回来，数据照常同步。',
    '',
    '## 五、写作首页看什么',
    '',
    '| 区块 | 内容 |',
    '| --- | --- |',
    '| 码字热力图 | 近 53 周（最后一列是本周）的每日码字强度，悬停看当日字数；顶部按自然年显示「今年已码字 X 天共 X 字」，底部有「少 / 多」色阶。格子随侧栏宽度自动缩放，始终铺满整栏。 |',
    '| 今日概览 | 日期、星期、「开始《' + ex.name + '》第 X 天」（实际显示你的项目名）；四张统计卡（全书总字数 / 今日新增 / 本周新增 / 连续打卡）；唯一一条今日目标进度条；按周汇总；⚙目标 与 ↻重算。 |',
    '| 今日待办 | 直接勾选、增删当天要写的事。 |',
    '| 待补全清单 | 自动检测还没填全的地方：章节信息缺 POV 视角 / 出场角色 / 涉及场景 / 涉及物品，角色 / 场景 / 物品 / 事件库还是空的，或被章节点名的角色缺定位简介、场景 / 物品 / 事件缺关联人物。点任务直接弹出对应输入面板，补全后自动消失；「×」只隐藏提醒、不改数据。 |',
    '| 全书规划 | 完成度进度条、章节进度、平均每章字数、最长 / 最短、未达标章数，并按近 30 天日均推算完稿日。 |',
    '| 章节字数分布 | 逐章条形，点击某一章直接跳过去继续写。 |',
    '| 正在写 / 本章相关信息 | 当前章节标题（点击回到该章）、本章字数、本章伏笔、出场角色，以及角色 / 场景 / 物品快捷跳转。 |',
    '',
    '热力图、今日概览、今日待办、待补全清单、全书规划是**全书级面板**：哪怕一章没写、刚清空、或只打开了一篇设定笔记，也照样显示；单个面板出错只会跳过它，不会让整页空白。',
    '',
    '## 六、常用工作流',
    '',
    '### 1. 新建一卷一章',
    '',
    '「打开章节树」→ 新建卷（一个子文件夹）→ 卷内新建章节 → 直接写。章节树卷头会显示 `N 章 · M 字`。',
    '',
    '每章的概要 / 情节 / 伏笔 / 状态不在正文里写，而是集中记在「大纲目录」下本卷同名子目录里的 `大纲.md`：',
    '「章节大纲」看板点卡片上的「写大纲」，或章节树卷头点「📄 本卷大纲」通看整卷。',
    '正文目录里只有正文，导出成书不会带上大纲设定；章节正文 frontmatter 里的「设定总览」只是通往本卷大纲的入口。',
    '',
    '### 1.5 幕布式大纲笔记（先想清楚再建章）',
    '',
    '「章节大纲」页点「📝 新建大纲笔记」，或在命令面板搜「打开大纲笔记」。它像幕布一样用缩进组织文字大纲：',
    'Tab 缩进、Shift+Tab 反缩进、Enter 新建同级、空行 Backspace 删除；工具栏可一键切到只读导图看结构（滚轮缩放、拖拽平移、双击节点回到编辑）。',
    '每篇笔记是 ' + q(pathOf('outlineRoot') + '/大纲笔记/<笔记名>.md') + ' 里的普通列表，裸 md 也能直接读改。',
    '写好的块想变成章：悬停块点「＋章」单个转，或用工具栏「批量转章节」一次选卷、按笔记顺序把全部未转换的块转成章节。建章会自动生成章节正文（块文字作开篇草稿）、写入卷大纲概要、并在章节 frontmatter 的「大纲块」字段留下指回该块的链接；块尾会出现「→ [[章节名]]」溯源标记，再点则直接打开该章。重复点不会重复建章。',
    '**块只写章名，概要放子块**：这是最省心的写法。如果块写成「雨夜：沈砚在渡口遇见旧人。」，转章节时会自动把冒号 / 句号前当作章名、后面当作概要（正文首行写「本章概要：…」）；但拆分会做长度保护，超过 30 字的整段仍原样作标题，所以最好还是把概要写成子块。',
    '**选卷弹窗可就地新建卷**：长篇分卷时，点选卷弹窗里的「＋ 新建卷…」输入卷名即可直接建卷并选用，不必先退出到章节树。生成的章节 frontmatter 会写入「章节」字段（纯标题），与章节树手动新建、示例数据保持一致。',
    '**单向流程，转换即交接**：大纲笔记是设计期工具，章节一旦生成，「顺序与内容」就以章节大纲为唯一真源——之后在章节树里拖动排序、改名、改正文，都不会回写大纲笔记；反过来在笔记里改文字或拖动块，也不会改动章节。已转换块只作溯源记录，如需修改请到章节大纲里做。工具栏「刷新」可从磁盘重新载入当前笔记（先保存当前编辑），用于核对外部改动。',
    '',
    '### 2. 埋伏笔、按时回收',
    '',
    '「打开伏笔面板」登记伏笔（写明计划在哪一章回收）；写完后把状态改成已回收。首页「这一章的相关信息」会显示本章待回收伏笔。',
    '登记伏笔有三种方式：右栏顶部「＋」直接新建（描述手写，来源章节可点选，默认带上当前打开的章节）、在正文里选中文字右键「加入伏笔」、或从章节大纲的伏笔字段登记。回收时可选择回收章节，选择器只列正文卷下的真实章节，不会混入快照等其它文件。',
    '',
    '### 3. 设定词条与自动链接',
    '',
    '在「设定/词条」「角色卡片」「事件 / 场景 / 物品」面板里建好笔记后，用「扫描正文并转成链接」把正文里出现的人名、场景、物品转成库内链接。',
    '',
    '### 4. 版本快照与回滚',
    '',
    '保存章节时会自动记录快照；也可 `Ctrl+P` → 「手动保存当前章节快照」。',
    '要找回旧稿，最快的是在章节树 / 章节大纲卡片上 hover 出 **⏱ 历史版本**按钮（卡片右键菜单里也有），或在正文编辑器里右键 →「查看历史版本」；`Ctrl+P` → 「查看当前章节历史版本」同样可打开。弹窗里可对比差异、恢复到任一旧稿（恢复前会自动再存一份当前版本兜底）。每章最多保留 20 份，超出自动清理最旧的。',
    '快照放在 ' + q(pathOf('snapshotRoot')) + '，是库内普通文件，可被同步。',
    '',
    '### 5. 删除章节与恢复',
    '',
    '想让章节进插件回收站，请在文件管理器右键菜单点「移到回收站（码字助手）」，或在章节树 / 章节大纲卡片的右键菜单（或 🗑 按钮）操作；文件移到 ' + q(pathOf('recycleBinRoot')) + '，用「打开章节回收站」恢复。',
    '系统 Delete 键与 Obsidian 原生「删除」不接管，完全交还 Obsidian——它们会把文件送进操作系统回收站，与插件回收站是两回事。',
    '插件回收站里的文件**永久保留**，不自动清理；空间由你决定何时用「清空回收站」或单条「彻底删除」释放。',
    '',
    '### 6. 导出交付',
    '',
    '`Ctrl+P` → 「导出当前卷」或「导出全书为单个 txt」，结果在 ' + q(pathOf('exportRoot')) + '。首行缩进空格数、章节标题前缀都在设置页「导出」里调。',
    '',
    '### 7. 灵感、待办、常用语',
    '',
    '「记录灵感」随手记点子；「管理常用语补全」把高频短语加进输入补全；待办直接在首页维护。',
    '',
    '### 8. 地图与场景钉点',
    '',
    '「打开地图面板」可给场景加钉点。该功能依赖 **Excalidraw** 插件；未安装或接口变化时会自动降级成普通 Markdown 笔记并给出提示，不影响其他功能。',
    '',
    '### 9. 换一台设备继续写',
    '',
    '整个库目录（含 ' + q(pathOf('chapterRoot')) + ' 与 ' + q(pathOf('systemRoot')) + '）用 Obsidian Sync / git / 网盘同步即可。数据全在库内，不依赖插件安装目录。',
    '',
    '## 七、命令速查',
    '',
    '按 `Ctrl+P` 打开命令面板，直接搜下面的名字。',
    '',
    '| 想做的事 | 命令 |',
    '| --- | --- |',
    '| 打开总驾驶舱 | `打开写作首页` |',
    '| 管理章节 | `打开章节树`、`编辑当前章节元数据`、`打开章节元数据总览` |',
    '| 看本篇说明 | `打开使用说明`、`重新生成使用说明` |',
    '| 角色与设定 | `新建角色`、`打开角色卡片`、`打开关系图谱`、`打开组织架构看板`、`打开设定/词条` |',
    '| 剧情结构 | `打开章节大纲`、`打开大纲笔记（幕布式）`、`打开故事节拍表`、`打开时间线`、`打开伏笔面板`、`打开雪花写作（四向树）` |',
    '| 世界观 | `打开事件面板`、`打开场景面板`、`打开物品面板`、`打开角色状态时间线`、`打开地图面板` |',
    '| 记录 | `记录灵感`、`打开灵感速记`、`管理常用语补全`、`扫描正文并转成链接` |',
    '| 版本与导出 | `手动保存当前章节快照`、`查看当前章节历史版本`、`立即记录码字快照`、`导出当前卷`、`导出全书为单个 txt` |',
    '| 清理 | `打开章节回收站`、`打开一致性检查`、`清理孤儿快照文件夹` |',
    '| 项目 | `初始化 / 修改写作项目`、`清空项目并重新初始化` |',
    '| 面板导航 | `返回上一处面板`、`前进到下一处面板` |',
    '',
    '## 八、设置项速查',
    '',
    '「设置 → 第三方插件 → 码字助手」里按分区排列：',
    '',
    '- **项目与初始化**：初始化向导、清空并重来、全书总字数目标、计划章节数、项目模式',
    '- **系统数据**：打开系统数据文件时提醒、在文件管理器中隐藏系统数据目录、整理系统数据文件、打开 / 重新生成使用说明、全部路径清单',
    '- **角色 / 时间线 / 伏笔 / 雪花**：各自的数据文件与目录、正文小标题、雪花 Canvas 文件',
    '- **章节树**：章节根目录、字数字段名、文件管理器显示章节数字数',
    '- **设定 / 事件 / 场景 / 物品**：各自的笔记目录',
    '- **统计与记录**：码字统计文件、每日目标字数、项目名、项目开始日期、灵感速记 / 今日待办 / 故事节拍文件',
    '- **回收站与快照**：回收站目录、历史快照目录（回收站文件永久保留，手动清理）',
    '- **导出**：导出目录、首行缩进空格数、章节标题前缀',
    '- **地图**：地图目录',
    '',
    '## 九、数据安全与备份',
    '',
    '- **删除与回收站**：想移入插件回收站，请用右键菜单的「移到回收站（码字助手）」；系统删除键交还 Obsidian。回收站文件永久保留、可恢复，只有你手动彻底删除才会消失。',
    '- **清空保护**：「清空并重来」只删项目根目录**之内**白名单里的路径，库外笔记一律不动；执行前列出真实清单，正式模式或字数较多时还要输入项目名确认；文件进**操作系统回收站**，可找回。',
    '- **历史快照**：每章最多 20 份，放在库内，可回滚、可同步；章节改名 / 移动时快照目录会跟着改名，不会留下孤儿。若历史原因残留了「找不到对应章节」的旧快照文件夹，可用 `Ctrl+P` → 「清理孤儿快照文件夹」先列出、确认后再清。',
    '- **备份建议**：定期复制整个库目录。正文是普通 Markdown，最坏情况下即使插件不在也能直接读稿。',
    '- **并发写入**：所有结构化数据的「读-改-写」都走串行队列，自动保存与手动保存不会互相覆盖。',
    '- **本说明文档**：通用手册，只含假想示例，不写入任何项目真实数据；带 `mazi-doc-version` 标记，插件升级后初始化会自动更新；手动改过的内容可用「重新生成说明」覆盖回来（注意会丢你自己的批注）。',
    '',
    '## 十、常见问题',
    '',
    '**Q：文件管理器里的字数没更新？**',
    'A：保存章节后约 1–3 秒刷新；检查设置「文件管理器显示章节数字数」是否开启，以及「字数字段名」是否与 frontmatter 一致。该功能读 frontmatter，不重复读全文。',
    '',
    '**Q：热力图全是灰格子 / 今日 +0？**',
    'A：码字历史来自 ' + q(pathOf('writingStatsFile')) + '。刚清空重置或这份文件被删时历史会归零，写几天即恢复；面板本身还在，不是没渲染。',
    '',
    '**Q：文件管理器完全不显示字数？**',
    'A：该功能依赖 Obsidian 文件树结构（无官方 API），客户端升级后可能失效并静默跳过。重载一次或把开关关掉再打开试试，不影响其他功能。',
    '',
    '**Q：地图打不开 / 场景钉点不能用？**',
    'A：需要安装 Excalidraw 插件；未安装时会自动降级为普通笔记并提示。',
    '',
    '**Q：误删了章节怎么办？**',
    'A：去 ' + q(pathOf('recycleBinRoot')) + ' 或用「打开章节回收站」恢复；若是执行过「清空并重来」，到操作系统回收站找回。',
    '',
    '**Q：想换项目根目录？**',
    'A：先用「清空并重来」再跑初始化向导重新选目录；不要直接改设置里的路径，否则旧笔记会与新配置脱节。',
    '',
    '**Q：卸载插件会丢稿吗？**',
    'A：不会。正文、设定、快照、导出都是库内普通 Markdown / txt，数据也都在库内笔记里。',
    '',
    '**Q：把说明改乱了 / 想恢复？**',
    'A：设置页「系统数据」区点「重新生成说明」，或 `Ctrl+P` → 「重新生成使用说明」。',
    '',
    '---',
    '',
    '> 本说明由码字助手' + ver + ' 生成（文档版本 ' + SYSTEM_README_VERSION + '），全文使用统一假想示例，不含任何项目真实数据。',
    '> 插件升级后旧版会在初始化或打开手册时自动更新；也可在设置页重新生成，或按 `Ctrl+P` 搜「重新生成使用说明」。'
  )

  return lines.join('\n') + '\n'
}
