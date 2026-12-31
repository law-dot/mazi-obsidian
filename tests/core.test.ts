/**
 * 核心纯函数回归测试（v1.27.0 收官固化）。
 *
 * 覆盖历史上出过 bug、或属于数据/命名铁律的纯函数：
 *  - chapterNaming：三位序号 + nextOrder（禁用「文件数+1」铁律）
 *  - aiPaths / aiChatPath：新旧路径识别（v1.23 迁移核心）
 *  - itemChangeScan：物品改变「两端配对」比对（曾把连续流转误判已记录）
 *  - chapterOutlineParse：AI 提取字段解析 + 三选合并
 *  - itemTimeline：轨迹末值快照 + 块幂等写入
 *
 * 这些模块都是纯函数或仅 type-only import，esbuild 打包时 obsidian 被擦除。
 * 运行：npm test
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseName, nextOrder, maxOrder, formatChapterName, formatVolumeName, normalizeChapterName
} from '../src/utils/chapterNaming'
import {
  aiDataRoot, aiChatFolder, aiReportFolder, aiMemoryFilePath, isAiDataPath
} from '../src/utils/aiPaths'
import { isAiChatPath } from '../src/utils/aiChatPath'
import { scanCompletionTasks } from '../src/utils/completionTaskScan'
import { hasCitedSource, buildSourcesList } from '../src/searchClient'
import { hasVerifiableSources, WEB_SOURCES_HEADING } from '../src/aiClient'
import {
  parseItemChangeClaims, filterUnrecordedChanges
} from '../src/utils/itemChangeScan'
import type { ItemChangeClaim, ItemTrackSummary } from '../src/utils/itemChangeScan'
import type { ItemEvent } from '../src/utils/itemTimeline'
import { parseExtractedOutline, buildOutlineFromChoices } from '../src/utils/chapterOutlineParse'
import {
  currentOwner, currentState, transferChain, buildTimelineBlock, upsertTimelineBlock
} from '../src/utils/itemTimeline'
import { setLanguage, getLanguage, resolveLanguagePreference, t, tableKeys, TABLES } from '../src/i18n'
import { aiCtx } from '../src/i18n/aiPrompts'
import {
  aiText, AI_CHAT_LANGUAGE_RULE_ZH, AI_COMPRESS_SYSTEM_PROMPT_EN,
  AI_SCOPE_LABELS_EN, AI_SUGGESTION_SYSTEM_PROMPT_EN,
  characterExtractPromptEn, chapterOutlineExtractPromptEn,
  consistencySystemPromptEn, itemChangeSystemPromptEn
} from '../src/i18n/aiPrompts'
import {
  buildProjectPaths, DEFAULT_SYSTEM_DIR, PROJECT_FOLDER_KEYS, SYSTEM_FILE_KEYS,
  systemReadmeContent, systemReadmeName, systemReadmePath,
  SYSTEM_README_NAME, SYSTEM_README_NAME_EN, SYSTEM_README_VERSION
} from '../src/project'
import { guideIntroContentEn } from '../src/i18n/readmeEn'
import {
  VOLUMES_EN, CHARACTERS_EN, DICT_EN, EVENTS_EN, SCENES_EN, ITEMS_EN,
  MANUSCRIPTS_EN, IMAGE_NAMES_EN, OUTLINE_NOTES_EN, TIMELINE_HEADER_EN
} from '../src/i18n/exampleDataEn'
import { AI_DATA_LEAF } from '../src/utils/aiPaths'
import {
  VOLUME_OUTLINE_FILENAME, volumeOutlineFileName, isVolumeOutlinePath,
  configureVolumeOutlineRoot, buildVolumeHeader, buildSectionBody, parseSectionBody
} from '../src/utils/volumeOutline'
import {
  SNOWFLAKE_CARD_TYPES, SNOWFLAKE_TYPE_META, typeMeta
} from '../src/utils/snowflakeCardTypes'
import { categoryLabel, categorySearchText } from '../src/utils/categoryLabels'
import { mapTypeLabel } from '../src/mapStore'
import { effectiveWordCountField, readFrontmatterWordCount } from '../src/utils/wordCount'

let pass = 0
let fail = 0
function eq(label: string, got: unknown, want: unknown): void {
  try { assert.deepEqual(got, want); pass++ }
  catch (e) { fail++; console.log(`  ✗ ${label}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`) }
}
function ok(label: string, cond: boolean): void {
  if (cond) pass++
  else { fail++; console.log(`  ✗ ${label}`) }
}

// ---------- 1. 章节命名 ----------
console.log('章节命名')
eq('parseName 三位中文', parseName('003-第三章-雨夜来客'), { order: 3, title: '雨夜来客' })
eq('parseName 阿拉伯数字', parseName('012-第12章-灯下'), { order: 12, title: '灯下' })
eq('parseName 无章段', parseName('007-新章节'), { order: 7, title: '新章节' })
eq('parseName 无前缀', parseName('雨夜'), { order: 0, title: '雨夜' })
eq('formatChapterName', formatChapterName(3, '雨夜'), '003-第三章-雨夜')
eq('normalizeChapterName 去重复序号', normalizeChapterName('005-第2章-渡口', 9), '005-第五章-渡口')
eq('nextOrder 跳号取最大+1', nextOrder(['001-第一章', '003-第三章', '007-第七章']), 8)
eq('maxOrder 空数组', maxOrder([]), 0)
eq('nextOrder 空数组', nextOrder([]), 1)
eq('parseName 英文章序号', parseName('003-Chapter 3-Rainy Night'), { order: 3, title: 'Rainy Night' })
eq('parseName 英文卷序号', parseName('001-Volume 1-Qinglan Awakens'), { order: 1, title: 'Qinglan Awakens' })
eq('formatChapterName 英文', formatChapterName(3, 'Rainy Night', 'en'), '003-Chapter 3-Rainy Night')
eq('formatVolumeName 英文', formatVolumeName(1, 'Qinglan Awakens', 'en'), '001-Volume 1-Qinglan Awakens')
eq('normalizeChapterName 英文兼容中文旧名', normalizeChapterName('005-第2章-渡口', 9, 'en'), '005-Chapter 5-渡口')
eq('nextOrder 兼容英文序号', nextOrder(['001-Chapter 1', '003-Chapter 3', '007-Chapter 7']), 8)

// ---------- 2. AI 路径识别 ----------
console.log('AI 路径识别')
const sys = '小说/11-系统数据'
eq('aiDataRoot', aiDataRoot(sys), '小说/11-系统数据/AI数据')
eq('aiChatFolder', aiChatFolder(sys), '小说/11-系统数据/AI数据/AI对话')
eq('aiReportFolder', aiReportFolder(sys), '小说/11-系统数据/AI数据/分析报告')
eq('aiMemoryFilePath', aiMemoryFilePath(sys), '小说/11-系统数据/AI数据/AI记忆.md')
eq('aiDataRoot 空回退', aiDataRoot(''), 'AI数据')
ok('isAiDataPath 新根', isAiDataPath('小说/11-系统数据/AI数据'))
ok('isAiDataPath 新子路径', isAiDataPath('小说/11-系统数据/AI数据/AI对话/对话-1.md'))
ok('isAiDataPath 库根旧位', isAiDataPath('AI数据/AI记忆.md'))
ok('isAiDataPath 不误伤普通章', !isAiDataPath('小说/05-正文/第一卷/001-第一章.md'))
ok('isAiDataPath 不误伤相似名', !isAiDataPath('小说/05-正文/AI数据分析.md'))
ok('isAiChatPath 新位', isAiChatPath('小说/11-系统数据/AI数据/AI对话/对话-1.md'))
ok('isAiChatPath 旧容器位', isAiChatPath('AI数据/AI对话/对话-1.md'))
ok('isAiChatPath 更早的库根位', isAiChatPath('AI对话/对话-1.md'))
ok('isAiChatPath 不含记忆文件', !isAiChatPath('小说/11-系统数据/AI数据/AI记忆.md'))

// ---------- 3. 物品改变比对（含两端配对回归）----------
console.log('物品改变比对')
const fc = (text: string): ItemChangeClaim[] => parseItemChangeClaims(text)
eq('解析空文本', fc(''), [])
eq('解析 json 围栏', fc('```json\n[{"item":"铜灯","kind":"transfer","chapter":"c1","change":"沈砚 → 柳青","evidence":"沈砚把铜灯交给柳青"}]\n```').length, 1)

const ev = (type: 'transfer' | 'state', from: string, to: string): ItemEvent =>
  ({ id: 'e-test', type, chapter: '', from, to, reason: '' })
const track = (events: ItemEvent[]): ItemTrackSummary =>
  ({ name: '铜灯', aliases: [], owner: '', ability: '', events })

// 两端都匹配才算已记录
const claim1 = fc('[{"item":"铜灯","kind":"transfer","chapter":"c1","change":"沈砚 → 柳青","evidence":"x"}]')
eq('已记录不报', filterUnrecordedChanges(claim1, [track([ev('transfer', '沈砚', '柳青')])]).length, 0)
// 历史 bug：轨迹只有「沈砚→柳青」，正文是下一手「柳青→赵无极」，必须报未记录
const claim2 = fc('[{"item":"铜灯","kind":"transfer","chapter":"c2","change":"柳青 → 赵无极","evidence":"x"}]')
eq('连续流转第二手必须报', filterUnrecordedChanges(claim2, [track([ev('transfer', '沈砚', '柳青')])]).length, 1)
// from 对但 to 不对，仍要报
eq('单端匹配仍报', filterUnrecordedChanges(claim1, [track([ev('transfer', '沈砚', '赵无极')])]).length, 1)
// 无轨迹一律报
eq('无轨迹全报', filterUnrecordedChanges(claim1, []).length, 1)

// ---------- 4. 章节大纲提取解析 ----------
console.log('章节大纲提取')
const ext = parseExtractedOutline(
  '```json\n{"summary":"灯匠收到旧铜灯","plot":"- 循着残信追查","foreshadow":"- 灯底半个沈字","status":"已完成"}\n```'
)
ok('解析出提取结果', !!ext)
if (ext) {
  eq('概要', ext.summary, '灯匠收到旧铜灯')
  eq('情节', ext.plot, '- 循着残信追查')
  eq('伏笔', ext.foreshadow, '- 灯底半个沈字')
  eq('状态字段不进入提取结果', 'status' in ext, false)
}
eq('非 JSON 返回 null', parseExtractedOutline('随便一段文字'), null)

// ---------- 5. 物品轨迹快照与幂等 ----------
console.log('物品轨迹')
const events: ItemEvent[] = [
  ev('transfer', '沈砚', '柳青'),
  ev('state', '完好', '断为两截'),
  ev('transfer', '柳青', '赵无极')
]
eq('末值持有者', currentOwner(events), '赵无极')
eq('末值状态', currentState(events), '断为两截')
eq('流转链', transferChain(events), ['沈砚', '柳青', '赵无极'])
const block1 = buildTimelineBlock(events)
ok('块含 marker', block1.includes('mazi-item-timeline'))
const doc = `# 铜灯\n\n${block1}\n`
const doc2 = upsertTimelineBlock(doc, events)
eq('幂等重复写入不增块', (doc2.match(/mazi-item-timeline/g) || []).length, 1)

// ---------- 6. 联网来源核验 ----------
console.log('联网来源核验')
const hits = [
  { title: '甲', url: 'https://a.example', snippet: '', provider: '' },
  { title: '乙', url: 'https://b.example', snippet: '', provider: '' }
]
ok('真引用 ref_1 算有来源', hasCitedSource('见 [来源：ref_1]', 2))
ok('未引用的 ref 不算来源', !hasCitedSource('这是一段没有引用的回答', 2))
ok('越界 ref 不算来源', !hasCitedSource('见 [来源：ref_9]', 2))
ok('检索成功但模型未引用 → 不算', !hasCitedSource('回答', 2))
const list = buildSourcesList(hits, false)
ok('来源清单带 ref 编号', list.includes('[ref_1]') && list.includes('[ref_2]'))
ok('未引用时清单标注「未显式引用」', list.includes('未显式引用'))
ok('hasVerifiableSources 认清单标题', hasVerifiableSources(list))
ok('hasVerifiableSources 不认正文任意链接', !hasVerifiableSources('见 https://evil.example'))
ok('清单标题常量稳定', WEB_SOURCES_HEADING.includes('联网参考来源'))

// ---------- 7. i18n 文案表 ----------
console.log('i18n 文案表')
ok('zh/en key 集合完全一致', JSON.stringify(tableKeys('zh')) === JSON.stringify(tableKeys('en')))
const varsOf = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join('|')
ok('zh/en 所有 key 的插值占位符完全一致', tableKeys('zh').every((k) => varsOf(TABLES.zh[k]) === varsOf(TABLES.en[k])))
setLanguage('zh')
ok('默认取中文文案', t('fs.title') === '还没有伏笔')
setLanguage('en')
ok('切换后取英文文案', t('fs.title') === 'No foreshadowing yet')
ok('英文插值 {n} 正确', t('fs.all', { n: 12 }) === 'All 12')
ok('英文表取到 en 侧值', t('lang.zh') === 'Chinese')
ok('完全缺失的 key 回退为 key 本身', t('__not_exist__') === '__not_exist__')
setLanguage('xx')
ok('非法语言值回退中文', getLanguage() === 'zh' && t('fs.title') === '还没有伏笔')
ok('跟随 Obsidian：zh / zh-TW 归中文', resolveLanguagePreference('auto', 'zh') === 'zh' && resolveLanguagePreference('auto', 'zh-TW') === 'zh')
ok('跟随 Obsidian：en / ja 归英文', resolveLanguagePreference('auto', 'en') === 'en' && resolveLanguagePreference('auto', 'ja') === 'en')
ok('固定语言不受 Obsidian 影响', resolveLanguagePreference('zh', 'en') === 'zh' && resolveLanguagePreference('en', 'zh') === 'en')
ok('默认（未选过）跟随 Obsidian', resolveLanguagePreference(undefined, 'en') === 'en' && resolveLanguagePreference(undefined, 'zh') === 'zh')

// ---------- 8. 待补全清单双语 ----------
console.log('待补全清单双语')
const emptyScanInput = { chapters: [], characters: [], scenes: [], items: [], events: [] }
setLanguage('zh')
const zhTasks = scanCompletionTasks(emptyScanInput)
ok('中文清单 4 条且文案为中文', zhTasks.length === 4 && zhTasks.every((x) => x.title.includes('还没有')))
setLanguage('en')
const enTasks = scanCompletionTasks(emptyScanInput)
ok('英文清单 4 条且无中文残留', enTasks.length === 4 && enTasks.every((x) => !/[\u4e00-\u9fff]/.test(x.title + x.detail)))
ok('任务 id 跨语言稳定（忽略清单不失效）', zhTasks.map((x) => x.id).join('|') === enTasks.map((x) => x.id).join('|'))
ok('英文库空白文案自然', enTasks[0].title === 'No characters yet' && enTasks[0].detail === 'Create your first character')

// ---------- 9. 弹窗与向导双语（第 5 批）----------
console.log('弹窗与向导双语')
setLanguage('en')
ok('功能菜单与初始化向导走英文', t('ui.menu.common') === 'Frequent workbenches' && t('ui.wizard.init') === 'Initialize Writing Project')
ok('地图 / 快照 / 常用语弹窗走英文', t('ui.map.new').includes('New Map') && t('ui.snap.list') === 'Snapshot list' && t('ui.snippet.title').includes('Snippet'))
ok('模板插值正确（英文无中文残留）', !/[\u4e00-\u9fff]/.test(t('ui.reset.confirmDesc', { name: 'Sample Project' }) + t('ui.snap.confirmDelete', { time: '10:00' }) + t('ui.linkScan.done', { n: 3, chapters: 2 })))
setLanguage('zh')
ok('切回中文时模板插值正确', t('ui.reset.confirmDesc', { name: '示例项目' }).includes('示例项目') && t('ui.snap.confirmDelete', { time: '10:00' }).includes('10:00'))

// ---------- 10. 视图双语与路径契约（第 6 批）----------
console.log('视图双语与路径契约')
setLanguage('en')
ok('设定/卡片/工具视图走英文', t('v.cards.empty') === 'No characters yet' && t('v.scene.empty') === 'No scenes yet' && t('v.item.empty') === 'No items yet')
ok('视图模板插值英文无中文残留', !/[\u4e00-\u9fff]/.test(
  t('v.cards.extractDone', { done: 3, total: 5 }) +
  t('v.cons.status', { errors: 1, warnings: 2, infos: 0, aiPart: t('v.cons.aiPart', { n: 3 }), time: '10:00' }) +
  t('v.map.confirmDelete', { name: 'Map', path: 'a/b.md', childPart: t('v.map.childWarning', { n: 2 }) }) +
  t('v.item.aka', { names: 'Alias' })
))
setLanguage('zh')
ok('切回中文时视图模板插值正确', t('v.cards.extractDone', { done: 3, total: 5 }) === '提取完成：3/5 章' && t('v.map.rootDir', { dir: '小说/地图' }).includes('小说/地图'))
const viewPaths = ['characterStateView.ts', 'inspirationView.ts', 'mapView.ts', 'recycleBinView.ts']
ok('默认路径字面量不被界面语言替换', viewPaths.every((f) => {
  const src = readFileSync(`src/views/${f}`, 'utf8')
  return /\|\| '小说\//.test(src) && !/t\('s\.ph\./.test(src)
}))
setLanguage('en')
// ---------- 11. 写作/大纲/雪花/AI 视图双语与 AI 契约（第 7 批）----------
console.log('写作/大纲/雪花/AI 视图双语')
ok('AI/节拍/大纲笔记/雪花视图走英文', t('v.ai.scopeLabel') === 'Data scope:' && t('v.beat.hook') === 'Hook' && t('v.onote.empty') === 'No outline notes yet' && t('v.snow.treeEmpty').includes('Root card'))
ok('第 7 批模板插值英文无中文残留', !/[\u4e00-\u9fff]/.test(
  t('v.ai.scopeSwitched', { scope: 'Current document' }) +
  t('v.beat.chapterScope', { chapter: 'Ch1', volume: 'V1' }) +
  t('v.outline.progress', { index: 1, total: 3, chapter: 'Ch1', stage: 'Reading manuscript' }) +
  t('v.snow.reattachDone', { reattached: 2, dropped: 1 })
))
ok('AI 契约与真实路径默认值不随界面语言切换',
  AI_CHAT_LANGUAGE_RULE_ZH.includes('请用中文回答') &&
  readFileSync('src/views/aiChatView.ts', 'utf8').includes('aiText(AI_CHAT_LANGUAGE_RULE_ZH') &&
  ['chapterTreeView.ts', 'snowflakeView.ts'].every((f) => {
    const src = readFileSync(`src/views/${f}`, 'utf8')
    return /小说\/导出|小说\/雪花|fm\['章节'\]/.test(src)
  })
)

// ---------- 12. 正文标题、新项目英文文件夹与英文 AI 提示词契约 ----------
console.log('正文标题 / 英文项目目录 / 英文 AI 提示词')
setLanguage('zh')
ok('正文小标题默认中文', t('s.bodyHeading.default') === '生平')
setLanguage('en')
ok('正文小标题默认英文', t('s.bodyHeading.default') === 'Biography')

const zhPaths = buildProjectPaths('小说')
const enPaths = buildProjectPaths('小说', DEFAULT_SYSTEM_DIR, 'en')
ok('中文路径模板保持原样', zhPaths.chapterRoot === '小说/05-正文' && zhPaths.systemRoot === '小说/11-系统数据' && zhPaths.foreshadowingFile === '小说/11-系统数据/伏笔.md')
ok('英文路径模板覆盖全部 14 目录 + 10 系统文件',
  PROJECT_FOLDER_KEYS.every((k) => typeof enPaths[k] === 'string' && enPaths[k]!.startsWith('小说/')) &&
  SYSTEM_FILE_KEYS.every((k) => typeof enPaths[k] === 'string' && enPaths[k]!.startsWith('小说/11-System Data/')) &&
  enPaths.projectRoot === '小说' && enPaths.chapterRoot === '小说/05-Chapters' &&
  enPaths.systemRoot === '小说/11-System Data' && enPaths.snowflakeFile === '小说/11-System Data/Snowflake.md'
)
ok('固定数据契约不随语言模板变化', AI_DATA_LEAF === 'AI数据' && VOLUME_OUTLINE_FILENAME === '大纲.md')
ok('英文范围标签与 aiText 切换生效', aiText('中文', 'English') === 'English' && AI_SCOPE_LABELS_EN.document === 'Current document')

const boundary = '[Data boundary]'
const enChar = characterExtractPromptEn({ maxCandidates: 10, inferableFields: 'gender, age', dataBoundaryRules: boundary })
const enOutline = chapterOutlineExtractPromptEn({ dataBoundaryRules: boundary })
const enCons = consistencySystemPromptEn({ dataBoundaryRules: boundary })
const enItem = itemChangeSystemPromptEn({ dataBoundaryRules: boundary })
ok('英文提示词保持 JSON 字段与枚举契约',
  enChar.includes('"inferred"') && enChar.includes('"role"') && enChar.includes(boundary) &&
  enOutline.includes('"summary"') && enOutline.includes('"plot"') && enOutline.includes('"- "') &&
  enCons.includes('"error|warning|info"') && enItem.includes('"transfer|state"')
)
ok('英文记忆提示词强制中文四分区标题',
  ['作者偏好', '文风与禁忌', '既定设定', '已否决方案'].every((s) => AI_SUGGESTION_SYSTEM_PROMPT_EN.includes(s) && AI_COMPRESS_SYSTEM_PROMPT_EN.includes(s)) &&
  AI_SUGGESTION_SYSTEM_PROMPT_EN.includes('"section":"作者偏好"')
)

// v2.0.12 收官：main.ts 命令/提示双语 + frontmatter 键不随语言漂移
ok('英文命令名与提示切到英文',
  t('m.cmd.openHome') === 'Open writing home' &&
  t('m.msg.snapshotSaved') === 'Snapshot saved' &&
  t('m.ctx.idle').startsWith('✍️ Open a chapter') &&
  t('m.filter.all') === 'All' && t('m.status.notStarted') === 'Not started' &&
  t('m.export.ok', { vol: 'V1', chapters: 3, words: 1200 }) === 'Export complete: V1 · 3 chapters · 1200 words'
)
ok('英文 AI 上下文注入保留真实文件名与来源契约',
  aiCtx('indexGlobalHeader').includes('Global index') &&
  aiCtx('indexOutlineRoot') === 'Outline folder: ' &&
  aiCtx('vaultRecallHeader').includes('AI数据/AI对话/*.md') &&
  aiCtx('searchHeader', { provider: 'Sogou (free)' }).includes('Web search results') &&
  aiCtx('searchSnippet') === '\nSnippet: ' &&
  WEB_SOURCES_HEADING === '**联网参考来源**'
)
ok('frontmatter 字段名不随界面语言切换',
  !/fm\[t\(|wordCountField\s*\|\|\s*t\(/.test(readFileSync('src/views/chapterTreeView.ts', 'utf8')) &&
  !/fm\[t\(/.test(readFileSync('src/ui/chapterMetaModal.ts', 'utf8')) &&
  !/fm\[t\(/.test(readFileSync('src/ui/chapterOutlineModal.ts', 'utf8'))
)
ok('示例导览与使用手册按界面语言生成对应版本', (() => {
  const zh = systemReadmeContent('2.0.12', '', 'zh')
  const en = systemReadmeContent('2.0.12', '', 'en')
  const introEn = guideIntroContentEn({ chapterRoot: 'Book/05-Chapters' } as never)
  return (
    SYSTEM_README_NAME === '示例导览.md' && SYSTEM_README_NAME_EN === 'Sample Guide.md' &&
    SYSTEM_README_VERSION === 18 &&
    systemReadmeName('zh') === '示例导览.md' && systemReadmeName('en') === 'Sample Guide.md' &&
    systemReadmePath({ projectRoot: 'Book' }, 'zh') === 'Book/示例导览.md' &&
    systemReadmePath({ projectRoot: 'Book' }, 'en') === 'Book/Sample Guide.md' &&
    zh.includes('## 一、三分钟上手') && zh.includes('## 十、常见问题') &&
    zh.includes('11-系统数据') && zh.includes('mazi-doc-version: 18') &&
    en.includes('## 📖 User Guide (General Manual)') && en.includes('## 10. FAQ') &&
    en.includes('11-System Data') && en.includes('mazi-doc-version: 18') &&
    en.includes('mazi-type: system-readme') &&
    en.includes('Novel/Sample Guide.md') && !en.includes('示例导览.md') &&
    !en.includes('## 一、三分钟上手') &&
    introEn.includes('# 🧭 Sample Walkthrough') && introEn.includes('`Book/05-Chapters/`')
  )
})())
// ---------- 13. 《青岚记》示例内容整体英文化 ----------
console.log('英文示例作品 / 数据集与生成接线')
const enChapters = VOLUMES_EN.flatMap((v) => v.chapters)
ok('英文示例数据规模与中文一致：7 卷 50 章 444 段',
  VOLUMES_EN.length === 7 && enChapters.length === 50 &&
  enChapters.reduce((n, c) => n + c.paras.length, 0) === 444
)
ok('英文示例卷/章保留三位排序锚点与英文 ordinal',
  VOLUMES_EN.every((v) => /^\d{3}-Volume \d+-/.test(v.name)) &&
  enChapters.every((c) => /^\d{3}-Chapter \d+-/.test(c.file)) &&
  enChapters.every((c) => ['已完成', '写中', '未开始'].includes(c.status))
)
ok('英文示例正文与元数据无中文残留',
  !/[\u4e00-\u9fff]/.test([
    ...VOLUMES_EN.map((v) => v.name.replace(/^\d{3}-Volume \d+-/, '')),
    ...enChapters.flatMap((c) => [
      c.title, c.pov, c.summary, ...c.plot, ...c.foreshadow, ...c.paras,
      ...c.characters, ...c.scenes, ...c.items,
      c.file.replace(/^\d{3}-Chapter \d+-/, '')
    ]),
    ...CHARACTERS_EN.flatMap((c) => [c.name, c.gender, c.role, c.summary, c.want, c.need, c.bio, ...c.tags, ...c.aliases]),
    ...DICT_EN.flatMap((d) => [d.name, d.category, d.desc, ...d.tags, ...d.aliases]),
    ...EVENTS_EN.flatMap((e) => [e.name, e.date, e.location, e.detail, ...e.involved, ...e.tags]),
    ...SCENES_EN.flatMap((s) => [s.name, s.category, s.timeOfDay, s.environment, s.atmosphere, s.desc, ...s.relatedCharacters]),
    ...ITEMS_EN.flatMap((i) => [i.name, i.category, i.owner, i.appearance, i.ability, i.desc, ...i.relatedCharacters]),
    ...MANUSCRIPTS_EN.flatMap((m) => [m.name, m.text]),
    ...OUTLINE_NOTES_EN.flatMap((n) => [n.name, ...n.lines.map((l) => l.replace(/\[\[[^\]]+/g, '[['))]),
    TIMELINE_HEADER_EN
  ].join('\n'))
)
ok('英文场景关联章节均指向真实英文章节文件', (() => {
  const files = new Set(enChapters.map((c) => c.file))
  return SCENES_EN.every((s) => s.relatedChapters.every((f) => files.has(f)))
})())
ok('英文示例角色状态类型与事件状态保留数据契约枚举',
  /type: '心理'/.test(readFileSync('src/i18n/exampleDataEn/extras.ts', 'utf8')) &&
  EVENTS_EN.every((e) => ['已发生', '未开始'].includes(e.status))
)
ok('英文示例图片名映射覆盖全部 6 张内置图',
  ['沈砚', '林晚照', '谢无咎', '铜灯', '旧灯铺', '青岚渡口'].every((n) => IMAGE_NAMES_EN[n]) &&
  new Set(Object.values(IMAGE_NAMES_EN)).size === 6
)
ok('英文示例大纲笔记保留块 ID 与章节双链',
  OUTLINE_NOTES_EN.length === 2 &&
  OUTLINE_NOTES_EN.every((n) => n.lines.some((l) => /\^o-[0-9a-f]{8}$/.test(l))) &&
  OUTLINE_NOTES_EN[0]!.lines.some((l) => /→ \[\[001-Chapter 1-The Rainy Night Visitor\]\]/.test(l))
)
ok('生成逻辑按语言选用数据集并传参', (() => {
  const svc = readFileSync('src/projectService.ts', 'utf8')
  const gen = readFileSync('src/exampleContent.ts', 'utf8')
  return (
    svc.includes('generateExampleContent(this.app, settings, getLanguage())') &&
    /雨夜来客\|The Rainy Night Visitor/.test(svc) &&
    gen.includes("export async function generateExampleContent(") &&
    gen.includes("lang: Language = 'zh'") &&
    gen.includes('const VOL = isEn ? EX.VOLUMES_EN : VOLUMES') &&
    gen.includes("const drawingFolder = `${assetFolder}/${isEn ? 'Drawings' : '绘图'}`") &&
    gen.includes("sysFallback('雪花.md', 'Snowflake.md')")
  )
})())
ok('卷大纲英文提示语本地化但四个小标题与状态保持契约', (() => {
  setLanguage('en')
  const headEn = buildVolumeHeader('001-Volume 1-Qinglan Awakens')
  const bodyEn = buildSectionBody({ summary: '', plot: '- ', foreshadow: '- ', status: '未开始' })
  const parsed = parseSectionBody(bodyEn)
  setLanguage('zh')
  return (
    headEn.includes('· Volume Outline') && !headEn.includes('大纲设定') &&
    bodyEn.join('\n').includes('### 概要') && bodyEn.join('\n').includes('(One-sentence summary of this chapter)') &&
    parsed.summary === '' && parsed.status === '未开始' &&
    buildVolumeHeader('001-第一卷-青岚初起').includes('· 大纲设定')
  )
})())
ok('示例 frontmatter 字符串统一转义，英文引号不破坏 YAML',
  readFileSync('src/exampleContent.ts', 'utf8').includes('const yq = (v: string): string => JSON.stringify(String(v))') &&
  !/ability: "\$\{it\.ability\}"/.test(readFileSync('src/exampleContent.ts', 'utf8'))
)
ok('英文导览与手册全文无中文，且对齐英文示例作品与图片目录', (() => {
  const introEn = guideIntroContentEn({ chapterRoot: 'Book/05-Chapters' } as never)
  const fullEn = systemReadmeContent('2.0.12', introEn, 'en')
  const en = systemReadmeContent('2.0.12', '', 'en')
  return (
    introEn.includes('Qinglan Chronicles') && !introEn.includes('《青岚记》') &&
    introEn.includes('"Drawings" subfolder') && !introEn.includes('prose stays in Chinese') &&
    en.includes('Qinglan Chronicles') && en.includes('mazi-doc-version: 18') &&
    !/[\u4e00-\u9fff]/.test(fullEn)
  )
})())
// ---------- 14. 英文界面遗漏文案补齐 ----------
console.log('英文界面遗漏文案补齐')
const readSrc = (p: string): string => readFileSync(p, 'utf8')
setLanguage('en')
ok('故事节拍 14 个节拍名 / 三幕名 / 默认描述英文无中文', (() => {
  const ids = ['opening','theme','setup','catalyst','debate','break-into-2','b-story','fun-games',
    'midpoint','bad-guys','all-is-lost','dark-night','break-into-3','finale']
  const texts = [
    ...ids.flatMap((id) => [t(`ui.beat.name.${id}`), t(`ui.beat.defaultDesc.${id}`)]),
    t('ui.beat.act.1'), t('ui.beat.act.2'), t('ui.beat.act.3'),
    t('ui.beat.fileTitle'), t('ui.beat.fileIntro')
  ]
  return texts.every((s) => s.length > 0 && !/[\u4e00-\u9fff]/.test(s)) &&
    t('ui.beat.name.opening') === 'Opening Image' && t('ui.beat.act.1').startsWith('Act 1')
})())
ok('节拍视图/弹窗/存储走语言化定义且保留原数据契约',
  ['src/views/beatSheetView.ts','src/ui/beatModal.ts'].every((p) =>
    readSrc(p).includes('beatDefs') && !readSrc(p).includes('BEAT_DEFINITIONS')
  ) && readSrc('src/beatSheetStore.ts').includes('displayBeatDescription') &&
  readSrc('src/views/beatSheetView.ts').includes('actNames()')
)
ok('出场章节区块与输入补全分类走 t()',
  readSrc('src/utils/chapterLinks.ts').includes("t('ui.chapterLinks.header'") &&
  readSrc('src/utils/chapterLinks.ts').includes("t('ui.chapterLinks.more'") &&
  readSrc('src/ui/completionSuggest.ts').includes('ui.completion.kind.') &&
  ['character','scene','item','dictionary','snippet'].every((k) =>
    !/[\u4e00-\u9fff]/.test(t(`ui.completion.kind.${k}`))
  )
)
ok('角色状态类型存储中文、显示英文',
  ['cultivation','injury','item','relation','location','psyche','other'].every((k) =>
    !/[\u4e00-\u9fff]/.test(t(`ui.stateType.${k}`))
  ) && readSrc('src/characterStateStore.ts').includes('STATE_TYPE_I18N') &&
  readSrc('src/views/characterStateView.ts').includes('stateTypeLabel') &&
  readSrc('src/ui/characterStateModal.ts').includes('for (const st of STATE_TYPES)')
)
ok('导出章节前缀与后缀英文模式无中文、自定义值保留',
  t('ui.export.chapterPrefix.default') === 'Chapter ' &&
  t('ui.export.chapterSuffix') === '' &&
  readSrc('src/main.ts').includes('effectiveExportChapterPrefix') &&
  readSrc('src/main.ts').includes('effectiveExportChapterSuffix') &&
  readSrc('src/exporter.ts').includes("cur !== '第 '")
)
ok('雪花卡片类型显示名/说明/模板/字段全英文，中文基础表不变', (() => {
  const enOk = SNOWFLAKE_CARD_TYPES.every((k) => {
    const m = typeMeta(k)
    return !/[\u4e00-\u9fff]/.test(
      [m.label, m.desc, m.template, ...m.fields].join('')
    )
  })
  const zhBase = SNOWFLAKE_TYPE_META.logline.label === '一句话梗概'
  return enOk && zhBase
})())
ok('雪花骨架标题全英文',
  ['hero','foe','key','suspense'].every((k) => !/[\u4e00-\u9fff]/.test(t(`ui.snowflake.skeleton.${k}`))) &&
  readSrc('src/utils/snowflakeSkeleton.ts').includes('typeMeta(type).template')
)
ok('P2 零散遗漏全部接入语言',
  readSrc('src/settings.ts').includes("t('s.wordField.ph')") &&
  readSrc('src/settings.ts').includes("t('s.chapterPrefix.ph')") &&
  readSrc('src/utils/outlineMigration.ts').includes("t('m.outlineMigration.migrated'") &&
  readSrc('src/snowflakeBoardStore.ts').includes("t('ui.snowflake.newCard')") &&
  readSrc('src/projectService.ts').includes("t('m.ps.projectNameDefault')") &&
  readSrc('src/ui/resetProjectModal.ts').includes("t('m.ps.projectNameDefault')")
)
console.log('P3 数据契约显示层')
setLanguage('en')
ok('字典/场景/物品分类显示标签全英文，落盘集合仍为中文契约', (() => {
  const dict = ['门派','组织','场景','物品','境界','地点','功法','法器','种族','历史','术语','其他']
  const scene = ['自然景观','城镇村落','建筑内景','修炼场所','战场','秘境','其他']
  const item = ['武器','防具','功法','丹药','信物','法宝','灵石','其他']
  const labels = [
    ...dict.map((v) => categoryLabel('dictionary', v)),
    ...scene.map((v) => categoryLabel('scene', v)),
    ...item.map((v) => categoryLabel('item', v))
  ]
  return labels.every((s) => !/[\u4e00-\u9fff]/.test(s)) &&
    categoryLabel('dictionary', '门派') === 'Sect' &&
    categoryLabel('item', '灵石') === 'Spirit Stone' &&
    categoryLabel('dictionary', '自定义分类') === '自定义分类' &&
    categorySearchText('dictionary', '门派').includes('Sect') &&
    readSrc('src/ui/dictionaryModal.ts').includes("categoryLabel('dictionary', c)") &&
    readSrc('src/ui/sceneModal.ts').includes("categoryLabel('scene', c)") &&
    readSrc('src/ui/itemModal.ts').includes("categoryLabel('item', c)")
})())
ok('地图类型标签全英文', (() => {
  const types = ['world','country','city','scene','custom'] as const
  return types.every((k) => !/[\u4e00-\u9fff]/.test(mapTypeLabel(k))) &&
    mapTypeLabel('world') === 'World Map' &&
    !readSrc('src/mapStore.ts').includes('世界地图')
})())
ok('字数 frontmatter 键英文模式与中英兼容读取', (() => {
  setLanguage('en')
  const enKey = effectiveWordCountField()
  const en = enKey === 'wordCount' &&
    readFrontmatterWordCount({ wordCount: 456 }) === 456 &&
    readFrontmatterWordCount({ '字数': 123 }) === 123 &&
    readSrc('src/projectService.ts').includes("settings.wordCountField = 'wordCount'")
  setLanguage('zh')
  return en && effectiveWordCountField() === '字数' && t('s.wordField.key') === '字数'
})())
ok('卷大纲文件名按语言切换并双名识别', (() => {
  const enName = volumeOutlineFileName('en')
  const zhName = volumeOutlineFileName('zh')
  configureVolumeOutlineRoot('Novel/01-Outline')
  setLanguage('en')
  const en = enName === 'Outline.md' && zhName === '大纲.md' &&
    isVolumeOutlinePath('Novel/01-Outline/001-Volume 1-Qinglan Awakens/Outline.md') &&
    isVolumeOutlinePath('Novel/01-Outline/001-Volume 1-Qinglan Awakens/大纲.md') &&
    readSrc('src/main.ts').includes('configureVolumeOutlineVault(this.app.vault)') &&
    readSrc('src/exampleContent.ts').includes("isEn ? 'Outline Notes' : '大纲笔记'")
  setLanguage('zh')
  return en && volumeOutlineFileName() === '大纲.md'
})())
ok('一致性告警/物品扫描/块损坏/大纲笔记提示英文无中文', (() => {
  setLanguage('en')
  const keys = [
    'm.check.unregisteredCharacter', 'm.check.unregisteredScene', 'm.check.unregisteredItem',
    'm.check.foreshadowOverdue', 'm.check.missingPov', 'm.check.missingCharacters',
    'm.check.emptyChapter', 'm.check.charNameMismatch', 'm.check.itemNameMismatch',
    'm.check.itemMissingBoundary', 'm.check.charStateConflict',
    'm.check.type.unregisteredCharacter', 'm.check.type.charStateConflict',
    'm.itemScan.type', 'm.itemScan.message', 'm.maziBlock.corrupt', 'm.maziBlock.blocked',
    'ui.outlineNote.defaultTitle', 'm.outlineNote.dirOccupied'
  ]
  const allEn = keys.every((k) => !/[\u4e00-\u9fff]/.test(t(k)))
  const wired = [
    'src/consistencyChecker.ts', 'src/views/consistencyView.ts',
    'src/utils/itemChangeScan.ts', 'src/utils/maziBlock.ts', 'src/outlineNoteStore.ts'
  ].every((p) => readSrc(p).includes("from '../i18n'") || readSrc(p).includes("from './i18n'"))
  setLanguage('zh')
  return allEn && wired && t('ui.outlineNote.defaultTitle') === '新大纲笔记'
})())

setLanguage('zh')
ok('中文模式契约与文案回退原样',
  t('ui.beat.name.opening') === '开场画面' &&
  t('ui.export.chapterPrefix.default') === '第 ' &&
  t('ui.export.chapterSuffix') === ' 章' &&
  typeMeta('logline').label === '一句话梗概'
)

setLanguage('zh')

console.log(`\n${pass}/${pass + fail} passed`)
if (fail > 0) process.exit(1)
