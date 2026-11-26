import { App, Notice, TFile } from 'obsidian'
import { findChapterForOutline } from './chapterOutlineSync'
import {
  ChapterOutlineData,
  readChapterOutline,
  writeChapterOutline
} from './chapterOutlineBlock'

/**
 * 一次性迁移：把旧版「大纲文件」的内容并入对应章节正文的「章节设定」区块，
 * 然后删除旧大纲文件。新架构下每章只有一个正文文件，大纲即正文里的区块。
 *
 * 安全约束：
 * - 找不到正文 → 不删旧文件（避免内容丢失）
 * - 正文已有非空章节设定 → 不覆盖（避免覆盖用户已写的新内容），只删旧文件前会跳过
 * - 迁移结果写入 data.json 标记，避免每次启动重复执行
 */

export interface MigrationResult {
  scanned: number
  migrated: number
  skippedNoChapter: number
  skippedHasOutline: number
  deleted: number
  failed: number
}

/** 从旧大纲文件的文本里解析概要/情节/伏笔/状态（兼容 ## 与 ### 两种级别） */
function parseLegacyOutline(body: string): ChapterOutlineData {
  // 去掉 frontmatter，逐行按 ## / ### 小标题切段（避免正则 \s 吞掉换行导致多行被截断）
  const withoutFm = body.replace(/^---[\s\S]*?---\s*/, '')
  const sections: Record<string, string[]> = {}
  let current: string | null = null
  for (const line of withoutFm.split('\n')) {
    const h = line.match(/^#{2,3}\s*(.+?)\s*$/)
    if (h) {
      current = h[1].trim()
      sections[current] = []
      continue
    }
    if (current) sections[current].push(line)
  }
  const pick = (name: string): string =>
    sections[name] ? sections[name].join('\n').trim() : ''
  const rawStatus = body.match(/^status:\s*(.+)$/m)?.[1]?.trim() || '未开始'
  const status = ['未开始', '写中', '已完成'].includes(rawStatus) ? rawStatus : '未开始'
  return {
    summary: pick('概要'),
    plot: pick('情节') || '- ',
    foreshadow: pick('伏笔') || '- ',
    status
  }
}

/** 判断章节是否已有非空设定（防止覆盖新内容） */
function hasMeaningfulOutline(data: ChapterOutlineData | null): boolean {
  if (!data) return false
  const clean = (s: string) => s.replace(/^[（(]|[）)]$/g, '').trim()
  return !!(clean(data.summary) && clean(data.summary) !== '一句话概括这一章') ||
    !!(data.plot && data.plot.replace(/^[-·\s]+$/g, '').trim()) ||
    !!(data.foreshadow && data.foreshadow.replace(/^[-·\s]+$/g, '').trim())
}

export async function migrateLegacyOutlines(
  app: App,
  outlineRoot: string,
  chapterRoot: string
): Promise<MigrationResult> {
  const result: MigrationResult = {
    scanned: 0, migrated: 0, skippedNoChapter: 0,
    skippedHasOutline: 0, deleted: 0, failed: 0
  }
  const root = outlineRoot.replace(/\/$/, '')
  const legacy = app.vault.getMarkdownFiles().filter(
    (f) => f.path.startsWith(`${root}/`) &&
      app.metadataCache.getFileCache(f)?.frontmatter?.['mazi-type'] === 'outline'
  )
  result.scanned = legacy.length

  for (const outlineFile of legacy) {
    try {
      const chapter = findChapterForOutline(app, outlineFile, chapterRoot)
      if (!chapter || !(chapter instanceof TFile)) {
        result.skippedNoChapter++
        continue
      }

      const existing = await readChapterOutline(app, chapter)
      if (hasMeaningfulOutline(existing)) {
        // 正文已有内容，不覆盖；保留旧大纲文件供人工处理
        result.skippedHasOutline++
        continue
      }

      const body = await app.vault.read(outlineFile)
      const legacyData = parseLegacyOutline(body)
      await writeChapterOutline(app, chapter, legacyData)
      result.migrated++

      // 内容已安全写入正文，再删除旧大纲文件
      await app.vault.delete(outlineFile)
      result.deleted++
    } catch (err) {
      console.warn('[mazi] 迁移大纲失败', outlineFile.path, err)
      result.failed++
    }
  }
  return result
}

/** 是否还存在旧大纲文件（用于启动提示） */
export function hasLegacyOutlines(app: App, outlineRoot: string): boolean {
  const root = outlineRoot.replace(/\/$/, '')
  return app.vault.getMarkdownFiles().some(
    (f) => f.path.startsWith(`${root}/`) &&
      app.metadataCache.getFileCache(f)?.frontmatter?.['mazi-type'] === 'outline'
  )
}

export function notifyMigrationResult(r: MigrationResult): void {
  if (r.scanned === 0) {
    new Notice('没有需要迁移的旧大纲文件')
    return
  }
  const parts = [
    `扫描 ${r.scanned} 个旧大纲`,
    `已并入正文并删除 ${r.deleted} 个`
  ]
  if (r.skippedNoChapter) parts.push(`跳过 ${r.skippedNoChapter} 个（找不到对应正文，已保留）`)
  if (r.skippedHasOutline) parts.push(`跳过 ${r.skippedHasOutline} 个（正文已有内容，已保留）`)
  if (r.failed) parts.push(`失败 ${r.failed} 个`)
  new Notice(parts.join('；'), 10000)
}
