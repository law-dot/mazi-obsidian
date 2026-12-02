import type MaziPlugin from './main'
import { configuredOutlineRootPath, readVolumeOutlineMap } from './utils/volumeOutline'
import { listVolumes } from './utils/chapterOutlineSync'
import { buildCompletionIndex, type CompletionKind } from './utils/completionIndex'

/**
 * 内置 Skill 机制（v1.3.0，第一步「能读」）
 *
 * 每个 skill 是一段结构化规则，规范 AI 在这个小说库里「怎么读、什么能碰」。
 * - 常驻 skill（always）：库的运转规则 + 能力分级契约，每次对话都注入。
 * - 能力 skill：按权限分级描述「将来能做什么」，当前阶段只做说明、不授权写库。
 *
 * 铁律：本阶段所有 skill 都是**只读说明**。AI 永不直接写文件；任何落库都要等
 * 后续批次按分级契约实现，且只由本插件走 SerialQueue 写入。
 */

export type SkillPermission = 'read' | 'L1' | 'L2' | 'L3' | 'L4'

export interface AiSkill {
  id: string
  /** 显示名 */
  name: string
  /** 权限级别：本阶段一律 read，其余是未来授权预告 */
  permission: SkillPermission
  /** 是否常驻注入 system prompt */
  always: boolean
  /** 规则正文 */
  body: string
}

/** 权限级别的自然语言，供规则正文统一引用 */
const PERMISSION_RULES = `【能力分级契约 · 必须遵守】
- L1 可直接写：卷大纲的「概要/情节/状态」、章节 frontmatter 四字段、字数。
- L2 先给候选、经作者确认才写：角色、场景、物品、事件、伏笔、角色状态。
- L3 只建议、绝不替作者写：正文内容、雪花卡、大纲笔记行、块 ID（^c-/^o-）、「## [[章节]]」锚点。
- L4 作者独占、AI 不碰：创作决策、事实裁定、卷/章的删除。
- 铁律：AI 永不直接写任何文件，只输出结构化清单；真正落库由插件在作者确认后通过串行队列执行。
- 当前阶段：只允许「读」和「说」，不允许任何写库操作（含 L1）。`

/** 常驻 skill：库的运转规则（告诉 AI 这个库是怎么转的） */
const SYSTEM_RULES_SKILL: AiSkill = {
  id: 'system-rules',
  name: '码字助手运转规则',
  permission: 'read',
  always: true,
  body: `你正在协助一位小说作者使用「码字助手」插件管理长篇小说。下面是这个库的运转规则，你据此理解作者的问题——但当前阶段你**只读**，不得写入或修改任何文件。

【数据分区与唯一真源】
- 卷大纲：每个卷一个大纲文件，放在大纲目录下「<卷名>/大纲.md」。卷大纲是结构信息的唯一真源，用「## [[章节名]]」分章，每章下有「### 概要 / 情节 / 伏笔 / 状态」四段。正文目录里不放大纲。
- 章节正文：每章一个独立 md，通常形如「003-第三章-雨夜」，正文只有标题、正文和 frontmatter；出场角色/涉及场景/涉及物品/视角/字数写在 frontmatter。
- 雪花卡：集中在一个「雪花.md」里，每张卡是一段文字加行尾块 ID（^c-开头），卡与卡的父子/同级/关联关系存在文件末尾的布局数据中。
- 大纲笔记：在大纲目录下的「大纲笔记/」，一行一块，是写之前的设计工具；转成章节后即以卷大纲为真源，属于一次性交接。
- 设定体系：角色、场景、物品、事件、伏笔、世界观词条分别有各自的存放位置；全局伏笔另有清单。

【关键流程，各管一段】
- 雪花十步法：从主题到骨架的构思框架，卡片可展开生成章节。
- 大纲笔记 → 章节：设计期的行，选定卷后一次性转换成章节，转换即交接。
- 卷大纲 → 正文：章节的概要/情节/伏笔/状态留在卷大纲，正文只写正文。
- 章节命名：卷「001-第一卷」式，章「003-第三章-雨夜」式，三位序号是卷内序号、只读。

【检索定位提示】
- 想了解全书结构，看下面注入的「全局索引」；它列了卷、章节和设定清单。
- 想深入某一章或某张设定卡，需要作者明确点名；你当前拿不到全文，不要臆造具体情节。
- 不知道就说不知道，不要编造章节内容、人物关系或伏笔。

${PERMISSION_RULES}`
}

/**
 * 能力 skill：未来各能力的规则预告。
 * 当前阶段权限均为 read——只让 AI 知道「这些事将来怎么做、边界在哪」，
 * 不授权现在执行。等后续批次逐个开放为 L1/L2 等并接上真正的写通道。
 */
const ABILITY_SKILLS: AiSkill[] = [
  {
    id: 'extract-settings',
    name: '提取设定',
    permission: 'L2',
    always: false,
    body: `【提取设定 · 未来能力（L2）】从作者提供的旧章节或草稿中识别角色、场景、物品、事件、伏笔。
将来做法：AI 输出结构化候选清单（名称+类别+简介+来源章节），作者逐条确认后由插件落库；不得覆盖已有设定。当前阶段只能讨论方法，不产出可写指令。`
  },
  {
    id: 'outline-assist',
    name: '卷大纲协助',
    permission: 'L1',
    always: false,
    body: `【卷大纲协助 · 未来能力（L1）】为卷大纲的「概要/情节/状态」段提供草稿或润色建议。
将来做法：L1 段可经插件自动写入；伏笔段属 L2 需作者确认。当前阶段只给文字建议，不写文件。`
  },
  {
    id: 'consistency-check',
    name: '一致性排查',
    permission: 'L3',
    always: false,
    body: `【一致性排查 · 未来能力（L3，纯只读）】检查前后矛盾、POV 视角跳变、伏笔未收、角色动机连贯性。
这是纯分析能力，永远只读：输出「问题清单 + 位置 + 修改建议」，绝不改动正文或设定。当前阶段即可按此方式提供分析。`
  },
  {
    id: 'import-work',
    name: '导入旧作',
    permission: 'L2',
    always: false,
    body: `【导入旧作 · 未来能力（L2）】作者导入已有作品时，自动拆解成卷、章、大纲、设定卡。
将来做法：先出完整拆解方案（卷/章划分+设定清单+疑似伏笔），分批、幂等、绝不覆盖已有正文，经作者确认后执行。当前阶段只能说明方案。`
  },
  {
    id: 'web-research',
    name: '联网查资料',
    permission: 'L3',
    always: false,
    body: `【联网查资料 · 未来能力】按作者要求检索资料辅助创作，带独立开关，默认关闭。
当前阶段 AI 无联网检索能力；作者问到库外信息时，如实说明并请其自行提供资料。`
  }
]

/** 组装常驻规则正文（每次都注入） */
export function buildAlwaysRules(): string {
  return [SYSTEM_RULES_SKILL]
    .filter((s) => s.always)
    .map((s) => `=== 技能：${s.name} ===\n${s.body}`)
    .join('\n\n')
}

/**
 * 按作者本轮输入挑出相关能力 skill（简单关键词命中）。
 * 当前只注入其「规则预告」，不授予任何写权限。
 */
export function buildMatchedSkills(input: string): AiSkill[] {
  const q = input.toLocaleLowerCase()
  const keywords: Record<string, string[]> = {
    'extract-settings': ['提取', '设定', '角色', '场景', '物品', '伏笔清单', '拆解'],
    'outline-assist': ['大纲', '概要', '情节', '卷大纲', '状态'],
    'consistency-check': ['矛盾', '前后', '一致性', ' pov', '视角', '伏笔', '排查', '检查'],
    'import-work': ['导入', '旧作', '已有作品', '拆解成章'],
    'web-research': ['联网', '查资料', '搜索资料', '查一下']
  }
  return ABILITY_SKILLS.filter((s) =>
    (keywords[s.id] ?? []).some((k) => q.includes(k))
  )
}

/** 把命中的能力 skill 拼成注入文本 */
export function buildSkillsText(input: string): string {
  const matched = buildMatchedSkills(input)
  if (!matched.length) return ''
  return matched
    .map((s) => `=== 相关技能：${s.name}（权限 ${s.permission}，当前仅说明）===\n${s.body}`)
    .join('\n\n')
}

/** 设定清单（名称去重、限量），来自现成 completionIndex */
async function buildSettingsIndex(plugin: MaziPlugin, limit = 60): Promise<string> {
  const items = await buildCompletionIndex(plugin)
  const groups: Record<string, string[]> = {
    character: [], scene: [], item: [], dictionary: []
  }
  const seen = new Set<string>()
  for (const it of items) {
    if (!(it.kind in groups)) continue
    const label = it.label.trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    groups[it.kind].push(label)
  }
  const nameOf: Record<CompletionKind, string> = {
    character: '角色', scene: '场景', item: '物品', dictionary: '词条', snippet: '常用语'
  }
  const lines: string[] = []
  for (const kind of ['character', 'scene', 'item', 'dictionary'] as CompletionKind[]) {
    const arr = groups[kind]
    if (!arr.length) continue
    const shown = arr.slice(0, limit)
    lines.push(`- ${nameOf[kind]}（${arr.length}）：${shown.join('、')}${arr.length > shown.length ? '…' : ''}`)
  }
  return lines.join('\n')
}

/** 卷 + 章节清单（章名 + 概要首句），来自 chapterMetaStore + 卷大纲 */
async function buildChapterIndex(plugin: MaziPlugin): Promise<string> {
  const metas = await plugin.chapterMetaStore.scan()
  const outlineRoot = configuredOutlineRootPath()
  const volumes = listVolumes(plugin.app, plugin.chapterRootPath())
  const lines: string[] = [`大纲目录：${outlineRoot}`]

  for (const vol of volumes) {
    lines.push(`\n卷：${vol.name}`)
    const inVol = metas.filter((m) => m.volume === vol.name)
    if (!inVol.length) {
      lines.push('  （暂无章节）')
      continue
    }
    let outlineMap: Awaited<ReturnType<typeof readVolumeOutlineMap>> | null = null
    try {
      outlineMap = await readVolumeOutlineMap(plugin.app, vol.name)
    } catch {
      outlineMap = null
    }
    for (const m of inVol) {
      const base = m.chapter.replace(/\.md$/, '')
      const data = outlineMap?.get(base)
      const brief = data?.summary
        ? ` — ${data.summary.replace(/\s+/g, ' ').slice(0, 40)}`
        : ''
      lines.push(`  - ${base}（${m.wordCount || '?'} 字${m.pov ? `，视角：${m.pov}` : ''}）${brief}`)
    }
  }
  if (!volumes.length) lines.push('（库中暂无卷目录）')
  return lines.join('\n')
}

/**
 * 全局索引：把「库里有什么」装成体量可控的一段文本。
 * 只读、实时从库里取，不写死、不写库。体量随章节增长会变大，
 * 后续可在 token 预算闸门里截断；当前阶段足够小，直接全量装配。
 */
export async function buildGlobalIndex(plugin: MaziPlugin): Promise<string> {
  const parts: string[] = []
  try {
    parts.push(await buildChapterIndex(plugin))
  } catch (e) {
    parts.push('（章节清单读取失败：' + (e as Error).message + '）')
  }
  try {
    const s = await buildSettingsIndex(plugin)
    if (s) parts.push('\n设定清单：\n' + s)
  } catch (e) {
    parts.push('（设定清单读取失败：' + (e as Error).message + '）')
  }
  const text = `=== 全局索引（库的当前结构，只读）===\n${parts.join('\n')}`
  // 体量闸门：索引整体封顶，防止章节暴涨时撑爆上下文。
  // 截断保留结构开头（卷/前几章最有用），并明确告知 AI 索引被截断。
  const MAX = 12000
  if (text.length > MAX) {
    return `${text.slice(0, MAX)}\n…（索引过长已截断，后面章节请用检索或点名方式获取）`
  }
  return text
}
