/**
 * 字典 / 场景 / 物品分类的「存储值 ↔ 显示标签」映射。
 *
 * 分类值会写进卡片 frontmatter 并参与筛选，属于数据契约，落盘一律保持中文；
 * 英文界面只把标签显示成英文，下拉的 value 仍是中文，因此老项目与新项目完全互通。
 */
import { t } from '../i18n'

export type CategoryKind = 'dictionary' | 'scene' | 'item'

const CATEGORY_KEYS: Record<CategoryKind, Record<string, string>> = {
  dictionary: {
    门派: 'ui.cat.dictionary.sect',
    组织: 'ui.cat.dictionary.organization',
    场景: 'ui.cat.dictionary.scene',
    物品: 'ui.cat.dictionary.item',
    境界: 'ui.cat.dictionary.realm',
    地点: 'ui.cat.dictionary.location',
    功法: 'ui.cat.dictionary.technique',
    法器: 'ui.cat.dictionary.artifact',
    种族: 'ui.cat.dictionary.race',
    历史: 'ui.cat.dictionary.history',
    术语: 'ui.cat.dictionary.term',
    其他: 'ui.cat.dictionary.other'
  },
  scene: {
    自然景观: 'ui.cat.scene.natural',
    城镇村落: 'ui.cat.scene.town',
    建筑内景: 'ui.cat.scene.interior',
    修炼场所: 'ui.cat.scene.training',
    战场: 'ui.cat.scene.battlefield',
    秘境: 'ui.cat.scene.secret',
    其他: 'ui.cat.scene.other'
  },
  item: {
    武器: 'ui.cat.item.weapon',
    防具: 'ui.cat.item.armor',
    功法: 'ui.cat.item.technique',
    丹药: 'ui.cat.item.elixir',
    信物: 'ui.cat.item.token',
    法宝: 'ui.cat.item.treasure',
    灵石: 'ui.cat.item.spiritStone',
    其他: 'ui.cat.item.other'
  }
}

/** 按当前界面语言取分类显示名；未知/自定义分类原样返回 */
export function categoryLabel(kind: CategoryKind, value: string): string {
  const key = CATEGORY_KEYS[kind]?.[value]
  return key ? t(key) : value
}

/** 搜索用：同时覆盖中文存储值与英文显示名 */
export function categorySearchText(kind: CategoryKind, value: string): string {
  const label = categoryLabel(kind, value)
  return label === value ? value : `${value} ${label}`
}
