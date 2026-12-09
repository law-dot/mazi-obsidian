import { App, TFile } from 'obsidian'
import { listFilesUnder } from './utils/vaultScope'

export interface EventEntry {
  file: TFile
  name: string
  date: string            // 时间标签：如 "第一卷 · 第3章"、"第1天"、"天启元年"
  order: number           // 同 date 内的排序
  status: '已发生' | '进行中' | '未开始'
  location: string
  involved: string[]
  summary: string
  tags: string[]
  body: string
}

export interface EventDraft {
  name: string
  date: string
  order: number
  status: '已发生' | '进行中' | '未开始'
  location: string
  involved: string[]
  summary: string
  tags: string[]
}

export class EventStore {
  constructor(
    private app: App,
    private getSettings: () => { eventRoot: string }
  ) {}

  root(): string {
    return this.getSettings().eventRoot || '小说/事件'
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

  async scan(): Promise<EventEntry[]> {
    const entries: EventEntry[] = []
    const root = this.root()
    const files = listFilesUnder(this.app, root, { markdownOnly: true })

    for (const f of files) {
      let fm = this.app.metadataCache.getFileCache(f)?.frontmatter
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

      entries.push({
        file: f,
        name: (fm['name'] as string) || f.basename,
        date: (fm['date'] as string) || '',
        order: Number(fm['order']) || 999,
        status: (fm['status'] as any) || '未开始',
        location: (fm['location'] as string) || '',
        involved: asStringArray(fm['involved']),
        summary: extractSummary(body),
        tags: asStringArray(fm['tags']),
        body
      })
    }
    // 按 date → order 排序
    entries.sort((a, b) => {
      const d = a.date.localeCompare(b.date)
      if (d !== 0) return d
      return a.order - b.order
    })
    return entries
  }

  async create(draft: EventDraft): Promise<TFile> {
    const folder = this.root()
    await this.ensureFolder(folder)
    const base = sanitizeFileName(draft.name)
    let path = `${folder}/${base}.md`
    let i = 2
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = `${folder}/${base} ${i}.md`
      i++
    }
    const body = `## 详情\n\n`
    const file = await this.app.vault.create(path, body)
    await this.writeFrontmatter(file, draft)
    return file
  }

  async update(existing: EventEntry, draft: EventDraft): Promise<TFile> {
    let file = existing.file
    const base = sanitizeFileName(draft.name)
    if (file.basename !== base) {
      const newPath = file.path.replace(/\/[^/]+$/, `/${base}.md`)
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

  async delete(entry: EventEntry): Promise<void> {
    await this.app.vault.delete(entry.file)
  }

  async writeFrontmatter(file: TFile, draft: EventDraft): Promise<void> {
    const tagsYaml = draft.tags.length
      ? `[${draft.tags.map((t) => `"${t}"`).join(', ')}]` : '[]'
    const invYaml = draft.involved.length
      ? `[${draft.involved.map((t) => `"${t}"`).join(', ')}]` : '[]'

    const newFm =
`---
mazi-type: event
name: ${yamlStr(draft.name.trim())}
date: ${yamlStr(draft.date.trim())}
order: ${draft.order}
status: ${yamlStr(draft.status)}
location: ${yamlStr(draft.location.trim())}
involved: ${invYaml}
tags: ${tagsYaml}
summary: ${yamlStr(draft.summary.trim())}
---
`
    let body = ''
    try {
      const raw = await this.app.vault.read(file)
      const m = raw.match(/^---\n[\s\S]*?\n---\n/)
      body = m ? raw.slice(m[0].length) : raw
    } catch { /* ignore */ }
    await this.app.vault.modify(file, newFm + (body.startsWith('\n') ? body : '\n' + body))
  }
}

function sanitizeFileName(name: string): string {
  const c = name.trim().replace(/[\\/:*?"<>|#^[\]]/g, '_').replace(/\s+/g, ' ')
  return c || '未命名事件'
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
  const r: Record<string, any> = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_\-]+)\s*:\s*(.*)$/)
    if (kv) {
      let val: any = kv[2].trim()
      const arr = val.match(/^\[(.+)\]$/)
      if (arr) val = arr[1].split(',').map((s: any) => s.trim().replace(/^"|"$/g, ''))
      else val = val.replace(/^"|"$/g, '')
      r[kv[1]] = val
    }
  }
  return r
}

function extractSummary(body: string): string {
  const m = body.match(/##\s*详情\s*\n([\s\S]*?)(?=\n##\s|$)/)
  if (!m) return ''
  return m[1].trim().split('\n').find((l) => l.trim()) || ''
}
