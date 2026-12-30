/**
 * 卷 / 章节文件名统一命名规则（模式三：序号前缀）。
 *
 *   中文：卷 001-第一卷       章节 003-第三章-雨夜
 *   英文：卷 001-Volume 1     章节 003-Chapter 3-Rainy Night
 *
 * 设计要点：
 * - 开头三位数字是排序锚点，卷内从 1 开始（卷内序号）；
 * - 「第X章 / Chapter N」由程序从该数字派生，用户不需要也不应该手填，避免两处序号打架；
 * - 解析同时兼容中文与英文序号，老项目文件名无需迁移；
 * - 重排 / 改名时统一走 formatXxx 重新生成，保证前缀与序号永远一致。
 */

export type NamingLanguage = 'zh' | 'en'

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

/** 序号段（中文「第X章/卷」或英文「Chapter/Volume N」），供解析与兜底共用 */
const ORDINAL_SEGMENT = /^(?:第[^\-–]{1,10}[章卷]|Chapter\s+\d{1,4}|Volume\s+\d{1,4})\s*[-–]?\s*/i

/** 阿拉伯数字 → 中文数字（支持到 9999，覆盖长篇的章 / 卷数量） */
export function numberToChinese(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return String(num)
  const n = Math.floor(num)
  if (n < 10) return CN_DIGITS[n]
  if (n > 9999) return String(n)
  const units = ['', '十', '百', '千']
  const digits = String(n)
  let result = ''
  let zeroPending = false
  for (let i = 0; i < digits.length; i++) {
    const d = parseInt(digits[i], 10)
    const pos = digits.length - 1 - i
    if (d === 0) {
      if (result) zeroPending = true
      continue
    }
    if (zeroPending) {
      result += '零'
      zeroPending = false
    }
    // 10~19 的十位「一」按中文习惯省略：十、十一、十二…
    if (pos === 1 && d === 1 && digits.length === 2) {
      result += '十'
    } else {
      result += CN_DIGITS[d] + units[pos]
    }
  }
  return result
}

export function pad3(n: number): string {
  return String(n).padStart(3, '0')
}

export interface ParsedName {
  /** 开头的三位序号；没有前缀时为 0 */
  order: number
  /** 去掉序号与「第X章/卷 / Chapter N / Volume N」后的纯标题 */
  title: string
}

/**
 * 解析文件名，兼容历史格式与英文格式：
 *   003-第三章-雨夜                    → { order: 3, title: '雨夜' }
 *   003-第3章-雨夜                     → { order: 3, title: '雨夜' }
 *   003-Chapter 3-Rainy Night          → { order: 3, title: 'Rainy Night' }
 *   003-新章节                         → { order: 3, title: '新章节' }
 *   001-第一卷 / 001-Volume 1          → { order: 1, title: '' }
 *   雨夜                               → { order: 0, title: '雨夜' }
 */
export function parseName(name: string): ParsedName {
  const raw = String(name || '').trim().replace(/\.md$/i, '')
  const m = raw.match(/^(\d{1,4})\s*[-–]\s*(.*)$/)
  if (!m) return { order: 0, title: raw }
  const order = parseInt(m[1], 10)
  let rest = (m[2] || '').trim()
  // 去掉「第X章」「第X卷」或「Chapter N」「Volume N」，以及其后可选的连字符
  rest = rest.replace(ORDINAL_SEGMENT, '')
  rest = rest.replace(/^[-–]\s*/, '').trim()
  return { order, title: rest }
}

/** 序号显示段：中文「第三章」/ 英文「Chapter 3」 */
export function chapterOrdinalLabel(order: number, lang: NamingLanguage = 'zh'): string {
  return lang === 'en' ? `Chapter ${order}` : `第${numberToChinese(order)}章`
}

/** 卷序号显示段：中文「第一卷」/ 英文「Volume 1」 */
export function volumeOrdinalLabel(order: number, lang: NamingLanguage = 'zh'): string {
  return lang === 'en' ? `Volume ${order}` : `第${numberToChinese(order)}卷`
}

/** 生成章节名：中文 003-第三章-雨夜 / 英文 003-Chapter 3-Rainy Night */
export function formatChapterName(
  order: number,
  title: string,
  lang: NamingLanguage = 'zh'
): string {
  const t = (title || '').trim()
  return `${pad3(order)}-${chapterOrdinalLabel(order, lang)}${t ? `-${t}` : ''}`
}

/** 生成卷名：中文 001-第一卷 / 英文 001-Volume 1 */
export function formatVolumeName(
  order: number,
  title = '',
  lang: NamingLanguage = 'zh'
): string {
  const t = (title || '').trim()
  return `${pad3(order)}-${volumeOrdinalLabel(order, lang)}${t ? `-${t}` : ''}`
}

/**
 * 把任意历史 / 手输名字规范化为当前模式的章节名。
 * - 序号优先取名字里的数字，没有则用 fallbackOrder；
 * - 序号段丢弃，由序号重新派生，避免两处序号不一致。
 */
export function normalizeChapterName(
  input: string,
  fallbackOrder: number,
  lang: NamingLanguage = 'zh'
): string {
  const p = parseName(input)
  return formatChapterName(p.order > 0 ? p.order : fallbackOrder, p.title, lang)
}

/** 同上，规范化卷名 */
export function normalizeVolumeName(
  input: string,
  fallbackOrder: number,
  lang: NamingLanguage = 'zh'
): string {
  const p = parseName(input)
  return formatVolumeName(p.order > 0 ? p.order : fallbackOrder, p.title, lang)
}

/**
 * 取一组名称里的最大序号（兼容无前缀、两位编号、跳号等历史格式）。
 * 新建卷 / 章节必须用它算下一个序号，绝不能用「文件数量 + 1」——
 * 卷内一旦有跳号、导入旧章或手改编号，数量就不等于最大编号。
 */
export function maxOrder(names: string[]): number {
  let max = 0
  for (const name of names) {
    const n = parseName(name).order
    if (n > max) max = n
  }
  return max
}

/** 下一个可用序号 = 已有最大序号 + 1 */
export function nextOrder(names: string[]): number {
  return maxOrder(names) + 1
}

/** 取章节的纯标题（用于正文 H1、导出标题等），不含序号与章号 */
export function chapterTitle(name: string): string {
  const { title } = parseName(name)
  if (title) return title
  return String(name || '')
    .trim()
    .replace(/^\d{1,4}\s*[-–]\s*/, '')
    .replace(ORDINAL_SEGMENT, '') || '新章节'
}
