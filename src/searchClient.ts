import { requestUrl } from 'obsidian'
import { AiRequestAbortedError, WEB_SOURCES_HEADING } from './aiClient'
import { escapeDataDelimiter } from './aiSkills'

/**
 * 网页检索层（v1.5.3）
 *
 * 1.5.0 的联网走的是智谱服务端 web_search 工具，但免费模型（glm-4.5-flash）
 * 实际不支持该工具，回答会自编链接。改为插件侧先检索、把结果注入 system，
 * 再由插件追加「联网参考来源」清单——来源不再由模型自写。
 *
 * 免费引擎：
 * - sogou（搜狗，默认）：国内可直连，结果页内嵌 JSON 直接带真实 URL/标题/摘要，相关性最好。
 * - so（360 搜索）：国内可直连，结果项带 data-mdurl 真实地址，作为备选。
 * - duckduckgo：参考 ai-llm-search（MIT）的 html 端点，国内多数网络需代理。
 * 需 Key：
 * - tavily / bocha，Key 由调用方从 SecretStorage 取出传入，本模块不落盘。
 */

export type SearchProvider = 'sogou' | 'so' | 'duckduckgo' | 'tavily' | 'bocha'

export interface SearchHit {
  title: string
  url: string
  snippet: string
}

/** 检索结果 + 实际使用的引擎（搜狗不可用时会回退 360） */
export interface SearchOutcome {
  hits: SearchHit[]
  provider: SearchProvider
  /** 发生回退时记录原引擎，供视图提示作者 */
  fallbackFrom?: SearchProvider
}

export interface SearchKeys {
  tavily?: string
  bocha?: string
}

export const SEARCH_PROVIDER_LABELS: Record<SearchProvider, string> = {
  sogou: '搜狗（免费）',
  so: '360 搜索（免费）',
  duckduckgo: 'DuckDuckGo（免费）',
  tavily: 'Tavily（需 Key）',
  bocha: '博查（需 Key）'
}

export function providerLabel(provider: string): string {
  return SEARCH_PROVIDER_LABELS[provider as SearchProvider] ?? SEARCH_PROVIDER_LABELS.sogou
}

const DEFAULT_LIMIT = 6
const TIMEOUT_MS = 15000

/** requestUrl 不支持 AbortSignal，用逻辑中断（与 aiClient.raceAbort 同思路） */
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

/** 被墙端点可能长时间无响应，超时后给出可读错误而不是一直转圈 */
function withTimeout<T>(promise: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('检索超时（15 秒）')), ms)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        window.clearTimeout(timer)
        reject(err)
      }
    )
  })
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 摘要里可能夹带 HTML 标签，去掉后再注入，避免把标签当正文 */
function stripTags(text: string): string {
  return text.replace(/<[^>]+>/g, ' ')
}

/** 搜狗：每个自然结果尾部有 application/json 脚本块，url/title/content 都是现成的真实值 */
async function searchSogou(query: string, limit: number, signal?: AbortSignal): Promise<SearchHit[]> {
  const url = `https://www.sogou.com/web?query=${encodeURIComponent(query)}`
  const resp = await withTimeout(
    raceAbort(
      requestUrl({
        url,
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9'
        },
        throw: false
      }),
      signal
    )
  )
  if (resp.status >= 400) throw new Error(`搜狗返回 HTTP ${resp.status}`)
  // 搜狗限流时会直接返回验证码页（200），此时必须报错而不是当成「0 条结果」
  if (/anticaptcha|anti-captcha|verify\.css/i.test(resp.text)) {
    throw new Error('触发了搜狗验证码')
  }
  const doc = new DOMParser().parseFromString(resp.text, 'text/html')
  const hits: SearchHit[] = []
  for (const script of Array.from(
    doc.querySelectorAll('script[type="application/json"]')
  )) {
    const raw = script.textContent ?? ''
    if (!raw.includes('"url"') || !raw.includes('"content"')) continue
    let obj: { url?: unknown; title?: unknown; content?: unknown }
    try {
      obj = JSON.parse(raw)
    } catch {
      continue
    }
    const link = toText(obj.url)
    if (!/^https?:\/\//i.test(link)) continue
    if (hits.some((h) => h.url === link)) continue
    hits.push({
      title: stripTags(toText(obj.title)).replace(/\s+/g, ' ') || link,
      url: link,
      snippet: stripTags(toText(obj.content)).replace(/\s+/g, ' ')
    })
    if (hits.length >= limit) break
  }
  // 页面结构变化时退回标题链接解析（可能拿不到摘要）
  if (!hits.length) {
    for (const anchor of Array.from(
      doc.querySelectorAll<HTMLAnchorElement>('h3.vr-title a, h3 a')
    )) {
      const href = anchor.getAttribute('href') ?? ''
      if (!/^https?:\/\//i.test(href) || href.includes('sogou.com/link')) continue
      const title = toText(anchor.textContent)
      if (!title) continue
      hits.push({ title, url: href, snippet: '' })
      if (hits.length >= limit) break
    }
  }
  return hits
}

/** 去掉提问里的指令词，否则「联网查一下 XXX」会把「联网」本身当成关键词 */
function cleanQuery(raw: string): string {
  let q = raw.replace(/\s+/g, ' ').trim()
  const lead =
    /^(?:(?:请|麻烦|帮我|请你)\s*)?(?:联网|上网|搜索|搜一下|搜搜|查一下|查查|查询|查找|检索)\s*(?:一下|下)?[\s，,：:]*/u
  for (let i = 0; i < 4 && lead.test(q); i += 1) q = q.replace(lead, '')
  return q.trim().slice(0, 120)
}

/** 360 搜索：结果项的 data-mdurl 是真实地址，href 反而是 so.com 跳转链接 */
async function searchSo(query: string, limit: number, signal?: AbortSignal): Promise<SearchHit[]> {
  const url = `https://www.so.com/s?q=${encodeURIComponent(query)}`
  const resp = await withTimeout(
    raceAbort(
      requestUrl({
        url,
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9'
        },
        throw: false
      }),
      signal
    )
  )
  if (resp.status >= 400) throw new Error(`360 搜索返回 HTTP ${resp.status}`)
  const doc = new DOMParser().parseFromString(resp.text, 'text/html')
  const hits: SearchHit[] = []
  for (const item of Array.from(doc.querySelectorAll('li.res-list'))) {
    const anchor =
      item.querySelector<HTMLAnchorElement>('h3.res-title a') ??
      item.querySelector<HTMLAnchorElement>('h3 a')
    if (!anchor) continue
    const real = anchor.getAttribute('data-mdurl')?.trim() ?? ''
    // 拿不到真实地址的（多为广告/跳转）宁可不列，免得来源清单里全是 so.com/link
    if (!real || real.includes('so.com/link?')) continue
    const title = toText(anchor.textContent)
    // 普通结果摘要多在 .res-list-summary，部分在 .res-desc；两处都取，避免只剩标题
    const snippetEl =
      item.querySelector('.res-desc') ?? item.querySelector('.res-list-summary')
    hits.push({
      title: title || real,
      url: real,
      snippet: toText(snippetEl?.textContent).replace(/\s+/g, ' ')
    })
    if (hits.length >= limit) break
  }
  return hits
}

/** DuckDuckGo 的跳转链接里真实地址在 uddg 参数中 */
function resolveDdgUrl(href: string): string {
  try {
    const u = new URL(href, 'https://duckduckgo.com')
    const target = u.searchParams.get('uddg')
    return target ? decodeURIComponent(target) : u.href
  } catch {
    return href
  }
}

async function searchDuckDuckGo(query: string, limit: number, signal?: AbortSignal): Promise<SearchHit[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
  const resp = await withTimeout(
    raceAbort(
      requestUrl({
        url,
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) MaziObsidian/1.5.3' },
        throw: false
      }),
      signal
    )
  )
  if (resp.status >= 400) throw new Error(`DuckDuckGo 返回 HTTP ${resp.status}`)
  const doc = new DOMParser().parseFromString(resp.text, 'text/html')
  const hits: SearchHit[] = []
  for (const result of Array.from(doc.querySelectorAll('.result'))) {
    const anchor = result.querySelector<HTMLAnchorElement>('.result__a')
    if (!anchor) continue
    const href = anchor.getAttribute('href') ?? anchor.href
    const title = toText(anchor.textContent) || href
    hits.push({
      title,
      url: resolveDdgUrl(href),
      snippet: toText(result.querySelector('.result__snippet')?.textContent)
    })
    if (hits.length >= limit) break
  }
  return hits
}

async function searchTavily(
  query: string, limit: number, key: string, signal?: AbortSignal
): Promise<SearchHit[]> {
  if (!key) throw new Error('请先在设置里保存 Tavily API Key')
  const resp = await withTimeout(
    raceAbort(
      requestUrl({
        url: 'https://api.tavily.com/search',
        method: 'POST',
        contentType: 'application/json',
        headers: { Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          query,
          max_results: limit,
          search_depth: 'basic',
          include_answer: false
        }),
        throw: false
      }),
      signal
    )
  )
  if (resp.status >= 400) {
    const msg = (resp.json as { detail?: { error?: string } })?.detail?.error
    throw new Error(`Tavily 返回 HTTP ${resp.status}${msg ? `：${msg}` : ''}`)
  }
  const results = (resp.json as { results?: Record<string, unknown>[] })?.results ?? []
  return results
    .filter((r) => toText(r.url))
    .slice(0, limit)
    .map((r) => ({
      title: toText(r.title) || toText(r.url),
      url: toText(r.url),
      snippet: toText(r.content)
    }))
}

async function searchBocha(
  query: string, limit: number, key: string, signal?: AbortSignal
): Promise<SearchHit[]> {
  if (!key) throw new Error('请先在设置里保存博查 API Key')
  const resp = await withTimeout(
    raceAbort(
      requestUrl({
        url: 'https://api.bochaai.com/v1/web-search',
        method: 'POST',
        contentType: 'application/json',
        headers: { Authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, count: limit, freshness: 'noLimit', summary: true }),
        throw: false
      }),
      signal
    )
  )
  if (resp.status >= 400) throw new Error(`博查返回 HTTP ${resp.status}`)
  const data = resp.json as {
    data?: { webPages?: { value?: Record<string, unknown>[] } }
    webPages?: { value?: Record<string, unknown>[] }
    code?: number
    msg?: string
  }
  const list = data?.data?.webPages?.value ?? data?.webPages?.value ?? []
  if (!list.length && data?.msg) throw new Error(`博查：${data.msg}`)
  return list
    .filter((r) => toText(r.url))
    .slice(0, limit)
    .map((r) => ({
      title: toText(r.name) || toText(r.title) || toText(r.url),
      url: toText(r.url),
      snippet: toText(r.summary) || toText(r.snippet) || toText(r.content)
    }))
}

/** 按引擎分发检索；搜狗失败或空结果时自动回退 360 */
export async function searchWeb(
  query: string,
  provider: string,
  keys: SearchKeys = {},
  signal?: AbortSignal,
  limit = DEFAULT_LIMIT
): Promise<SearchOutcome> {
  const q = cleanQuery(query)
  const asked = provider as SearchProvider
  if (!q) return { hits: [], provider: asked }

  const run = async (p: SearchProvider): Promise<SearchHit[]> => {
    switch (p) {
      case 'so':
        return await searchSo(q, limit, signal)
      case 'duckduckgo':
        return await searchDuckDuckGo(q, limit, signal)
      case 'tavily':
        return await searchTavily(q, limit, keys.tavily ?? '', signal)
      case 'bocha':
        return await searchBocha(q, limit, keys.bocha ?? '', signal)
      case 'sogou':
      default:
        return await searchSogou(q, limit, signal)
    }
  }

  try {
    const hits = await run(asked)
    // 搜狗有时返回验证页但特征不明显，空结果同样视为不可用，改走 360
    if (asked === 'sogou' && !hits.length) throw new Error('没有返回可用结果')
    return { hits, provider: asked }
  } catch (err) {
    if (err instanceof AiRequestAbortedError) throw err
    if (asked === 'sogou') {
      try {
        const hits = await searchSo(q, limit, signal)
        return { hits, provider: 'so', fallbackFrom: 'sogou' }
      } catch {
        // 回退也失败时，保留搜狗的原始错误更有诊断价值
      }
    }
    throw new Error(`${providerLabel(asked)}检索失败：${(err as Error).message}`)
  }
}

/** 注入 system 的检索结果块：ref_N 与回答里的 [来源：ref_N] 一一对应 */
export function buildSearchContext(
  hits: SearchHit[], provider: string, error = ''
): string {
  const head = `=== 联网检索结果（引擎：${providerLabel(provider)}；插件实时检索）===`
  if (error) {
    return `${head}\n（${escapeDataDelimiter(error)}。本轮没有拿到外部资料，请如实说明，不要凭记忆编造来源、报告名或数据。）`
  }
  if (!hits.length) {
    return `${head}\n（本轮没有检索到网页结果。请如实说明，不要编造来源。）`
  }
  const lines = hits.map((hit, i) => {
    const title = escapeDataDelimiter(hit.title.slice(0, 200))
    const url = escapeDataDelimiter(hit.url.slice(0, 500))
    const snippet = hit.snippet
      ? `\n摘要：${escapeDataDelimiter(hit.snippet.slice(0, 300))}`
      : ''
    return `[ref_${i + 1}] ${title}\nURL：${url}${snippet}`
  })
  return `${head}\n${lines.join('\n\n')}`
}

/** 回答里是否真的引用了本轮存在的 ref_N（只看模型原文，不把插件清单算进去） */
export function hasCitedSource(text: string, hitCount: number): boolean {
  if (!text || hitCount <= 0) return false
  const re = /\[(?:来源：\s*)?ref[_-]?(\d+)\]/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1])
    if (Number.isInteger(n) && n >= 1 && n <= hitCount) return true
  }
  return false
}

/** 回答末尾由插件追加的来源清单（模型无权编写这部分） */
export function buildSourcesList(hits: SearchHit[], cited = true): string {
  if (!hits.length) return ''
  const lines = hits.map((hit, i) =>
    `- [ref_${i + 1}] ${escapeDataDelimiter(hit.title)}：${escapeDataDelimiter(hit.url)}`
  )
  const heading = cited
    ? WEB_SOURCES_HEADING
    : `${WEB_SOURCES_HEADING}（回答未显式引用，供核对）`
  return `\n\n---\n${heading}\n${lines.join('\n')}`
}
