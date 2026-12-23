// Core scholarly source adapters. Each adapter takes a compiled query and
// returns plain, already-normalized paper objects. No adapter throws for a
// zero-result response; transport/API failures throw and the caller records
// them as per-source status so one bad source never sinks a search.

import {
  HttpError,
  collapseWhitespace,
  decodeEntities,
  fetchJson,
  fetchText,
  normalizeArxivId,
  normalizeDoi,
  normalizeOpenAlexId,
  normalizePmid,
  sleep,
  stripHtmlToText,
  uniqueStrings,
  userAgent,
} from './util.js'

const DEFAULT_LIMIT = 8
const DEFAULT_TIMEOUT_MS = 20000

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function toInt(value, fallback = null) {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? '').trim(), 10)
  return Number.isInteger(number) ? number : fallback
}

function tagText(xml, tag) {
  const match = xml.match(new RegExp(`<${escapeRegex(tag)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegex(tag)}>`, 'iu'))
  return match ? match[1] : ''
}

function attrValue(attrs, name) {
  const match = String(attrs).match(new RegExp(`(?:^|\\s)${escapeRegex(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'iu'))
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '') : ''
}

function cleanMarkup(value) {
  return collapseWhitespace(stripHtmlToText(value))
}

/** Shared short-lived pacing gate for public APIs with request guidelines. */
const pacerState = new Map()

async function reservePace(key, gapMs, signal) {
  if (!(gapMs > 0)) return
  let state = pacerState.get(key)
  if (!state) { state = { next: 0 }; pacerState.set(key, state) }
  const now = Date.now()
  const slot = Math.max(now, state.next)
  state.next = slot + gapMs
  if (slot > now) await sleep(slot - now, signal)
}

function basePaper(source, fields = {}) {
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
    type: null,
    tldr: null,
    source,
    rank: null,
    ...fields,
  }
}

function headersFor(options, extra = {}) {
  return {
    Accept: 'application/json, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
    'User-Agent': options.userAgent ?? userAgent(),
    ...extra,
  }
}

function requestOptions(options, extra = {}) {
  return {
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    ...extra,
  }
}

function errorLabel(error) {
  if (error instanceof HttpError && error.status === 429) return 'HTTP 429（限流）'
  return error?.message ?? String(error)
}

// ---------------------------------------------------------------------------
// arXiv — Atom API
// ---------------------------------------------------------------------------

export function parseArxivFeed(xml, limit = DEFAULT_LIMIT) {
  const entries = [...String(xml ?? '').matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/giu)]
  const papers = []
  for (let index = 0; index < entries.length && papers.length < limit; index += 1) {
    const block = entries[index][1]
    const arxivId = normalizeArxivId(cleanMarkup(tagText(block, 'id')))
    if (!arxivId) continue
    const title = cleanMarkup(tagText(block, 'title'))
    if (!title) continue
    const summary = cleanMarkup(tagText(block, 'summary'))
    const publishedAt = cleanMarkup(tagText(block, 'published'))
    const year = /^(\d{4})/u.exec(publishedAt)?.[1] ?? null
    const authors = []
    for (const author of block.matchAll(/<author\b[^>]*>([\s\S]*?)<\/author>/giu)) {
      const name = cleanMarkup(tagText(author[1], 'name'))
      if (name) authors.push(name)
    }
    const doi = normalizeDoi(cleanMarkup(tagText(block, 'arxiv:doi')))
    let pdfUrl = null
    for (const link of block.matchAll(/<link\b([^>]*?)\/?>/giu)) {
      const attrs = link[1]
      if (/title\s*=\s*["']pdf["']/iu.test(attrs) || /type\s*=\s*["']application\/pdf["']/iu.test(attrs)) {
        pdfUrl = attrValue(attrs, 'href') || null
        break
      }
    }
    papers.push(basePaper('arxiv', {
      title,
      authors: uniqueStrings(authors),
      year: year ? Number(year) : null,
      venue: 'arXiv',
      abstract: summary || null,
      url: `https://arxiv.org/abs/${arxivId}`,
      arxivId,
      doi,
      pdfUrl: pdfUrl ?? `https://arxiv.org/pdf/${arxivId}`,
      isOpenAccess: true,
      publishedAt: publishedAt || null,
      type: 'preprint',
      rank: papers.length + 1,
    }))
  }
  return papers
}

export async function searchArxiv(query, options = {}) {
  const limit = Math.max(1, Math.min(30, options.limit ?? DEFAULT_LIMIT))
  if (options.pace !== false) await reservePace('arxiv', 3000, options.signal)
  const params = new URLSearchParams({
    search_query: query,
    start: '0',
    max_results: String(limit),
    sortBy: 'relevance',
    sortOrder: 'descending',
  })
  const result = await fetchText(`https://export.arxiv.org/api/query?${params}`, requestOptions(options, {
    headers: headersFor(options),
  }))
  const papers = parseArxivFeed(result.text, limit)
  return papers
}

// ---------------------------------------------------------------------------
// OpenAlex
// ---------------------------------------------------------------------------

function reconstructOpenAlexAbstract(invertedIndex) {
  if (!invertedIndex || typeof invertedIndex !== 'object') return null
  const pairs = []
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue
    for (const position of positions) {
      if (Number.isInteger(position)) pairs.push([position, word])
    }
  }
  if (pairs.length === 0) return null
  pairs.sort((a, b) => a[0] - b[0])
  return collapseWhitespace(pairs.map(pair => pair[1]).join(' ')) || null
}

function openAlexIdFromDoi(ids) {
  const pmidRaw = ids?.pmid
  const pmid = normalizePmid(pmidRaw) ?? (typeof pmidRaw === 'string' ? normalizePmid(pmidRaw.match(/(\d+)\/?$/u)?.[1]) : null)
  let pmcid = ids?.pmcid ?? null
  if (typeof pmcid === 'string') {
    const match = pmcid.match(/(PMC\d+)/iu)
    pmcid = match ? match[1].toUpperCase() : null
  }
  return { pmid, pmcid: pmcid || null }
}

export function parseOpenAlex(data) {
  const results = Array.isArray(data?.results) ? data.results : []
  return results.map((work, index) => {
    const openalexId = normalizeOpenAlexId(work.id)
    const doi = normalizeDoi(work.doi)
    const authors = uniqueStrings((work.authorships ?? [])
      .map(authorship => authorship?.author?.display_name ?? authorship?.raw_author_name)
      .filter(Boolean))
    const journal = work.primary_location?.source?.display_name ?? work.host_venue?.display_name ?? null
    const primaryLocation = work.primary_location ?? null
    const bestOpen = work.best_oa_location ?? work.open_access?.best_oa_location ?? null
    const pdfUrl = bestOpen?.pdf_url ?? primaryLocation?.pdf_url ?? work.open_access?.oa_url ?? null
    let arxivId = null
    for (const location of [...(work.locations ?? []), primaryLocation, bestOpen].filter(Boolean)) {
      for (const candidate of [location?.landing_page_url, location?.pdf_url]) {
        if (typeof candidate !== 'string') continue
        const match = candidate.match(/arxiv\.org\/(?:abs|pdf|html)\/([^?#\s]+)/iu)
        if (match) { arxivId = normalizeArxivId(match[1]); if (arxivId) break }
      }
      if (arxivId) break
    }
    const ids = openAlexIdFromDoi(work.ids)
    const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index)
    return basePaper('openalex', {
      title: cleanMarkup(work.title ?? work.display_name ?? ''),
      authors,
      year: toInt(work.publication_year),
      venue: journal,
      abstract,
      url: primaryLocation?.landing_page_url ?? work.doi ?? work.id ?? null,
      doi,
      arxivId,
      pmid: ids.pmid,
      pmcid: ids.pmcid,
      openalexId,
      citationCount: toInt(work.cited_by_count),
      pdfUrl: pdfUrl || null,
      isOpenAccess: work.open_access?.is_oa ?? null,
      publicationTypes: [],
      publishedAt: work.publication_date ?? null,
      language: work.language ?? null,
      type: work.type ?? null,
      rank: index + 1,
    })
  })
}

export async function searchOpenAlex(query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const params = new URLSearchParams({
    search: query,
    'per-page': String(limit),
    select: 'id,doi,title,display_name,publication_year,publication_date,authorships,primary_location,locations,abstract_inverted_index,cited_by_count,type,open_access,ids,language,best_oa_location',
  })
  const filters = []
  if (options.yearFrom) filters.push(`from_publication_date:${options.yearFrom}-01-01`)
  if (options.yearTo) filters.push(`to_publication_date:${options.yearTo}-12-31`)
  if (filters.length > 0) params.set('filter', filters.join(','))
  if (options.email) params.set('mailto', options.email)
  if (options.apiKey) params.set('api_key', options.apiKey)
  const result = await fetchJson(`https://api.openalex.org/works?${params}`, requestOptions(options, {
    headers: headersFor(options),
    retries: options.retries ?? 1,
  }))
  return parseOpenAlex(result.data)
}

// ---------------------------------------------------------------------------
// Crossref
// ---------------------------------------------------------------------------

function crossrefAuthors(item) {
  const authors = []
  for (const author of item?.author ?? []) {
    if (typeof author === 'string') { authors.push(author); continue }
    const name = uniqueStrings([author?.given, author?.family].filter(Boolean)).join(' ') || author?.name || ''
    if (name) authors.push(name)
  }
  return uniqueStrings(authors)
}

function crossrefYear(item) {
  const candidates = [
    item?.issued?.['date-parts']?.[0]?.[0],
    item?.published?.['date-parts']?.[0]?.[0],
    item?.['published-print']?.['date-parts']?.[0]?.[0],
    item?.['published-online']?.['date-parts']?.[0]?.[0],
  ]
  for (const value of candidates) {
    const year = toInt(value)
    if (year) return year
  }
  return null
}

export function parseCrossref(data) {
  const items = Array.isArray(data?.message?.items) ? data.message.items : []
  return items.map((item, index) => {
    const doi = normalizeDoi(item.DOI)
    const title = cleanMarkup(item.title?.[0] ?? item.title ?? '')
    return basePaper('crossref', {
      title,
      authors: crossrefAuthors(item),
      year: crossrefYear(item),
      venue: cleanMarkup(item['container-title']?.[0] ?? item['container-title'] ?? '') || null,
      abstract: item.abstract ? cleanMarkup(item.abstract) : null,
      url: item.URL ?? (doi ? `https://doi.org/${doi}` : null),
      doi,
      citationCount: toInt(item['is-referenced-by-count']),
      publicationTypes: item.type ? [item.type] : [],
      type: item.type ?? null,
      rank: index + 1,
    })
  }).filter(paper => paper.title)
}

export async function searchCrossref(query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const params = new URLSearchParams({
    'query.bibliographic': query,
    rows: String(limit),
    select: 'DOI,title,author,issued,abstract,container-title,type,URL,is-referenced-by-count',
  })
  const filters = []
  if (options.yearFrom) filters.push(`from-pub-date:${options.yearFrom}-01-01`)
  if (options.yearTo) filters.push(`until-pub-date:${options.yearTo}-12-31`)
  if (filters.length > 0) params.set('filter', filters.join(','))
  if (options.email) params.set('mailto', options.email)
  const result = await fetchJson(`https://api.crossref.org/works?${params}`, requestOptions(options, {
    headers: headersFor(options),
    retries: options.retries ?? 1,
  }))
  return parseCrossref(result.data).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Semantic Scholar Graph API
// ---------------------------------------------------------------------------

export function parseSemanticScholar(data) {
  const items = Array.isArray(data?.data) ? data.data : []
  return items.map((work, index) => {
    const external = work.externalIds ?? {}
    return basePaper('semanticscholar', {
      title: cleanMarkup(work.title ?? ''),
      authors: uniqueStrings((work.authors ?? []).map(author => author?.name).filter(Boolean)),
      year: toInt(work.year),
      venue: work.venue ? cleanMarkup(work.venue) : null,
      abstract: work.abstract ? cleanMarkup(work.abstract) : null,
      url: work.url ?? null,
      doi: normalizeDoi(external.DOI),
      arxivId: normalizeArxivId(external.ArXiv),
      pmid: normalizePmid(external.PubMed),
      s2Id: work.paperId ?? null,
      citationCount: toInt(work.citationCount),
      pdfUrl: work.openAccessPdf?.url ?? null,
      isOpenAccess: work.openAccessPdf?.url ? true : null,
      publicationTypes: Array.isArray(work.publicationTypes) ? work.publicationTypes : [],
      publishedAt: work.publicationDate ?? null,
      type: work.publicationTypes?.[0] ?? null,
      tldr: work.tldr?.text ?? null,
      rank: index + 1,
    })
  }).filter(paper => paper.title)
}

export async function searchSemanticScholar(query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const fields = [
    'title', 'abstract', 'year', 'publicationDate', 'venue', 'authors',
    'citationCount', 'externalIds', 'openAccessPdf', 'url', 'publicationTypes',
    'fieldsOfStudy', 'tldr',
  ].join(',')
  const params = new URLSearchParams({ query, limit: String(limit), fields })
  const headers = headersFor(options)
  if (options.apiKey) headers['x-api-key'] = options.apiKey
  try {
    const result = await fetchJson(`https://api.semanticscholar.org/graph/v1/paper/search?${params}`, requestOptions(options, {
      headers,
      retries: options.retries ?? 0,
    }))
    return parseSemanticScholar(result.data).slice(0, limit)
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) {
      throw new Error('Semantic Scholar 限流（HTTP 429）。可在 DSH 凭据中配置 SEMANTIC_SCHOLAR_API_KEY 后重试。')
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// PubMed E-utilities
// ---------------------------------------------------------------------------

function pubmedApiParams(email, apiKey) {
  const params = { tool: 'dsh-literature' }
  if (email) params.email = email
  if (apiKey) params.api_key = apiKey
  return params
}

export function parsePubmedXml(xml, limit = DEFAULT_LIMIT) {
  const blocks = [...String(xml ?? '').matchAll(/<PubmedArticle\b[^>]*>([\s\S]*?)<\/PubmedArticle>/giu)]
  const papers = []
  for (const match of blocks) {
    if (papers.length >= limit) break
    const block = match[1]
    const pmid = normalizePmid(tagText(block, 'PMID'))
    if (!pmid) continue
    const articleBlock = tagText(block, 'Article') || block
    const title = cleanMarkup(tagText(articleBlock, 'ArticleTitle'))
    if (!title) continue

    const abstractParts = []
    for (const abstract of block.matchAll(/<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText>/giu)) {
      const attrs = abstract[1]
      const label = attrValue(attrs, 'Label')
      const text = cleanMarkup(abstract[2])
      if (text) abstractParts.push(label ? `${label}: ${text}` : text)
    }
    const authors = []
    for (const author of block.matchAll(/<Author\b[^>]*>([\s\S]*?)<\/Author>/giu)) {
      const inner = author[1]
      const collective = cleanMarkup(tagText(inner, 'CollectiveName'))
      if (collective) { authors.push(collective); continue }
      const family = cleanMarkup(tagText(inner, 'LastName'))
      const given = cleanMarkup(tagText(inner, 'ForeName')) || cleanMarkup(tagText(inner, 'Initials'))
      const name = [given, family].filter(Boolean).join(' ').trim()
      if (name) authors.push(name)
    }
    const journalBlock = tagText(block, 'Journal')
    const journalTitle = journalBlock ? cleanMarkup(tagText(journalBlock, 'Title')) : ''
    const pubDateBlock = tagText(block, 'PubDate') || tagText(block, 'ArticleDate')
    let year = null
    const yearMatch = pubDateBlock.match(/<Year\b[^>]*>(\d{4})<\/Year>/iu)
    if (yearMatch) year = Number(yearMatch[1])
    else {
      const medlineDate = pubDateBlock.match(/<MedlineDate\b[^>]*>([\s\S]*?)<\/MedlineDate>/iu)?.[1]
      const found = medlineDate?.match(/\b(\d{4})\b/u)
      if (found) year = Number(found[1])
    }
    let doi = null
    for (const matchDoi of block.matchAll(/<ArticleId\b[^>]*IdType\s*=\s*["']doi["'][^>]*>([\s\S]*?)<\/ArticleId>/giu)) {
      doi = normalizeDoi(cleanMarkup(matchDoi[1])); if (doi) break
    }
    if (!doi) {
      for (const matchDoi of block.matchAll(/<ELocationID\b[^>]*EIdType\s*=\s*["']doi["'][^>]*>([\s\S]*?)<\/ELocationID>/giu)) {
        doi = normalizeDoi(cleanMarkup(matchDoi[1])); if (doi) break
      }
    }
    let pmcid = null
    for (const matchPmc of block.matchAll(/<ArticleId\b[^>]*IdType\s*=\s*["']pmc["'][^>]*>([\s\S]*?)<\/ArticleId>/giu)) {
      pmcid = cleanMarkup(matchPmc[1]).toUpperCase(); if (pmcid) break
    }
    const publicationTypes = []
    for (const pt of block.matchAll(/<PublicationType\b[^>]*>([\s\S]*?)<\/PublicationType>/giu)) {
      const value = cleanMarkup(pt[1]); if (value) publicationTypes.push(value)
    }
    const language = cleanMarkup(tagText(block, 'Language')) || null
    const pdfUrl = pmcid ? `https://europepmc.org/articles/${pmcid}?pdf=render` : null

    papers.push(basePaper('pubmed', {
      title,
      authors: uniqueStrings(authors),
      year,
      venue: journalTitle || null,
      abstract: abstractParts.length > 0 ? abstractParts.join('\n') : null,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      doi,
      pmid,
      pmcid,
      pdfUrl,
      isOpenAccess: pmcid ? true : null,
      publicationTypes: uniqueStrings(publicationTypes),
      language,
      type: publicationTypes[0] ?? null,
      rank: papers.length + 1,
    }))
  }
  return papers
}

export async function searchPubmed(query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const gap = options.apiKey ? 120 : 380
  if (options.pace !== false) await reservePace('pubmed', gap, options.signal)
  const common = pubmedApiParams(options.email, options.apiKey)
  const searchParams = new URLSearchParams({
    db: 'pubmed', term: query, retmode: 'json', retmax: String(limit), sort: 'relevance', ...common,
  })
  const search = await fetchJson(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${searchParams}`, requestOptions(options, {
    headers: headersFor(options),
    retries: options.retries ?? 1,
  }))
  if (search.data?.esearchresult?.ERROR) throw new Error(`PubMed 查询错误：${search.data.esearchresult.ERROR}`)
  const ids = search.data?.esearchresult?.idlist ?? []
  if (!Array.isArray(ids) || ids.length === 0) return []
  if (options.pace !== false) await reservePace('pubmed', gap, options.signal)
  const fetchParams = new URLSearchParams({
    db: 'pubmed', id: ids.join(','), retmode: 'xml', rettype: 'abstract', ...common,
  })
  const fetched = await fetchText(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?${fetchParams}`, requestOptions(options, {
    headers: headersFor(options, { Accept: 'application/xml, text/xml, */*;q=0.5' }),
    retries: options.retries ?? 1,
  }))
  return parsePubmedXml(fetched.text, limit)
}

// ---------------------------------------------------------------------------
// Europe PMC
// ---------------------------------------------------------------------------

function europePmcAuthors(result) {
  const list = result.authorList?.author
  if (Array.isArray(list) && list.length > 0) {
    const names = list.map(author => author?.fullName || [author?.firstName, author?.lastName].filter(Boolean).join(' ')).filter(Boolean)
    if (names.length > 0) return uniqueStrings(names)
  } else if (list && typeof list === 'object') {
    const name = list.fullName || [list.firstName, list.lastName].filter(Boolean).join(' ')
    if (name) return uniqueStrings([name])
  }
  return uniqueStrings(String(result.authorString ?? '').split(/,\s*/u).filter(name => name && !/^et al\.?$/iu.test(name)))
}

export function parseEuropePmc(data, sourceId = 'europepmc') {
  const results = data?.resultList?.result
  const list = Array.isArray(results) ? results : results ? [results] : []
  const isPreprint = sourceId === 'biorxiv' || sourceId === 'medrxiv'
  return list.map((result, index) => {
    const pmid = normalizePmid(result.pmid)
    const pmcid = result.pmcid ? String(result.pmcid).toUpperCase() : null
    const doi = normalizeDoi(result.doi)
    let pdfUrl = null
    const urls = result.fullTextUrlList?.fullTextUrl
    for (const entry of (Array.isArray(urls) ? urls : urls ? [urls] : [])) {
      if (String(entry?.documentStyle ?? '').toLowerCase() === 'pdf' && entry?.url) { pdfUrl = entry.url; break }
    }
    const source = result.source || (pmid ? 'MED' : '')
    let localId = String(result.id ?? pmid ?? '')
    if (source === 'MED') localId = pmid ?? localId.replace(/^MED\//iu, '')
    else if (source && localId.toLowerCase().startsWith(`${source.toLowerCase()}/`)) localId = localId.slice(source.length + 1)
    const url = localId && source ? `https://europepmc.org/article/${source}/${encodeURIComponent(localId)}` : null
    const pubTypeList = result.pubTypeList?.pubType
    const publicationTypes = Array.isArray(pubTypeList) ? pubTypeList : pubTypeList ? [pubTypeList] : []
    return basePaper(sourceId, {
      title: cleanMarkup(result.title ?? ''),
      authors: europePmcAuthors(result),
      year: toInt(result.pubYear) ?? toInt(String(result.firstPublicationDate ?? '').slice(0, 4)),
      venue: isPreprint
        ? (result.bookOrReportDetails?.publisher ?? result.publisher ?? result.journalTitle ?? null)
        : (result.journalTitle ?? result.journalInfo?.journal?.title ?? null),
      abstract: result.abstractText ? cleanMarkup(result.abstractText) : null,
      url,
      doi,
      pmid,
      pmcid,
      citationCount: toInt(result.citedByCount),
      pdfUrl,
      isOpenAccess: result.isOpenAccess === 'Y' || result.isOpenAccess === true ? true : null,
      publicationTypes: isPreprint ? uniqueStrings([...publicationTypes, 'Preprint']) : uniqueStrings(publicationTypes),
      publishedAt: result.firstPublicationDate ?? null,
      language: result.language ?? null,
      type: isPreprint ? 'preprint' : (publicationTypes[0] ?? null),
      rank: index + 1,
    })
  }).filter(paper => paper.title)
}

export async function searchEuropePmc(query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const params = new URLSearchParams({
    query,
    format: 'json',
    pageSize: String(limit),
    resultType: 'core',
  })
  const result = await fetchJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, requestOptions(options, {
    headers: headersFor(options),
    retries: options.retries ?? 1,
  }))
  return parseEuropePmc(result.data).slice(0, limit)
}

async function searchEuropePmcPreprints(publisher, sourceId, query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const fullQuery = `SRC:PPR AND PUBLISHER:"${publisher}" AND (${query})`
  const params = new URLSearchParams({
    query: fullQuery,
    format: 'json',
    pageSize: String(limit),
    resultType: 'core',
  })
  const result = await fetchJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, requestOptions(options, {
    headers: headersFor(options),
    retries: options.retries ?? 1,
  }))
  return parseEuropePmc(result.data, sourceId).slice(0, limit)
}

export function searchBiorxiv(query, options = {}) {
  return searchEuropePmcPreprints('bioRxiv', 'biorxiv', query, options)
}

export function searchMedrxiv(query, options = {}) {
  return searchEuropePmcPreprints('medRxiv', 'medrxiv', query, options)
}

// ---------------------------------------------------------------------------
// DBLP
// ---------------------------------------------------------------------------

function dblpAuthors(info) {
  const raw = info?.authors?.author
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw]
  return uniqueStrings(list.map((author) => {
    if (typeof author === 'string') return author
    if (author && typeof author === 'object') return author.text ?? author.name ?? ''
    return ''
  }))
}

function firstString(value) {
  if (Array.isArray(value)) return value.find(item => typeof item === 'string') ?? null
  return typeof value === 'string' ? value : null
}

export function parseDblp(data) {
  const rawHits = data?.result?.hits?.hit
  const hits = Array.isArray(rawHits) ? rawHits : rawHits ? [rawHits] : []
  const papers = []
  for (const hit of hits) {
    const info = hit?.info
    if (!info) continue
    let title = cleanMarkup(info.title ?? '')
    if (title.endsWith('.')) title = title.slice(0, -1).trim()
    if (!title) continue
    const ee = firstString(info.ee)
    const doi = normalizeDoi(info.doi) ?? normalizeDoi(ee)
    const year = toInt(info.year)
    papers.push(basePaper('dblp', {
      title,
      authors: dblpAuthors(info),
      year,
      venue: firstString(info.venue) ?? null,
      abstract: null,
      url: ee ?? info.url ?? null,
      doi,
      dblpKey: info.key ?? null,
      isOpenAccess: info.access === 'open' ? true : null,
      publicationTypes: info.type ? [info.type] : [],
      type: info.type ?? null,
      rank: papers.length + 1,
    }))
  }
  return papers
}

export async function searchDblp(query, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? DEFAULT_LIMIT))
  const params = new URLSearchParams({ q: query, format: 'json', h: String(limit) })
  const url = `https://dblp.org/search/publ/api?${params}`
  let text = null
  let webError = null
  // The Host's web.fetch service (the same fetch seam as DSH's web_fetch) can
  // reach DBLP where the local client receives its anti-automation page. Use
  // it first; the direct fetch remains the fallback when no web service is
  // mounted. This is a normal fetch through DSH, not a bypass in the plugin.
  if (options.webService?.fetch) {
    try {
      const response = await options.webService.fetch({ url }, options.signal)
      const content = response?.body?.content ?? ''
      if (response?.statusCode === 200 && content && !/<!doctype html|<html/iu.test(content.slice(0, 500))) {
        try {
          JSON.parse(content)
          text = content
        } catch (error) {
          webError = new Error(`返回内容不是 JSON：${error.message}`)
        }
      } else if (response) {
        webError = new Error(`HTTP ${response.statusCode}`)
      }
    } catch (error) {
      if (options.signal?.aborted) throw error
      webError = error
    }
  }
  if (text === null) {
    const result = await fetchText(url, requestOptions(options, {
      headers: headersFor(options),
    }))
    if (result.status === 202 || /<!doctype html|<html/iu.test(result.text.slice(0, 500))) {
      const prefix = webError ? `DSH web.fetch 也未成功（${errorLabel(webError)}）；` : ''
      throw new Error(`DBLP 返回了反自动化校验页面（HTTP 202）。${prefix}本机直连同样被校验页拦截。稍后再试或换网络；其余来源不受影响。`)
    }
    text = result.text
  }
  let data
  try { data = JSON.parse(text) } catch (error) { throw new Error(`DBLP 返回的不是 JSON：${error.message}`) }
  return parseDblp(data).slice(0, limit)
}

export const CORE_SEARCHERS = Object.freeze({
  arxiv: searchArxiv,
  openalex: searchOpenAlex,
  crossref: searchCrossref,
  semanticscholar: searchSemanticScholar,
  pubmed: searchPubmed,
  europepmc: searchEuropePmc,
  biorxiv: searchBiorxiv,
  medrxiv: searchMedrxiv,
  dblp: searchDblp,
})

export const providerInternals = {
  errorLabel,
  parseArxivFeed,
  parseOpenAlex,
  parseCrossref,
  parseSemanticScholar,
  parsePubmedXml,
  parseEuropePmc,
  searchBiorxiv,
  searchMedrxiv,
  parseDblp,
  reservePace,
  pacerState,
}
