import { requestUrl } from 'obsidian'

/**
 * AI 接入层（1.1.0 最小闭环 → 1.5.0 联网搜索 + 可中断）
 *
 * 只负责「发请求 → 收回答」，不含任何小说数据装配、写库逻辑。
 * 参照 AI LLM Search（MIT）的 requestUrl 请求封装，但只借鉴通用部分：
 * - 端点拼接：把 base URL 归一到 /chat/completions
 * - 本地端点（localhost/127.0.0.1/0.0.0.0）可免 Key
 * - throw:false 手动判 status，错误信息可读
 * - 解析 choices[0].message.content，兼容 reasoning_content
 *
 * 安全约定：Key 由调用方从 SecretStorage 取出传入，本模块不落盘、不记录 Key。
 *
 * v1.5.0：
 * - 可选 AbortSignal：Obsidian 的 requestUrl 本身不支持 AbortSignal，
 *   故用 Promise.race 做「逻辑中断」——abort 后本轮 Promise 立即结束、结果被丢弃，
 *   底层请求仍会自行跑完，但不会写入历史、不会显示给用户。
 *
 * v1.5.3：联网改为插件侧检索（searchClient.ts），本模块不再拼 tools/web_search，
 * 也不解析服务端 web_search 结果。只负责对话补全。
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

/** 本轮请求被用户手动中断。视图层据此跳过「请求失败」提示、丢弃回复、不写 md */
export class AiRequestAbortedError extends Error {
  constructor() {
    super('已中断')
    this.name = 'AiRequestAbortedError'
  }
}

/** 每轮请求的可选行为（第 4 参数，向后兼容旧的 3 参数调用） */
export interface AiRequestOptions {
  /** 中断信号：调用方持有 AbortController，abort() 后本轮立即以 AiRequestAbortedError 结束 */
  signal?: AbortSignal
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

/** 联网回答末尾的清单标题；视图用它判断本轮有没有附上可核验来源 */
export const WEB_SOURCES_HEADING = '**联网参考来源**'

/**
 * 视图判断「这轮回答有没有可核验来源」。
 * v1.5.3 起来源清单由插件在检索成功后追加，所以只认清单标题或检索编号；
 * 不再把正文里任意 http 链接当来源——模型自编链接正是旧版误判的根源。
 */
export function hasVerifiableSources(text: string): boolean {
  if (!text) return false
  if (text.includes(WEB_SOURCES_HEADING)) return true
  return /\[来源：\s*ref[_-]?\d+\]/i.test(text)
}

/**
 * requestUrl 不支持 AbortSignal，用 Promise.race 做逻辑中断：
 * abort 一到立刻 reject（AiRequestAbortedError），底层请求的结果随后被丢弃。
 */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new AiRequestAbortedError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new AiRequestAbortedError())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

/**
 * 发一次 OpenAI 兼容的 chat/completions 请求。
 * @param apiKey 已解密的 Key（从 SecretStorage 取），本地端点可传空串
 * @param options 可选的中断信号与联网工具配置；不传时行为与旧版完全一致
 */
export async function chatComplete(
  config: AiClientConfig,
  apiKey: string,
  messages: ChatMessage[],
  options: AiRequestOptions = {}
): Promise<string> {
  const url = normalizeChatUrl(config.apiBaseUrl)
  if (!url) throw new Error('请先填写 API 地址')
  if (!config.model.trim()) throw new Error('请先填写模型名称')
  if (!apiKey && !isLocalEndpoint(config.apiBaseUrl)) {
    throw new Error('请先设置 API Key（本地端点可留空）')
  }

  const headers: Record<string, string> = {}
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  const body: Record<string, unknown> = {
    model: config.model.trim(),
    messages,
    temperature: config.temperature,
    max_tokens: config.maxOutputTokens,
    stream: false
  }

  const resp = await raceAbort(
    requestUrl({
      url,
      method: 'POST',
      contentType: 'application/json',
      headers,
      body: JSON.stringify(body),
      throw: false
    }),
    options.signal
  )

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
