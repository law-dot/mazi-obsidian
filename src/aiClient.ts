import { requestUrl } from 'obsidian'

/**
 * AI 接入层（1.1.0 第一步：最小可验证闭环）
 *
 * 只负责「发请求 → 收回答」，不含任何小说数据装配、联网、写库逻辑。
 * 参照 AI LLM Search（MIT）的 requestUrl 请求封装，但只借鉴通用部分：
 * - 端点拼接：把 base URL 归一到 /chat/completions
 * - 本地端点（localhost/127.0.0.1/0.0.0.0）可免 Key
 * - throw:false 手动判 status，错误信息可读
 * - 解析 choices[0].message.content，兼容 reasoning_content
 *
 * 安全约定：Key 由调用方从 SecretStorage 取出传入，本模块不落盘、不记录 Key。
 */

export interface AiClientConfig {
  apiBaseUrl: string
  model: string
  temperature: number
  maxOutputTokens: number
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** 一段保留的 AI 对话（存插件 data.json，不落小说库） */
export interface AiChatSession {
  /** 唯一 id，用创建时间戳字符串 */
  id: string
  /** 会话标题：取首条用户消息前若干字 */
  title: string
  createdAt: number
  updatedAt: number
  /** 只存 user / assistant 消息；system 每次请求时重建，不入库 */
  messages: ChatMessage[]
}

/** 把 base URL 归一到 chat/completions：去尾斜杠；已是完整路径则不重复拼 */
export function normalizeChatUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed.endsWith('/chat/completions')) return trimmed
  try {
    const u = new URL(trimmed)
    if (u.hostname === 'api.deepseek.com' && (u.pathname === '' || u.pathname === '/')) {
      return `${trimmed}/v1/chat/completions`
    }
  } catch {
    // 非法 URL 交给 requestUrl 报错，这里不吞
  }
  return `${trimmed}/chat/completions`
}

/** 本地端点可免 Key */
export function isLocalEndpoint(baseUrl: string): boolean {
  try {
    const h = new URL(baseUrl.trim()).hostname
    return h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0'
  } catch {
    return false
  }
}

/** 从响应里取正文：优先 content；若模型只回 reasoning_content，则原样返回并提示 */
function extractContent(resp: unknown): string {
  const msg = (resp as { choices?: { message?: Record<string, unknown> }[] })
    ?.choices?.[0]?.message
  const pick = (v: unknown): string => {
    if (typeof v === 'string') return v.trim()
    if (Array.isArray(v)) return v.map((p) => p?.text ?? '').join('\n').trim()
    return ''
  }
  const content = pick(msg?.content)
  if (content) return content
  const reasoning = pick(msg?.reasoning_content)
  if (reasoning) return `（模型本次只返回了思考内容，未给出正式回答）\n\n${reasoning}`
  return ''
}

/**
 * 发一次 OpenAI 兼容的 chat/completions 请求。
 * @param apiKey 已解密的 Key（从 SecretStorage 取），本地端点可传空串
 */
export async function chatComplete(
  config: AiClientConfig,
  apiKey: string,
  messages: ChatMessage[]
): Promise<string> {
  const url = normalizeChatUrl(config.apiBaseUrl)
  if (!url) throw new Error('请先填写 API 地址')
  if (!config.model.trim()) throw new Error('请先填写模型名称')
  if (!apiKey && !isLocalEndpoint(config.apiBaseUrl)) {
    throw new Error('请先设置 API Key（本地端点可留空）')
  }

  const headers: Record<string, string> = {}
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  const resp = await requestUrl({
    url,
    method: 'POST',
    contentType: 'application/json',
    headers,
    body: JSON.stringify({
      model: config.model.trim(),
      messages,
      temperature: config.temperature,
      max_tokens: config.maxOutputTokens,
      stream: false
    }),
    throw: false
  })

  let data: unknown
  try {
    data = resp.json
  } catch {
    throw new Error(`模型接口返回了无法解析的内容（HTTP ${resp.status}）`)
  }
  if (resp.status >= 400) {
    const errMsg = (data as { error?: { message?: string } })?.error?.message
    throw new Error(errMsg || `模型接口请求失败（HTTP ${resp.status}）`)
  }
  const text = extractContent(data)
  if (!text) throw new Error('模型返回了空回答，请检查模型名或端点是否正确')
  return text
}
