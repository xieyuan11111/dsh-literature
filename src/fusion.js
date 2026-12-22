// Merge the heterogeneous source records into one candidate pool: union
// records by stable identifiers / normalized title, preserve source
// provenance, then rank with reciprocal-rank fusion plus concept coverage.

import {
  normalizeTitle,
  shortHash,
  collapseWhitespace,
  uniqueStrings,
} from './util.js'
import { quickCoverage } from './query-plan.js'

const AUX_WEIGHT = 0.7
const AUX = new Set(['dsh', 'tavily', 'searxng', 'google_scholar'])

function normalizedUrlKey(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|fbclid|gclid|ref|source)/iu.test(key)) url.searchParams.delete(key)
    }
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/u, '')}${url.search ? `?${url.searchParams}` : ''}`
  } catch {
    return value.trim().replace(/\/+$/u, '').toLowerCase()
  }
}

export function dedupeKeys(paper) {
  const keys = []
  if (paper.doi) keys.push(`doi:${paper.doi}`)
  if (paper.pmid) keys.push(`pmid:${paper.pmid}`)
  if (paper.arxivId) keys.push(`arxiv:${paper.arxivId}`)
  if (paper.openalexId) keys.push(`openalex:${paper.openalexId}`)
  if (paper.dblpKey) keys.push(`dblp:${paper.dblpKey}`)
  if (paper.s2Id) keys.push(`s2:${paper.s2Id}`)
  const titleKey = normalizeTitle(paper.title ?? '')
  if (titleKey.length >= 12) keys.push(`title:${titleKey}`)
  const urlKey = normalizedUrlKey(paper.url)
  if (urlKey) keys.push(`url:${urlKey}`)
  return keys
}

function unionFind() {
  const parent = []
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const add = () => {
    const id = parent.length
    parent.push(id)
    return id
  }
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  return { add, find, union }
}

function chooseLongest(values) {
  let best = null
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue
    if (best === null || value.length > best.length) best = value
  }
  return best
}

function chooseFirst(values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value
  }
  return null
}

function earliestSourceRank(paper) {
  return Number.isInteger(paper.rank) && paper.rank > 0 ? paper.rank : 99
}

function mergeGroup(group) {
  const first = group[0]
  const sourceWeight = name => AUX.has(name) ? AUX_WEIGHT : 1
  const sources = []
  const sourceRanks = {}
  let fusedScore = 0
  for (const paper of group) {
    const source = paper.source ?? 'unknown'
    if (!sources.includes(source)) sources.push(source)
    const rank = earliestSourceRank(paper)
    sourceRanks[source] = Math.min(sourceRanks[source] ?? Infinity, rank)
    fusedScore += sourceWeight(source) / (60 + rank)
  }
  const ids = {
    doi: chooseFirst(group.map(p => p.doi)),
    pmid: chooseFirst(group.map(p => p.pmid)),
    arxivId: chooseFirst(group.map(p => p.arxivId)),
    openalexId: chooseFirst(group.map(p => p.openalexId)),
    s2Id: chooseFirst(group.map(p => p.s2Id)),
    dblpKey: chooseFirst(group.map(p => p.dblpKey)),
  }
  const title = chooseLongest(group.map(p => p.title)) ?? first.title ?? ''
  let id
  if (ids.doi) id = `doi:${ids.doi}`
  else if (ids.pmid) id = `pmid:${ids.pmid}`
  else if (ids.arxivId) id = `arxiv:${ids.arxivId.toLowerCase()}`
  else if (ids.openalexId) id = `openalex:${ids.openalexId}`
  else if (ids.s2Id) id = `s2:${ids.s2Id}`
  else if (ids.dblpKey) id = `dblp:${String(ids.dblpKey).toLowerCase()}`
  else id = `web:${shortHash(`${normalizeTitle(title)}|${chooseFirst(group.map(p => p.url)) ?? ''}`, 12)}`

  const authors = (() => {
    let best = []
    for (const paper of group) {
      if (Array.isArray(paper.authors) && paper.authors.length > best.length) best = paper.authors
    }
    return uniqueStrings(best)
  })()

  return {
    id,
    title,
    authors,
    year: chooseFirst(group.map(p => p.year)),
    venue: chooseFirst(group.map(p => p.venue)),
    abstract: chooseLongest(group.map(p => p.abstract)),
    url: chooseFirst(group.map(p => p.url)),
    doi: ids.doi,
    arxivId: ids.arxivId,
    pmid: ids.pmid,
    pmcid: chooseFirst(group.map(p => p.pmcid)),
    openalexId: ids.openalexId,
    s2Id: ids.s2Id,
    dblpKey: ids.dblpKey,
    citationCount: (() => {
      const values = group.map(p => p.citationCount).filter(v => typeof v === 'number' && Number.isFinite(v))
      return values.length > 0 ? Math.max(...values) : null
    })(),
    pdfUrl: chooseFirst(group.map(p => p.pdfUrl)),
    isOpenAccess: group.some(p => p.isOpenAccess === true) ? true : null,
    publicationTypes: uniqueStrings(group.flatMap(p => Array.isArray(p.publicationTypes) ? p.publicationTypes : [])),
    publishedAt: chooseFirst(group.map(p => p.publishedAt)),
    language: chooseFirst(group.map(p => p.language)),
    type: chooseFirst(group.map(p => p.type)),
    tldr: chooseFirst(group.map(p => p.tldr)),
    sources,
    sourceRanks,
    fusedScore: Math.round(fusedScore * 100000) / 100000,
  }
}

/** Merge all source records; returns one record per logical paper. */
export function mergePapers(records) {
  const uf = unionFind()
  const owner = new Map()
  const indices = []
  for (const paper of records) {
    const index = uf.add()
    indices.push(index)
    for (const key of dedupeKeys(paper)) {
      if (owner.has(key)) uf.union(index, owner.get(key))
      else owner.set(key, index)
    }
  }
  const groups = new Map()
  for (let index = 0; index < records.length; index += 1) {
    const root = uf.find(index)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(records[index])
  }
  return [...groups.values()].map(mergeGroup)
}

/**
 * Final ordering + candidate refs. All matching records stay in the pool;
 * year constraints already applied by adapters are also enforced here.
 */
export function fuseAndRank(records, plan, options = {}) {
  const limit = Math.max(1, Math.min(40, options.limit ?? 12))
  const merged = mergePapers(records)
  const kept = []
  let filteredByYear = 0
  for (const paper of merged) {
    if (typeof paper.year === 'number') {
      if ((plan.yearFrom !== null && paper.year < plan.yearFrom) || (plan.yearTo !== null && paper.year > plan.yearTo)) {
        filteredByYear += 1
        continue
      }
    }
    const coverage = quickCoverage(plan, `${paper.title}\n${paper.abstract ?? ''}`)
    kept.push({ ...paper, coverage })
  }
  kept.sort((a, b) => {
    if (b.coverage.covered !== a.coverage.covered) return b.coverage.covered - a.coverage.covered
    if (b.fusedScore !== a.fusedScore) return b.fusedScore - a.fusedScore
    return (b.year ?? 0) - (a.year ?? 0)
  })
  const beforeLimit = kept.length
  const selected = kept.slice(0, limit).map((paper, index) => ({
    ref: `c${index + 1}`,
    ...paper,
  }))
  return {
    candidates: selected,
    beforeLimit,
    filteredByYear,
    mergedCount: merged.length,
  }
}

export function candidateForOutput(candidate, abstractLimit = 900) {
  const out = {
    ref: candidate.ref,
    id: candidate.id,
    title: candidate.title,
    authors: candidate.authors.slice(0, 10),
    year: candidate.year ?? null,
    venue: candidate.venue ?? null,
    sourceCount: candidate.sources.length,
    sources: candidate.sources,
    coverage: candidate.coverage,
  }
  if (candidate.doi) out.doi = candidate.doi
  if (candidate.arxivId) out.arxivId = candidate.arxivId
  if (candidate.pmid) out.pmid = candidate.pmid
  if (candidate.url) out.url = candidate.url
  if (candidate.citationCount !== null && candidate.citationCount !== undefined) out.citationCount = candidate.citationCount
  if (candidate.isOpenAccess === true) out.isOpenAccess = true
  if (candidate.abstract) {
    out.abstract = candidate.abstract.length > abstractLimit ? `${candidate.abstract.slice(0, abstractLimit)}…` : candidate.abstract
    if (candidate.abstract.length > abstractLimit) out.abstractTruncated = true
  }
  return out
}
