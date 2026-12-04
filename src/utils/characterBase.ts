import { App, normalizePath, TFile } from 'obsidian'

/** 角色库 .base 文件名（放在角色目录下） */
export const CHARACTER_BASE_NAME = '角色库.base'
/** v1.15.0：生成模板版本标记，用于升级旧版自动生成的 base */
const BASE_TEMPLATE_VERSION = 'v1.15.0'
const BASE_VERSION_LINE = `# mazi-template: ${BASE_TEMPLATE_VERSION}`

/**
 * 生成角色库 .base 的 YAML 内容。
 * 用 Obsidian 原生 Bases（1.9+）按 frontmatter 筛选 mazi-type: character，
 * 以表格列出角色主要字段；用户可在 Bases 里自行排序/筛选/内联编辑，随 frontmatter 自动更新。
 * 注意：结构化字段（relations/want/need 的多行内容）Bases 展示有限，保留在卡片视图里查看。
 */
export function buildCharacterBaseYaml(): string {
  return [
    '# 由码字助手生成：角色库（Obsidian Bases）',
    BASE_VERSION_LINE,
    '# 数据来自各角色笔记的 frontmatter，可直接在此表内编辑属性。',
    'filters:',
    '  and:',
    '    - \'note["mazi-type"] == "character"\'',
    'properties:',
    '  name:',
    '    displayName: 姓名',
    '  weight:',
    '    displayName: 角色权重',
    '  heat:',
    '    displayName: 热度',
    '  role:',
    '    displayName: 职业',
    '  gender:',
    '    displayName: 性别',
    '  age:',
    '    displayName: 年龄',
    '  personality:',
    '    displayName: 性格',
    '  ability:',
    '    displayName: 能力',
    '  faction:',
    '    displayName: 派别',
    '  appearance:',
    '    displayName: 外貌',
    '  voice:',
    '    displayName: 说话风格',
    '  secret:',
    '    displayName: 秘密',
    '  weakness:',
    '    displayName: 弱点',
    '  allegiance:',
    '    displayName: 立场',
    '  gear:',
    '    displayName: 信物',
    '  tags:',
    '    displayName: 标签',
    '  aliases:',
    '    displayName: 别称',
    '  summary:',
    '    displayName: 简介',
    '  want:',
    '    displayName: 外在欲望',
    '  need:',
    '    displayName: 内在需求',
    'views:',
    '  - type: table',
    '    name: 角色总表',
    '    order:',
    '      - file.name',
    '      - name',
    '      - weight',
    '      - heat',
    '      - role',
    '      - gender',
    '      - age',
    '      - personality',
    '      - ability',
    '      - faction',
    '      - appearance',
    '      - voice',
    '      - secret',
    '      - weakness',
    '      - allegiance',
    '      - gear',
    '      - tags',
    '      - aliases',
    '      - summary',
    '      - want',
    '      - need',
    ''
  ].join('\n')
}

/** 逐级建目录（与 store.ts ensureFolder 同口径） */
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

/**
 * 确保角色库 .base 存在并返回文件。
 * 幂等：已存在则不覆盖（尊重用户可能的自定义修改），仅在首次创建时写入。
 */
export async function ensureCharacterBase(app: App, characterFolder: string): Promise<TFile> {
  const folder = characterFolder.trim().replace(/^\/+|\/+$/g, '')
  const path = normalizePath(folder ? `${folder}/${CHARACTER_BASE_NAME}` : CHARACTER_BASE_NAME)
  const existing = app.vault.getAbstractFileByPath(path)
  if (existing instanceof TFile) {
    // v1.15.0：仅升级由本插件旧模板生成的 base（带 mazi-template 标记），
    // 用户自建或大幅改写的 base 一律不碰。
    const content = await app.vault.cachedRead(existing)
    if (content.includes('# mazi-template:')) {
      if (!content.includes(BASE_VERSION_LINE)) {
        await app.vault.modify(existing, buildCharacterBaseYaml())
      }
    }
    return existing
  }
  await ensureFolder(app, folder)
  return await app.vault.create(path, buildCharacterBaseYaml())
}
