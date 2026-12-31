import { t } from './i18n'
import { App, normalizePath, TFile, TFolder } from 'obsidian'
import { chapterTitle } from './utils/chapterNaming'
import {
  isVolumeOutlinePath,
  stripOutlineBlock,
  VOLUME_OUTLINE_FM_TYPE
} from './utils/volumeOutline'

export interface ExportOptions {
  /** 每段首行缩进空格数（0 表示不缩进） */
  indentSpaces: number
  /** 章节间分隔线 */
  separator: string
  /** 章节标题前缀（如 "第 1 章 "） */
  titlePrefix: string
  /** 章节标题后缀 */
  titleSuffix: string
  /** 是否保留章节正文里的 frontmatter（正常应该不保留） */
  keepFrontmatter: boolean
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  indentSpaces: 2,
  separator: '\n\n━━━━━━━━━━━━━━━━━━\n\n',
  titlePrefix: '第 ',
  titleSuffix: ' 章',
  keepFrontmatter: false
}

/**
 * 用户未自定义导出前缀（仍为默认「第 」）时，按当前界面语言给出默认值：
 * 中文「第 」/「 章」，英文「Chapter 」/空后缀。
 * 用户自定义值一律原样保留。
 */
export function effectiveExportChapterPrefix(value: string): string {
  const cur = value || ''
  if (cur && cur !== '第 ') return cur
  return t('ui.export.chapterPrefix.default')
}

export function effectiveExportChapterSuffix(): string {
  return t('ui.export.chapterSuffix')
}

export class Exporter {
  constructor(
    private app: App,
    private getProjectName?: () => string
  ) {}

  /** 导出某卷为单个 txt 文件 */
  async exportVolume(
    volumeFolder: string,
    outputPath: string,
    opts: ExportOptions = DEFAULT_EXPORT_OPTIONS
  ): Promise<{ chapterCount: number; wordCount: number }> {
    const { body, chapterCount, wordCount } = await this.buildVolumeBody(
      volumeFolder,
      opts
    )
    if (chapterCount === 0) {
      throw new Error(t('m.exp.noChapters', { path: volumeFolder }))
    }
    const volumeName = volumeFolder.replace(/^.*\//, '')
    await this.writeOutput(outputPath, `《${volumeName}》\n\n${body}\n`)
    return { chapterCount, wordCount }
  }

  /** 导出全书（逐卷拼接，最后只写一次输出文件） */
  async exportWholeBook(
    chapterRoot: string,
    outputPath: string,
    opts: ExportOptions = DEFAULT_EXPORT_OPTIONS
  ): Promise<{ volumeCount: number; chapterCount: number; wordCount: number }> {
    const root = this.app.vault.getAbstractFileByPath(chapterRoot)
    if (!root || !('children' in root)) {
      throw new Error(t('m.exp.noChapterRoot', { path: chapterRoot }))
    }

    const folders: string[] = []
    for (const child of (root as TFolder).children) {
      // Obsidian 的 TAbstractFile 没有 type 字段，必须用 instanceof 判断类型
      if (child instanceof TFolder && child.path) folders.push(child.path)
    }
    folders.sort()

    const projectName = this.getProjectName?.().trim() || ''
    const bookTitle = projectName || chapterRoot.replace(/\/.*$/, '').replace(/^.*\//, '') || '小说'
    let fullText = `《${bookTitle}》\n\n`
    let totalChapters = 0
    let totalWords = 0
    let exportedVolumes = 0

    for (const volPath of folders) {
      const { body, chapterCount, wordCount } = await this.buildVolumeBody(
        volPath,
        opts,
        totalChapters + 1
      )
      // 空卷跳过即可，不再让全书导出整体失败
      if (chapterCount === 0) continue
      exportedVolumes++
      const volName = volPath.replace(/^.*\//, '')
      fullText += `\n${'═'.repeat(20)}\n`
      fullText += `卷：${volName}\n`
      fullText += `${'═'.repeat(20)}\n\n`
      fullText += body + '\n'
      totalChapters += chapterCount
      totalWords += wordCount
    }

    // 关键：只在循环结束后写一次，避免每卷覆盖输出文件
    await this.writeOutput(outputPath, fullText)
    return {
      volumeCount: exportedVolumes,
      chapterCount: totalChapters,
      wordCount: totalWords
    }
  }

  /** 读取并拼接一卷的所有章节：纯计算，不产生任何文件写入 */
  /**
   * @param startNumber 本章的首个全局序号。单卷导出传 1；全书导出传已输出章数 + 1，
   *                    保证出现「第 51 章」而不是每卷从「第 1 章」重新开始。
   */
  private async buildVolumeBody(
    volumeFolder: string,
    opts: ExportOptions,
    startNumber = 1
  ): Promise<{ body: string; chapterCount: number; wordCount: number }> {
    const folder = this.app.vault.getAbstractFileByPath(volumeFolder)
    if (!folder || !('children' in folder)) {
      throw new Error(t('m.exp.noVolume', { path: volumeFolder }))
    }

    const mdFiles: TFile[] = []
    for (const child of (folder as TFolder).children) {
      // Obsidian 的 TAbstractFile 没有 type 字段，必须用 instanceof 判断类型
      if (child instanceof TFile && child.extension === 'md') {
        mdFiles.push(child)
      }
    }
    mdFiles.sort((a, b) =>
      a.path.localeCompare(b.path, undefined, { numeric: true })
    )

    let body = ''
    let chapterCount = 0
    let wordCount = 0
    let chapterNumber = startNumber
    for (const file of mdFiles) {
      // 卷大纲.md 是设定文件，不是章节，绝不能当成一章导出进成书
      if (isVolumeOutlinePath(file.path)) continue
      const raw = await this.app.vault.read(file)
      // 双保险：即便迁移尚未跑完，正文里残留的旧「章节设定」区块也不参与导出
      if (raw.includes(`mazi-type: ${VOLUME_OUTLINE_FM_TYPE}`)) continue
      const processed = this.processChapter(raw, opts)
      if (!processed.trim()) continue
      chapterCount++
      const displayTitle =
        this.extractChapterTitle(raw) ||
        this.extractH1Title(raw) ||
        chapterTitle(file.basename)
      body += `${opts.titlePrefix}${chapterNumber}${opts.titleSuffix} ${displayTitle}\n\n`
      chapterNumber++
      body += processed
      body += opts.separator
      wordCount += this.countChineseChars(processed)
    }
    body = body.replace(this.trailingSeparatorRe(opts.separator), '')
    return { body, chapterCount, wordCount }
  }

  private trailingSeparatorRe(separator: string): RegExp {
    return new RegExp(separator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
  }

  /** 用 Vault API 写输出，保证文件进入索引、触发事件并能被同步 */
  private async writeOutput(outputPath: string, content: string): Promise<void> {
    const path = normalizePath(outputPath)
    // outputPath 没有目录部分时不能把文件名当文件夹创建，否则 vault.create 必然失败
    const slash = path.lastIndexOf('/')
    if (slash > 0) await this.ensureDir(path.slice(0, slash))
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, content)
    } else {
      await this.app.vault.create(path, content)
    }
  }

  /** 处理单章正文：去 frontmatter → 去 Markdown 语法 → 首行缩进 */
  private processChapter(raw: string, opts: ExportOptions): string {
    // Windows 编辑器保存的 CRLF 文件会让下面所有 ^---\n 正则失配，先统一换行
    let text = raw.replace(/\r\n?/g, '\n')

    // 0. 剥离正文里可能残留的旧「章节设定」区块（设定永远不进成书）
    text = stripOutlineBlock(text)

    // 1. 去 frontmatter
    if (!opts.keepFrontmatter) {
      text = text.replace(/^---\n[\s\S]*?\n---\n?/, '')
    }

    // 正文首个 H1 就是章标题，导出的「第 N 章 标题」已经承担它；
    // 不剥掉会每章标题出现两次。只剥首个 H1，正文内其他标题照常降级为纯文本。
    text = text.replace(/^\s*#\s+[^\n]*\n?/, '')

    // 2. 去代码块
    text = text.replace(/```[\s\S]*?```/g, '')

    // 3. 去 Markdown 标记
    text = text
      .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target, display) => {
        // 图片嵌入不导出
        if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(String(target))) return ''
        return display || target
      }) // wiki 链接（保留显示文字）
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // 图片
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // 链接（保留文字）
      .replace(/`([^`]+)`/g, '$1') // 行内代码
      .replace(/\*\*([^*]+)\*\*/g, '$1') // **粗体**
      .replace(/__([^_]+)__/g, '$1') // __粗体__
      .replace(/\*([^*]+)\*/g, '$1') // *斜体*
      .replace(/_([^_]+)_/g, '$1') // _斜体_
      .replace(/~~([^~]+)~~/g, '$1') // ~~删除线~~
      .replace(/^#{1,6}\s+/gm, '') // 标题 #
      .replace(/^\s*>\s?/gm, '') // 引用 >
      .replace(/^\s*[-*+]\s+/gm, '') // 列表
      .replace(/^\s*\d+\.\s+/gm, '') // 有序列表
      .replace(/^\s*\|.*\|\s*$/gm, '') // 表格行
      .replace(/^\s*---+\s*$/gm, '') // 水平分割线

    // 4. 统一换行 + 合并多余空行
    text = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

    // 5. 首行缩进
    if (opts.indentSpaces > 0) {
      const indent = '　'.repeat(opts.indentSpaces)
      text = text
        .split('\n')
        .map((line) => {
          const trimmed = line.trim()
          if (!trimmed) return ''
          return indent + trimmed
        })
        .join('\n')
    }

    return text
  }

  /** 从 frontmatter 提取章节名（字段名兼容中文） */
  private extractChapterTitle(raw: string): string | null {
    const fmMatch = raw.replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---/)
    if (!fmMatch) return null
    const fm = fmMatch[1]
    const fields = ['章节', '章节名', '标题', 'title', 'name']
    for (const f of fields) {
      const re = new RegExp(`^${f}\\s*:\\s*["']?(.+?)["']?\\s*$`, 'im')
      const m = fm.match(re)
      if (m) return m[1].trim()
    }
    return null
  }

  /** 从正文首个 H1 提取章节名（在 frontmatter 之后找） */
  private extractH1Title(raw: string): string | null {
    const text = raw.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '')
    const m = text.match(/^#\s+(.+?)\s*$/m)
    return m ? m[1].trim() : null
  }

  /** 统计中文字符数（粗略：把所有非空白字符算进去） */
  private countChineseChars(text: string): number {
    return text.replace(/\s/g, '').length
  }

  private async ensureDir(path: string): Promise<void> {
    if (!path) return
    const parts = path.split('/')
    let cur = ''
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p
      if (!this.app.vault.getAbstractFileByPath(cur)) {
        try {
          await this.app.vault.createFolder(cur)
        } catch (err) {
          // 并发创建时可能已被别处建好，忽略
          if (!this.app.vault.getAbstractFileByPath(cur)) throw err
        }
      }
    }
  }
}
