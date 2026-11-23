import type MaziPlugin from '../main'

export type CompletionKind = 'character' | 'scene' | 'item' | 'dictionary' | 'snippet'

export interface CompletionItem {
  kind: CompletionKind
  /** 候选里显示的文字 */
  label: string
  /** 参与匹配的字面，主名或别称 */
  trigger: string
  /** 选中后插入正文的内容 */
  insert: string
  /** 排序权重，越小越靠前 */
  weight: number
}

export const COMPLETION_META: Record<
  CompletionKind,
  { icon: string; text: string; weight: number }
> = {
  character: { icon: '🧑', text: '角色', weight: 0 },
  scene: { icon: '📍', text: '场景', weight: 1 },
  item: { icon: '🗡', text: '物品', weight: 1 },
  dictionary: { icon: '📖', text: '词条', weight: 2 },
  snippet: { icon: '💬', text: '常用语', weight: 3 }
}

/** 汇总角色、场景、物品、词条的主名与已登记别称，以及常用语 */
export async function buildCompletionIndex(
  plugin: MaziPlugin
): Promise<CompletionItem[]> {
  const items: CompletionItem[] = []
  const seen = new Set<string>()

  const addEntity = (
    kind: CompletionKind,
    name: string,
    fileBase: string,
    aliases: string[]
  ): void => {
    const main = (name || '').trim()
    const base = (fileBase || main).trim()
    if (!main) return

    const buildLink = (display: string): string =>
      base === display ? `[[${base}]]` : `[[${base}|${display}]]`

    const mainKey = `${kind}:${main}`
    if (!seen.has(mainKey)) {
      seen.add(mainKey)
      items.push({
        kind,
        label: main,
        trigger: main,
        insert: buildLink(main),
        weight: COMPLETION_META[kind].weight
      })
    }

    for (const raw of aliases || []) {
      const alias = raw.trim()
      if (!alias || alias === main) continue
      const aliasKey = `${kind}:${alias}`
      if (seen.has(aliasKey)) continue
      seen.add(aliasKey)
      items.push({
        kind,
        label: `${alias} → ${main}`,
        trigger: alias,
        insert: buildLink(alias),
        weight: COMPLETION_META[kind].weight
      })
    }
  }

  for (const character of plugin.store.list()) {
    addEntity('character', character.name, character.file.basename, character.aliases)
  }

  try {
    for (const scene of await plugin.sceneStore.scan()) {
      addEntity('scene', scene.name, scene.file.basename, scene.aliases)
    }
  } catch {
    /* 场景库读取失败时忽略，不影响其他补全 */
  }

  try {
    for (const item of await plugin.itemStore.scan()) {
      addEntity('item', item.name, item.file.basename, item.aliases)
    }
  } catch {
    /* ignore */
  }

  try {
    for (const entry of await plugin.dictionaryStore.scan()) {
      addEntity('dictionary', entry.name, entry.file.basename, entry.aliases)
    }
  } catch {
    /* ignore */
  }

  try {
    for (const snippet of await plugin.snippetStore.load()) {
      const text = snippet.trim()
      if (!text) continue
      items.push({
        kind: 'snippet',
        label: text,
        trigger: text,
        insert: text,
        weight: COMPLETION_META.snippet.weight
      })
    }
  } catch {
    /* ignore */
  }

  return items
}
