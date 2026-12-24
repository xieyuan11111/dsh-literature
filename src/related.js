// Related-paper discovery. OpenAlex related_works gives a free, keyless
// related set; Semantic Scholar recommendations add an optional, separately
// labelled source. Both are discovery leads, not evidence of support.

import {
  clip,
  normalizeOpenAlexId,
  nowIso,
  uniqueStrings,
} from './util.js'
import {
  citationSeedSummary,
  fetchOpenAlexWorksByIds,
  parseCitationIdentifier,
  resolveOpenAlexWork,
} from './citations.js'
import {
  fetchSemanticRecommendations,
  resolveSemanticPaper,
} from './semantic.js'

const RELATED_SCAN_CAP = 100

function badInput(message) {
  const error = new Error(message)
  error.code = 'RELATED_INVALID_INPUT'
  return error
}

function normalizeLimit(value) {
  if (value === undefined || value === null || value === '') return 8
  const parsed = Number.parseInt(String(value), 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 25) throw badInput('limit 必须是 1–25 的整数。')
  return parsed
}

function seedFromParsed(parsed) {
  if (parsed.kind === 'doi') return { doi: parsed.value }
  if (parsed.kind === 'pmid') return { pmid: parsed.value }
  if (parsed.kind === 'arxiv') return { arxivId: parsed.value }
  if (parsed.kind === 'title') return { title: parsed.value }
  if (parsed.kind === 'openalex') return { openalexId: parsed.value }
  return {}
}

function relatedItem(paper) {
  return {
    ...citationSeedSummary({}, paper),
    abstractSnippet: paper.abstract ? clip(paper.abstract, 450) : null,
    isOpenAccess: paper.isOpenAccess ?? null,
    pdfUrl: paper.pdfUrl ?? null,
  }
}

export async function searchRelated(input = {}, options = {}) {
  const args = input && typeof input === 'object' ? input : {}
  const id = typeof args.id === 'string' ? args.id.trim() : ''
  if (!id) throw badInput('lit_related 需要 id：DOI、PMID、OpenAlex ID、arXiv ID、候选 id 或标题。')
  const limit = normalizeLimit(args.limit)
  const parsed = parseCitationIdentifier(id)

  let oa = null
  let oaError = null
  try {
    oa = await resolveOpenAlexWork(parsed, options)
  } catch (error) {
    oaError = error
  }
  const s2Seed = oa
    ? { doi: oa.paper.doi, pmid: oa.paper.pmid, arxivId: oa.paper.arxivId, title: oa.paper.title }
    : seedFromParsed(parsed)
  let s2 = null
  let s2Error = null
  try {
    s2 = await resolveSemanticPaper(s2Seed, options)
  } catch (error) {
    s2Error = error
  }
  if (!oa && !s2) {
    throw new Error(`相关文献查询失败。OpenAlex：${oaError?.message ?? '不可用'}；Semantic Scholar：${s2Error?.message ?? '不可用'}`)
  }

  const seed = oa
    ? citationSeedSummary(oa.raw, oa.paper)
    : {
      id: s2.id, title: s2.title, authors: s2.authors.slice(0, 10), year: s2.year, venue: s2.venue,
      doi: s2.doi, pmid: s2.pmid, pmcid: s2.pmcid, arxivId: s2.arxivId, openalexId: null, s2Id: s2.s2Id,
      url: s2.url, citedByCount: s2.citationCount ?? null,
    }
  const result = {
    ok: true,
    action: 'related',
    source: 'OpenAlex + Semantic Scholar',
    retrievedAt: nowIso(),
    id,
    limit,
    resolvedBy: oa ? oa.resolvedBy : 'semantic-scholar',
    seed,
    related: { available: false, source: 'OpenAlex', reason: oaError?.message ?? '未取得 OpenAlex 种子记录。' },
    recommendations: { available: false, source: 'Semantic Scholar', reason: s2Error?.message ?? '未取得 Semantic Scholar 种子记录。' },
    notices: [
      '相关文献来自 OpenAlex related_works（算法相关）和/或 Semantic Scholar 推荐（内容相似）；它们只用于发现候选，不代表引用关系、支持证据或质量排名，请核对原文。',
    ],
  }

  if (oa) {
    const ids = uniqueStrings((Array.isArray(oa.raw?.related_works) ? oa.raw.related_works : []).map(normalizeOpenAlexId).filter(Boolean))
    try {
      const papers = ids.length > 0 ? await fetchOpenAlexWorksByIds(ids.slice(0, RELATED_SCAN_CAP), options) : []
      const items = papers.slice(0, limit).map(relatedItem)
      result.related = {
        available: true,
        source: 'OpenAlex',
        total: ids.length,
        scanned: Math.min(ids.length, RELATED_SCAN_CAP),
        returned: items.length,
        items,
      }
      if (ids.length > RELATED_SCAN_CAP) {
        result.notices.push(`OpenAlex 返回 ${ids.length} 条相关记录；本次检查前 ${RELATED_SCAN_CAP} 条后返回前 ${limit} 条。`)
      }
    } catch (error) {
      result.related = { available: false, source: 'OpenAlex', reason: error?.message ?? String(error) }
      result.notices.push(`OpenAlex 相关文献未取得：${error?.message ?? String(error)}`)
    }
  } else {
    result.notices.push(`OpenAlex 相关文献未取得：${oaError?.message ?? String(oaError)}`)
  }

  if (s2) {
    try {
      result.recommendations = await fetchSemanticRecommendations(s2, limit, options)
    } catch (error) {
      if (options.signal?.aborted) throw error
      result.recommendations = { available: false, source: 'Semantic Scholar', reason: error?.message ?? String(error) }
      result.notices.push(`Semantic Scholar 推荐未取得：${error?.message ?? String(error)}`)
    }
  } else {
    result.notices.push(`Semantic Scholar 推荐未取得：${s2Error?.message ?? String(s2Error)}`)
  }
  return result
}

export const relatedInternals = { normalizeLimit, RELATED_SCAN_CAP }
