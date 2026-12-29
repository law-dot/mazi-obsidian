import { requestUrl } from 'obsidian'
import { aiCtx } from './i18n/aiPrompts'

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
 *
 * v1.8.0：新增 chatCompleteStream()——优先 fetch + SSE 真流式逐字返回；
 * Obsidian 桌面渲染进程受 CORS 限制，fetch 失败时自动回退 requestUrl（Electron net 绕过 CORS）
 * 拿到完整文本后打字机吐出。原有 chatComplete() 原样保留，其他调用方不受影响。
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
    super(aiCtx('aborted'))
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
  if (reasoning) return aiCtx('reasoningOnly') + reasoning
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
  if (!url) throw new Error(aiCtx('apiUrlEmpty'))
  if (!config.model.trim()) throw new Error(aiCtx('modelEmpty'))
  if (!apiKey && !isLocalEndpoint(config.apiBaseUrl)) {
    throw new Error(aiCtx('keyEmpty'))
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
    throw new Error(aiCtx('httpParseFail', { status: resp.status }))
  }
  if (resp.status >= 400) {
    const errMsg = (data as { error?: { message?: string } })?.error?.message
    throw new Error(errMsg || aiCtx('httpFail', { status: resp.status }))
  }
  const text = extractContent(data)
  if (!text) throw new Error(aiCtx('emptyReply'))
  return text
}

/** 流式请求的可选行为：onToken 每收到一段增量调用一次（delta=本次增量，full=累积全文） */
export interface AiStreamOptions extends AiRequestOptions {
  onToken?: (delta: string, full: string) => void
}

/** 服务端明确返回 HTTP 错误——这类错误不该被当成网络/CORS 失败去兜底重试 */
class StreamHttpError extends Error {}

/**
 * 解析一条 SSE data 载荷（已去掉 `data:` 前缀）。
 * 返回 done=true 表示收到 [DONE]；content 为正式增量，reasoning 为思考增量（只累积不吐出）。
 * 导出是为了纯函数自测——线上逻辑与自测走同一份代码。
 */
export function parseSsePayload(
  payload: string
): { content: string; reasoning: string; done: boolean } {
  const trimmed = payload.trim()
  if (!trimmed) return { content: '', reasoning: '', done: false }
  if (trimmed === '[DONE]') return { content: '', reasoning: '', done: true }
  let evt: unknown
  try {
    evt = JSON.parse(trimmed)
  } catch {
    return { content: '', reasoning: '', done: false }
  }
  const delta = (evt as { choices?: { delta?: Record<string, unknown> }[] })
    ?.choices?.[0]?.delta
  const pick = (v: unknown): string => {
    if (typeof v === 'string') return v
    if (Array.isArray(v)) return v.map((p) => p?.text ?? '').join('')
    return ''
  }
  return { content: pick(delta?.content), reasoning: pick(delta?.reasoning_content), done: false }
}

/**
 * 真流式：fetch + ReadableStream 解析 SSE，边收边回调 onToken。
 * fetch 原生支持 AbortSignal，中断会真正断连（比 requestUrl 的逻辑中断更干净）。
 */
async function fetchStream(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  options: AiStreamOptions
): Promise<string> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { ...headers, Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal: options.signal
  })
  if (!resp.ok) {
    let errMsg = ''
    try {
      const d = await resp.json()
      errMsg = (d as { error?: { message?: string } })?.error?.message ?? ''
    } catch {
      // 非 JSON 错误体，用状态码兜底
    }
    throw new StreamHttpError(errMsg || aiCtx('httpFail', { status: resp.status }))
  }
  if (!resp.body) throw new Error(aiCtx('streamNoBody'))

  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let full = ''
  let reasoning = ''
  const emit = (text: string): void => {
    if (!text) return
    if (options.signal?.aborted) throw new AiRequestAbortedError()
    full += text
    options.onToken?.(text, full)
  }
  try {
    while (true) {
      if (options.signal?.aborted) throw new AiRequestAbortedError()
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      // SSE 以行分隔；跨 chunk 的半行留在 buffer，等下一块补齐
      let nl = buffer.indexOf('\n')
      while (nl >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '')
        buffer = buffer.slice(nl + 1)
        nl = buffer.indexOf('\n')
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        const { content, reasoning: thought, done } = parseSsePayload(payload)
        if (done) {
          // 读完标记后不再处理后续行
          buffer = ''
          break
        }
        if (thought) reasoning += thought
        if (content) emit(content)
      }
    }
  } finally {
    reader.releaseLock()
  }
  if (options.signal?.aborted) throw new AiRequestAbortedError()
  if (!full && reasoning) {
    emit(aiCtx('reasoningOnly') + reasoning)
  }
  if (!full) throw new Error(aiCtx('emptyReply'))
  return full
}

/** 兜底打字机：把一次性拿到的全文按小段吐出，让 UI 仍有逐字显现效果 */
async function typewriterFallback(
  text: string,
  options: AiStreamOptions
): Promise<string> {
  // 注意：onToken 的 full 从空串重新开始累积。视图层每次用 full 覆盖气泡文本，
  // 所以即使真流式已吐过一部分，回退重吐也会自然替换、不会留下重复内容。
  let full = ''
  // 每段 1~3 字，间隔 24ms；长回答也不会拖太久（千字节约 8 秒，可随时中断）
  const step = (s: string): number =>
    (Math.random() < 0.5 ? 1 : 2) + (s.length > 40 && Math.random() < 0.2 ? 1 : 0)
  for (let i = 0; i < text.length;) {
    if (options.signal?.aborted) throw new AiRequestAbortedError()
    const n = Math.min(step(text.slice(i)), text.length - i)
    const delta = text.slice(i, i + n)
    i += n
    full += delta
    options.onToken?.(delta, full)
    await new Promise<void>((resolve) => setTimeout(resolve, 24))
  }
  return full
}

/**
 * 对话补全（流式版）。
 * 先试 fetch + SSE；CORS / 网络失败（fetch 抛错，非 HTTP 错误）时回退到
 * requestUrl 一次性拿全文，再打字机吐出——保证任何端点都能用，且都有逐字效果。
 * 中断语义与一次性请求一致：abort 后结果丢弃、不写 md。
 */
export async function chatCompleteStream(
  config: AiClientConfig,
  apiKey: string,
  messages: ChatMessage[],
  options: AiStreamOptions = {}
): Promise<string> {
  const url = normalizeChatUrl(config.apiBaseUrl)
  if (!url) throw new Error(aiCtx('apiUrlEmpty'))
  if (!config.model.trim()) throw new Error(aiCtx('modelEmpty'))
  if (!apiKey && !isLocalEndpoint(config.apiBaseUrl)) {
    throw new Error(aiCtx('keyEmpty'))
  }
  if (options.signal?.aborted) throw new AiRequestAbortedError()

  const headers: Record<string, string> = {}
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  const body: Record<string, unknown> = {
    model: config.model.trim(),
    messages,
    temperature: config.temperature,
    max_tokens: config.maxOutputTokens,
    stream: true
  }

  try {
    return await fetchStream(url, headers, body, options)
  } catch (err) {
    if (err instanceof AiRequestAbortedError || err instanceof StreamHttpError) throw err
    // fetch 层失败（CORS / 网络 / 无 ReadableStream）→ requestUrl 兜底 + 打字机
    const text = await chatComplete(config, apiKey, messages, options)
    return await typewriterFallback(text, options)
  }
}
