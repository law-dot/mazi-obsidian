import type { ChapterMeta } from '../chapterMetaStore'
import type { Character } from '../types'
import type { SceneEntry, ItemEntry } from '../sceneItemStore'
import type { EventEntry } from '../eventStore'

/**
 * 写作首页「待补全清单」的纯逻辑扫描。
 *
 * 三类任务：
 * A. 章节元数据四项必填：出场角色 / POV 视角 / 涉及场景 / 涉及物品，缺任一即列出；
 * B1. 设定库空白：角色 / 场景 / 物品 / 事件 四类库，一条都没有则提醒去建；
 * B2. 条目缺 POV 关联字段：只体检「被章节引用为 POV / 出场」的角色，
 *    以及场景 / 物品 / 事件的「关联角色 / 涉及人物」字段——围绕「谁视角、谁在场」。
 *
 * 不读盘、不写盘、不含 Obsidian 依赖，便于 stub 测试。
 */

export type CompletionTaskKind = 'chapter-meta' | 'library-empty' | 'entry-field'

export interface CompletionTask {
  /** 稳定 id，用于忽略去重；同类同对象不变，改名后按新路径重新生成 */
  id: string
  kind: CompletionTaskKind
  /** 图标（emoji 或文字） */
  icon: string
  /** 任务主文案 */
  title: string
  /** 缺了哪些字段的说明 */
  detail: string
  /** 点击后要打开的面板描述，由视图层解释执行 */
  action: CompletionAction
}

export type CompletionAction =
  | { type: 'chapter-meta'; chapterPath: string }
  | { type: 'new-character' }
  | { type: 'new-scene' }
  | { type: 'new-item' }
  | { type: 'new-event' }
  | { type: 'edit-character'; characterName: string }
  | { type: 'edit-scene'; sceneName: string }
  | { type: 'edit-item'; itemName: string }
  | { type: 'edit-event'; eventName: string }

export interface CompletionScanInput {
  chapters: ChapterMeta[]
  characters: Character[]
  scenes: SceneEntry[]
  items: ItemEntry[]
  events: EventEntry[]
}

/** 章节元数据四项必填；返回缺失项的中文标签 */
export function missingChapterFields(ch: ChapterMeta): string[] {
  const missing: string[] = []
  if (!ch.pov.trim()) missing.push('POV 视角')
  if (ch.characters.length === 0) missing.push('出场角色')
  if (ch.scenes.length === 0) missing.push('涉及场景')
  if (ch.items.length === 0) missing.push('涉及物品')
  return missing
}

/** 角色在 POV 口径下的必填字段：定位、简介 */
export function missingCharacterFields(c: Character): string[] {
  const missing: string[] = []
  if (!(c.role || '').trim()) missing.push('定位')
  if (!(c.summary || '').trim()) missing.push('简介')
  return missing
}

/** 场景 / 物品 / 事件的 POV 关联必填字段：关联角色 / 涉及人物 */
export function missingRelatedPeople(fields: {
  relatedCharacters?: string[]
  involved?: string[]
}): string[] {
  const people = fields.relatedCharacters ?? fields.involved ?? []
  return people.length === 0 ? ['关联角色'] : []
}

/** 章节里被点名的角色名集合（POV + 出场），用于收窄体检范围 */
export function referencedCharacterNames(chapters: ChapterMeta[]): Set<string> {
  const names = new Set<string>()
  for (const ch of chapters) {
    if (ch.pov.trim()) names.add(ch.pov.trim())
    for (const n of ch.characters) if (n.trim()) names.add(n.trim())
  }
  return names
}

/**
 * 扫描全部任务。ignored 为已忽略的任务 id 集合。
 * 顺序：章节元数据 → 库空白 → 条目字段，保证最重要的排前面。
 */
export function scanCompletionTasks(
  input: CompletionScanInput,
  ignored: ReadonlySet<string> = new Set()
): CompletionTask[] {
  const tasks: CompletionTask[] = []
  const add = (t: CompletionTask) => {
    if (!ignored.has(t.id)) tasks.push(t)
  }

  // A. 章节元数据：四项均必填，缺多项合并为一条
  for (const ch of input.chapters) {
    const missing = missingChapterFields(ch)
    if (!missing.length) continue
    const name = ch.chapter || ch.file.basename
    add({
      id: `chapter-meta:${ch.file.path}`,
      kind: 'chapter-meta',
      icon: '📋',
      title: `《${name}》章节信息未填全`,
      detail: `缺 ${missing.join('、')}`,
      action: { type: 'chapter-meta', chapterPath: ch.file.path }
    })
  }

  // B1. 设定库空白
  const libraryTasks: Array<{
    key: string
    icon: string
    label: string
    empty: boolean
    action: CompletionAction
  }> = [
    {
      key: 'character',
      icon: '👤',
      label: '角色',
      empty: input.characters.length === 0,
      action: { type: 'new-character' }
    },
    {
      key: 'scene',
      icon: '📍',
      label: '场景',
      empty: input.scenes.length === 0,
      action: { type: 'new-scene' }
    },
    {
      key: 'item',
      icon: '💠',
      label: '物品',
      empty: input.items.length === 0,
      action: { type: 'new-item' }
    },
    {
      key: 'event',
      icon: '🗓️',
      label: '事件',
      empty: input.events.length === 0,
      action: { type: 'new-event' }
    }
  ]
  for (const lib of libraryTasks) {
    if (!lib.empty) continue
    add({
      id: `library-empty:${lib.key}`,
      kind: 'library-empty',
      icon: lib.icon,
      title: `还没有${lib.label}`,
      detail: `去建第一个${lib.label}`,
      action: lib.action
    })
  }

  // B2. 条目字段：只查 POV / 出场角色
  const povNames = referencedCharacterNames(input.chapters)
  for (const c of input.characters) {
    if (!povNames.has((c.name || '').trim())) continue
    const missing = missingCharacterFields(c)
    if (!missing.length) continue
    add({
      id: `entry-field:character:${c.file.path}`,
      kind: 'entry-field',
      icon: '👤',
      title: `补全角色「${c.name}」`,
      detail: `视角/出场角色缺 ${missing.join('、')}`,
      action: { type: 'edit-character', characterName: c.name }
    })
  }
  for (const s of input.scenes) {
    const missing = missingRelatedPeople(s)
    if (!missing.length) continue
    add({
      id: `entry-field:scene:${s.file.path}`,
      kind: 'entry-field',
      icon: '📍',
      title: `补全场景「${s.name}」`,
      detail: `缺 ${missing.join('、')}`,
      action: { type: 'edit-scene', sceneName: s.name }
    })
  }
  for (const i of input.items) {
    const missing = missingRelatedPeople(i)
    if (!missing.length) continue
    add({
      id: `entry-field:item:${i.file.path}`,
      kind: 'entry-field',
      icon: '💠',
      title: `补全物品「${i.name}」`,
      detail: `缺 ${missing.join('、')}`,
      action: { type: 'edit-item', itemName: i.name }
    })
  }
  for (const e of input.events) {
    const missing = missingRelatedPeople(e)
    if (!missing.length) continue
    add({
      id: `entry-field:event:${e.file.path}`,
      kind: 'entry-field',
      icon: '🗓️',
      title: `补全事件「${e.name}」`,
      detail: `缺 ${missing.join('、')}`,
      action: { type: 'edit-event', eventName: e.name }
    })
  }

  return tasks
}
