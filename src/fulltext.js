// Open-access full-text retrieval for literature candidates.
//
// Europe PMC provides JATS XML for many open-access biomedical articles; we
// convert that XML to Markdown and cache it under .litkb/cache/pages. OpenAlex
// supplies OA locations for all disciplines; Unpaywall is queried as an extra
// source when a contact email is already configured by the user. PDFs are
// linked, not downloaded or parsed, so no PDF/XML dependency is introduced.

import {
  collapseWhitespace,
  fetchJson,
  fetchText,
  normalizeDoi,
  normalizePmid,
  nowIso,
  userAgent,
} from './util.js'
import { parseEuropePmc } from './providers.js'
import { parseCitationIdentifier, resolveOpenAlexWork } from './citations.js'
import { parseJatsArticle } from './jats.js'
import { pageMarkdownPath, readPageCache, writePageCache } from './storage.js'

const EPMC_SEARCH = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'
const EPMC_REST = 'https://www.ebi.ac.uk/europepmc/webservices/rest'
const UNPAYWALL = 'https://api.unpaywall.org/v2'
const FULLTEXT_MAX_CHARS = 300000
const EXCERPT_CHARS = 6000

function normalizePmcid(value) {
  const match = String(value ?? '').toUpperCase().match(/PMC\d+/u)
  return match ? match[0] : null
}

function normalizePaperIds(candidate = {}) {
  let doi = typeof candidate.doi === 'string' ? candidate.doi.trim() : ''
  let pmid = candidate.pmid ?? ''
  let pmcid = normalizePmcid(candidate.pmcid)
  let arxivId = candidate.arxivId ?? ''
  let openalexId = candidate.openalexId ?? ''
  if (typeof candidate.id === 'string') {
    try {
      const parsed = parseCitationIdentifier(candidate.id)
      if (parsed.kind === 'doi' && !doi) doi = parsed.value
      else if (parsed.kind === 'pmid' && !pmid) pmid = parsed.value
      else if (parsed.kind === 'arxiv' && !arxivId) arxivId = parsed.value
      else if (parsed.kind === 'openalex' && !openalexId) openalexId = parsed.value
    } catch { /* leave unresolved */ }
  }
  return {
    doi: normalizeDoi(doi),
    pmid: normalizePmid(pmid),
    pmcid,
    arxivId: String(arxivId || '').trim().replace(/^arxiv\s*:\s*/iu, '').replace(/v\d+$/iu, '') || null,
    openalexId: String(openalexId || '').match(/(?:^|\/)(W\d+)$/u)?.[1] ?? null,
  }
}

function makeJsonRequest(options = {}) {
  if (typeof options.requestJson === 'function') return options.requestJson
  return (url) => fetchJson(url, {
    headers: { Accept: 'application/json', 'User-Agent': options.userAgent ?? userAgent() },
    timeoutMs: options.timeoutMs ?? 20000,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    retries: options.retries ?? 1,
  })
}

function makeXmlRequest(options = {}) {
  if (typeof options.requestXml === 'function') return options.requestXml
  return async (url) => (await fetchText(url, {
    headers: { Accept: 'application/xml, text/xml;q=0.9, */*;q=0.5', 'User-Agent': options.userAgent ?? userAgent() },
    timeoutMs: options.timeoutMs ?? 20000,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    retries: options.retries ?? 1,
  })).text
}

function scoreEpmcResult(result) {
  let score = 0
  if (result?.pmcid) score += 4
  if (String(result?.inEPMC ?? '').toUpperCase() === 'Y') score += 2
  if (String(result?.isOpenAccess ?? '').toUpperCase() === 'Y') score += 2
  if (result?.source === 'MED') score += 1
  return score
}

function chooseEpmcResult(results) {
  const list = Array.isArray(results) ? results : []
  let bestIndex = -1
  let bestScore = -1
  for (let index = 0; index < list.length; index += 1) {
    const score = scoreEpmcResult(list[index])
    if (score > bestScore) { bestScore = score; bestIndex = index }
  }
  return bestIndex >= 0 ? { index: bestIndex, raw: list[bestIndex] } : null
}

/**
 * Look up one Europe PMC record from identifiers already known for a paper.
 * Returns null when Europe PMC has no matching record.
 */
export async function lookupEuropePmc(ids, options = {}) {
  let query = ''
  if (ids.pmid) query = `EXT_ID:${ids.pmid}`
  else if (ids.doi) query = `DOI:"${String(ids.doi).replace(/["\\]/gu, '')}"`
  else if (ids.pmcid) query = `PMCID:${ids.pmcid}`
  else if (ids.arxivId) query = `DOI:"10.48550/arXiv.${String(ids.arxivId).replace(/["\\]/gu, '')}"`
  if (!query) return null
  const params = new URLSearchParams({ query, format: 'json', resultType: 'core', pageSize: '5' })
  let response
  try {
    response = await makeJsonRequest(options)(`${EPMC_SEARCH}?${params}`)
  } catch (error) {
    throw new Error(`Europe PMC 检索失败：${error?.message ?? String(error)}`)
  }
  const results = response?.data?.resultList?.result
  const list = Array.isArray(results) ? results : results ? [results] : []
  const chosen = chooseEpmcResult(list)
  if (!chosen) return null
  const paper = parseEuropePmc({ resultList: { result: list } })[chosen.index] ?? null
  return { raw: chosen.raw, paper, epmc: { inEPMC: chosen.raw.inEPMC ?? null, hasPDF: chosen.raw.hasPDF ?? null } }
}

function locationOf(location, source) {
  if (!location || typeof location !== 'object') return null
  const landingPageUrl = location.landing_page_url || location.url_for_landing_page || location.url || null
  const pdfUrl = location.pdf_url || location.url_for_pdf || null
  if (!landingPageUrl && !pdfUrl) return null
  return {
    landingPageUrl,
    pdfUrl,
    host: location.source?.display_name || location.host_type || null,
    version: location.version ?? null,
    license: location.license ?? null,
    source,
  }
}

function dedupeLocations(locations) {
  const out = []
  const seen = new Set()
  for (const item of locations.filter(Boolean)) {
    const key = `${item.pdfUrl ?? ''}|${item.landingPageUrl ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out.slice(0, 10)
}

function openAccessFromWork(raw, base = {}) {
  const workOa = raw?.open_access ?? {}
  const best = raw?.best_oa_location ?? null
  const all = [best, ...(Array.isArray(raw?.locations) ? raw.locations : [])]
    .filter((location, index) => index === 0 || location?.is_oa === true)
    .map(location => locationOf(location, 'OpenAlex'))
  const locations = dedupeLocations(all)
  const bestLocation = locationOf(best, 'OpenAlex')
  return {
    isOpenAccess: typeof workOa.is_oa === 'boolean' ? workOa.is_oa : base.isOpenAccess ?? null,
    oaStatus: workOa.oa_status ?? base.oaStatus ?? null,
    oaUrl: workOa.oa_url ?? base.oaUrl ?? bestLocation?.pdfUrl ?? bestLocation?.landingPageUrl ?? null,
    pdfUrl: bestLocation?.pdfUrl ?? locations.find(item => item.pdfUrl)?.pdfUrl ?? base.pdfUrl ?? null,
    landingPageUrl: bestLocation?.landingPageUrl ?? locations.find(item => item.landingPageUrl)?.landingPageUrl ?? base.landingPageUrl ?? null,
    locations,
  }
}

function openAccessFromCandidate(candidate = {}) {
  const landingPageUrl = candidate.url ?? null
  const pdfUrl = candidate.pdfUrl ?? null
  return {
    isOpenAccess: candidate.isOpenAccess ?? null,
    oaStatus: null,
    oaUrl: candidate.isOpenAccess ? (pdfUrl ?? landingPageUrl) : null,
    pdfUrl,
    landingPageUrl,
    locations: pdfUrl || landingPageUrl ? dedupeLocations([locationOf({ landing_page_url: landingPageUrl, pdf_url: pdfUrl, source: { display_name: candidate.venue ?? null } }, '候选记录')]) : [],
  }
}

function applyUnpaywall(oa, data) {
  if (!data || typeof data !== 'object') return oa
  const best = data.best_oa_location ?? null
  const rawLocations = [best, ...(Array.isArray(data.oa_locations) ? data.oa_locations : [])]
  const locations = dedupeLocations([
    ...oa.locations,
    ...rawLocations.map(location => locationOf(location, 'Unpaywall')),
  ])
  const bestLocation = locationOf(best, 'Unpaywall')
  return {
    isOpenAccess: data.is_oa === true ? true : oa.isOpenAccess,
    oaStatus: data.oa_status ?? oa.oaStatus ?? null,
    oaUrl: oa.oaUrl ?? bestLocation?.landingPageUrl ?? bestLocation?.pdfUrl ?? null,
    pdfUrl: oa.pdfUrl ?? bestLocation?.pdfUrl ?? locations.find(item => item.pdfUrl)?.pdfUrl ?? null,
    landingPageUrl: oa.landingPageUrl ?? bestLocation?.landingPageUrl ?? locations.find(item => item.landingPageUrl)?.landingPageUrl ?? null,
    locations,
  }
}

async function resolveOpenAccessInfo(ids, candidate, options, requestJson) {
  let oa = openAccessFromCandidate(candidate)
  const warnings = []
  const identifier = ids.openalexId
    ? `openalex:${ids.openalexId}`
    : ids.doi
      ? `doi:${ids.doi}`
      : ids.pmid
        ? `pmid:${ids.pmid}`
        : ids.arxivId
          ? `arxiv:${ids.arxivId}`
          : null
  if (identifier) {
    try {
      const resolved = await resolveOpenAlexWork(identifier, {
        ...options, request: requestJson, email: options.email, apiKey: options.apiKey,
      })
      oa = openAccessFromWork(resolved.raw, oa)
    } catch (error) {
      warnings.push(`OpenAlex 的开放获取位置查询未成功：${error?.message ?? String(error)}`)
    }
  }
  const email = options.unpaywallEmail || options.email || ''
  if (email && ids.doi) {
    try {
      const url = `${UNPAYWALL}/${encodeURIComponent(ids.doi)}?email=${encodeURIComponent(email)}`
      const response = await requestJson(url)
      oa = applyUnpaywall(oa, response?.data)
    } catch { /* OpenAlex/candidate locations remain usable. */ }
  }
  return { oa, warnings }
}

function fullTextKey(pmcid) {
  return `urn:dsh-literature:fulltext:${pmcid}`
}

function fullTextPayload(dataDir, key, record, cacheHit) {
  const markdown = String(record.markdown ?? '')
  const excerpt = markdown.length > EXCERPT_CHARS
    ? `${markdown.slice(0, EXCERPT_CHARS).trimEnd()}…`
    : markdown
  return {
    available: true,
    source: 'Europe PMC',
    sourceUrl: record.sourceUrl ?? null,
    markdownFile: pageMarkdownPath(dataDir, key),
    excerpt,
    excerptTruncated: markdown.length > EXCERPT_CHARS,
    charCount: markdown.length,
    originalCharCount: record.originalCharCount ?? markdown.length,
    truncated: record.truncated === true,
    sections: Array.isArray(record.sections) ? record.sections : [],
    cacheHit,
    fetchedAt: record.fetchedAt ? new Date(record.fetchedAt).toISOString() : null,
  }
}

/**
 * Fetch OA full text for a search candidate or saved paper. Full text is
 * returned as a short excerpt plus a path to the cached Markdown file; the
 * complete content stays on disk so the model can inspect selected sections.
 */
export async function getOpenAccessFullText(candidate = {}, options = {}) {
  const dataDir = options.dataDir
  if (!dataDir) throw new Error('getOpenAccessFullText 需要 dataDir。')
  const originalIds = normalizePaperIds(candidate)
  const epmcRecord = await lookupEuropePmc(originalIds, options)
  const epmc = epmcRecord?.paper ?? null
  const raw = epmcRecord?.raw ?? null
  const mergedIds = {
    ...originalIds,
    doi: epmc?.doi ?? originalIds.doi,
    pmid: epmc?.pmid ?? originalIds.pmid,
    pmcid: epmc?.pmcid ?? originalIds.pmcid,
    openalexId: originalIds.openalexId,
    arxivId: epmc?.arxivId ?? originalIds.arxivId,
  }
  const mergedCandidate = {
    ...candidate,
    title: epmc?.title || collapseWhitespace(candidate.title ?? candidate.label ?? ''),
    authors: epmc?.authors?.length ? epmc.authors : candidate.authors,
    year: epmc?.year ?? candidate.year ?? null,
    venue: epmc?.venue ?? candidate.venue ?? null,
    url: epmc?.url ?? candidate.url ?? null,
    pdfUrl: epmc?.pdfUrl ?? candidate.pdfUrl ?? null,
    isOpenAccess: epmc?.isOpenAccess ?? candidate.isOpenAccess ?? null,
  }
  const requestJson = makeJsonRequest(options)
  const { oa, warnings } = await resolveOpenAccessInfo(mergedIds, mergedCandidate, options, requestJson)
  const paper = {
    id: candidate.id ?? null,
    title: mergedCandidate.title || null,
    authors: Array.isArray(mergedCandidate.authors) ? mergedCandidate.authors.slice(0, 10) : [],
    year: mergedCandidate.year ?? null,
    venue: mergedCandidate.venue ?? null,
    doi: mergedIds.doi ?? null,
    pmid: mergedIds.pmid ?? null,
    pmcid: mergedIds.pmcid ?? null,
    arxivId: mergedIds.arxivId ?? null,
    openalexId: mergedIds.openalexId ?? null,
    epmcSource: raw?.source ?? null,
    inEPMC: epmcRecord?.epmc?.inEPMC ?? null,
    hasPDF: epmcRecord?.epmc?.hasPDF ?? null,
  }
  const notices = [
    '公开全文来自 Europe PMC 的开放获取 JATS XML，自动转成 Markdown 时可能丢失版面、图表或公式细节；引用前请核对原文。',
    '全文与开放获取链接只作研究线索，不构成医疗建议；版权和许可以原文章为准。',
  ]
  const response = {
    ok: true,
    action: 'fulltext',
    source: 'Europe PMC',
    retrievedAt: nowIso(),
    paper,
    openAccess: oa,
    fullText: null,
    fullTextAvailable: false,
    notices,
  }
  for (const warning of warnings) notices.push(warning)
  if (!mergedIds.pmcid) {
    response.reason = '未找到可用的 PMCID，因此没有 Europe PMC 开放获取全文。'
    notices.push('当前只提供开放获取页面/PDF 链接；不会下载或解析出版商 PDF，也不会绕过访问控制。')
    return response
  }
  const key = fullTextKey(mergedIds.pmcid)
  const ttlMs = options.pageCacheTtlMs ?? 7 * 24 * 60 * 60 * 1000
  if (options.refresh !== true) {
    const cached = await readPageCache(dataDir, key, ttlMs)
    if (cached?.markdown) {
      response.fullText = fullTextPayload(dataDir, key, cached, true)
      response.fullTextAvailable = true
      response.fullTextRetrievedAt = response.fullText.fetchedAt
      return response
    }
  }
  const fullTextUrl = `${EPMC_REST}/${mergedIds.pmcid}/fullTextXML`
  let xml
  try {
    xml = await makeXmlRequest(options)(fullTextUrl)
  } catch (error) {
    if ([400, 404, 406].includes(error?.status)) {
      response.reason = `Europe PMC 没有 ${mergedIds.pmcid} 的可解析开放获取全文 XML。`
      notices.push('当前只提供开放获取页面/PDF 链接；不会下载或解析出版商 PDF，也不会绕过访问控制。')
      return response
    }
    throw new Error(`Europe PMC 全文获取失败：${error?.message ?? String(error)}`)
  }
  let article
  try {
    article = parseJatsArticle(xml)
  } catch (error) {
    response.reason = `Europe PMC 全文解析失败：${error?.message ?? String(error)}`
    return response
  }
  if (!article.markdown) {
    response.reason = 'Europe PMC 返回的全文 XML 没有可用正文。'
    return response
  }
  const originalCharCount = article.markdown.length
  const truncated = originalCharCount > FULLTEXT_MAX_CHARS
  const markdown = truncated ? `${article.markdown.slice(0, FULLTEXT_MAX_CHARS).trimEnd()}…` : article.markdown
  const record = await writePageCache(dataDir, key, {
    ok: true,
    source: 'Europe PMC',
    sourceUrl: fullTextUrl,
    pmcid: mergedIds.pmcid,
    title: article.title,
    journal: article.journal,
    markdown,
    originalCharCount,
    truncated,
    sections: article.sections.slice(0, 40),
  })
  response.fullText = fullTextPayload(dataDir, key, record, false)
  response.fullTextAvailable = true
  response.fullTextRetrievedAt = response.fullText.fetchedAt
  if (truncated) notices.push(`全文超过 ${FULLTEXT_MAX_CHARS} 字符，已截断缓存；已返回内容可能不含文末章节。`)
  return response
}

export const fullTextInternals = {
  FULLTEXT_MAX_CHARS,
  normalizePaperIds,
  chooseEpmcResult,
  openAccessFromWork,
  applyUnpaywall,
  fullTextKey,
}
