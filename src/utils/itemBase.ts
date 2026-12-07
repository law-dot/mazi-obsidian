import { App, normalizePath, TFile } from 'obsidian'

/** 物品库 .base 文件名（放在物品目录下） */
export const ITEM_BASE_NAME = '物品库.base'
/** v1.19.0：生成模板版本标记，用于升级旧版自动生成的 base */
const BASE_TEMPLATE_VERSION = 'v1.19.0'
const BASE_VERSION_LINE = `# mazi-template: ${BASE_TEMPLATE_VERSION}`

/** 生成物品库 .base 的 YAML（Obsidian 原生 Bases，按 mazi-type: item 筛选） */
export function buildItemBaseYaml(): string {
  return [
    '# 由码字助手生成：物品库（Obsidian Bases）',
    BASE_VERSION_LINE,
    '# 数据来自各物品笔记的 frontmatter，可直接在此表内编辑属性。',
    'filters:',
    '  and:',
    '    - \'note["mazi-type"] == "item"\'',
    'properties:',
    '  name:',
    '    displayName: 物品名',
    '  category:',
    '    displayName: 分类',
    '  heat:',
    '    displayName: 热度',
    '  color:',
    '    displayName: 标记色',
    '  owner:',
    '    displayName: 持有者',
    '  ability:',
    '    displayName: 能力效果',
    '  boundary:',
    '    displayName: 能力边界/代价',
    '  appearance:',
    '    displayName: 外观',
    '  relatedCharacters:',
    '    displayName: 关联角色',
    '  tags:',
    '    displayName: 标签',
    '  aliases:',
    '    displayName: 别称',
    '  summary:',
    '    displayName: 简介',
    'views:',
    '  - type: table',
    '    name: 物品总表',
    '    order:',
    '      - file.name',
    '      - name',
    '      - category',
    '      - heat',
    '      - color',
    '      - owner',
    '      - ability',
    '      - boundary',
    '      - appearance',
    '      - relatedCharacters',
    '      - tags',
    '      - aliases',
    '      - summary',
    ''
  ].join('\n')
}

async function ensureFolder(app: App, folder: string): Promise<void> {
  if (!folder) return
  let current = ''
  for (const segment of folder.split('/')) {
    current = current ? `${current}/${segment}` : segment
    if (!app.vault.getAbstractFileByPath(current)) {
      try {
        await app.vault.createFolder(current)
      } catch (err) {
        if (!app.vault.getAbstractFileByPath(current)) throw err
      }
    }
  }
}

/** 确保物品库 .base 存在并返回文件（幂等；仅升级本插件生成的旧模板） */
export async function ensureItemBase(app: App, itemFolder: string): Promise<TFile> {
  const folder = itemFolder.trim().replace(/^\/+|\/+$/g, '')
  const path = normalizePath(folder ? `${folder}/${ITEM_BASE_NAME}` : ITEM_BASE_NAME)
  const existing = app.vault.getAbstractFileByPath(path)
  if (existing instanceof TFile) {
    const content = await app.vault.cachedRead(existing)
    if (content.includes('# mazi-template:')) {
      if (!content.includes(BASE_VERSION_LINE)) {
        await app.vault.modify(existing, buildItemBaseYaml())
      }
    }
    return existing
  }
  await ensureFolder(app, folder)
  return await app.vault.create(path, buildItemBaseYaml())
}
