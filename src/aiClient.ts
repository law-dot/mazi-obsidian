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
 * - 可选启用智谱「Web Search in Chat」工具（tools: [{type:'web_search',...}]），
 *   仅互联网档且设置开关打开时才加；不联网的档位请求体与旧版完全一致。
 * - 可选 AbortSignal：Obsidian 的 requestUrl 本身不支持 AbortSignal，
 *   故用 Promise.race 做「逻辑中断」——abort 后本轮 Promise 立即结束、结果被丢弃，
 *   底层请求仍会自行跑完，但不会写入历史、不会显示给用户。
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
  /** 启用智谱 Web Search in Chat（仅智谱端点支持；其它端点会返回 400，错误信息原样透出） */
  webSearch?: boolean
  /** 搜索引擎编码，默认 search_std（0.01 元/次） */
  webSearchEngine?: string
  /** 联网时覆盖模型（留空＝用 config.model）；某些轻量模型可能不支持 web_search 工具 */
  webSearchModel?: string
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
 * 从联网响应里提取参考来源（字段随平台演进，取不到的场合安静返回空串）。
 * 智谱「对话补全」响应顶层是 web_search[]，元素含 link/title/media/refer；
 * 正文里用 [来源：ref_1] 引用，因此清单要带 refer 编号才能对得上。
 * 部分版本把结果放在 search_result[] 或 choices[0].web_search，逐层兜底。
 */
function extractWebSources(data: unknown): string {
  const d = data as {
    web_search?: unknown
    search_result?: unknown
    choices?: { web_search?: unknown }[]
  }
  const pick = (...candidates: unknown[]): unknown[] => {
    for (const c of candidates) if (Array.isArray(c)) return c as unknown[]
    return []
  }
  const raw = pick(
    d?.web_search,
    d?.search_result,
    d?.choices?.[0]?.web_search
  )
  const lines = (raw as Record<string, unknown>[])
    .slice(0, 8)
    .map((r) => {
      const title = typeof r.title === 'string' ? r.title.trim() : ''
      const link = typeof r.link === 'string' && r.link.trim()
        ? r.link.trim()
        : typeof r.url === 'string' && r.url.trim() ? r.url.trim() : ''
      const media = typeof r.media === 'string' ? r.media.trim() : ''
      const refer = typeof r.refer === 'string' ? r.refer.trim() : ''
      // 没链接就不算可核验来源，宁可不列也不要给一个无法打开的「来源」
      if (!link) return ''
      const label = title || refer || media || '网页'
      const refTag = refer ? `[${refer}] ` : ''
      return `- ${refTag}${label}${media && title ? `（${media}）` : ''}：${link}`
    })
    .filter(Boolean)
  return lines.length ? `\n\n---\n${WEB_SOURCES_HEADING}\n${lines.join('\n')}` : ''
}

/**
 * 视图判断「这轮回答有没有可核验来源」：有清单标题、有引用编号或有 http 链接都算。
 * 用于在联网档却没有来源时，给气泡加一个「未经核验」的小标注。
 */
export function hasVerifiableSources(text: string): boolean {
  if (!text) return false
  if (text.includes(WEB_SOURCES_HEADING)) return true
  if (/\[来源：\s*ref[_-]?\d+\]/i.test(text)) return true
  return /https?:\/\/[^\s)）」』]+/i.test(text)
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

  const web = options.webSearch === true
  const body: Record<string, unknown> = {
    model: web && options.webSearchModel?.trim()
      ? options.webSearchModel.trim()
      : config.model.trim(),
    messages,
    temperature: config.temperature,
    max_tokens: config.maxOutputTokens,
    stream: false
  }
  if (web) {
    // 智谱「Web Search in Chat」：服务端检索后把结果融入生成，回答带来源标注。
    // 官方字段见 https://docs.bigmodel.cn/cn/guide/tools/web-search
    // 只用官方 SDK 示例明示的字段；tool_choice 官方仅支持 auto（等于允许模型自行跳过），
    // 故不靠它强制检索，改由 search_prompt + 常驻规则约束「无来源就说没有」。
    body.tools = [
      {
        type: 'web_search',
        web_search: {
          enable: true,
          search_engine: options.webSearchEngine?.trim() || 'search_std',
          search_result: true,
          count: 5,
          search_prompt:
            '请严格依据检索到的网页结果回答，每条外部事实标注 [来源：ref_x] 或给出可点击链接；' +
            '若没有检索到结果或结果不足，直接说明「本轮没有检索到可核验的资料」，' +
            '不要凭记忆编造数据、报告名称、机构名或出处。'
        }
      }
    ]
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
  return web ? text + extractWebSources(data) : text
}
