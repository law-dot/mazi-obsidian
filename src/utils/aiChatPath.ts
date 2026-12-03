/**
 * AI 对话历史目录与路径识别。
 *
 * v1.9.0 起对话历史位于 `AI数据/AI对话/`（常量来自 aiPaths.ts 统一定义）；
 * 迁移前的库根 `AI对话/` 仍被 isAiChatPath() 识别，保证迁移期间与回滚后
 * 老文件继续当作插件内部数据，不被章节树/统计误收。
 *
 * 任何「全库扫描章节」的地方都应调用 isAiChatPath() 排除；
 * 但 AI 检索层不要调用它——历史对话本来就应该是可检索语料。
 */
import { AI_CHAT_FOLDER, LEGACY_AI_CHAT_FOLDER } from './aiPaths'

export { AI_CHAT_FOLDER }

/** 归一化路径：兼容首尾斜杠与 Windows 分隔符 */
function normalize(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

/** 判断路径是否属于 AI 对话目录（新旧路径都认，兼容迁移前的数据） */
export function isAiChatPath(path: string): boolean {
  const p = normalize(path)
  const dir = normalize(AI_CHAT_FOLDER)
  const legacy = normalize(LEGACY_AI_CHAT_FOLDER)
  return p === dir || p.startsWith(`${dir}/`) || p === legacy || p.startsWith(`${legacy}/`)
}
