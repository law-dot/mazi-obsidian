import { t } from '../i18n'
import { App, Notice, TFile } from 'obsidian'
import { findChapterForOutline } from './chapterOutlineSync'
import {
  ChapterOutlineData,
  EMPTY_OUTLINE,
  normalizeStatus,
  parseOutlineBlock
} from './chapterOutlineBlock'
import {
  ensureOutlineLink,
  hasLegacyOutlineBlock,
  isVolumeOutlinePath,
  readChapterOutlineFromVolume,
  stripOutlineBlock,
  syncVolumeChapters,
  volumeOutlinePath,
  VOLUME_OUTLINE_FILENAMES,
  volumeOutlineFileName,
  VOLUME_OUTLINE_FM_TYPE,
  writeChapterOutlineToVolume
} from './volumeOutline'
import { listFilesUnder } from './vaultScope'

/**
 * v0.0.54 架构升级迁移（方向反转）：
 *   把每章正文里的「章节设定」区块搬到该卷的「大纲.md」，
 *   并从正文里移除区块（正文从此只有正文 + 一条卷级路标链接）。
 *
 * 同时兼容更早的独立大纲文件（mazi-type: outline，v0.0.51 及以前）：
 * 找到对应正文后，把内容写进卷大纲，再删除旧大纲文件。
 *
 * 安全约束：
 * - 卷大纲里该章已有实质设定 → 不覆盖（避免覆盖用户已写内容），保留正文区块供人工处理
 * - 找不到对应正文 → 不删旧大纲文件
 * - 内容成功写入卷大纲之后，才剥离正文区块 / 删除旧文件
 * - 失败不写 data.json 标记，下次启动重试
 */

export interface MigrationResult {
  /** 扫描到的、正文里带设定区块的章节数 */
  scanned: number
  /** 成功搬进卷大纲并移除正文区块的章节数 */
  migrated: number
  /** 正文里没有设定区块、但已补上卷级路标链接的章节数 */
  linked: number
  /** 从旧独立大纲文件成功并入卷大纲并删除的文件数 */
  legacyMigrated: number
  /** 卷大纲已有内容、跳过的章节数 */
  skippedHasContent: number
  /** 找不到对应正文、保留的旧大纲文件数 */
  skippedNoChapter: number
  failed: number
}

/** 从旧独立大纲文件的文本里解析概要/情节/伏笔/状态 */
function parseLegacyOutline(body: string): ChapterOutlineData {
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
  return {
    summary: pick('概要'),
    plot: pick('情节') || '- ',
    foreshadow: pick('伏笔') || '- ',
    status: normalizeStatus(rawStatus)
  }
}

/** 判断设定是否已有实质内容（防止覆盖用户已写内容） */
function hasMeaningfulOutline(data: ChapterOutlineData | null): boolean {
  if (!data) return false
  const clean = (s: string) => s.replace(/^[（(]|[）)]$/g, '').trim()
  return (
    !!(clean(data.summary) && clean(data.summary) !== '一句话概括这一章') ||
    !!(data.plot && data.plot.replace(/^[-·\s]+$/g, '').trim()) ||
    !!(data.foreshadow && data.foreshadow.replace(/^[-·\s]+$/g, '').trim())
  )
}

/** 是否还有任何需要迁移的内容（供命令/启动判断） */
export async function hasAnythingToMigrate(
  app: App,
  chapterRoot: string,
  outlineRoot: string
): Promise<boolean> {
  const root = chapterRoot.replace(/\/$/, '')
  const outline = outlineRoot.replace(/\/$/, '')
  const hasLegacy = listFilesUnder(app, outline, { markdownOnly: true }).some(
    (f) =>
      app.metadataCache.getFileCache(f)?.frontmatter?.['mazi-type'] === 'outline'
  )
  if (hasLegacy) return true
  const chapterFiles = listFilesUnder(app, root, { markdownOnly: true })
    .filter((f) => !isVolumeOutlinePath(f.path, root))
  // 卷大纲文件尚未建立 → 需要迁移
  const volumeNames = new Set(
    chapterFiles.map((f) => f.path.slice(root.length + 1).split('/')[0]).filter(Boolean)
  )
  for (const vol of volumeNames) {
    // 0.0.55 起卷大纲在大纲目录下（volumeOutlinePath 基于注入的 outlineRoot）
    if (!app.vault.getAbstractFileByPath(volumeOutlinePath(vol))) return true
  }
  // 卷大纲已存在但正文仍残留旧设定区块（上次部分跳过）→ 也要迁移
  for (const f of chapterFiles) {
    try {
      if (hasLegacyOutlineBlock(await app.vault.read(f))) return true
    } catch {
      // 读不到就跳过该章，不影响整体判断
    }
  }
  return false
}

/** 兼容旧调用名：是否还存在旧独立大纲文件 */
export function hasLegacyOutlines(app: App, outlineRoot: string): boolean {
  const root = outlineRoot.replace(/\/$/, '')
  return listFilesUnder(app, root, { markdownOnly: true }).some(
    (f) =>
      app.metadataCache.getFileCache(f)?.frontmatter?.['mazi-type'] === 'outline'
  )
}

/**
 * 主迁移：正文区块 + 旧独立大纲文件 → 卷大纲.md。
 * 只写卷大纲与章节正文 frontmatter；不删除任何用户正文内容
 * （剥离的只是插件自己生成、且已安全复制走的设定区块）。
 */
export async function migrateToVolumeOutlines(
  app: App,
  chapterRoot: string,
  outlineRoot: string
): Promise<MigrationResult> {
  const result: MigrationResult = {
    scanned: 0, migrated: 0, linked: 0, legacyMigrated: 0,
    skippedHasContent: 0, skippedNoChapter: 0, failed: 0
  }
  const root = chapterRoot.replace(/\/$/, '')
  const outline = outlineRoot.replace(/\/$/, '')

  const chapterFiles = listFilesUnder(app, root, { markdownOnly: true })
    .filter((f) => !isVolumeOutlinePath(f.path, root))

  // ---- 1) 正文里的「章节设定」区块 ----
  for (const chapter of chapterFiles) {
    try {
      const content = await app.vault.read(chapter)
      if (!hasLegacyOutlineBlock(content)) {
        // 没有区块：只补一条卷级路标链接（确保入口存在）
        await ensureOutlineLink(app, chapter)
        result.linked++
        continue
      }
      result.scanned++
      const data = parseOutlineBlock(content) || { ...EMPTY_OUTLINE }

      // 卷大纲里若已有实质设定，不覆盖；正文区块保留，交给人工确认
      const existing = await readChapterOutlineFromVolume(app, chapter)
      if (hasMeaningfulOutline(existing)) {
        result.skippedHasContent++
        continue
      }

      // 先安全写入卷大纲（内部会建文件、写段落、补路标链接）
      await writeChapterOutlineToVolume(app, chapter, data)
      // 写入成功后才剥离正文区块
      const current = await app.vault.read(chapter)
      const stripped = stripOutlineBlock(current)
      if (stripped !== current) await app.vault.modify(chapter, stripped)
      result.migrated++
    } catch (err) {
      console.warn('[mazi] 迁移章节设定失败', chapter.path, err)
      result.failed++
    }
  }

  // ---- 2) 为整卷补齐所有章节段落（含原本没有区块的章节），方便纵览 ----
  const byVolume = new Map<string, string[]>()
  for (const chapter of chapterFiles) {
    const parts = chapter.path.slice(root.length + 1).split('/')
    if (parts.length !== 2) continue
    const volPath = `${root}/${parts[0]}`
    const list = byVolume.get(volPath) || []
    list.push(chapter.basename)
    byVolume.set(volPath, list)
  }
  for (const [volPath, basenames] of byVolume) {
    try {
      basenames.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      await syncVolumeChapters(app, volPath, basenames)
    } catch (err) {
      console.warn('[mazi] 补齐卷大纲段落失败', volPath, err)
      result.failed++
    }
  }

  // ---- 3) 更早版本的独立大纲文件 ----
  const legacy = listFilesUnder(app, outline, { markdownOnly: true }).filter(
    (f) =>
      app.metadataCache.getFileCache(f)?.frontmatter?.['mazi-type'] === 'outline'
  )
  for (const legacyFile of legacy) {
    try {
      const chapter = findChapterForOutline(app, legacyFile, root)
      if (!chapter || !(chapter instanceof TFile)) {
        result.skippedNoChapter++
        continue
      }
      const existing = await readChapterOutlineFromVolume(app, chapter)
      if (hasMeaningfulOutline(existing)) {
        // 卷大纲已有内容：只删掉已被取代的旧文件，不覆盖
        await app.vault.delete(legacyFile)
        result.legacyMigrated++
        continue
      }
      const body = await app.vault.read(legacyFile)
      await writeChapterOutlineToVolume(app, chapter, parseLegacyOutline(body))
      await app.vault.delete(legacyFile)
      result.legacyMigrated++
    } catch (err) {
      console.warn('[mazi] 迁移旧大纲文件失败', legacyFile.path, err)
      result.failed++
    }
  }

  return result
}

export function notifyMigrationResult(r: MigrationResult): void {
  const total =
    r.migrated + r.legacyMigrated + r.linked + r.scanned + r.skippedHasContent
  if (total === 0 && r.failed === 0) {
    new Notice(t('m.outlineMigration.none'))
    return
  }
  const parts: string[] = []
  if (r.migrated) parts.push(t('m.outlineMigration.migrated', { n: r.migrated }))
  if (r.legacyMigrated) parts.push(t('m.outlineMigration.legacyMerged', { n: r.legacyMigrated }))
  if (r.linked) parts.push(t('m.outlineMigration.linked', { n: r.linked }))
  if (r.skippedHasContent) parts.push(t('m.outlineMigration.skippedContent', { n: r.skippedHasContent }))
  if (r.skippedNoChapter) parts.push(t('m.outlineMigration.skippedNoChapter', { n: r.skippedNoChapter }))
  if (r.failed) parts.push(t('m.outlineMigration.failed', { n: r.failed }))
  new Notice(parts.join(t('m.common.sep')) || t('m.outlineMigration.done'), 12000)
}

/**
 * v0.0.55 位置修正迁移：0.0.54 曾把卷大纲误放在正文目录下
 * （`<chapterRoot>/<卷>/大纲.md`），现在统一搬到大纲目录
 * （`<outlineRoot>/<卷>/大纲.md`）。
 *
 * - 只搬 mazi-type: volume-outline 的文件，不碰章节正文。
 * - 目标已存在同卷大纲：跳过并保留两边（不覆盖用户内容），记为 skipped。
 * - 目标目录不存在：先建目录；用 vault.rename 搬移，wiki 链接自动跟随。
 * - 返回搬移 / 跳过 / 失败数量，供 onload 决定是否写数据标记。
 */
export interface RelocateResult {
  moved: number
  skipped: number
  failed: number
}

export async function relocateVolumeOutlines(
  app: App,
  chapterRoot: string,
  outlineRoot: string
): Promise<RelocateResult> {
  const result: RelocateResult = { moved: 0, skipped: 0, failed: 0 }
  const root = chapterRoot.replace(/\/+$/, '')
  const destRoot = outlineRoot.replace(/\/+$/, '')

  // 正文目录下 <卷>/大纲.md（正好两层），且确为卷大纲
  const misplaced = listFilesUnder(app, root, { markdownOnly: true }).filter((f) => {
    if (!VOLUME_OUTLINE_FILENAMES.includes(f.name)) return false
    const rest = f.path.slice(root.length + 1)
    if (rest.split('/').length !== 2) return false
    return app.metadataCache.getFileCache(f)?.frontmatter?.['mazi-type'] === VOLUME_OUTLINE_FM_TYPE
  })

  for (const file of misplaced) {
    try {
      const rest = file.path.slice(root.length + 1)
      const volume = rest.split('/')[0]
      const targetPath = `${destRoot}/${volume}/${volumeOutlineFileName()}`
      if (app.vault.getAbstractFileByPath(targetPath)) {
        result.skipped++
        continue
      }
      const targetDir = targetPath.slice(0, targetPath.lastIndexOf('/'))
      if (!app.vault.getAbstractFileByPath(targetDir)) {
        await app.vault.createFolder(targetDir)
      }
      await app.vault.rename(file, targetPath)
      result.moved++
    } catch (err) {
      console.warn('[mazi] 搬迁卷大纲失败', file.path, err)
      result.failed++
    }
  }
  return result
}
