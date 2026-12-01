/**
 * AI 对话历史目录：固定在库根（不放小说目录内），一会话一个 Markdown 文件。
 *
 * 放库根的两个理由：
 * 1. 不污染小说目录、不被章节树/卷大纲扫描误收；
 * 2. Obsidian 与后续 AI 检索层都能直接索引历史对话。
 *
 * 任何「全库扫描章节」的地方都应调用 isAiChatPath() 排除；
 * 但 AI 检索层不要调用它——历史对话本来就应该是可检索语料。
 */

export const AI_CHAT_FOLDER = 'AI对话'

/** 判断路径是否属于 AI 对话目录（兼容首尾斜杠与 Windows 分隔符） */
export function isAiChatPath(path: string): boolean {
  const p = path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  return p === AI_CHAT_FOLDER || p.startsWith(`${AI_CHAT_FOLDER}/`)
}
