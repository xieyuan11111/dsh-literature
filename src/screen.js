// The second screening pass: fetch candidate pages as Markdown, fill missing
// abstracts from page metadata, and compare each candidate against the same
// QueryPlan that produced the search. The output is evidence for the model's
// judgement, not an opaque automatic accept/reject decision.

import {
  assessCoverage,
  coverageLabel,
} from './query-plan.js'
import { fetchPageMarkdown } from './web.js'
import {
  pageMarkdownPath,
  readPageCache,
  writePageCache,
} from './storage.js'
import {
  clip,
  collapseWhitespace,
  mapLimit,
  uniqueStrings,
} from './util.js'

const DEFAULT_PAGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Ordered, de-duplicated landing-page candidates for one paper. */
export function candidatePageUrls(paper) {
  const urls = []
  if (paper.arxivId) urls.push(`https://arxiv.org/abs/${paper.arxivId}`)
  if (paper.doi) urls.push(`https://doi.org/${paper.doi}`)
  if (paper.pmid) urls.push(`https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`)
  if (paper.pmcid) urls.push(`https://europepmc.org/article/PMC/${paper.pmcid}`)
  if (paper.url) urls.push(paper.url)
  return uniqueStrings(urls).filter(url => /^https?:\/\//iu.test(url) && !/\.pdf(?:[?#]|$)/iu.test(url)).slice(0, 3)
}

async function getPageCached(url, options) {
  const dataDir = options.dataDir
  const ttlMs = options.pageCacheTtlMs ?? DEFAULT_PAGE_CACHE_TTL_MS
  if (!options.refresh) {
    const cached = await readPageCache(dataDir, url, ttlMs)
    if (cached) {
      return {
        ...cached,
        cached: true,
        pageFile: pageMarkdownPath(dataDir, url),
      }
    }
  }
  const fetched = await fetchPageMarkdown(url, options)
  if (!fetched.ok) return { ...fetched, cached: false }
  const stored = await writePageCache(dataDir, url, fetched)
  return {
    ...stored,
    cached: false,
    pageFile: pageMarkdownPath(dataDir, url),
  }
}

function yearConstraint(paper, plan) {
  const notes = []
  let violated = false
  if (plan.yearFrom !== null || plan.yearTo !== null) {
    if (paper.year === null || paper.year === undefined) {
      notes.push('年份未知，无法核对年份约束')
    } else if ((plan.yearFrom !== null && paper.year < plan.yearFrom) || (plan.yearTo !== null && paper.year > plan.yearTo)) {
      notes.push(`年份 ${paper.year} 不在要求的 ${plan.yearFrom ?? '不限'}–${plan.yearTo ?? '不限'} 内`)
      violated = true
    }
  }
  return { violated, notes }
}

function ruleVerdictOf(coverage, evidenceAvailable) {
  if (coverage.total === 0) return 'insufficient'
  if (coverage.covered === coverage.total) return 'relevant'
  if (coverage.covered > 0) return 'partial'
  return evidenceAvailable ? 'irrelevant' : 'insufficient'
}

/**
 * Screen one stored candidate. Never throws for an ordinary fetch failure:
 * unavailable pages are marked as such and the abstract/title evidence is
 * still reported.
 */
export async function screenPaper(paper, plan, options) {
  const urls = candidatePageUrls(paper)
  const unplanned = plan?.unplanned === true
  const attempts = []
  let page = null
  if (options.fetchPages !== false) {
    for (const url of urls) {
      try {
        const candidate = await getPageCached(url, options)
        attempts.push({
          url,
          ok: Boolean(candidate.ok),
          ...(candidate.statusCode ? { statusCode: candidate.statusCode } : {}),
          ...(candidate.error ? { error: candidate.error } : {}),
          ...(candidate.cached !== undefined ? { cached: candidate.cached } : {}),
        })
        if (candidate.ok) { page = candidate; break }
      } catch (error) {
        if (options.signal?.aborted) throw error
        attempts.push({ url, ok: false, error: error?.message ?? String(error) })
      }
    }
  }

  const pageAbstract = page?.page?.abstract ? collapseWhitespace(page.page.abstract) : ''
  const apiAbstract = paper.abstract ? collapseWhitespace(paper.abstract) : ''
  const abstractUsed = apiAbstract || pageAbstract
  const abstractSource = apiAbstract ? 'api' : pageAbstract ? 'page' : 'none'
  const pageForMatch = page?.ok ? clip(page.markdown ?? page.page?.markdown ?? '', 60000) : ''
  const coverage = assessCoverage(plan, {
    title: paper.title,
    abstract: abstractUsed,
    page: pageForMatch,
  })
  const yearCheck = yearConstraint(paper, plan)
  const evidenceAvailable = Boolean(abstractUsed || (page?.ok && pageForMatch))
  const ruleVerdict = unplanned ? 'unplanned' : ruleVerdictOf(coverage, evidenceAvailable)
  const pageInfo = page
    ? {
      fetched: true,
      url: page.finalUrl ?? page.url ?? urls[0] ?? null,
      statusCode: page.statusCode ?? null,
      via: page.via ?? null,
      cached: Boolean(page.cached),
      truncated: Boolean(page.truncated),
      markdownChars: page.markdown?.length ?? 0,
      pageFile: page.pageFile ?? null,
      title: page.page?.title ?? null,
      abstractFound: Boolean(pageAbstract),
    }
    : {
      fetched: false,
      attempts,
      ...(urls.length === 0 ? { error: '没有可抓取的落地页链接' } : {}),
    }

  return {
    ref: paper.ref,
    id: paper.id,
    title: paper.title,
    authors: (paper.authors ?? []).slice(0, 12),
    year: paper.year ?? null,
    venue: paper.venue ?? null,
    doi: paper.doi ?? null,
    url: paper.url ?? null,
    abstractUsed: clip(abstractUsed, 2600),
    abstractSource,
    abstractChars: abstractUsed.length,
    page: pageInfo,
    coverage: {
      total: coverage.total,
      covered: coverage.covered,
      complete: coverage.complete,
      label: coverageLabel(coverage),
      concepts: coverage.concepts.map(concept => ({
        label: concept.label,
        covered: concept.covered,
        matchedTerms: concept.matchedTerms,
        evidence: concept.evidence,
      })),
    },
    ruleVerdict,
    yearConstraint: yearCheck,
    notes: [
      ...(unplanned ? ['导入题录没有 QueryPlan：这里只提供题名/摘要/页面证据，请自行判断相关性，不按概念覆盖自动评分。'] : []),
      ...(page ? [] : ['页面未抓取或抓取失败：判定主要基于题名与摘要']),
      ...yearCheck.notes,
      ...(!unplanned && ruleVerdict === 'insufficient' ? ['缺少可判断的摘要/页面；请标记为待验证，不要直接判为不相关'] : []),
    ],
  }
}

export async function screenCandidates(record, refs, options) {
  const wanted = refs && refs.length > 0
    ? [...new Set(refs)].slice(0, 8)
    : record.candidates.slice(0, Math.min(5, record.candidates.length)).map(item => item.ref)
  const byRef = new Map(record.candidates.map(candidate => [candidate.ref, candidate]))
  const missing = wanted.filter(ref => !byRef.has(ref))
  if (missing.length > 0) throw new Error(`找不到候选 ref：${missing.join(', ')}。请使用 lit_search 返回的 ref。`)
  const selected = wanted.map(ref => byRef.get(ref))
  const results = await mapLimit(selected, 3, async (paper) => screenPaper(paper, record.plan, options))
  return { searchId: record.searchId, results }
}
