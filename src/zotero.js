// Read-only integration with Zotero's local API (Zotero 7+ desktop client):
// http://127.0.0.1:23119/api/users/0/...
// Only bibliographic metadata is requested. Child notes, attachments, files
// and full-text content are deliberately not fetched.

import {
  collapseWhitespace,
  decodeEntities,
  fetchJson,
  normalizeArxivId,
  normalizeDoi,
  normalizePmid,
  stripHtmlToText,
  uniqueStrings,
  userAgent,
} from './util.js'
import { normalizeImportedPaper } from './formats.js'

export const DEFAULT_ZOTERO_BASE = 'http://127.0.0.1:23119/api'
const BIBLIOGRAPHIC_EXCLUDE = new Set(['note', 'attachment', 'annotation'])

function cleanText(value) {
  return collapseWhitespace(stripHtmlToText(decodeEntities(String(value ?? ''))))
}

function headerValue(headers, name) {
  if (!headers) return null
  if (typeof headers.get === 'function') return headers.get(name)
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : value
  }
  return null
}

function toPositiveInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isInteger(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function zoteroConnectionError(error, baseUrl) {
  const base = String(baseUrl ?? '').replace(/\/+$/u, '')
  if (error?.status === 403) {
    return new Error('Zotero 本地 API 拒绝访问（HTTP 403）：请在 Zotero 打开“设置 → 高级”，启用“允许此计算机上的其他应用程序与 Zotero 通信”，并确认不需要额外的授权。')
  }
  if (error?.status === 404) {
    return new Error('Zotero 本地 API 返回 HTTP 404：请检查 collectionKey 是否存在，并确认 Zotero 是支持本地 API 的较新版本（Zotero 7 或更高）。')
  }
  if (!error?.status) {
    return new Error(`无法连接 Zotero 本地 API（${base}）。请先打开 Zotero 桌面客户端，并在“设置 → 高级”启用“允许此计算机上的其他应用程序与 Zotero 通信”。原始错误：${error?.message ?? String(error)}`)
  }
  return new Error(`Zotero 本地 API 请求失败：HTTP ${error.status}${error.statusText ? ` ${error.statusText}` : ''}`)
}

function makeRequest(options = {}) {
  if (typeof options.request === 'function') return options.request
  return (url) => fetchJson(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': options.userAgent ?? userAgent(),
      'Zotero-API-Version': '3',
    },
    timeoutMs: options.timeoutMs ?? 20000,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    retries: options.retries ?? 0,
  })
}

async function zoteroGet(path, params, options = {}) {
  const base = String(options.baseUrl ?? DEFAULT_ZOTERO_BASE).replace(/\/+$/u, '')
  const url = new URL(`${base}/${path.replace(/^\/+/, '')}`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  try {
    const response = await makeRequest(options)(url.toString())
    return { data: response?.data, headers: response?.headers ?? null, url: url.toString() }
  } catch (error) {
    throw zoteroConnectionError(error, base)
  }
}

function parseExtraIdentifiers(extra) {
  const text = String(extra ?? '')
  return {
    pmid: text.match(/\bPMID\s*:\s*(\d{1,12})/iu)?.[1] ?? null,
    pmcid: text.match(/\bPMCID\s*:\s*(PMC\d+)/iu)?.[1] ?? null,
    arxivId: text.match(/\barXiv\s*:\s*([^\s,;]+)/iu)?.[1] ?? null,
    doi: text.match(/\bDOI\s*:\s*(10\.\S+)/iu)?.[1] ?? null,
  }
}

/**
 * Convert one Zotero item object (API entry with data) to the plugin's paper
 * shape. Non-bibliographic items (notes, attachments, annotations) return null.
 */
export function zoteroItemToPaper(entry) {
  const data = entry?.data ?? entry
  if (!data || typeof data !== 'object') return null
  const itemType = String(data.itemType ?? '').trim()
  if (!itemType || BIBLIOGRAPHIC_EXCLUDE.has(itemType)) return null
  const key = data.key ?? entry?.key ?? null
  const title = cleanText(data.title)
  if (!title) return null
  const authors = []
  for (const creator of Array.isArray(data.creators) ? data.creators : []) {
    if (!creator) continue
    if (creator.name) authors.push(cleanText(creator.name))
    else {
      const name = [creator.firstName, creator.lastName].filter(Boolean).join(' ')
      if (name) authors.push(cleanText(name))
    }
  }
  const extra = parseExtraIdentifiers(data.extra)
  const archiveId = String(data.archiveID ?? '')
  let doi = normalizeDoi(data.DOI ?? '') ?? normalizeDoi(extra.doi ?? '') ?? null
  const pmid = normalizePmid(data.PMID ?? '') ?? normalizePmid(extra.pmid ?? '') ?? null
  let pmcid = String(extra.pmcid ?? '').toUpperCase().match(/PMC\d+/u)?.[0] ?? null
  const arxivId = normalizeArxivId(data.arxivId ?? extra.arxivId ?? (/arxiv/iu.test(archiveId) ? archiveId.replace(/^arxiv\s*:\s*/iu, '') : '')) ?? null
  const year = String(data.date ?? '').match(/\b(1\d{3}|2\d{3})\b/u)?.[1] ?? String(data.dateAdded ?? '').match(/^(\d{4})/u)?.[1] ?? null
  const venue = cleanText(data.publicationTitle ?? data.proceedingsTitle ?? data.bookTitle ?? data.repository ?? data.publisher ?? data.websiteTitle ?? data.university ?? data.institution ?? data.series ?? '') || null
  const tags = (Array.isArray(data.tags) ? data.tags : []).map(tag => typeof tag === 'string' ? tag : tag?.tag).filter(Boolean)
  let url = String(data.url ?? '').trim()
  if (!/^https?:\/\//iu.test(url)) url = ''
  if (!url) url = doi ? `https://doi.org/${doi}` : pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : arxivId ? `https://arxiv.org/abs/${arxivId}` : ''
  const isPreprint = /preprint/iu.test(itemType)
  return normalizeImportedPaper({
    id: !doi && !pmid && !arxivId && key ? `zotero:${key}` : undefined,
    title,
    authors,
    year,
    venue,
    abstract: data.abstractNote,
    doi,
    pmid,
    pmcid,
    arxivId,
    url,
    tags,
    type: itemType,
    publicationTypes: isPreprint ? ['preprint'] : [],
    isOpenAccess: null,
    zoteroKey: key,
  }, { source: 'zotero' })
}

export async function listZoteroCollections(options = {}) {
  const limit = toPositiveInt(options.limit, 100, 1, 500)
  const start = toPositiveInt(options.start, 0, 0, 1_000_000)
  const response = await zoteroGet('users/0/collections', { format: 'json', limit, start }, options)
  const list = Array.isArray(response.data) ? response.data : []
  const items = list.map(entry => {
    const data = entry?.data ?? entry ?? {}
    return {
      key: data.key ?? entry?.key ?? null,
      name: data.name ?? '',
      parentCollection: data.parentCollection ?? false,
      itemCount: entry?.meta?.numItems ?? null,
    }
  }).filter(item => item.key)
  const total = Number.parseInt(String(headerValue(response.headers, 'Total-Results') ?? ''), 10)
  return {
    source: 'Zotero Local API',
    total: Number.isInteger(total) ? total : items.length,
    returned: items.length,
    items,
  }
}

export async function fetchZoteroItems(options = {}) {
  const limit = toPositiveInt(options.limit, 25, 1, 200)
  const start = toPositiveInt(options.start, 0, 0, 1_000_000)
  const collectionKey = String(options.collectionKey ?? '').trim()
  const path = collectionKey
    ? `users/0/collections/${encodeURIComponent(collectionKey)}/items/top`
    : 'users/0/items/top'
  const params = { format: 'json', limit, start }
  if (typeof options.q === 'string' && options.q.trim()) params.q = options.q.trim()
  if (typeof options.tag === 'string' && options.tag.trim()) params.tag = options.tag.trim()
  const response = await zoteroGet(path, params, options)
  const entries = Array.isArray(response.data) ? response.data : []
  const papers = []
  for (const entry of entries) {
    const paper = zoteroItemToPaper(entry)
    if (paper) papers.push(paper)
  }
  const total = Number.parseInt(String(headerValue(response.headers, 'Total-Results') ?? ''), 10)
  return {
    source: 'Zotero Local API',
    total: Number.isInteger(total) ? total : entries.length,
    returned: papers.length,
    rawReturned: entries.length,
    items: papers,
  }
}

export const zoteroInternals = {
  headerValue,
  parseExtraIdentifiers,
  zoteroConnectionError,
}
