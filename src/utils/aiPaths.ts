/**
 * AI 生成数据的统一目录（v1.7.0 起，v1.9.0 全量迁移，v1.23.0 收进系统数据目录）。
 *
 * v1.23.0：AI 数据根目录从库根 `AI数据/` 移入可配置的系统数据目录，
 * 即 `<systemRoot>/AI数据/`（默认 `小说/11-系统数据/AI数据`）。
 * 所有写入路径由本文件函数按 systemRoot 动态计算，禁止在别处硬编码。
 *
 * 识别函数（isAiDataPath / isAiChatPath）按目录片段匹配，新旧位置都认：
 * 迁移前残留在库根的 `AI数据/`、更早的 `AI对话/` / `AI记忆.md` 都不被误当正文。
 */
import type { App } from 'obsidian'

/** AI 数据目录名（叶子，挂在 systemRoot 下） */
export const AI_DATA_LEAF = 'AI数据'
/** 一致性分析报告目录名 */
export const AI_REPORT_LEAF = '分析报告'
/** AI 对话历史目录名 */
export const AI_CHAT_LEAF = 'AI对话'
/** AI 项目记忆文件名 */
export const AI_MEMORY_LEAF = 'AI记忆.md'

/** 迁移前的更早路径常量（v1.8 及以前），仅供识别与迁移读取，不用于新写入 */
export const LEGACY_AI_CHAT_FOLDER = AI_CHAT_LEAF
export const LEGACY_AI_MEMORY_FILE = AI_MEMORY_LEAF

/** 归一化路径：兼容首尾斜杠与 Windows 分隔符 */
function normalize(path: string): string {
  return (path || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

/** AI 数据根目录，跟随系统数据目录（systemRoot 为空时退回库根 AI数据） */
export function aiDataRoot(systemRoot: string): string {
  const sys = normalize(systemRoot)
  return sys ? `${sys}/${AI_DATA_LEAF}` : AI_DATA_LEAF
}

/** AI 对话历史目录 */
export function aiChatFolder(systemRoot: string): string {
  return `${aiDataRoot(systemRoot)}/${AI_CHAT_LEAF}`
}

/** 一致性分析报告目录 */
export function aiReportFolder(systemRoot: string): string {
  return `${aiDataRoot(systemRoot)}/${AI_REPORT_LEAF}`
}

/** AI 项目记忆文件路径 */
export function aiMemoryFilePath(systemRoot: string): string {
  return `${aiDataRoot(systemRoot)}/${AI_MEMORY_LEAF}`
}

/**
 * 判断路径是否属于 AI 数据目录。
 * 按目录片段匹配：库根 `AI数据/...` 与 `<systemRoot>/AI数据/...` 都认，
 * 兼容迁移前残留与回滚场景，无需调用方传 systemRoot。
 */
export function isAiDataPath(path: string): boolean {
  const segs = normalize(path).split('/').filter(Boolean)
  return segs.includes(AI_DATA_LEAF)
}

/** 逐级创建目录（已存在则跳过） */
export async function ensureFolder(app: App, path: string): Promise<void> {
  const parts = path.split('/').filter(Boolean)
  let cur = ''
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part
    if (!app.vault.getAbstractFileByPath(cur)) {
      await app.vault.createFolder(cur)
    }
  }
}

/** 生成报告文件名：一致性分析-YYYYMMDD-HHmmss.md */
export function reportFileName(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `一致性分析-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.md`
}
