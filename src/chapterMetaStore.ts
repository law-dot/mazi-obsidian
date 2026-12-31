import { readFrontmatterWordCount } from './utils/wordCount'
import { App, TFile } from 'obsidian'
import { isVolumeOutlinePath } from './utils/volumeOutline'
import { listFilesUnder } from './utils/vaultScope'

export interface ChapterMeta {
  file: TFile
  /** 卷名（所在文件夹名） */
  volume: string
  /** 章节名（basename，如「001-xxx」） */
  chapter: string
  /** 全局章节顺序号：按 (卷号, 章号) 自然排序得到 */
  order: number
  /** 出场角色名列表 */
  characters: string[]
  /** 涉及场景名列表 */
  scenes: string[]
  /** 涉及物品名列表 */
  items: string[]
  /** POV 视角角色名 */
  pov: string
  /** 字数（如果 frontmatter 里有） */
  wordCount: number
}

function leadingNumber(name: string): number {
  const m = name.match(/^(\d+)/)
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER
}

function naturalCompare(a: string, b: string): number {
  const na = leadingNumber(a)
  const nb = leadingNumber(b)
  if (na !== nb) return na - nb
  return a.localeCompare(b, 'zh-CN')
}

function asStringArray(value: unknown): string[] {
  if (!value) return []
  if (Array.isArray(value))
    return value.map((x) => String(x)).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

/** 同时读取中文 / 英文字段，优先中文 */
function readField(
  fm: Record<string, unknown>,
  zhKey: string,
  enKey: string
): unknown {
  if (zhKey in fm) return fm[zhKey]
  return fm[enKey]
}

/**
 * 扫描 chapterRoot 下所有章节 Markdown 的 frontmatter，
 * 汇总出场角色 / 场景 / 物品 / POV 等元数据。
 */
export class ChapterMetaStore {
  /** 章节元数据字段（中文为主，英文兼容旧数据） */
  private static readonly META_FIELDS = [
    '出场角色', '涉及场景', '涉及物品', '视角',
    'characters', 'scenes', 'items', 'pov'
  ]

  constructor(private app: App, private getChapterRoot: () => string) {}

  private root(): string {
    return this.getChapterRoot() || '小说/正文'
  }

  /**
   * 章节是否已有元数据（出场角色 / 场景 / 物品 / 视角任一字段存在）。
   * 大纲联动创建的章节只有一个标题、没有任何 frontmatter 元数据 → false；
   * 章节树创建的章节即使字段留空也写入了四个键 → true。
   * 先查 metadataCache，未命中时读文件正文兜底（章节树创建后立即打开时缓存可能滞后）。
   */
  async hasAnyMeta(file: TFile): Promise<boolean> {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
    if (fm && ChapterMetaStore.META_FIELDS.some((k) => k in fm)) return true
    try {
      const head = (await this.app.vault.read(file)).slice(0, 4000)
      if (!/^---\s*\n[\s\S]*?\n---/m.test(head)) return false
      return ChapterMetaStore.META_FIELDS.some((k) =>
        new RegExp(`^${k}\\s*:`, 'm').test(head)
      )
    } catch {
      return false
    }
  }

  async scan(): Promise<ChapterMeta[]> {
    const root = this.root()
    const files = listFilesUnder(this.app, root, { markdownOnly: true })
      .filter((f) => !isVolumeOutlinePath(f.path, root))

    const metas: Omit<ChapterMeta, 'order'>[] = []
    for (const file of files) {
      // 只取直接位于「卷」下的章节（root/{卷}/{章}.md），忽略更深的嵌套
      const rel = file.path.slice(root.length + 1)
      const segments = rel.split('/')
      if (segments.length !== 2) continue
      const [volume, chapterFile] = segments
      const chapter = chapterFile.replace(/\.md$/, '')

      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter || {}

      metas.push({
        file,
        volume,
        chapter,
        characters: asStringArray(readField(fm, '出场角色', 'characters')),
        scenes: asStringArray(readField(fm, '涉及场景', 'scenes')),
        items: asStringArray(readField(fm, '涉及物品', 'items')),
        pov: String(readField(fm, '视角', 'pov') || ''),
        wordCount: readFrontmatterWordCount(fm)
      })
    }

    // 按 (卷, 章) 自然排序，赋 order
    metas.sort((a, b) => {
      const v = naturalCompare(a.volume, b.volume)
      if (v !== 0) return v
      return naturalCompare(a.chapter, b.chapter)
    })

    return metas.map((m, i) => ({ ...m, order: i + 1 }))
  }

  /** 把元数据写回章节文件的 frontmatter（统一使用中文字段，清理旧英文字段） */
  async writeMeta(
    file: TFile,
    data: {
      characters: string[]
      scenes: string[]
      items: string[]
      pov: string
    }
  ): Promise<void> {
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm['出场角色'] = data.characters
      fm['涉及场景'] = data.scenes
      fm['涉及物品'] = data.items
      fm['视角'] = data.pov
      // 清理旧英文字段，避免双份数据
      delete fm.characters
      delete fm.scenes
      delete fm.items
      delete fm.pov
    })
  }
}
