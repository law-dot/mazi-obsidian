/**
 * 雪花卡片类型注册表（v2 数据层的一部分，纯数据、无 Obsidian 依赖）。
 *
 * 类型存在布局 JSON 的 node.type 上，不写进 md 正文——正文仍是唯一内容真源，
 * 类型只决定视图里的颜色、图标、可用操作与骨架模板。
 * 旧数据没有 type 时一律回退为 'note'，因此加字段不需要数据迁移。
 * 显示名 / 说明 / 模板按界面语言取；类型 id 与 CSS 变量是数据契约不随语言变化。
 */
import { getLanguage, TABLES } from '../i18n'

export type SnowflakeCardType =
  | 'logline'
  | 'logline-para'
  | 'character'
  | 'outline'
  | 'scene'
  | 'chapter'
  | 'suspense'
  | 'note'

export interface SnowflakeTypeMeta {
  id: SnowflakeCardType
  /** 中文显示名 */
  label: string
  /** lucide 图标名（Obsidian setIcon 用） */
  icon: string
  /** CSS 变量名，视图层用 var(name, fallback) 取色 */
  colorVar: string
  /** 雪花十步法中的阶段号；自由类型（悬念/笔记）为 null */
  step: number | null
  /** 结构化字段（写进正文块，保持单块短卡模型） */
  fields: string[]
  /** 骨架模板正文，行间不留空行以保证仍是一个块 */
  template: string
  desc: string
}

export const DEFAULT_CARD_TYPE: SnowflakeCardType = 'note'

export const SNOWFLAKE_CARD_TYPES: readonly SnowflakeCardType[] = [
  'logline',
  'logline-para',
  'character',
  'outline',
  'scene',
  'chapter',
  'suspense',
  'note'
]

export const SNOWFLAKE_TYPE_META: Record<SnowflakeCardType, SnowflakeTypeMeta> = {
  logline: {
    id: 'logline',
    label: '一句话梗概',
    icon: 'feather',
    colorVar: '--mazi-type-logline',
    step: 1,
    fields: [],
    template: '一句话讲清全书：谁，想要什么，挡在前面的是什么。',
    desc: '全书的一句话概括，雪花的起点'
  },
  'logline-para': {
    id: 'logline-para',
    label: '一段式梗概',
    icon: 'align-left',
    colorVar: '--mazi-type-logline-para',
    step: 2,
    fields: [],
    template: '开端：\n转折一：\n中点：\n转折二：\n结局：',
    desc: '三幕五句，把一句话展开成一段'
  },
  character: {
    id: 'character',
    label: '人物小传',
    icon: 'user',
    colorVar: '--mazi-type-character',
    step: 3,
    fields: ['目标', '动机', '冲突', '顿悟', '缺点'],
    template: '目标：\n动机：\n冲突：\n顿悟：\n缺点：',
    desc: '目标 / 动机 / 冲突 / 顿悟 / 缺点'
  },
  outline: {
    id: 'outline',
    label: '一页大纲',
    icon: 'list',
    colorVar: '--mazi-type-outline',
    step: 4,
    fields: [],
    template: '按顺序写出章节要点，每章一段。',
    desc: '章节级骨架，可展开为章节卡'
  },
  scene: {
    id: 'scene',
    label: '场景卡',
    icon: 'clapperboard',
    colorVar: '--mazi-type-scene',
    step: 7,
    fields: ['目标', '阻碍', '转折'],
    template: '地点：\n出场人物：\n目标：\n阻碍：\n转折：',
    desc: '单个场景的目标 / 阻碍 / 转折'
  },
  chapter: {
    id: 'chapter',
    label: '章节卡',
    icon: 'file-text',
    colorVar: '--mazi-type-chapter',
    step: 6,
    fields: ['概要'],
    template: '本章概要：\n冲突：\n结果：',
    desc: '可「展开为章节」写入正文，并回显字数'
  },
  suspense: {
    id: 'suspense',
    label: '悬念伏笔',
    icon: 'help-circle',
    colorVar: '--mazi-type-suspense',
    step: null,
    fields: ['铺设章节', '回收章节'],
    template: '悬念：\n铺设章节：\n回收章节：',
    desc: '待回收的扣子，可登记为伏笔'
  },
  note: {
    id: 'note',
    label: '自由笔记',
    icon: 'sticky-note',
    colorVar: '--mazi-type-note',
    step: null,
    fields: [],
    template: '',
    desc: '自由想法；旧数据缺省类型也归到这里'
  }
}

export function isSnowflakeCardType(value: unknown): value is SnowflakeCardType {
  return typeof value === 'string' && (SNOWFLAKE_CARD_TYPES as readonly string[]).includes(value)
}

/** 非法或缺失的类型一律回退为 note，保证旧数据与手改 JSON 不会破坏视图 */
export function normalizeCardType(value: unknown): SnowflakeCardType {
  return isSnowflakeCardType(value) ? value : DEFAULT_CARD_TYPE
}

/** 按当前界面语言返回类型显示名、说明、结构化字段与骨架模板；类型 id 是数据契约不变 */
export function typeMeta(type: unknown): SnowflakeTypeMeta {
  const base = SNOWFLAKE_TYPE_META[normalizeCardType(type)]
  if (getLanguage() === 'zh') return base
  const tbl = TABLES.en
  const pick = (key: string, fallback: string): string => tbl[key] ?? TABLES.zh[key] ?? fallback
  const id = base.id
  const fieldsRaw = pick(`ui.snowflake.type.${id}.fields`, '')
  return {
    ...base,
    label: pick(`ui.snowflake.type.${id}.label`, base.label),
    desc: pick(`ui.snowflake.type.${id}.desc`, base.desc),
    template: pick(`ui.snowflake.type.${id}.template`, base.template),
    fields: fieldsRaw ? fieldsRaw.split(',').filter(Boolean) : []
  }
}

/** 视图层取色：未定义对应 CSS 变量时退回主题强调色 */
export function typeColor(type: unknown): string {
  return `var(${typeMeta(type).colorVar}, var(--interactive-accent))`
}
