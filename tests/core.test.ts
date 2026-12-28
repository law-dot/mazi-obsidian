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
  parseName, nextOrder, maxOrder, formatChapterName, normalizeChapterName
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
ok('AI 契约与真实路径默认值不随界面语言切换', ['aiChatView.ts', 'chapterTreeView.ts', 'snowflakeView.ts'].every((f) => {
  const src = readFileSync(`src/views/${f}`, 'utf8')
  return /请用中文回答|小说\/导出|小说\/雪花|fm\['章节'\]/.test(src)
}))
setLanguage('zh')

console.log(`\n${pass}/${pass + fail} passed`)
if (fail > 0) process.exit(1)
