/**
 * AI 生成数据的统一目录（v1.7.0 起，v1.9.0 完成全量迁移）。
 *
 * 库根 `AI数据/` 是一切 AI 产物的唯一容器：分析报告、对话历史、项目记忆、
 * 未来可能的规则快照等都放这里，不再散落库根。
 *
 * v1.9.0：原库根 `AI对话/` 与 `AI记忆.md` 已迁入本目录；迁移是一次性、
 * 带备份与内容校验的（见 main.ts migrateAiDataV2），旧路径仅作识别兼容。
 * 所有路径常量集中在本文件，禁止在别处硬编码这些字面量。
 */
import type { App } from 'obsidian'

/** AI 数据根目录（库根相对路径） */
export const AI_DATA_FOLDER = 'AI数据'
/** 一致性分析报告目录 */
export const AI_REPORT_FOLDER = `${AI_DATA_FOLDER}/分析报告`
/** AI 对话历史目录（v1.9.0 从库根「AI对话」迁入） */
export const AI_CHAT_FOLDER = `${AI_DATA_FOLDER}/AI对话`
/** AI 项目记忆文件（v1.9.0 从库根「AI记忆.md」迁入） */
export const AI_MEMORY_FILE = `${AI_DATA_FOLDER}/AI记忆.md`
/** 迁移前的旧路径常量，仅供识别与迁移读取，不用于新写入 */
export const LEGACY_AI_CHAT_FOLDER = 'AI对话'
export const LEGACY_AI_MEMORY_FILE = 'AI记忆.md'

/** 判断路径是否属于 AI 数据目录（兼容首尾斜杠 / Windows 分隔符） */
export function isAiDataPath(path: string): boolean {
  const p = path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  return p === AI_DATA_FOLDER || p.startsWith(`${AI_DATA_FOLDER}/`)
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
