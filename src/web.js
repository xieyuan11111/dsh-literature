// Optional discovery sources (DSH web search, Tavily, SearXNG, Google
// Scholar) plus the page-reader used for the second screening pass. Discovery
// hits become lightweight "web leads": they are enriched/deduplicated against
// structured records later, never treated as authoritative metadata.

import {
  HttpError,
  collapseWhitespace,
  extractIdsFromUrl,
  fetchJson,
  fetchText,
  normalizeDoi,
  normalizeArxivId,
  normalizePmid,
  normalizeOpenAlexId,
  stripHtmlToText,
  userAgent,
} from './util.js'
import { extractPageInfo } from './htmlmd.js'

function toInt(value) {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isInteger(number) ? number : null
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./iu, '') } catch { return null }
}

function webPaper(source, fields) {
  return {
    title: '',
    authors: [],
    year: null,
    venue: null,
    abstract: null,
    url: null,
    doi: null,
    arxivId: null,
    pmid: null,
    pmcid: null,
    openalexId: null,
    s2Id: null,
    dblpKey: null,
    citationCount: null,
    pdfUrl: null,
    isOpenAccess: null,
    publicationTypes: [],
    publishedAt: null,
    language: null,
    type: 'web',
    tldr: null,
    source,
    rank: null,
    ...fields,
  }
}

/** Convert one web result into the common Paper shape. */
export function leadToPaper(source, result, rank = 1) {
  const url = typeof result?.url === 'string' ? result.url : ''
  const ids = url ? extractIdsFromUrl(url) : {}
  const title = collapseWhitespace(result?.title ?? '') || hostOf(url) || url
  const snippet = collapseWhitespace(result?.snippet ?? result?.content ?? result?.summary ?? '')
  return webPaper(source, {
    title,
    authors: Array.isArray(result?.authors) ? result.authors.filter(a => typeof a === 'string') : [],
    year: toInt(result?.year) ?? yearFromText(result?.publishedAt ?? result?.publicationDate ?? ''),
    venue: hostOf(url),
    abstract: snippet || null,
    url: url || null,
    doi: normalizeDoi(result?.doi) ?? ids.doi ?? null,
    arxivId: normalizeArxivId(result?.arxivId) ?? ids.arxivId ?? null,
    pmid: normalizePmid(result?.pmid) ?? ids.pmid ?? null,
    openalexId: normalizeOpenAlexId(result?.openalexId) ?? ids.openalexId ?? null,
    citationCount: toInt(result?.citationCount),
    publishedAt: result?.publishedAt ?? result?.publicationDate ?? null,
    type: result?.type ?? 'web',
    rank,
  })
}

function yearFromText(value) {
  const match = String(value ?? '').match(/(?:^|\D)((?:18|19|20|21)\d{2})(?:\D|$)/u)
  return match ? Number(match[1]) : null
}

// ---------------------------------------------------------------------------
// DSH native web search — uses whatever search provider the Host selected.
// ---------------------------------------------------------------------------

export async function searchDshWeb(query, options = {}) {
  if (!options.webService?.search) throw new Error('DSH web 服务不可用')
  const request = { query, maxResults: Math.max(1, Math.min(20, options.limit ?? 5)) }
  if (options.llmProvider) request.llmProvider = options.llmProvider
  const result = await options.webService.search(request, options.signal)
  const sources = Array.isArray(result?.sources) ? result.sources : []
  return sources.map((source, index) => leadToPaper('dsh', source, index + 1)).filter(paper => paper.url)
}

// ---------------------------------------------------------------------------
// Tavily
// ---------------------------------------------------------------------------

export async function searchTavily(query, options = {}) {
  if (!options.apiKey) throw new Error('未配置 Tavily API Key（TAVILY_API_KEY）')
  if (typeof options.fetchImpl !== 'function' && typeof globalThis.fetch !== 'function') throw new Error('当前没有可用的 fetch')
  const payload = {
    query,
    max_results: Math.max(1, Math.min(20, options.limit ?? 5)),
    search_depth: options.searchDepth ?? 'basic',
    include_answer: false,
    include_raw_content: false,
  }
  try {
    const result = await fetchJson('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
        'User-Agent': options.userAgent ?? userAgent(),
      },
      body: JSON.stringify(payload),
      timeoutMs: options.timeoutMs ?? 20000,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      retries: 0,
    })
    return (Array.isArray(result.data?.results) ? result.data.results : [])
      .map((item, index) => leadToPaper('tavily', item, index + 1))
      .filter(paper => paper.url)
  } catch (error) {
    if (error instanceof HttpError && [401, 403].includes(error.status)) {
      throw new Error('Tavily 鉴权失败（HTTP 401/403）。检查 TAVILY_API_KEY 是否有效。')
    }
    if (error instanceof HttpError && error.status === 432) {
      throw new Error('Tavily 额度可能已用完（HTTP 432）。检查套餐额度或暂时关闭该源。')
    }
    if (error instanceof HttpError && error.status === 429) {
      throw new Error('Tavily 限流（HTTP 429）。稍后再试。')
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// SearXNG
// ---------------------------------------------------------------------------

function searxngEndpoint(baseUrl) {
  const url = new URL(String(baseUrl).trim())
  if (!/\/search\/?$/iu.test(url.pathname)) url.pathname = `${url.pathname.replace(/\/+$/u, '')}/search`
  return url
}

export async function searchSearxng(query, options = {}) {
  if (!options.baseUrl) throw new Error('未配置 SearXNG 实例地址（SEARXNG_URL）')
  const endpoint = searxngEndpoint(options.baseUrl)
  endpoint.searchParams.set('q', query)
  endpoint.searchParams.set('format', 'json')
  endpoint.searchParams.set('pageno', '1')
  if (options.engines) endpoint.searchParams.set('engines', options.engines)
  try {
    const result = await fetchJson(endpoint.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': options.userAgent ?? userAgent(),
      },
      timeoutMs: options.timeoutMs ?? 20000,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      retries: 0,
    })
    const data = result.data
    let list = Array.isArray(data?.results) ? data.results : []
    if (options.requireEngine) {
      const required = Array.isArray(options.requireEngine) ? options.requireEngine : [options.requireEngine]
      const wanted = required.map(value => String(value).toLowerCase())
      list = list.filter((item) => {
        const engines = Array.isArray(item.engines) ? item.engines : [item.engine].filter(Boolean)
        return engines.some(engine => wanted.some(needle => String(engine).toLowerCase().includes(needle)))
      })
    }
    const limit = Math.max(1, Math.min(20, options.limit ?? 5))
    return list
      .map((item) => {
        let itemUrl = String(item.url ?? '')
        try { itemUrl = new URL(itemUrl, endpoint).toString() } catch { /* keep the raw URL */ }
        return { item, itemUrl }
      })
      .filter(({ itemUrl }) => /^https?:\/\//iu.test(itemUrl))
      .slice(0, limit)
      .map(({ item, itemUrl }, index) => leadToPaper(options.source ?? 'searxng', {
        title: item.title,
        url: itemUrl,
        snippet: item.content ?? item.snippet,
        publishedAt: item.publishedDate ?? item.published_date,
      }, index + 1))
      .filter(paper => paper.url)
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) {
      throw new Error('SearXNG 拒绝 JSON 搜索（HTTP 403）：该实例可能关闭了 JSON API 或限制自动访问。换实例或开启 formats: [html, json]。')
    }
    if (error instanceof HttpError && error.status === 429) throw new Error('SearXNG 限流（HTTP 429）。稍后再试。')
    throw error
  }
}

// ---------------------------------------------------------------------------
// Google Scholar — via SerpAPI, or optionally an explicitly enabled SearXNG
// Scholar engine. Direct scraping is intentionally not implemented.
// ---------------------------------------------------------------------------

function serpScholarToResult(item, index) {
  const info = item?.publication_info ?? {}
  const summary = collapseWhitespace(info.summary ?? '')
  const yearMatch = summary.match(/(?:,\s*|^)((?:18|19|20|21)\d{2})\s*(?:-|$|,)/u)
    ?? summary.match(/\b((?:18|19|20|21)\d{2})\b/u)
  const authors = Array.isArray(info.authors)
    ? info.authors.map(a => typeof a === 'string' ? a : a?.name).filter(Boolean)
    : []
  return leadToPaper('google_scholar', {
    title: item?.title,
    url: item?.link,
    snippet: item?.snippet ?? summary,
    authors,
    year: yearMatch ? Number(yearMatch[1]) : null,
    citationCount: item?.inline_links?.cited_by?.total ?? item?.cited_by?.total,
    publicationDate: null,
  }, index + 1)
}

export async function searchGoogleScholar(query, options = {}) {
  if (options.serpApiKey) {
    const params = new URLSearchParams({
      engine: 'google_scholar',
      q: query,
      num: String(Math.max(1, Math.min(20, options.limit ?? 5))),
      api_key: options.serpApiKey,
    })
    if (options.yearFrom) params.set('as_ylo', String(options.yearFrom))
    if (options.yearTo) params.set('as_yhi', String(options.yearTo))
    try {
      const result = await fetchJson(`https://serpapi.com/search.json?${params}`, {
        headers: { Accept: 'application/json', 'User-Agent': options.userAgent ?? userAgent() },
        timeoutMs: options.timeoutMs ?? 20000,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        retries: 0,
      })
      const items = Array.isArray(result.data?.organic_results) ? result.data.organic_results : []
      return items.map(serpScholarToResult).filter(paper => paper.url)
    } catch (error) {
      if (error instanceof HttpError && [401, 403].includes(error.status)) {
        throw new Error('SerpAPI 鉴权失败（HTTP 401/403）。检查 SERPAPI_API_KEY。')
      }
      if (error instanceof HttpError && [429, 432].includes(error.status)) {
        throw new Error('Google Scholar API 限流或额度不足。稍后再试或关闭该源。')
      }
      throw error
    }
  }
  if (options.searxngUrl && options.searxngGoogleScholar) {
    const papers = await searchSearxng(query, {
      ...options,
      baseUrl: options.searxngUrl,
      engines: options.searxngScholarEngines ?? 'google scholar',
      requireEngine: options.searxngScholarEngines ?? 'google scholar',
      source: 'google_scholar',
    })
    if (papers.length === 0) {
      throw new Error('SearXNG 没有返回 Google Scholar 引擎结果：实例可能未启用 google scholar 引擎，或该查询没有结果。')
    }
    return papers.map((paper, index) => ({ ...paper, source: 'google_scholar', rank: index + 1 }))
  }
  throw new Error('未配置 Google Scholar 入口：请设置 SERPAPI_API_KEY，或开启 searxngGoogleScholar 选项。')
}

// ---------------------------------------------------------------------------
// Page fetch → Markdown (the second-screening input).
// ---------------------------------------------------------------------------

function looksLikeHtml(text) {
  return /<(?:!doctype\s+html|html|body|article|main|p|h1|meta)\b/iu.test(String(text ?? '').slice(0, 4000))
}

function challengePage(statusCode, title, markdown) {
  if (statusCode === 202) return true
  const probe = `${title ?? ''}\n${String(markdown ?? '').slice(0, 1500)}`
  return /making sure you['’]?re not a bot|just a moment|checking your browser|enable javascript and cookies|attention required|captcha/i.test(probe)
}

/**
 * Fetch one page and reduce it to Markdown. Prefers the Host's web.fetch
 * service (the same seam the native web_fetch tool uses), then falls back to
 * a direct anonymous HTTP fetch for cross-origin redirect cases or when no
 * web service is mounted.
 */
export async function fetchPageMarkdown(url, options = {}) {
  const target = String(url ?? '').trim()
  if (!/^https?:\/\//iu.test(target)) return { ok: false, url: target, error: '仅支持 http(s) 页面链接', via: null }
  if (/\.pdf(?:[?#]|$)/iu.test(target)) return { ok: false, url: target, error: '链接是 PDF；当前版本不解析 PDF 全文', via: null }

  let firstError = null
  let attempt = null
  if (options.webService?.fetch) {
    try {
      const result = await options.webService.fetch({ url: target }, options.signal)
      attempt = {
        via: 'dsh-web',
        statusCode: result.statusCode,
        finalUrl: result.url || target,
        text: result.body?.content ?? '',
        kind: result.body?.kind ?? 'text',
        truncated: Boolean(result.truncated),
      }
    } catch (error) {
      firstError = error
    }
  }
  if (!attempt) {
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(new Error('request timeout')), options.timeoutMs ?? 20000)
      if (typeof timeout.unref === 'function') timeout.unref()
      try {
        const combined = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
        const response = await (options.fetchImpl ?? globalThis.fetch)(target, {
          redirect: 'follow',
          headers: {
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
            'User-Agent': options.userAgent ?? userAgent(),
          },
          signal: combined,
        })
        const contentType = String(response.headers?.get?.('content-type') ?? '')
        if (/pdf|octet-stream|zip|image\/|audio\/|video\//iu.test(contentType)) {
          return { ok: false, url: target, error: `页面是二进制内容（${contentType.split(';')[0] || 'unknown'}）；不解析 PDF/二进制`, via: 'http' }
        }
        const bodyText = await response.text()
        attempt = {
          via: 'http',
          statusCode: response.status,
          finalUrl: response.url || target,
          text: bodyText,
          kind: /html|xml/iu.test(contentType) || looksLikeHtml(bodyText) ? 'html' : 'text',
          truncated: false,
        }
      } finally {
        clearTimeout(timeout)
      }
    } catch (error) {
      if (options.signal?.aborted) throw error
      return {
        ok: false,
        url: target,
        error: `页面抓取失败：${firstError?.message ?? error?.message ?? String(error)}`,
        via: null,
      }
    }
  }

  if (attempt.statusCode < 200 || attempt.statusCode >= 300) {
    return { ok: false, url: target, finalUrl: attempt.finalUrl, statusCode: attempt.statusCode, error: `HTTP ${attempt.statusCode}`, via: attempt.via }
  }
  const raw = String(attempt.text ?? '')
  if (!raw.trim()) return { ok: false, url: target, finalUrl: attempt.finalUrl, statusCode: attempt.statusCode, error: '页面为空', via: attempt.via }
  const isHtml = attempt.kind === 'html' || looksLikeHtml(raw)
  const maxChars = options.maxPageChars ?? 50000
  let page
  if (isHtml) page = extractPageInfo(raw, attempt.finalUrl, { maxChars })
  else page = { title: '', markdown: raw.slice(0, maxChars), abstract: null, authors: [], venue: null, doi: null, year: null, publishedAt: null, pdfUrl: null, siteName: hostOf(attempt.finalUrl), description: null, metadata: {} }
  const challenge = challengePage(attempt.statusCode, page.title, page.markdown)
  return {
    ok: !challenge,
    url: target,
    finalUrl: attempt.finalUrl,
    statusCode: attempt.statusCode,
    via: attempt.via,
    kind: isHtml ? 'html' : 'text',
    truncated: Boolean(attempt.truncated) || raw.length > maxChars,
    challenge,
    page,
    markdown: page.markdown,
    ...(firstError && attempt.via === 'http' ? { fallbackReason: firstError.message } : {}),
  }
}
