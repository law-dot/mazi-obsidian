/**
 * AI 角色提取（v1.10.0）—— 角色卡片面板的「✦ AI 提取角色（当前章）」按钮调用。
 *
 * 范围：当前文档单章。每章一次 chatComplete，输出严格 JSON 候选；
 * AI 只返回结构化文字，不接触任何文件写入接口。候选经用户在弹窗里勾选确认后，
 * 由本模块调用 CharacterStore.create/update 写入，Store 内部统一走 SerialQueue。
 *
 * 规范：
 * - 允许合理推断，但模型必须在 inferred 里声明哪些字段是推断的；插件给卡片补「AI推断」标签。
 * - 已有角色只补新信息：空字段、缺失别名/标签/关系；不覆盖已有非空字段，无新增则略过。
 * - 不写正文、不写章节 frontmatter、不改 mazi-* 块、不删除/重命名角色、不写报告。
 */
import type MaziPlugin from './main'
import type { ChapterMeta } from './chapterMetaStore'
import type { Character, CharacterDraft, Relation } from './types'
import { EMPTY_DRAFT } from './types'
import { chatComplete, AiRequestAbortedError, type AiClientConfig, type ChatMessage } from './aiClient'
import { DATA_BOUNDARY_RULES, dataBoundaryRules, wrapDataBlock } from './aiSkills'
import { aiText, characterExtractPromptEn } from './i18n/aiPrompts'
import { findSimilarNames } from './utils/nameSimilarity'

/** 单章正文送入模型的上限；超出后在段落边界尽量截断 */
const MAX_CHAPTER_CHARS = 16000
/** 单章最多保留的候选数，防止模型凑数 */
const MAX_CANDIDATES = 12
const INFERABLE_FIELDS = ['gender', 'age', 'role', 'want', 'need', 'relations', 'tags'] as const
export type InferableField = (typeof INFERABLE_FIELDS)[number]

export const INFERENCE_LABELS: Record<InferableField, string> = {
  gender: '性别',
  age: '年龄',
  role: '职业',
  want: '想要',
  need: '真正需要',
  relations: '人物关系',
  tags: '标签'
}

export interface AiCharacterRelation {
  target: string
  type: string
  note?: string
}

export interface AiCharacterCandidate {
  id: string
  /** 规范姓名：优先正文中的正式称呼 */
  name: string
  /** 正文中明确指代同一人的其他称呼 */
  aliases: string[]
  gender: string
  age: string
  role: string
  tags: string[]
  summary: string
  want: string
  need: string
  relations: AiCharacterRelation[]
  /** 可核对的原文短引文 */
  evidence: string
  /** 哪些字段是模型推断而非正文明确写出的 */
  inferred: InferableField[]
  /** 由插件按真实章节写入，模型不得提供 */
  source: string
}

export interface CharacterFieldChange {
  field: string
  label: string
  before: string
  after: string
}

export interface CharacterAction {
  id: string
  kind: 'new' | 'update'
  candidate: AiCharacterCandidate
  draft: CharacterDraft
  changes: CharacterFieldChange[]
  /** update 时绑定的已有卡路径 */
  existingPath?: string
  /** 未精确命中、但名字相近的已有卡 */
  similarTo: string[]
  /** 疑似重复时默认不勾选，让作者主动决定 */
  defaultSelected: boolean
}

export interface ExtractResult {
  chapter: ChapterMeta
  candidates: AiCharacterCandidate[]
  contextChars: number
  truncated: boolean
}

/** v1.11.0：逐章提取的阶段，供工具栏动画显示进度 */
export type ExtractStage = 'reading' | 'requesting' | 'parsing' | 'done' | 'failed'
/** v1.11.0：批量提取的单章进度回执 */
export interface ChapterProgress {
  index: number
  total: number
  chapter: string
  stage: ExtractStage
  error?: string
}

/** v1.11.0：步进档位（起始章往后取 N 章；'all' = 到最后） */
export type ExtractStep = 1 | 5 | 10 | 'all'

export interface BatchExtractResult {
  candidates: AiCharacterCandidate[]
  totalChapters: number
  processedChapters: number
  failedChapters: number
  truncatedChapters: number
  contextChars: number
}

/**
 * v1.11.0：按起始章 + 步进切片章节。纯函数，便于自测。
 * 起始章不存在时返回空数组；'all' 表示从起始章一直到末尾。
 */
export function sliceChapters(
  metas: ChapterMeta[],
  startPath: string,
  step: ExtractStep
): ChapterMeta[] {
  const start = metas.findIndex((m) => m.file.path === startPath)
  if (start < 0) return []
  if (step === 'all') return metas.slice(start)
  return metas.slice(start, start + step)
}

/**
 * v1.11.0：跨章合并候选——同名或别名互相命中即视为同一人，字段取并集（不覆盖已有非空值），
 * source 累积为「章A / 章B」。只按 name 精确去重不够（不同章可能用不同别称），故用别名交叉匹配。
 */
export function mergeCandidatesAcrossChapters(
  candidates: AiCharacterCandidate[]
): AiCharacterCandidate[] {
  const groups: AiCharacterCandidate[] = []
  for (const c of candidates) {
    const keys = new Set([c.name, ...c.aliases].map(normName).filter(Boolean))
    let hit = groups.find((g) => {
      const gkeys = new Set([g.name, ...g.aliases].map(normName).filter(Boolean))
      return [...keys].some((k) => gkeys.has(k))
    })
    if (!hit) {
      groups.push({ ...c, aliases: [...c.aliases], tags: [...c.tags], relations: c.relations.map((r) => ({ ...r })), inferred: [...c.inferred] })
      continue
    }
    // 名字取更规范的一个：若新候选名更长且命中名是本名别名，则换新名并把旧名降为别名
    const hitNames = new Set([hit.name, ...hit.aliases].map(normName))
    if (c.name && !hitNames.has(normName(c.name)) && c.name.length > hit.name.length) {
      const old = hit.name
      hit.name = c.name
      if (old && !hit.aliases.includes(old)) hit.aliases.push(old)
    }
    for (const a of c.aliases) if (a && a !== hit.name && !hit.aliases.includes(a)) hit.aliases.push(a)
    for (const t of c.tags) if (!hit.tags.includes(t)) hit.tags.push(t)
    for (const f of c.inferred) if (!hit.inferred.includes(f)) hit.inferred.push(f)
    for (const r of c.relations) {
      if (!foundRelation(hit, r)) hit.relations.push({ ...r })
    }
    for (const f of ['gender', 'age', 'role', 'summary', 'want', 'need'] as const) {
      if (!hit[f] && c[f]) hit[f] = c[f]
    }
    if (c.evidence && !hit.evidence.includes(c.evidence)) {
      hit.evidence = `${hit.evidence} / ${c.evidence}`.slice(0, 180)
    }
    if (c.source && !hit.source.split(' / ').includes(c.source)) {
      hit.source = hit.source ? `${hit.source} / ${c.source}` : c.source
    }
  }
  return groups
}

function foundRelation(target: AiCharacterCandidate, rel: AiCharacterRelation): boolean {
  return target.relations.some((x) => x.target === rel.target && x.type === rel.type)
}

/** v1.10.1：逐条写入回执，供候选面板显示，不必再让用户去开发者控制台找原因 */
export interface ApplyDetail {
  name: string
  kind: 'new' | 'update'
  status: 'created' | 'updated' | 'skipped' | 'failed'
  error?: string
}

export interface ApplyResult {
  created: number
  updated: number
  skipped: number
  failed: number
  errors: string[]
  details: ApplyDetail[]
}

export const CHARACTER_EXTRACT_SYSTEM_PROMPT = `你是一位严谨的长篇小说设定整理助手。你的任务是从【当前这一章】里提取值得建立角色卡的人物，并输出结构化候选。

【硬性要求】
1. 只输出 JSON 数组，不要解释、前后缀、markdown 代码块。没有合适人物就输出 []。
2. 最多 ${MAX_CANDIDATES} 项。不要把只出现一次的普通名词、地点、组织、物品、泛指人群当成人物。
3. 每项字段：
   {"name":"姓名","aliases":["别称"],"gender":"性别","age":"年龄","role":"职业","tags":["标签"],"summary":"一句话简介","want":"外在欲望","need":"内在需求","relations":[{"target":"关系对象","type":"关系类型","note":"备注"}],"evidence":"原文短引文","inferred":["gender"]}
4. 字段可以留空字符串或空数组；不得编造姓名、别称和 evidence。evidence 必须来自本章正文，长度不超过 180 字。
5. name 必须是正文里实际出现、能作为名字的称呼；前后文已登记角色只作为去重背景，不要照抄成新人物。
6. frontmatter 的声明角色与 POV 只是参考；若与正文冲突，以正文实际写法为准。
7. 允许合理推断性别、年龄、职业、标签、Want/Need、人物关系，但凡不是正文明确写出的字段，必须把字段名写进 inferred。inferred 只允许 ${INFERABLE_FIELDS.join(', ')}；summary 是概述，不必列入。
8. role 只填【职业 / 谋生行当】，如"铁匠""丫鬟""女仆""大夫""掌柜""镖师"；严禁填"主角""配角""反派""对手"等叙事定位——那是独立的「角色」字段，由作者人工选定，不要写进 role。正文没写明职业就留空。
9. summary、want、need 只依据本章，不跨章脑补；推断内容要克制，宁可留空。
10. 不要输出 source、path、filePath 等路径字段；来源由插件按真实章节补齐。
11. 不要建议创建、修改、删除任何笔记，不要输出 Markdown，不要输出候选之外的文字。

【资料边界】
${DATA_BOUNDARY_RULES}`

/** 按当前界面语言取角色提取系统提示词（英文契约仍输出原 JSON 字段名与枚举） */
export function getCharacterExtractSystemPrompt(): string {
  return aiText(
    CHARACTER_EXTRACT_SYSTEM_PROMPT,
    characterExtractPromptEn({
      maxCandidates: MAX_CANDIDATES,
      inferableFields: INFERABLE_FIELDS.join(', '),
      dataBoundaryRules: dataBoundaryRules()
    })
  )
}

function cleanString(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function cleanArray(value: unknown, maxItems = 8, itemMax = 40): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    const s = cleanString(item, itemMax)
    if (!s || out.includes(s)) continue
    out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

function cleanRelations(value: unknown): AiCharacterRelation[] {
  if (!Array.isArray(value)) return []
  const out: AiCharacterRelation[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const target = cleanString(r.target, 40)
    const type = cleanString(r.type, 40)
    if (!target || !type) continue
    const note = cleanString(r.note, 100)
    const item: AiCharacterRelation = { target, type }
    if (note) item.note = note
    const key = `${target}::${type}::${note}`
    if (out.some((x) => `${x.target}::${x.type}::${x.note ?? ''}` === key)) continue
    out.push(item)
    if (out.length >= 5) break
  }
  return out
}

function cleanInferred(value: unknown): InferableField[] {
  if (!Array.isArray(value)) return []
  const allowed = new Set<string>(INFERABLE_FIELDS)
  const out: InferableField[] = []
  for (const item of value) {
    const key = cleanString(item, 30)
    if (!allowed.has(key) || out.includes(key as InferableField)) continue
    out.push(key as InferableField)
    if (out.length >= INFERABLE_FIELDS.length) break
  }
  return out
}

/** 容错解析模型返回的 JSON 数组：兼容代码围栏与对象包装，逐字段裁剪，防止脏数据进入写库链 */
export function parseAiCharacterCandidates(text: string): AiCharacterCandidate[] {
  if (!text || !text.trim()) return []
  let raw = text.trim()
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
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { candidates?: unknown; items?: unknown })?.candidates ??
      (parsed as { items?: unknown })?.items
  if (!Array.isArray(list)) return []

  const out: AiCharacterCandidate[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const name = cleanString(o.name, 30)
    if (!name) continue
    out.push({
      id: `extract-${out.length + 1}-${name}`,
      name,
      aliases: cleanArray(o.aliases, 6, 30).filter((a) => a !== name),
      gender: cleanString(o.gender, 30),
      age: cleanString(o.age, 30),
      role: cleanString(o.role, 30),
      tags: cleanArray(o.tags, 5, 30).filter((t) => t !== 'AI提取' && t !== 'AI推断'),
      summary: cleanString(o.summary, 160),
      want: cleanString(o.want, 100),
      need: cleanString(o.need, 100),
      relations: cleanRelations(o.relations),
      evidence: cleanString(o.evidence, 180),
      inferred: cleanInferred(o.inferred),
      source: ''
    })
    if (out.length >= MAX_CANDIDATES) break
  }
  return out
}

function normName(value: string): string {
  return (value || '').trim().toLocaleLowerCase()
}

/** 同一章内按规范姓名去重；重复项合并别名、标签、关系与证据 */
export function dedupeAiCharacterCandidates(
  candidates: AiCharacterCandidate[]
): AiCharacterCandidate[] {
  const map = new Map<string, AiCharacterCandidate>()
  for (const c of candidates) {
    const key = normName(c.name)
    if (!key) continue
    const found = map.get(key)
    if (!found) {
      map.set(key, { ...c, aliases: [...c.aliases], tags: [...c.tags], relations: c.relations.map((r) => ({ ...r })), inferred: [...c.inferred] })
      continue
    }
    for (const a of c.aliases) if (!found.aliases.includes(a) && a !== found.name) found.aliases.push(a)
    for (const t of c.tags) if (!found.tags.includes(t)) found.tags.push(t)
    for (const f of c.inferred) if (!found.inferred.includes(f)) found.inferred.push(f)
    for (const r of c.relations) {
      if (!found.relations.some((x) => x.target === r.target && x.type === r.type)) {
        found.relations.push({ ...r })
      }
    }
    if (!found.summary && c.summary) found.summary = c.summary
    if (!found.evidence && c.evidence) found.evidence = c.evidence
    else if (c.evidence && !found.evidence.includes(c.evidence)) {
      found.evidence = `${found.evidence} / ${c.evidence}`.slice(0, 180)
    }
  }
  return [...map.values()]
}

function toDraft(character: Character): CharacterDraft {
  return {
    name: character.name,
    gender: character.gender,
    age: character.age,
    role: character.role,
    tags: [...character.tags],
    avatar: character.avatar,
    color: character.color,
    summary: character.summary,
    relations: character.relations.map((r) => ({ ...r })),
    aliases: [...character.aliases],
    want: character.want,
    need: character.need,
    // v1.15.0：保留用户手填的扩展字段，避免 AI 补充时清空
    personality: character.personality,
    ability: character.ability,
    faction: character.faction,
    weight: [...character.weight],
    heat: character.heat,
    appearance: character.appearance,
    voice: character.voice,
    secret: character.secret,
    weakness: character.weakness,
    allegiance: character.allegiance,
    gear: character.gear
  }
}

/** 精确命中：规范姓名或已登记别名一致 */
export function findExactCharacter(
  name: string,
  aliases: string[],
  characters: Character[]
): Character | null {
  const keys = new Set([name, ...aliases].map(normName).filter(Boolean))
  for (const c of characters) {
    const labels = [c.name, ...c.aliases].map(normName)
    if (labels.some((label) => keys.has(label))) return c
  }
  return null
}

function similarLabels(candidate: AiCharacterCandidate, characters: Character[]): string[] {
  const hits: string[] = []
  for (const label of [candidate.name, ...candidate.aliases]) {
    for (const hit of findSimilarNames(label, characters)) {
      if (!hits.includes(hit.name)) hits.push(hit.name)
    }
  }
  return hits.slice(0, 3)
}

function markerTags(candidate: AiCharacterCandidate): string[] {
  return candidate.inferred.length > 0 ? ['AI提取', 'AI推断'] : ['AI提取']
}

/** 新建角色卡草稿：允许推断字段填入，但用标签标明来源 */
export function buildNewCharacterDraft(candidate: AiCharacterCandidate): CharacterDraft {
  return {
    ...EMPTY_DRAFT,
    name: candidate.name,
    aliases: [...candidate.aliases],
    gender: candidate.gender,
    age: candidate.age,
    role: candidate.role,
    tags: [...candidate.tags, ...markerTags(candidate)].filter((t, i, arr) => arr.indexOf(t) === i),
    summary: candidate.summary,
    want: candidate.want,
    need: candidate.need,
    relations: candidate.relations.map((r) => ({ ...r }))
  }
}

/**
 * 已有角色：只补新信息，不覆盖已有非空值。
 * 返回 null 表示没有可补充的信息，调用方应略过，不生成更新候选。
 */
export function mergeExistingCharacterWithCandidate(
  existing: Character,
  candidate: AiCharacterCandidate
): { draft: CharacterDraft; changes: CharacterFieldChange[] } | null {
  const draft = toDraft(existing)
  const changes: CharacterFieldChange[] = []

  const fillScalar = (
    field: 'gender' | 'age' | 'role' | 'want' | 'need' | 'summary',
    label: string,
    value: string
  ): void => {
    if (draft[field] || !value) return
    draft[field] = value
    changes.push({ field, label, before: '（空）', after: value })
  }
  fillScalar('gender', '性别', candidate.gender)
  fillScalar('age', '年龄', candidate.age)
  fillScalar('role', '职业', candidate.role)
  fillScalar('want', '想要', candidate.want)
  fillScalar('need', '真正需要', candidate.need)
  fillScalar('summary', '一句话简介', candidate.summary)

  const beforeAliases = [...draft.aliases]
  for (const alias of candidate.aliases) {
    if (!alias || alias === draft.name || draft.aliases.includes(alias)) continue
    draft.aliases.push(alias)
  }
  if (draft.aliases.length !== beforeAliases.length) {
    changes.push({
      field: 'aliases',
      label: '别称',
      before: beforeAliases.join('、') || '（空）',
      after: draft.aliases.join('、')
    })
  }

  const beforeTags = [...draft.tags]
  for (const tag of candidate.tags) {
    if (tag && !draft.tags.includes(tag)) draft.tags.push(tag)
  }
  if (draft.tags.length !== beforeTags.length) {
    changes.push({
      field: 'tags',
      label: '标签',
      before: beforeTags.join('、') || '（空）',
      after: draft.tags.join('、')
    })
  }

  const beforeRelationKeys = draft.relations.map((r) => `${r.target}/${r.type}`)
  for (const relation of candidate.relations) {
    if (!relation.target || !relation.type) continue
    if (draft.relations.some((r) => r.target === relation.target && r.type === relation.type)) continue
    draft.relations.push({ ...relation })
  }
  const afterRelationKeys = draft.relations.map((r) => `${r.target}/${r.type}`)
  if (afterRelationKeys.length !== beforeRelationKeys.length) {
    changes.push({
      field: 'relations',
      label: '人物关系',
      before: beforeRelationKeys.join('、') || '（空）',
      after: afterRelationKeys.join('、')
    })
  }

  // 没有任何实质补充就略过；不要把仅加「AI提取」标签也算作新信息。
  if (changes.length === 0) return null

  for (const tag of markerTags(candidate)) {
    if (!draft.tags.includes(tag)) draft.tags.push(tag)
  }
  changes.push({
    field: 'provenance',
    label: '来源标记',
    before: beforeTags.join('、') || '（空）',
    after: draft.tags.join('、')
  })
  return { draft, changes }
}

/** 把模型候选转成「新建 / 补充已有卡」动作，并自动略过无新信息的已登记角色 */
export function buildCharacterActions(
  candidates: AiCharacterCandidate[],
  characters: Character[]
): { actions: CharacterAction[]; skipped: number } {
  const actions: CharacterAction[] = []
  let skipped = 0
  for (const candidate of candidates) {
    const exact = findExactCharacter(candidate.name, candidate.aliases, characters)
    if (exact) {
      const merged = mergeExistingCharacterWithCandidate(exact, candidate)
      if (!merged) {
        skipped += 1
        continue
      }
      actions.push({
        id: `update-${exact.file.path}-${candidate.id}`,
        kind: 'update',
        candidate,
        draft: merged.draft,
        changes: merged.changes,
        existingPath: exact.file.path,
        similarTo: [],
        defaultSelected: true
      })
      continue
    }
    const similarTo = similarLabels(candidate, characters)
    actions.push({
      id: `new-${candidate.id}`,
      kind: 'new',
      candidate,
      draft: buildNewCharacterDraft(candidate),
      changes: [],
      similarTo,
      defaultSelected: similarTo.length === 0
    })
  }
  return { actions, skipped }
}

function stripFrontmatter(text: string): string {
  return text.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '')
}

function truncateChapterBody(body: string): string {
  if (body.length <= MAX_CHAPTER_CHARS) return body
  const head = body.slice(0, MAX_CHAPTER_CHARS)
  const boundary = Math.max(head.lastIndexOf('\n\n'), head.lastIndexOf('\n'))
  return `${head.slice(0, boundary > MAX_CHAPTER_CHARS * 0.7 ? boundary : MAX_CHAPTER_CHARS)}\n\n[本轮正文过长，已在段落边界截断]`
}

/** 解析「当前文档」对应的正文章节：最近打开笔记 > 当前活动文件，且必须是 chapterMetaStore 扫描到的章节 */
export async function resolveCurrentChapter(plugin: MaziPlugin): Promise<ChapterMeta | null> {
  const metas = await plugin.chapterMetaStore.scan()
  const candidates = [plugin.lastOpenedNotePath, plugin.app.workspace.getActiveFile()?.path ?? '']
  for (const path of candidates) {
    if (!path || plugin.isInternalPath(path)) continue
    const found = metas.find((m) => m.file.path === path)
    if (found) return found
  }
  return null
}

/** 当前章一次模型调用：资料块防注入，路径与已登记角色由插件提供，不采信模型返回的路径 */
export async function extractCharactersFromChapter(
  plugin: MaziPlugin,
  config: AiClientConfig,
  apiKey: string,
  chapter: ChapterMeta,
  options: { signal?: AbortSignal; onStage?: (stage: ExtractStage) => void } = {}
): Promise<ExtractResult> {
  options.onStage?.('reading')
  const raw = await plugin.app.vault.cachedRead(chapter.file)
  const body = stripFrontmatter(raw).trim()
  const truncated = body.length > MAX_CHAPTER_CHARS
  const chapterText = truncateChapterBody(body)
  const registered = plugin.store.list()
    .map((c) => `- ${c.name}${c.aliases.length ? `（别称：${c.aliases.join('、')}）` : ''}${c.summary ? `：${c.summary}` : ''}`)
    .join('\n') || '（暂无）'

  const data = [
    '【提取范围】当前文档单章；不要跨章检索，也不要使用互联网。',
    `【章节路径（插件提供）】${chapter.file.path}`,
    `【章节名（插件提供）】${chapter.chapter}`,
    `【卷（插件提供）】${chapter.volume}`,
    `【frontmatter 声明角色（仅参考）】${chapter.characters.join('、') || '（空）'}`,
    `【frontmatter POV（仅参考）】${chapter.pov || '（空）'}`,
    '【已登记角色（去重背景，不是新人物）】',
    registered,
    '【本章正文】',
    chapterText
  ].join('\n')

  const messages: ChatMessage[] = [
    { role: 'system', content: getCharacterExtractSystemPrompt() },
    {
      role: 'user',
      content: `${wrapDataBlock(data)}\n\n${aiText(
        '请从上述资料里的【本章正文】提取角色，严格按系统规则输出 JSON 数组。',
        'Extract characters from 【本章正文】 in the data above and output a JSON array strictly following the system rules.'
      )}`
    }
  ]
  options.onStage?.('requesting')
  const reply = await chatComplete(config, apiKey, messages, { signal: options.signal })
  options.onStage?.('parsing')
  const candidates = dedupeAiCharacterCandidates(parseAiCharacterCandidates(reply))
    .map((c) => ({ ...c, source: chapter.chapter }))
  options.onStage?.('done')
  return { chapter, candidates, contextChars: data.length, truncated }
}

/**
 * v1.11.0：批量逐章提取——按步进切片，逐章调用单章提取，单章失败跳过继续，
 * 全程支持中断；跨章候选合并成一份清单。每章各阶段通过 onProgress 回报给工具栏动画。
 */
export async function extractCharactersFromChapters(
  plugin: MaziPlugin,
  config: AiClientConfig,
  apiKey: string,
  chapters: ChapterMeta[],
  options: { signal?: AbortSignal; onProgress?: (p: ChapterProgress) => void } = {}
): Promise<BatchExtractResult> {
  const all: AiCharacterCandidate[] = []
  let processed = 0
  let failed = 0
  let truncated = 0
  let contextChars = 0
  const total = chapters.length
  for (let i = 0; i < total; i++) {
    if (options.signal?.aborted) throw new AiRequestAbortedError()
    const chapter = chapters[i]
    try {
      const result = await extractCharactersFromChapter(plugin, config, apiKey, chapter, {
        signal: options.signal,
        onStage: (stage) => options.onProgress?.({ index: i + 1, total, chapter: chapter.chapter, stage })
      })
      processed += 1
      contextChars += result.contextChars
      if (result.truncated) truncated += 1
      all.push(...result.candidates)
    } catch (err) {
      if (err instanceof AiRequestAbortedError) throw err
      failed += 1
      options.onProgress?.({
        index: i + 1, total, chapter: chapter.chapter, stage: 'failed',
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }
  return {
    candidates: mergeCandidatesAcrossChapters(all),
    totalChapters: total,
    processedChapters: processed,
    failedChapters: failed,
    truncatedChapters: truncated,
    contextChars
  }
}

/** 用户勾选确认后写入；新建与补充都通过 CharacterStore（内部 SerialQueue）串行执行 */
export async function applyCharacterCandidates(
  plugin: MaziPlugin,
  actions: CharacterAction[]
): Promise<ApplyResult> {
  const result: ApplyResult = {
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    details: []
  }
  // 本批次已写入的名字/别名，弥补 metadataCache 可能尚未刷新的窗口
  const writtenKeys = new Set<string>()
  const keysOf = (candidate: AiCharacterCandidate): string[] =>
    [candidate.name, ...candidate.aliases].map(normName).filter(Boolean)
  const seenInBatch = (candidate: AiCharacterCandidate): boolean =>
    keysOf(candidate).some((key) => writtenKeys.has(key))
  const remember = (candidate: AiCharacterCandidate): void => {
    for (const key of keysOf(candidate)) writtenKeys.add(key)
  }
  const record = (action: CharacterAction, status: ApplyDetail['status'], error?: string): void => {
    result.details.push({ name: action.candidate.name, kind: action.kind, status, ...(error ? { error } : {}) })
  }

  for (const action of actions) {
    try {
      const characters = plugin.store.list()
      if (action.kind === 'update') {
        const existing = characters.find((c) => c.file.path === action.existingPath)
        if (!existing) {
          result.skipped += 1
          record(action, 'skipped', '找不到原角色卡，可能已被移走或改名')
          continue
        }
        const merged = mergeExistingCharacterWithCandidate(existing, action.candidate)
        if (!merged) {
          result.skipped += 1
          record(action, 'skipped', '重新核对后已无新信息，略过')
          continue
        }
        await plugin.store.update(existing, merged.draft)
        remember(action.candidate)
        result.updated += 1
        record(action, 'updated')
      } else {
        if (
          seenInBatch(action.candidate) ||
          findExactCharacter(action.candidate.name, action.candidate.aliases, characters)
        ) {
          result.skipped += 1
          record(action, 'skipped', '同名角色已存在，避免重复建卡')
          continue
        }
        await plugin.store.create(action.draft)
        remember(action.candidate)
        result.created += 1
        record(action, 'created')
      }
    } catch (err) {
      // 尽量给出可判断的原因；err 偶尔不是 Error（例如 Obsidian 抛字符串）
      const message = err instanceof Error
        ? err.message
        : (typeof err === 'string' ? err : JSON.stringify(err ?? '未知错误'))
      result.failed += 1
      result.errors.push(`${action.candidate.name}：${message}`)
      record(action, 'failed', message)
    }
  }
  return result
}

/** 供 UI 显示推断字段中文名 */
export function formatInferredFields(fields: InferableField[]): string {
  return fields.map((f) => INFERENCE_LABELS[f]).join('、')
}
