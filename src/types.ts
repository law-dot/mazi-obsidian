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
}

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
  need: ''
}
