import { App, TFile } from 'obsidian'
import { listFilesUnder } from './utils/vaultScope'

export interface DictionaryEntry {
  file: TFile
  name: string
  category: string
  tags: string[]
  parent: string
  relatedCharacters: string[]
  summary: string
  body: string
  aliases: string[]
}

export interface DictionaryDraft {
  name: string
  category: string
  tags: string[]
  parent: string
  relatedCharacters: string[]
  summary: string
  aliases: string[]
}

const CATEGORIES = ['门派', '组织', '场景', '物品', '境界', '地点', '功法', '法器', '种族', '历史', '术语', '其他']

export class DictionaryStore {
  constructor(
    private app: App,
    private getSettings: () => { dictionaryRoot: string }
  ) {}

  get categories(): string[] {
    return CATEGORIES
  }

  root(): string {
    return this.getSettings().dictionaryRoot || '小说/设定'
  }

  folder(): string {
    return this.root()
  }

  async ensureFolder(path: string): Promise<void> {
    const parts = path.split('/').filter(Boolean)
    let current = ''
    for (const p of parts) {
      current = current ? `${current}/${p}` : p
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current)
      }
    }
  }

  async scan(): Promise<DictionaryEntry[]> {
    const entries: DictionaryEntry[] = []
    const root = this.root()
    const files = listFilesUnder(this.app, root, { markdownOnly: true })

    for (const f of files) {
      const cache = this.app.metadataCache.getFileCache(f)
      let fm = cache?.frontmatter
      let body = ''

      if (!fm) {
        try {
          const raw = await this.app.vault.read(f)
          fm = parseFrontmatterManually(raw) || {}
          body = raw
        } catch { continue }
      } else {
        try { body = await this.app.vault.read(f) } catch { body = '' }
      }

      if (fm['mazi-type'] && fm['mazi-type'] !== 'dictionary') continue

      const entry: DictionaryEntry = {
        file: f,
        name: (fm['name'] as string) || f.basename,
        category: (fm['category'] as string) || '其他',
        tags: asStringArray(fm['tags']),
        parent: (fm['parent'] as string) || '',
        relatedCharacters: asStringArray(fm['relatedCharacters']),
        summary: extractSummary(body),
        body,
        aliases: asStringArray(fm['aliases'])
      }
      entries.push(entry)
    }
    return entries
  }

  async create(draft: DictionaryDraft): Promise<TFile> {
    const folder = this.folder()
    await this.ensureFolder(folder)

    const base = sanitizeFileName(draft.name)
    let path = folder ? `${folder}/${base}.md` : `${base}.md`
    let index = 2
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = folder ? `${folder}/${base} ${index}.md` : `${base} ${index}.md`
      index += 1
    }

    const body = `## 描述\n\n`
    const file = await this.app.vault.create(path, body)
    await this.writeFrontmatter(file, draft)
    return file
  }

  async update(existing: DictionaryEntry, draft: DictionaryDraft): Promise<TFile> {
    const newName = sanitizeFileName(draft.name)
    let file = existing.file

    if (file.basename !== newName) {
      const newPath = file.path.replace(/\/[^/]+$/, `/${newName}.md`)
      const exists = this.app.vault.getAbstractFileByPath(newPath)
      if (!exists) {
        await this.app.vault.rename(file, newPath)
        const f = this.app.vault.getAbstractFileByPath(newPath)
        if (f instanceof TFile) file = f
      }
    }

    await this.writeFrontmatter(file, draft)
    return file
  }

  async delete(entry: DictionaryEntry): Promise<void> {
    await this.app.vault.delete(entry.file)
  }

  async writeFrontmatter(file: TFile, draft: DictionaryDraft): Promise<void> {
    const tagsYaml = draft.tags.length > 0
      ? `[${draft.tags.map((t) => `"${t}"`).join(', ')}]`
      : '[]'
    const relYaml = draft.relatedCharacters.length > 0
      ? `[${draft.relatedCharacters.map((t) => `"${t}"`).join(', ')}]`
      : '[]'
    const summaryLine = draft.summary.trim() ? `summary: ${yamlStr(draft.summary.trim())}\n` : ''
    const aliasYaml = draft.aliases.length > 0
      ? `[${draft.aliases.map((t) => `"${t}"`).join(', ')}]`
      : '[]'

    const newFm =
`---
mazi-type: dictionary
name: ${yamlStr(draft.name.trim())}
category: ${yamlStr(draft.category || '其他')}
tags: ${tagsYaml}
parent: ${yamlStr(draft.parent.trim())}
relatedCharacters: ${relYaml}
aliases: ${aliasYaml}
${summaryLine}---
`

    let body = ''
    try {
      const raw = await this.app.vault.read(file)
      const fmMatch = raw.match(/^---\n[\s\S]*?\n---\n/)
      body = fmMatch ? raw.slice(fmMatch[0].length) : raw
    } catch { /* ignore */ }

    const final = newFm + (body.startsWith('\n') ? body : '\n' + body)
    await this.app.vault.modify(file, final)
  }

  /** 构建树形：按 parent 字段分组 */
  buildTree(entries: DictionaryEntry[]): TreeNode[] {
    const byName = new Map(entries.map((e) => [e.name, e]))
    const children = new Map<string, DictionaryEntry[]>()
    for (const e of entries) {
      const key = e.parent || '__root__'
      const arr = children.get(key) || []
      arr.push(e)
      children.set(key, arr)
    }

    const build = (entry: DictionaryEntry): TreeNode => {
      const kids = children.get(entry.name) || []
      return {
        entry,
        children: kids.map(build).sort((a, b) => a.entry.name.localeCompare(b.entry.name))
      }
    }

    const roots = (children.get('__root__') || [])
      .filter((e) => !e.parent || !byName.has(e.parent))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(build)

    // 处理孤儿节点（parent 指向不存在的词条）
    const all = new Set(entries.map((e) => e.name))
    const parented = new Set<string>()
    const collect = (node: TreeNode) => {
      parented.add(node.entry.name)
      node.children.forEach(collect)
    }
    roots.forEach(collect)

    const orphans = entries.filter((e) => !parented.has(e.name))
    return [...roots, ...orphans.map(build)]
  }
}

export interface TreeNode {
  entry: DictionaryEntry
  children: TreeNode[]
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|#^[\]]/g, '_')
    .replace(/\s+/g, ' ')
  return cleaned || '未命名词条'
}

function yamlStr(s: string): string {
  if (!s) return '""'
  if (/[:#&*?|>%@`\n"'[]/.test(s)) return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return s
}

function asStringArray(v: unknown): string[] {
  if (!v) return []
  if (Array.isArray(v)) return v.map((x: any) => String(x)).filter(Boolean)
  return String(v).split(/[,，、\s]+/).filter(Boolean)
}

function parseFrontmatterManually(body: string): Record<string, any> | null {
  const m = body.match(/^-{3,}\n([\s\S]*?)\n(?:-{3,}|={3,})\n/)
  if (!m) return null
  const result: Record<string, any> = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_\-]+)\s*:\s*(.*)$/)
    if (kv) {
      let val: any = kv[2].trim()
      const arr = val.match(/^\[(.+)\]$/)
      if (arr) {
        val = arr[1].split(',').map((s: any) => s.trim().replace(/^"|"$/g, ''))
      } else {
        val = val.replace(/^"|"$/g, '')
      }
      result[kv[1]] = val
    }
  }
  return result
}

function extractSummary(body: string): string {
  const m = body.match(/##\s*描述\s*\n([\s\S]*?)(?=\n##\s|$)/)
  if (!m) return ''
  return m[1].trim().split('\n').find((l) => l.trim()) || ''
}
