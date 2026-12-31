/**
 * 雪花十步法骨架生成器（P6b）。
 *
 * 骨架只是一份「空卡模板树」：一键搭出从一句话梗概到章节、场景的层级，
 * 每张卡带对应类型的正文模板，用户再逐张填写。它不是锁死流程的强制步骤——
 * 骨架生成后依然可以自由加卡、加父、加子、改类型。
 *
 * buildSnowflakeSkeleton 是纯函数，便于独立验证结构。
 */
import {
  genCardId,
  SnowflakeBoardStore,
  SnowflakeCardSpec
} from '../snowflakeBoardStore'
import {
  typeMeta,
  SnowflakeCardType
} from './snowflakeCardTypes'
import { getLanguage, t } from '../i18n'
import { chapterOrdinalLabel } from './chapterNaming'

export interface SnowflakeSkeletonOptions {
  chapterCount?: number
  scenesPerChapter?: number
}

export interface SkeletonCard {
  /** 批次内标识，供 parentKey 引用 */
  key: string
  parentKey: string | null
  title: string
  type: SnowflakeCardType
  body: string
}

const template = (type: SnowflakeCardType): string => typeMeta(type).template

/** 按「一句话 → 一段式 → 人物 → 一页大纲 → 章节 → 场景 → 悬念」产出骨架 */
export function buildSnowflakeSkeleton(
  opts: SnowflakeSkeletonOptions = {}
): SkeletonCard[] {
  const lang = getLanguage()
  const chapterCount = Math.max(1, Math.min(10, Math.floor(opts.chapterCount ?? 3)))
  const scenesPerChapter = Math.max(1, Math.min(5, Math.floor(opts.scenesPerChapter ?? 2)))

  const cards: SkeletonCard[] = [
    { key: 'logline', parentKey: null, title: t('ui.snowflake.type.logline.label'), type: 'logline', body: template('logline') },
    { key: 'logline-para', parentKey: 'logline', title: t('ui.snowflake.type.logline-para.label'), type: 'logline-para', body: template('logline-para') },
    { key: 'character-hero', parentKey: 'logline', title: t('ui.snowflake.skeleton.hero'), type: 'character', body: template('character') },
    { key: 'character-foe', parentKey: 'logline', title: t('ui.snowflake.skeleton.foe'), type: 'character', body: template('character') },
    { key: 'character-key', parentKey: 'logline', title: t('ui.snowflake.skeleton.key'), type: 'character', body: template('character') },
    { key: 'outline', parentKey: 'logline', title: t('ui.snowflake.type.outline.label'), type: 'outline', body: template('outline') }
  ]

  for (let c = 1; c <= chapterCount; c++) {
    const chapterKey = `chapter-${c}`
    cards.push({
      key: chapterKey,
      parentKey: 'outline',
      title: chapterOrdinalLabel(c, lang),
      type: 'chapter',
      body: template('chapter')
    })
    for (let s = 1; s <= scenesPerChapter; s++) {
      cards.push({
        key: `scene-${c}-${s}`,
        parentKey: chapterKey,
        title: lang === 'en' ? `Scene ${c}-${s}` : `场景 ${c}-${s}`,
        type: 'scene',
        body: template('scene')
      })
    }
  }

  cards.push({
    key: 'suspense',
    parentKey: 'logline',
    title: t('ui.snowflake.skeleton.suspense'),
    type: 'suspense',
    body: template('suspense')
  })

  return cards
}

export interface SkeletonGenerateResult {
  added: number
  /** key → 实际卡片 ID（块 ID），供后续闭环引用 */
  ids: Record<string, string>
}

/** 批量追加骨架到现有板，绝不覆盖已有卡片 */
export async function generateSnowflakeSkeleton(
  store: SnowflakeBoardStore,
  opts: SnowflakeSkeletonOptions = {}
): Promise<SkeletonGenerateResult> {
  const cards = buildSnowflakeSkeleton(opts)
  const idByKey = new Map<string, string>()
  for (const c of cards) idByKey.set(c.key, genCardId())

  const counters = new Map<string, number>()
  const specs: SnowflakeCardSpec[] = cards.map((c) => {
    const group = c.parentKey ?? '__root__'
    const order = counters.get(group) ?? 0
    counters.set(group, order + 1)
    return {
      id: idByKey.get(c.key),
      title: c.title,
      body: c.body,
      node: {
        type: c.type,
        parentId: c.parentKey ? idByKey.get(c.parentKey) ?? null : null,
        siblingOrder: order,
        // 默认折叠除根以外的节点：生成后四向树只露根与其直接子层，
        // 更深的章节/场景靠「展开一层」逐层推进，避免 16 张卡一次性全铺开。
        // 只影响新生成的骨架，不动存量卡与公共数据模型。
        tree: { collapsed: c.parentKey !== null }
      }
    }
  })

  const ids = await store.appendCards(specs)
  return { added: ids.length, ids: Object.fromEntries(idByKey) }
}
