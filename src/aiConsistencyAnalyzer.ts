/**
 * AI 语义一致性分析（v1.7.0）—— 一致性面板的「✦ AI 分析」按钮调用。
 *
 * 与 consistencyChecker.ts 的分工：
 * - checker：确定性检查（登记/缺失/超期等结构性问题），快、免费、铁证。
 * - analyzer：语义层检查（前后矛盾、POV 跳变、伏笔未收、动机不连贯、时间线冲突），
 *   要调模型、给推测性结论、只读不写库。
 *
 * 上下文策略：全局索引 + 按固定维度检索命中片段，一次模型调用；
 * 确定性检查结果作为「已查过的问题」背景喂给模型，避免重复复述。
 * 输出严格校验；filePath 只有命中真实章节文件时才保留，防止 AI 编造路径。
 */
import type MaziPlugin from './main'
import type { Issue, Severity } from './consistencyChecker'
import {
  scanNameMismatchEvidence, type NameMismatchEvidence,
  scanItemNameMismatchEvidence, type ItemNameMismatchEvidence
} from './consistencyChecker'
import { chatComplete, type AiClientConfig } from './aiClient'
import { buildGlobalIndex, buildRetrievalContext, DATA_BOUNDARY_RULES, dataBoundaryRules, escapeDataDelimiter } from './aiSkills'
import { aiText, consistencySystemPromptEn, itemChangeSystemPromptEn } from './i18n/aiPrompts'
import {
  parseItemChangeClaims,
  filterUnrecordedChanges,
  type ItemChangeClaim,
  type ItemTrackSummary
} from './utils/itemChangeScan'

/** 一次分析的上下文上限（字符） */
const MAX_INDEX_CHARS = 12000
const MAX_RETRIEVAL_CHARS = 12000
/** 语义检索维度：每个维度一组关键词，用于召回相关正文片段 */
const SEMANTIC_DIMENSIONS = [
  'POV 视角 我 他 她 看见 心想',
  '伤 伤势 受伤 左手 右手 血 痊愈 包扎',
  '年龄 岁 生辰 生日 年 月',
  '伏笔 埋下 未回收 约定 信物 遗言 秘密',
  '动机 决定 因为 所以 突然 改口',
  '季节 天气 春 夏 秋 冬 雪 雨 夜',
  '称谓 称呼 公子 姑娘 阁下 师父 师兄',
  '名字 名叫 姓 改名 自称 道号 人称',
  '剑 刀 印 鼎 玉 法宝 神兵 器物 使用 催动 祭出',
  '代价 反噬 折寿 耗尽 限制 不能 失效 副作用'
]

const SYSTEM_PROMPT = `你是一位严谨的长篇小说一致性审校助手。你的任务是找出**语义层面**的前后矛盾与不连贯，不是做结构登记检查。

【你只做这些维度】
- 前后矛盾：同一事实在两章说法不一致（伤势、物品归属、人物生死、时间、地点、天气等）
- POV 视角跳变：同一章或相邻章视角人物无提示地切换，或写了该视角不可能知道的事
- 伏笔未收：埋下的关键线索长期无交代（只提最明显的，不要凑数）
- 动机/行为不连贯：人物决定或情绪转变突兀、前后矛盾
- 设定/时间线冲突：年龄、季节、距离、武功/器物设定等与既有设定冲突
- 角色命名不一致：同一个人用了两个不同名字，或章节元数据声明的角色名与正文实际用名不符。资料里若有「角色命名对照」清单，务必逐条核对：声明名在正文 0 次、通篇用另一同姓名字的，是明确的命名冲突，应作为 error 报出。
- 物品命名不一致：章节元数据声明的出场的物品名与正文实际用名不符。资料里若有「物品命名对照」清单，逐条核对：声明名在正文 0 次、通篇用另一相似物品名的，是明确冲突，作为 error 报出。
- 物品能力越界/战力崩坏：资料里的「物品能力边界」清单写明了每件神兵法宝能做什么、做不到什么、使用代价。若正文里某物品表现超出其边界（如设定「不能主动伤人」却用来杀人）、或无视使用代价（如设定「每用一次折寿三年」却反复使用毫无代价），应作为 error 或 warning 报出，并引用两处原文。没有边界设定的物品不要臆测越界。

【硬性要求】
1. 只输出 JSON 数组，不要任何解释、前后缀、markdown 代码块。
2. 每项格式：{"type":"问题类型","severity":"error|warning|info","message":"一句话说明问题","filePath":"章节文件名或空字符串","detail":"证据：引用两处原文片段或位置"}
3. message 必须具体，指出「哪两处冲突」；detail 必须给出可核对的原文依据，没有依据就不要报。
4. filePath 只能填你在资料里**确实看到**的章节文件名（如「003-第三章-雨夜」）；不确定就填空字符串 ""，绝不编造。
5. 结构登记类问题（缺 POV 字段、未登记角色/场景/物品、空章节、字数等）已有确定性检查处理，**不要重复报**。
6. 宁缺毋滥：最多 12 项，按严重程度排序。没有确凿证据就返回 []。

【资料边界】
${DATA_BOUNDARY_RULES}`

/** 按当前界面语言取一致性审校系统提示词 */
export function getConsistencySystemPrompt(): string {
  return aiText(
    SYSTEM_PROMPT,
    consistencySystemPromptEn({ dataBoundaryRules: dataBoundaryRules() })
  )
}

/** 把模型返回文本解析成 Issue[]（纯函数，便于自测；过滤编造路径由调用方按真实文件集合做） */
export function parseSemanticIssues(text: string): Issue[] {
  if (!text || !text.trim()) return []
  let raw = text.trim()
  // 容错：去掉 ```json ... ``` 包裹
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) raw = fence[1].trim()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const validSev = new Set<Severity>(['error', 'warning', 'info'])
  const out: Issue[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.message !== 'string' || !o.message.trim()) continue
    const sev: Severity = validSev.has(o.severity as Severity)
      ? (o.severity as Severity)
      : 'warning'
    const type = typeof o.type === 'string' && o.type.trim()
      ? o.type.trim().slice(0, 40)
      : '语义问题'
    out.push({
      type,
      severity: sev,
      message: o.message.trim().slice(0, 300),
      filePath: typeof o.filePath === 'string' ? o.filePath.trim() : '',
      detail: typeof o.detail === 'string' ? o.detail.trim().slice(0, 600) : ''
    })
    if (out.length >= 12) break
  }
  return out
}

export interface AnalyzeResult {
  issues: Issue[]
  /** 本次送进模型的上下文规模，便于状态行显示 */
  contextChars: number
}

/** v1.20.0：物品改变扫描的专用 prompt——只找易手/性状改变，出结构化 JSON */
const ITEM_CHANGE_SYSTEM_PROMPT = `你在做「物品改变扫描」，只干这一件事：从小说正文里找出**有明确证据的物品改变**。

【只找两类改变】
- transfer（流转/易手）：物品从一个人手里到了另一个人手里（赠予、夺取、借阅、遗失、归还、缴获等）。记为 {"kind":"transfer","change":"原持有者 → 新持有者"}。
- state（性状改变）：物品的属性、状态、功能发生了变化（折断、损毁、修复、升级、封印、解封、失效、认主等）。记为 {"kind":"state","change":"原状态 → 新状态"}。

【硬性要求】
1. 只用下面「正文片段」里确实出现的句子；改写、比喻、回忆若不构成实际改变，不要报。
2. 没有明确「谁→谁」或「什么状态→什么状态」的，不要报（如只写「他握着剑」不算易手）。
3. 每件物品同类改变最多报 3 条；全库最多 8 条；没有确凿证据就返回 []。
4. item 字段必须填下面「物品清单」里的登记名（原文用别称指代时，换成登记名）。
5. chapter 填片段所属章节名；evidence 引用原句。
6. 只输出 JSON 数组，不要解释、不要代码块。每项格式：
   {"item":"登记名","kind":"transfer|state","chapter":"章节名","change":"X → Y","evidence":"原句"}

【资料边界】
${DATA_BOUNDARY_RULES}`

/** 按当前界面语言取物品改变扫描提示词 */
export function getItemChangeSystemPrompt(): string {
  return aiText(
    ITEM_CHANGE_SYSTEM_PROMPT,
    itemChangeSystemPromptEn({ dataBoundaryRules: dataBoundaryRules() })
  )
}

/**
 * v1.20.0：扫描物品改变的上下文构造。
 * 返回给专用 prompt 的资料段、轨迹摘要（供比对）、以及上下文字符数。
 * 按用户口径「按单件物品全库扫」：每件登记物品用其名字做一次全库检索。
 */
async function buildItemChangeContext(
  plugin: MaziPlugin
): Promise<{ section: string; summaries: ItemTrackSummary[]; chars: number }> {
  let items
  try {
    items = await plugin.itemStore!.scan()
  } catch {
    return { section: '', summaries: [], chars: 0 }
  }
  if (!items.length) return { section: '', summaries: [], chars: 0 }

  const parts: string[] = []
  const summaries: ItemTrackSummary[] = []
  const ITEM_RETRIEVAL_PER_ITEM = 1800
  const MAX_ITEM_SECTION = 14000
  let budget = MAX_ITEM_SECTION

  const itemLines: string[] = []
  for (const it of items) {
    const summary: ItemTrackSummary = {
      name: it.name,
      aliases: it.aliases || [],
      owner: it.owner || '',
      ability: it.ability || '',
      events: it.events || []
    }
    summaries.push(summary)

    // 轨迹摘要（供 AI 知道已登记了什么，避免重复报；比对本身仍由纯函数做）
    const evLines = (it.events || [])
      .map((e) => {
        const head = e.type === 'transfer' ? '流转' : '状态'
        const arrow = `${e.from || '?'} → ${e.to || '?'}`
        return `    - ${head}：${arrow}${e.chapter ? `（${e.chapter}）` : ''}`
      })
      .join('\n')
    itemLines.push(
      `- 登记名「${it.name}」${(it.aliases || []).length ? `（别称：${(it.aliases || []).join('、')}）` : ''}` +
      `${it.owner ? `，初始持有者：${it.owner}` : ''}` +
      `${(it.ability || '').trim() ? `，能力：${(it.ability || '').trim().slice(0, 80)}` : ''}` +
      (evLines ? `\n  已登记轨迹：\n${evLines}` : '\n  已登记轨迹：（无）')
    )
  }
  const roster = `【物品清单（item 字段须用这里的登记名；含已登记轨迹）】\n${itemLines.join('\n')}`
  parts.push(roster)
  budget -= roster.length

  // 按单件物品全库扫：每件用登记名检索正文片段
  if (budget > 500) {
    for (const it of items) {
      if (budget <= 300) break
      try {
        const ctx = await buildRetrievalContext(plugin, it.name, {
          top: 2,
          maxChars: Math.min(ITEM_RETRIEVAL_PER_ITEM, budget)
        })
        if (!ctx) continue
        const safe = escapeDataDelimiter(ctx)
        parts.push(`【正文片段：与「${it.name}」相关】\n${safe}`)
        budget -= ctx.length
      } catch {
        // 单件检索失败不影响其余
      }
    }
  }

  const section = parts.join('\n\n')
  return { section, summaries, chars: section.length }
}

/** 执行一次 AI 语义一致性分析（只读；不写任何文件） */
export async function analyzeConsistency(
  plugin: MaziPlugin,
  config: AiClientConfig,
  apiKey: string,
  deterministicIssues: Issue[],
  signal?: AbortSignal
): Promise<AnalyzeResult> {
  const app = plugin.app

  // 全局索引
  let index = ''
  try {
    index = await buildGlobalIndex(plugin)
  } catch {
    index = ''
  }
  if (index.length > MAX_INDEX_CHARS) {
    index = `${index.slice(0, MAX_INDEX_CHARS)}\n…（索引过长已截断）`
  }

  // 按维度检索片段（多次检索，合并后封顶）
  const retrievalParts: string[] = []
  let retrievalBudget = MAX_RETRIEVAL_CHARS
  for (const dim of SEMANTIC_DIMENSIONS) {
    if (retrievalBudget <= 200) break
    try {
      const ctx = await buildRetrievalContext(plugin, dim, {
        top: 2,
        maxChars: Math.min(2200, retrievalBudget)
      })
      if (!ctx) continue
      retrievalParts.push(ctx)
      retrievalBudget -= ctx.length
    } catch {
      // 单个维度失败不影响整体
    }
  }
  const retrieval = retrievalParts.join('\n\n')

  // 角色命名对照证据：单独喂给模型逐条核对（这是最容易漏、也最适合结构化比对的一类）
  let nameEvidence: NameMismatchEvidence[] = []
  try {
    nameEvidence = await scanNameMismatchEvidence(plugin)
  } catch {
    nameEvidence = []
  }
  const nameSection = nameEvidence.length
    ? `【角色命名对照（插件从 frontmatter 与正文确定性比对得出，请逐条核对并在确认后作为 error 报出）】\n` +
      nameEvidence
        .slice(0, 30)
        .map((e) =>
          `- 《${e.chapter}》${e.scope === 'pov' ? '视角' : '出场'}角色声明为「${e.declaredName}」，` +
          `但正文 0 次使用该名；通篇写作「${e.actualName}」（${e.actualCount} 次）。` +
          `请核对这是否为同一人的命名冲突。`
        )
        .join('\n')
    : ''

  // v1.19.0：物品命名对照证据（与角色同口径，逐条核对）
  let itemNameEvidence: ItemNameMismatchEvidence[] = []
  try {
    itemNameEvidence = await scanItemNameMismatchEvidence(plugin)
  } catch {
    itemNameEvidence = []
  }
  const itemNameSection = itemNameEvidence.length
    ? `【物品命名对照（插件从 frontmatter 与正文确定性比对得出，请逐条核对并在确认后作为 error 报出）】\n` +
      itemNameEvidence
        .slice(0, 30)
        .map((e) =>
          `- 《${e.chapter}》涉及物品声明为「${e.declaredName}」，` +
          `但正文 0 次使用该名；通篇写作「${e.actualName}」（${e.actualCount} 次）。` +
          `请核对这是否为同一件物品的命名冲突。`
        )
        .join('\n')
    : ''

  // v1.19.0：物品能力边界清单——AI 据此核对正文是否越界/无视代价
  let boundarySection = ''
  try {
    const items = await plugin.itemStore!.scan()
    const withBoundary = items.filter((it) => (it.boundary || '').trim())
    if (withBoundary.length) {
      boundarySection =
        `【物品能力边界清单（作者设定，核对正文是否越界；这是硬约束，不是建议）】\n` +
        withBoundary
          .slice(0, 40)
          .map((it) =>
            `- 「${it.name}」能力：${(it.ability || '未写明').trim()}；边界/代价：${it.boundary.trim()}`
          )
          .join('\n')
    }
  } catch {
    boundarySection = ''
  }

  // 确定性检查结果作为「已查过」背景；命名不一致由上面的专门证据块呈现，不进此清单，避免抑制 AI 核对
  const known = deterministicIssues.length
    ? deterministicIssues
        .filter((i) => i.type !== '角色命名不一致' && i.type !== '物品命名不一致')
        .slice(0, 40)
        .map((i) => `- [${i.type}] ${i.message}`)
        .join('\n')
    : '（无）'

  const userContent = [
    `${index}`.trim(),
    retrieval ? escapeDataDelimiter(retrieval) : '（未检索到正文片段）',
    nameSection ? escapeDataDelimiter(nameSection) : '',
    itemNameSection ? escapeDataDelimiter(itemNameSection) : '',
    boundarySection ? escapeDataDelimiter(boundarySection) : '',
    `【确定性检查已发现的问题（不要重复报）】\n${escapeDataDelimiter(known)}`,
    '请只输出 JSON 数组。'
  ].filter(Boolean).join('\n\n')

  const reply = await chatComplete(
    { ...config, temperature: 0.1, maxOutputTokens: 1600 },
    apiKey,
    [
      { role: 'system', content: getConsistencySystemPrompt() },
      { role: 'user', content: userContent }
    ],
    { signal }
  )

  const parsed = parseSemanticIssues(reply)

  // 用真实章节 basename 集合校正 filePath，AI 编造的路径一律清空
  const realNames = new Set<string>()
  const realPaths = new Set<string>()
  try {
    const metas = await plugin.chapterMetaStore!.scan()
    for (const m of metas) {
      realNames.add(m.chapter)
      realNames.add(m.file.basename)
      realPaths.add(m.file.path)
      realPaths.add(m.file.path.replace(/\.md$/, ''))
    }
  } catch {
    // 扫描失败时清空所有路径，宁可不跳转也不给错链接
  }
  for (const issue of parsed) {
    if (!issue.filePath) continue
    const p = issue.filePath.replace(/\.md$/, '').replace(/\\/g, '/')
    const last = p.split('/').pop() || ''
    if (realPaths.has(p) || realPaths.has(`${p}.md`) || realNames.has(last)) {
      // 保留原值（视图层会尝试解析跳转）
    } else {
      issue.filePath = ''
      issue.detail = `${issue.detail ? issue.detail + ' · ' : ''}（模型给出的位置无法核对，已移除跳转）`
    }
  }

  // v1.20.0：物品改变扫描（独立专用调用；与手工轨迹比对，只报对不上的）
  let itemChangeChars = 0
  try {
    const { section, summaries, chars } = await buildItemChangeContext(plugin)
    itemChangeChars = chars
    if (section && summaries.length) {
      const changeReply = await chatComplete(
        { ...config, temperature: 0.1, maxOutputTokens: 1200 },
        apiKey,
        [
          { role: 'system', content: getItemChangeSystemPrompt() },
          { role: 'user', content: section + '\n\n' + aiText('请只输出 JSON 数组。', 'Output ONLY a JSON array.') }
        ],
        { signal }
      )
      const claims = parseItemChangeClaims(changeReply)
      const changeIssues = filterUnrecordedChanges(claims, summaries)
      // 章节路径校正：与主分析同口径，编造的章节清空跳转
      for (const issue of changeIssues) {
        const p = (issue.filePath || '').replace(/\.md$/, '').replace(/\\/g, '/')
        const last = p.split('/').pop() || ''
        if (!(realPaths.has(p) || realPaths.has(`${p}.md`) || realNames.has(last))) {
          issue.filePath = ''
        }
      }
      parsed.push(...changeIssues)
    }
  } catch {
    // 物品改变扫描失败不影响主分析结果
  }

  return {
    issues: parsed,
    contextChars:
      index.length + retrieval.length + nameSection.length + itemNameSection.length +
      boundarySection.length + known.length + itemChangeChars
  }
}
