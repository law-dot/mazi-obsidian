import { App, TFile, TFolder } from 'obsidian'
import {
  chapterTitle,
  formatChapterName,
  nextOrder,
  parseName
} from './chapterNaming'
import {
  isVolumeOutlinePath,
  writeChapterOutlineToVolume
} from './volumeOutline'
import { computeChapterWordCount } from './wordCount'
import { getLanguage } from '../i18n'

/**
 * P6c：雪花章节卡 → 正文章节的产出闭环。
 *
 * 一次性完成四件事：
 * 1. 在目标卷目录建章（标准命名、H1 + 卡片正文作开篇草稿）；
 * 2. 写 frontmatter（视角/角色/场景/物品留空，加一条「雪花卡」反向链接）；
 * 3. 把卡片正文里的概要写进本卷「大纲.md」对应段落；
 * 4. 返回新章节文件与字数，调用方据此回写卡片关联路径。
 *
 * 卡片侧只存「章节路径」（由 SnowflakeBoardStore.setCardChapter 写布局 JSON），
 * 章节侧用 `雪花卡` frontmatter 指回 `[[雪花#^c-id]]`，形成双向互链。
 */

export interface ExpandChapterInput {
  app: App
  /** 卡片 ID（块 ID），用于章节 frontmatter 的反向链接 */
  cardId: string
  /** 卡片标题（章节标题的候选） */
  cardTitle: string
  /** 卡片正文（作为新章节正文草稿 + 概要来源） */
  cardBody: string
  /** 目标卷文件夹（chapterRoot 下的子目录） */
  volumeFolder: TFolder
  /** 正文章节根目录，用于排除卷大纲 */
  chapterRoot: string
  /** 字数 frontmatter 字段名（默认「字数」） */
  wordCountField: string
  /** 雪花.md 路径（去掉 .md，用于块反向链接） */
  snowflakePath: string
  /** frontmatter 里存反向链接的字段名（默认「雪花卡」；大纲笔记用「大纲块」） */
  backlinkField?: string
  /** 反向链接目标（默认 [[雪花.md#^cardId]]；大纲笔记传 [[笔记名#^块ID]]） */
  backlinkTarget?: string
}

export interface ExpandChapterResult {
  file: TFile
  wordCount: number
}

/** 从字符串开头提取数字，用于选卷内最大序号 */
function leadingNumber(name: string): number {
  const m = name.match(/^(\d+)/)
  return m ? parseInt(m[1], 10) : 0
}

/** 从卡片正文提取概要：优先「本章概要：/概要：」后那行，否则取第一行非空内容 */
export function summaryFromCardBody(body: string): string {
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean)
  for (let i = 0; i < lines.length; i++) {
    if (/^(本章概要|概要)\s*[:：]\s*/.test(lines[i])) {
      const inline = lines[i].replace(/^(本章概要|概要)\s*[:：]\s*/, '').trim()
      if (inline) return inline
      const next = lines.slice(i + 1).find((l) => !/^(冲突|结果|本章概要|概要)\s*[:：]/.test(l))
      if (next) return next
    }
  }
  // 排除模板字段名，取第一段有效文字
  const plain = lines.find((l) => !/^\S{1,6}\s*[:：]\s*$/.test(l))
  return plain ? plain.slice(0, 120) : ''
}

/** 计算卷内下一个章节序号：取现有最大序号 +1（删章后不复用空号，避免与旧 Wiki 链接冲突） */
function nextChapterOrder(volumeFolder: TFolder, chapterRoot: string): number {
  const names = volumeFolder.children
    .filter(
      (child): child is TFile =>
        child instanceof TFile &&
        child.extension === 'md' &&
        !isVolumeOutlinePath(child.path, chapterRoot)
    )
    .map((child) => child.basename)
  return nextOrder(names)
}

/** 生成不与现有文件冲突的章节文件路径 */
function freeChapterPath(app: App, volumeFolder: TFolder, name: string): string {
  let finalName = name
  let idx = 2
  while (app.vault.getAbstractFileByPath(`${volumeFolder.path}/${finalName}.md`)) {
    finalName = `${name} ${idx}`
    idx += 1
  }
  return `${volumeFolder.path}/${finalName}.md`
}

/**
 * 从雪花章节卡建章：建文件 → 写 frontmatter → 写卷大纲。
 * 不打开新文件、不写卡片关联路径（由调用方决定时机）。
 */
export async function expandChapterFromCard(
  input: ExpandChapterInput
): Promise<ExpandChapterResult> {
  const { app, cardId, cardTitle, cardBody, volumeFolder, chapterRoot } = input
  const order = nextChapterOrder(volumeFolder, chapterRoot)
  const title = (cardTitle || '').trim() || '新章节'
  const name = formatChapterName(order, parseName(title).title || title, getLanguage())
  const filePath = freeChapterPath(app, volumeFolder, name)

  // 标题行取纯标题；卡片正文作为开篇草稿写入正文（概要另有其位，不重复塞正文）
  const draft = (cardBody || '').trim()
  const content = `# ${chapterTitle(name)}\n\n${draft ? draft + '\n' : ''}`
  const file = await app.vault.create(filePath, content)

  // frontmatter：与章节树新建保持一致，并加一条指回源块的反向链接
  const snowflakeBase = (input.snowflakePath || '').replace(/\.md$/i, '')
  const backlink = input.backlinkTarget || `[[${snowflakeBase}#^${cardId}]]`
  const backlinkField = input.backlinkField || '雪花卡'
  try {
    await app.fileManager.processFrontMatter(file, (fm) => {
      // 「章节」字段与章节树手动新建、示例数据保持一致，导出时也能优先取到纯标题
      fm['章节'] = chapterTitle(name)
      fm['出场角色'] = []
      fm['涉及场景'] = []
      fm['涉及物品'] = []
      fm['视角'] = ''
      fm[backlinkField] = backlink
    })
  } catch (err) {
    console.warn('[expand] 写入章节 frontmatter 失败（不影响创建）', err)
  }

  // 卷大纲：概要来自卡片正文，状态未开始；writeChapterOutlineToVolume 会顺带补正文的路标链接
  try {
    await writeChapterOutlineToVolume(app, file, {
      summary: summaryFromCardBody(cardBody),
      plot: '- ',
      foreshadow: '- ',
      status: '未开始'
    })
  } catch (err) {
    console.warn('[snowflake] 写入卷大纲失败（不影响创建）', err)
  }

  const wordCount = await computeChapterWordCount(app, file)
  return { file, wordCount }
}

/** 读取已关联章节的当前字数与文件；章节被删返回 null */
export async function resolveChapterWordCount(
  app: App,
  chapterPath: string | null,
  _wordCountField: string
): Promise<{ file: TFile; wordCount: number } | null> {
  if (!chapterPath) return null
  const obj = app.vault.getAbstractFileByPath(chapterPath)
  if (!(obj instanceof TFile)) return null
  const wordCount = await computeChapterWordCount(app, obj)
  return { file: obj, wordCount }
}
