/**
 * AI 对话历史目录与路径识别。
 *
 * v1.23.0 起对话历史位于 `<systemRoot>/AI数据/AI对话/`（路径由 aiPaths 动态计算）；
 * 迁移前的库根 `AI数据/AI对话/`、更早的库根 `AI对话/` 仍被 isAiChatPath() 识别，
 * 保证迁移期间与回滚后老文件继续当作插件内部数据，不被章节树/统计误收。
 *
 * 任何「全库扫描章节」的地方都应调用 isAiChatPath() 排除；
 * 但 AI 检索层不要调用它——历史对话本来就应该是可检索语料。
 */
import { AI_CHAT_LEAF, AI_DATA_LEAF, aiChatFolder, LEGACY_AI_CHAT_FOLDER } from './aiPaths'

export { aiChatFolder }

/** 归一化路径：兼容首尾斜杠与 Windows 分隔符 */
function normalize(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

/**
 * 判断路径是否属于 AI 对话目录。
 * 按片段识别：`<任意根>/AI数据/AI对话/...` 与更早的库根 `AI对话/...` 都认，
 * 新老位置、迁移前后都覆盖，无需调用方传 systemRoot。
 */
export function isAiChatPath(path: string): boolean {
  const segs = normalize(path).split('/').filter(Boolean)
  // 新/旧容器：.../AI数据/AI对话/...
  for (let i = 0; i < segs.length; i++) {
    if (segs[i] === AI_DATA_LEAF && segs[i + 1] === AI_CHAT_LEAF) return true
  }
  // 更早的库根 AI对话/...（v1.8 及以前）
  return segs[0] === normalize(LEGACY_AI_CHAT_FOLDER)
}
