// Semantic Scholar Graph API enrichment: citation contexts for forward
// citations and paper recommendations for related literature. OpenAlex stays
// the primary citation source; failures here are reported as optional
// enrichment failures, not fatal errors, by the callers.

import {
  clip,
  collapseWhitespace,
  decodeEntities,
  fetchJson,
  normalizeArxivId,
  normalizeDoi,
  normalizePmid,
  normalizeTitle,
  sleep,
  stripHtmlToText,
  uniqueStrings,
  userAgent,
} from './util.js'

const S2_GRAPH = 'https://api.semanticscholar.org/graph/v1'
const S2_RECOMMENDATIONS = 'https://api.semanticscholar.org/recommendations/v1'
const PAPER_FIELDS = 'paperId,title,year,venue,abstract,url,authors,externalIds,citationCount,openAccessPdf'
const CONTEXT_EDGE_FIELDS = `contexts,intents,isInfluential,title,year,venue,authors,externalIds,url,abstract,openAccessPdf`

function clean(value) {
  return collapseWhitespace(stripHtmlToText(decodeEntities(String(value ?? ''))))
}

function normalizePmcid(value) {
  const match = String(value ?? '').toUpperCase().match(/PMC\d+/u)
  return match ? match[0] : null
}

function s2Error(error) {
  if (error?.status === 429) {
    return new Error('Semantic Scholar 限流（HTTP 429）：可配置 SEMANTIC_SCHOLAR_API_KEY，或稍后再试。')
  }
  if (error?.status === 401 || error?.status === 403) {
    return new Error(`Semantic Scholar 鉴权失败（HTTP ${error.status}）：请检查 SEMANTIC_SCHOLAR_API_KEY。`)
  }
  return new Error(`Semantic Scholar 请求失败：${error?.message ?? String(error)}`)
}

function makeRequest(options = {}) {
  if (typeof options.semanticRequest === 'function') return options.semanticRequest
  return (url) => fetchJson(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': options.userAgent ?? userAgent(),
      ...(options.semanticScholarKey ? { 'x-api-key': options.semanticScholarKey } : {}),
    },
    timeoutMs: options.timeoutMs ?? 20000,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    retries: options.s2Retries ?? 3,
  })
}

// Semantic Scholar's unauthenticated shared pool tolerates roughly one
// request per second. Pace real requests (not injected test transports) and
// let fetchText retry transient 429s before reporting the optional enrichment
// as unavailable.
const s2PaceState = { next: 0 }

async function waitForS2(options) {
  if (typeof options.semanticRequest === 'function') return
  const now = Date.now()
  const slot = Math.max(now, s2PaceState.next)
  s2PaceState.next = slot + (options.semanticScholarKey ? 100 : 1500)
  if (slot > now) await sleep(slot - now, options.signal)
}

async function s2Get(url, options) {
  await waitForS2(options)
  try {
    return await makeRequest(options)(url)
  } catch (error) {
    throw s2Error(error)
  }
}

export function normalizeS2Paper(raw = {}) {
  const ext = raw.externalIds ?? {}
  const doi = normalizeDoi(ext.DOI ?? raw.doi ?? '') ?? null
  const pmid = normalizePmid(ext.PubMed ?? raw.pmid ?? '') ?? null
  const arxivId = normalizeArxivId(ext.ArXiv ?? raw.arxivId ?? '') ?? null
  const pmcid = normalizePmcid(ext.PubMedCentral ?? raw.pmcid) ?? null
  const s2Id = raw.paperId ?? raw.s2Id ?? null
  const authors = (Array.isArray(raw.authors) ? raw.authors : [])
    .map(author => typeof author === 'string' ? author : author?.name)
    .filter(Boolean).map(clean).filter(Boolean)
  const abstract = clean(raw.abstract) || null
  const item = {
    id: doi ? `doi:${doi}` : pmid ? `pmid:${pmid}` : arxivId ? `arxiv:${arxivId.toLowerCase()}` : s2Id ? `s2:${s2Id}` : null,
    s2Id,
    title: clean(raw.title),
    authors,
    year: raw.year !== null && raw.year !== undefined && Number.isFinite(Number(raw.year)) ? Number(raw.year) : null,
    venue: clean(raw.venue) || null,
    doi,
    pmid,
    pmcid,
    arxivId,
    citationCount: raw.citationCount !== null && raw.citationCount !== undefined && Number.isFinite(Number(raw.citationCount)) ? Number(raw.citationCount) : null,
    url: typeof raw.url === 'string' && /^https?:\/\//iu.test(raw.url) ? raw.url : s2Id ? `https://www.semanticscholar.org/paper/${s2Id}` : null,
    abstractSnippet: abstract ? clip(abstract, 450) : null,
    pdfUrl: typeof raw.openAccessPdf?.url === 'string' ? raw.openAccessPdf.url : null,
  }
  return item
}

function identifierCandidates(seed) {
  const candidates = []
  if (seed?.s2Id) candidates.push(seed.s2Id)
  if (seed?.doi) candidates.push(`DOI:${seed.doi}`)
  if (seed?.pmid) candidates.push(`PMID:${seed.pmid}`)
  if (seed?.arxivId) candidates.push(`ARXIV:${seed.arxivId}`)
  return uniqueStrings(candidates)
}

/**
 * Locate an OpenAlex/citation seed in Semantic Scholar by DOI, PMID or arXiv
 * ID, with a title search fallback. Returns the normalized S2 paper including
 * paperId and citationCount.
 */
export async function resolveSemanticPaper(seed, options = {}) {
  const identifiers = identifierCandidates(seed)
  let lastError = null
  for (const identifier of identifiers) {
    try {
      const response = await s2Get(`${S2_GRAPH}/paper/${encodeURIComponent(identifier)}?fields=${PAPER_FIELDS}`, options)
      if (response?.data?.paperId) return normalizeS2Paper(response.data)
    } catch (error) {
      lastError = error
      if (/HTTP 429|鉴权失败/u.test(error?.message ?? '')) throw error
      // A 404 for one identifier may still succeed with the next one or by title.
    }
  }
  const title = typeof seed?.title === 'string' ? seed.title.trim() : ''
  if (title) {
    try {
      const response = await s2Get(`${S2_GRAPH}/paper/search?query=${encodeURIComponent(title)}&limit=3&fields=${PAPER_FIELDS}`, options)
      const results = Array.isArray(response?.data?.data) ? response.data.data : []
      const wanted = normalizeTitle(title)
      const match = results.find(result => {
        const got = normalizeTitle(result?.title ?? '')
        return got === wanted || (got.length > 20 && wanted.length > 20 && (got.includes(wanted) || wanted.includes(got)))
      })
      if (match?.paperId) return normalizeS2Paper(match)
    } catch (error) {
      lastError = error
      if (/HTTP 429|鉴权失败/u.test(error?.message ?? '')) throw error
    }
  }
  if (lastError && /HTTP 429|鉴权失败/u.test(lastError?.message ?? '')) throw lastError
  const notFound = new Error('Semantic Scholar 未找到该论文，无法取得其引文语境或推荐。')
  notFound.code = 'S2_NOT_FOUND'
  throw notFound
}

function contextEntry(entry) {
  const paper = normalizeS2Paper(entry?.citingPaper ?? {})
  const contexts = uniqueStrings((Array.isArray(entry?.contexts) ? entry.contexts : [])
    .map(context => clean(context))
    .filter(Boolean)
    .map(context => clip(context, 1200)))
  const intents = uniqueStrings((Array.isArray(entry?.intents) ? entry.intents : []).map(String))
  return {
    ...paper,
    contexts,
    intents,
    isInfluential: entry?.isInfluential === true ? true : entry?.isInfluential === false ? false : null,
  }
}

/**
 * Fetch citing papers with their citation contexts. Only entries that contain
 * at least one context snippet are returned in `items`; `sampled` records how
 * many citation edges were requested from Semantic Scholar.
 */
export async function fetchCitationContexts(seed, limit = 10, options = {}) {
  const resolved = seed?.s2Id ? seed : await resolveSemanticPaper(seed, options)
  const response = await s2Get(
    `${S2_GRAPH}/paper/${encodeURIComponent(resolved.s2Id)}/citations?fields=${CONTEXT_EDGE_FIELDS}&limit=${limit}`,
    options,
  )
  const edges = Array.isArray(response?.data?.data) ? response.data.data : []
  const entries = edges.map(contextEntry)
  const withContexts = entries.filter(entry => entry.contexts.length > 0)
  return {
    available: true,
    source: 'Semantic Scholar',
    sourceUrl: `https://www.semanticscholar.org/paper/${resolved.s2Id}`,
    total: resolved.citationCount,
    sampled: entries.length,
    returned: withContexts.length,
    items: withContexts,
  }
}

export async function fetchSemanticRecommendations(seed, limit = 8, options = {}) {
  const resolved = seed?.s2Id ? seed : await resolveSemanticPaper(seed, options)
  const response = await s2Get(
    `${S2_RECOMMENDATIONS}/papers/forpaper/${encodeURIComponent(resolved.s2Id)}?fields=${PAPER_FIELDS}&limit=${limit}`,
    options,
  )
  const list = Array.isArray(response?.data?.recommendedPapers) ? response.data.recommendedPapers : []
  return {
    available: true,
    source: 'Semantic Scholar',
    sourceUrl: `https://www.semanticscholar.org/paper/${resolved.s2Id}`,
    returned: Math.min(list.length, limit),
    items: list.slice(0, limit).map(normalizeS2Paper),
  }
}

export const semanticInternals = {
  s2Error,
  identifierCandidates,
  contextEntry,
  CONTEXT_EDGE_FIELDS,
  PAPER_FIELDS,
}
