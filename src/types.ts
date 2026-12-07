import type { TFile } from 'obsidian'

/** 角色之间的关系 */
export interface Relation {
  target: string
  type: string
  note?: string
}

/** 一个角色 = 一个 Markdown 笔记 */
export interface Character {
  file: TFile
  name: string
  gender: string
  age: string
  /** 职业：谋生行当（铁匠、丫鬟、女仆…）。v1.15.1 起与「角色」彻底分开；
   *  旧版曾叫「定位」并混入主角/配角，AI 提取也已改为只填职业。 */
  role: string
  tags: string[]
  avatar: string
  color: string
  summary: string
  relations: Relation[]
  /** 别称：正文里用来指代该角色的其他叫法，只有登记过的才会被自动识别 */
  aliases: string[]
  /** 人物弧线 · 外在欲望（Want）：选填，无感引导用 */
  want: string
  /** 人物弧线 · 内在需求（Need）：选填，无感引导用 */
  need: string
  /** v1.15.0：以下为扩展字段，全部存 frontmatter，旧卡缺失时为空 */
  /** 性格 */
  personality: string
  /** 能力 */
  ability: string
  /** 所属派别 */
  faction: string
  /** 角色：叙事定位标签（主角/配角/龙套/路人/男一/女一/男二/女二），多选。
   *  注意与 role（职业）分开：职业是谋生行当，角色是在故事里的定位。 */
  weight: string[]
  /** 热度星级 0–5，0 表示未设置（角色重要性） */
  heat: number
  /** 外貌特征 */
  appearance: string
  /** 说话风格（仅 frontmatter + 列表视图） */
  voice: string
  /** 秘密 / 底牌（仅 frontmatter + 列表视图） */
  secret: string
  /** 弱点 / 软肋（仅 frontmatter + 列表视图） */
  weakness: string
  /** 立场 / 阵营（仅 frontmatter + 列表视图） */
  allegiance: string
  /** 兵器 / 信物引用（仅 frontmatter + 列表视图） */
  gear: string
}

/** 角色（叙事定位）可选标签：主角/配角/龙套/路人/男一/女一/男二/女二 */
export const WEIGHT_OPTIONS = [
  '男一', '女一', '男二', '女二', '主角', '配角', '龙套', '路人'
] as const

/** 表单里的临时数据，与 Character 解耦，避免带着 TFile 到处跑 */
export interface CharacterDraft {
  name: string
  gender: string
  age: string
  role: string
  tags: string[]
  avatar: string
  color: string
  summary: string
  relations: Relation[]
  aliases: string[]
  want: string
  need: string
  personality: string
  ability: string
  faction: string
  weight: string[]
  heat: number
  appearance: string
  voice: string
  secret: string
  weakness: string
  allegiance: string
  gear: string
}

export const EMPTY_DRAFT: CharacterDraft = {
  name: '',
  gender: '',
  age: '',
  role: '',
  tags: [],
  avatar: '',
  color: '',
  summary: '',
  relations: [],
  aliases: [],
  want: '',
  need: '',
  personality: '',
  ability: '',
  faction: '',
  weight: [],
  heat: 0,
  appearance: '',
  voice: '',
  secret: '',
  weakness: '',
  allegiance: '',
  gear: ''
}
