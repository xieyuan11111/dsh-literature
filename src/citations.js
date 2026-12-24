// Citation chasing through OpenAlex: resolve a seed work, then fetch forward
// citations ("who cites this") and backward references ("what it cites").
// No API key is required; an optional OPENALEX_API_KEY / OPENALEX_EMAIL is
// passed through from the existing runtime configuration.

import {
  collapseWhitespace,
  extractIdsFromUrl,
  fetchJson,
  normalizeArxivId,
  normalizeDoi,
  normalizeOpenAlexId,
  normalizePmid,
  nowIso,
  uniqueStrings,
  userAgent,
} from './util.js'
import { parseOpenAlex } from './providers.js'
import { fetchCitationContexts } from './semantic.js'

const OPENALEX_WORKS = 'https://api.openalex.org/works'
const WORK_SELECT = [
  'id', 'doi', 'display_name', 'title', 'publication_year', 'publication_date',
  'authorships', 'primary_location', 'locations', 'abstract_inverted_index',
  'cited_by_count', 'referenced_works', 'referenced_works_count', 'type',
  'open_access', 'best_oa_location', 'ids', 'language', 'related_works',
].join(',')
const REFERENCE_SCAN_CAP = 200
const REFERENCE_CHUNK_SIZE = 50
const DIRECTIONS = new Set(['both', 'citations', 'references'])
const SORTS = new Set(['cited', 'newest'])

function badInput(message) {
  const error = new Error(message)
  error.code = 'CITATION_INVALID_INPUT'
  return error
}

function toInt(value, fallback = null) {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isInteger(number) ? number : fallback
}

/**
 * Turn a user/candidate identifier into a lookup strategy. Titles are the
 * fallback only when the text is not an identifiable DOI/PMID/OpenAlex/arXiv
 * value or URL.
 */
export function parseCitationIdentifier(raw) {
  const original = collapseWhitespace(raw)
  if (!original) throw badInput('id 不能为空：请传 DOI、PMID、OpenAlex ID、arXiv ID、lit_search 候选 id 或论文标题。')
  let text = original.replace(/^paper\s*:\s*/iu, '').trim()

  if (/^https?:\/\//iu.test(text)) {
    const ids = extractIdsFromUrl(text)
    if (ids.openalexId) return { kind: 'openalex', value: ids.openalexId }
    if (ids.doi) return { kind: 'doi', value: ids.doi }
    if (ids.pmid) return { kind: 'pmid', value: ids.pmid }
    if (ids.arxivId) return { kind: 'arxiv', value: ids.arxivId }
    throw badInput('无法从该 URL 识别论文标识。请改传 DOI、PMID、OpenAlex ID、arXiv ID 或标题。')
  }

  const doi = normalizeDoi(text)
  if (doi) return { kind: 'doi', value: doi }
  const pmid = normalizePmid(text)
  if (pmid) return { kind: 'pmid', value: pmid }
  const openalexId = normalizeOpenAlexId(text.replace(/^openalex\s*:\s*/iu, ''))
  if (openalexId) return { kind: 'openalex', value: openalexId }

  const looksLikeArxiv = /^arxiv\s*:/iu.test(text)
    || /^\d{4}\.\d{4,5}(?:v\d+)?$/iu.test(text)
    || /^[a-z][a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?$/iu.test(text)
  if (looksLikeArxiv) {
    const arxivId = normalizeArxivId(text)
    if (arxivId) return { kind: 'arxiv', value: arxivId }
  }
  return { kind: 'title', value: original }
}

function createRequest(options = {}) {
  if (typeof options.request === 'function') return options.request
  return (url) => fetchJson(url, {
    headers: { Accept: 'application/json', 'User-Agent': options.userAgent ?? userAgent() },
    timeoutMs: options.timeoutMs ?? 20000,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    retries: options.retries ?? 1,
  })
}

function openAlexUrl(base, params, options = {}) {
  const url = new URL(base)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  if (options.email) url.searchParams.set('mailto', options.email)
  if (options.apiKey) url.searchParams.set('api_key', options.apiKey)
  return url.toString()
}

async function openAlexGet(url, request) {
  try {
    return await request(url)
  } catch (error) {
    if (error?.status === 404) throw badInput('OpenAlex 未找到匹配的论文。请检查 DOI/PMID/OpenAlex ID/arXiv ID，或改传更完整的标题。')
    const hint = error?.status === 429 ? '（可能触发免费额度/限流；可配置 OPENALEX_API_KEY 或稍后再试）' : ''
    throw new Error(`OpenAlex 引文查询失败：${error?.message ?? String(error)}${hint}`)
  }
}

function directWorkUrl(parsed, options) {
  let path
  if (parsed.kind === 'doi') path = encodeURI(`https://doi.org/${parsed.value}`)
  else if (parsed.kind === 'pmid') path = `pmid:${parsed.value}`
  else if (parsed.kind === 'openalex') path = parsed.value
  else if (parsed.kind === 'arxiv') path = encodeURI(`https://doi.org/10.48550/arxiv.${parsed.value}`)
  else return null
  return openAlexUrl(`${OPENALEX_WORKS}/${path}`, { select: WORK_SELECT }, options)
}

function seedSummary(raw, paper) {
  const openalexId = paper.openalexId ?? normalizeOpenAlexId(raw?.id)
  const referenceIds = uniqueStrings((raw?.referenced_works ?? []).map(normalizeOpenAlexId).filter(Boolean))
  return {
    id: paper.doi ? `doi:${paper.doi}` : paper.pmid ? `pmid:${paper.pmid}` : paper.arxivId ? `arxiv:${paper.arxivId}` : `openalex:${openalexId}`,
    title: paper.title || raw?.display_name || raw?.title || '',
    authors: (paper.authors ?? []).slice(0, 10),
    year: paper.year ?? null,
    publishedAt: paper.publishedAt ?? null,
    venue: paper.venue ?? null,
    doi: paper.doi ?? null,
    pmid: paper.pmid ?? null,
    pmcid: paper.pmcid ?? null,
    arxivId: paper.arxivId ?? null,
    openalexId: openalexId ?? null,
    url: paper.url || (openalexId ? `https://openalex.org/${openalexId}` : null),
    openAlexUrl: openalexId ? `https://openalex.org/${openalexId}` : null,
    citedByCount: toInt(raw?.cited_by_count) ?? paper.citationCount ?? null,
    referencedWorksCount: toInt(raw?.referenced_works_count) ?? referenceIds.length,
  }
}

/**
 * Resolve a work by identifier or title. Returns the raw OpenAlex work (used
 * by the full-text OA resolver) alongside the normalized paper.
 */
export async function resolveOpenAlexWork(identifier, options = {}) {
  const parsed = typeof identifier === 'string' ? parseCitationIdentifier(identifier) : identifier
  const request = createRequest(options)
  let raw
  let resolvedBy = parsed.kind
  if (parsed.kind === 'title') {
    const url = openAlexUrl(OPENALEX_WORKS, {
      search: parsed.value, 'per-page': '1', select: WORK_SELECT,
    }, options)
    const response = await openAlexGet(url, request)
    raw = Array.isArray(response?.data?.results) ? response.data.results[0] : null
    resolvedBy = 'title-search'
    if (!raw) throw badInput('OpenAlex 没有找到该标题。请改用 DOI、PMID、OpenAlex ID 或更完整的标题。')
  } else {
    const url = directWorkUrl(parsed, options)
    const response = await openAlexGet(url, request)
    raw = response?.data
    if (!raw?.id) throw badInput('OpenAlex 没有返回可用的论文记录。')
  }
  const paper = parseOpenAlex({ results: [raw] })[0]
  if (!paper) throw badInput('OpenAlex 返回的论文记录无法解析。')
  return { raw, paper, parsed, resolvedBy }
}

function sortWorks(papers, sort) {
  const list = [...papers]
  if (sort === 'newest') {
    list.sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')))
  } else {
    list.sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1))
  }
  return list
}

async function fetchCitingWorks(seedId, limit, sort, options) {
  const request = createRequest(options)
  const url = openAlexUrl(OPENALEX_WORKS, {
    filter: `cites:${seedId}`,
    sort: sort === 'newest' ? 'publication_date:desc' : 'cited_by_count:desc',
    'per-page': String(limit),
    select: WORK_SELECT,
  }, options)
  const response = await openAlexGet(url, request)
  const papers = parseOpenAlex(response?.data)
  return {
    total: toInt(response?.data?.meta?.count) ?? papers.length,
    items: papers.slice(0, limit).map(paper => ({
      ...seedSummary({}, paper),
      abstractSnippet: paper.abstract ? clipText(paper.abstract, 450) : null,
      isOpenAccess: paper.isOpenAccess ?? null,
      pdfUrl: paper.pdfUrl ?? null,
    })),
  }
}

function clipText(text, max) {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max).trimEnd()}…` : value
}

async function fetchReferencedWorks(seedRaw, limit, sort, options) {
  const request = createRequest(options)
  const ids = uniqueStrings((seedRaw?.referenced_works ?? []).map(normalizeOpenAlexId).filter(Boolean))
  const total = toInt(seedRaw?.referenced_works_count) ?? ids.length
  if (ids.length === 0) return { total, scanned: 0, scanTruncated: false, items: [] }
  const scanIds = ids.slice(0, REFERENCE_SCAN_CAP)
  const papers = []
  const seen = new Set()
  for (let offset = 0; offset < scanIds.length; offset += REFERENCE_CHUNK_SIZE) {
    const chunk = scanIds.slice(offset, offset + REFERENCE_CHUNK_SIZE)
    const url = openAlexUrl(OPENALEX_WORKS, {
      filter: `openalex_id:${chunk.join('|')}`,
      'per-page': String(chunk.length),
      select: WORK_SELECT,
    }, options)
    const response = await openAlexGet(url, request)
    for (const paper of parseOpenAlex(response?.data)) {
      const key = paper.openalexId || paper.doi || paper.title
      if (!key || seen.has(key)) continue
      seen.add(key)
      papers.push(paper)
    }
  }
  return {
    total,
    scanned: scanIds.length,
    scanTruncated: ids.length > scanIds.length,
    items: sortWorks(papers, sort).slice(0, limit).map(paper => ({
      ...seedSummary({}, paper),
      abstractSnippet: paper.abstract ? clipText(paper.abstract, 450) : null,
      isOpenAccess: paper.isOpenAccess ?? null,
      pdfUrl: paper.pdfUrl ?? null,
    })),
  }
}

function normalizeLimit(value) {
  if (value === undefined || value === null || value === '') return 8
  const parsed = Number.parseInt(String(value), 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 25) throw badInput('limit 必须是 1–25 的整数。')
  return parsed
}

function normalizeContextLimit(value) {
  if (value === undefined || value === null || value === '') return 10
  const parsed = Number.parseInt(String(value), 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) throw badInput('contextLimit 必须是 1–50 的整数。')
  return parsed
}

export function citationSeedSummary(raw, paper) {
  return seedSummary(raw, paper)
}

export async function fetchOpenAlexWorksByIds(ids, options = {}) {
  const wanted = uniqueStrings((Array.isArray(ids) ? ids : []).map(value => normalizeOpenAlexId(value)).filter(Boolean))
  if (wanted.length === 0) return []
  const request = createRequest(options)
  const found = new Map()
  for (let offset = 0; offset < wanted.length; offset += REFERENCE_CHUNK_SIZE) {
    const chunk = wanted.slice(offset, offset + REFERENCE_CHUNK_SIZE)
    const url = openAlexUrl(OPENALEX_WORKS, {
      filter: `openalex_id:${chunk.join('|')}`,
      'per-page': String(chunk.length),
      select: WORK_SELECT,
    }, options)
    const response = await openAlexGet(url, request)
    for (const paper of parseOpenAlex(response?.data)) {
      if (paper.openalexId) found.set(paper.openalexId, paper)
    }
  }
  return wanted.map(id => found.get(id)).filter(Boolean)
}

export async function searchCitations(input = {}, options = {}) {
  const args = input && typeof input === 'object' ? input : {}
  const id = typeof args.id === 'string' ? args.id.trim() : ''
  if (!id) throw badInput('lit_citations 需要 id：DOI、PMID、OpenAlex ID、arXiv ID、候选 id 或标题。')
  const direction = args.direction === undefined || args.direction === null || args.direction === '' ? 'both' : String(args.direction).toLowerCase()
  if (!DIRECTIONS.has(direction)) throw badInput('direction 只能是 both、citations 或 references。')
  const sort = args.sort === undefined || args.sort === null || args.sort === '' ? 'cited' : String(args.sort).toLowerCase()
  if (!SORTS.has(sort)) throw badInput('sort 只能是 cited 或 newest。')
  const limit = normalizeLimit(args.limit)
  const includeContexts = args.contexts === true || args.includeContexts === true
  const contextLimit = normalizeContextLimit(args.contextLimit)

  const resolved = await resolveOpenAlexWork(id, options)
  const seed = seedSummary(resolved.raw, resolved.paper)
  if (!seed.openalexId) throw badInput('OpenAlex 记录缺少可用 ID，无法追踪引文。')
  const result = {
    ok: true,
    action: 'citations',
    source: 'OpenAlex',
    sourceUrl: 'https://openalex.org/',
    retrievedAt: nowIso(),
    id,
    direction,
    sort,
    limit,
    resolvedBy: resolved.resolvedBy,
    seed,
    notices: [
      '引文关系来自 OpenAlex 公开数据；不同来源的引文覆盖、归并和计数可能有差异，这里只作文献发现线索。',
      'references 是种子论文引用的文献（回溯），citations 是引用种子论文的文献（向前）。请用标题/摘要及原文核对相关性。',
    ],
  }
  if (direction === 'both' || direction === 'references') {
    const refs = await fetchReferencedWorks(resolved.raw, limit, sort, options)
    result.references = {
      total: refs.total,
      returned: refs.items.length,
      scanned: refs.scanned,
      scanTruncated: refs.scanTruncated,
      items: refs.items,
    }
    if (refs.scanTruncated) {
      result.notices.push(`该论文在 OpenAlex 有 ${refs.total} 条参考文献；本次检查前 ${refs.scanned} 条后，按 ${sort === 'newest' ? '最新' : '被引最多'} 返回前 ${limit} 条。`)
    }
  }
  if (direction === 'both' || direction === 'citations') {
    const citing = await fetchCitingWorks(seed.openalexId, limit, sort, options)
    result.citations = { total: citing.total, returned: citing.items.length, items: citing.items }
  }
  if (includeContexts) {
    try {
      result.citationContexts = await fetchCitationContexts(seed, contextLimit, options)
      result.notices.push('引文语境来自 Semantic Scholar 的公开上下文抽取；语境可能只是摘录或其中一句，不能代替原文核对。')
    } catch (error) {
      if (options.signal?.aborted) throw error
      result.citationContexts = {
        available: false,
        source: 'Semantic Scholar',
        reason: error?.message ?? String(error),
      }
      result.notices.push(`引文语境未取得：${error?.message ?? String(error)}`)
    }
  }
  return result
}

export const citationInternals = {
  WORK_SELECT,
  sortWorks,
  seedSummary,
  normalizeLimit,
  normalizeContextLimit,
}
