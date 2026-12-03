/**
 * AI 生成数据的统一目录（v1.7.0）。
 *
 * 目标：库根 `AI数据/` 作为一切 AI 产物的容器——分析报告、未来的对话、
 * 记忆、规则快照等，都放这里，避免散落在库根到处都是。
 *
 * 本版只把「一致性分析报告」放进来；已有的 `AI对话/` 与 `AI记忆.md`
 * **暂不迁移**（保持向后兼容），路径集中在本文件，方便后续一次性迁移。
 */
import type { App } from 'obsidian'

/** AI 数据根目录（库根相对路径） */
export const AI_DATA_FOLDER = 'AI数据'
/** 一致性分析报告目录 */
export const AI_REPORT_FOLDER = `${AI_DATA_FOLDER}/分析报告`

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
