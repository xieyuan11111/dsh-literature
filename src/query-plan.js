// QueryPlan: the structured object that drives both retrieval and the
// evidence-based screening pass. Groups are ANDed; synonyms inside one group
// are ORed. The caller (the agent, guided by the bundled skill) supplies the
// bilingual expansions; this module validates, compiles and checks them.

import {
  collapseWhitespace,
  hasCjk,
  uniqueStrings,
  clip,
} from './util.js'

const MAX_CONCEPTS = 8
const MAX_TERMS_PER_CONCEPT = 12
const MAX_QUERY_TERMS_PER_CONCEPT = 7

function toTermList(value) {
  if (Array.isArray(value)) return value.flatMap(v => toTermList(v))
  if (typeof value === 'string') return [value]
  return []
}

/**
 * @param {object} input Tool arguments: question, concepts, exclude, yearFrom, yearTo.
 * @returns {{question: string, concepts: Array<{label: string, terms: string[]}>, exclude: string[], yearFrom: number|null, yearTo: number|null}}
 */
export function normalizeQueryPlan(input = {}) {
  const concepts = []
  for (const rawConcept of Array.isArray(input.concepts) ? input.concepts.slice(0, MAX_CONCEPTS) : []) {
    const raw = typeof rawConcept === 'string' ? { label: rawConcept, terms: [rawConcept] } : rawConcept
    if (!raw || typeof raw !== 'object') continue
    const terms = uniqueStrings(toTermList(raw.terms).map(collapseWhitespace).filter(Boolean))
      .slice(0, MAX_TERMS_PER_CONCEPT)
    if (terms.length === 0) continue
    const label = collapseWhitespace(raw.label) || terms[0]
    concepts.push({ label, terms })
  }
  if (concepts.length === 0) {
    throw new Error('concepts 不能为空：请先拆分研究问题，并为每个概念组提供中英文同义词。')
  }
  const question = collapseWhitespace(input.question) || concepts.map(c => c.label).join(' / ')
  const exclude = uniqueStrings(toTermList(input.exclude).map(collapseWhitespace).filter(Boolean)).slice(0, 10)

  let yearFrom = normalizeYear(input.yearFrom)
  let yearTo = normalizeYear(input.yearTo)
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    throw new Error('yearFrom 不能大于 yearTo。')
  }
  return { question, concepts, exclude, yearFrom, yearTo }
}

function normalizeYear(value) {
  if (value === undefined || value === null || value === '') return null
  const year = typeof value === 'number' ? value : Number.parseInt(String(value).trim(), 10)
  if (!Number.isInteger(year) || year < 1000 || year > 3000) {
    throw new Error('年份必须是 1000 到 3000 之间的整数。')
  }
  return year
}

export function planSummary(plan) {
  const lines = [`研究问题：${plan.question}`]
  plan.concepts.forEach((concept, index) => {
    lines.push(`  概念 ${index + 1}「${concept.label}」：${concept.terms.join(' | ')}`)
  })
  if (plan.exclude.length > 0) lines.push(`排除：${plan.exclude.join(' | ')}`)
  const constraints = []
  if (plan.yearFrom !== null) constraints.push(`起始 ${plan.yearFrom}`)
  if (plan.yearTo !== null) constraints.push(`截止 ${plan.yearTo}`)
  if (constraints.length > 0) lines.push(`年份：${constraints.join('，')}`)
  return lines.join('\n')
}

/** Prefer Latin-script terms for databases with mostly English metadata. */
export function coreTerms(concept, includeCjk = false) {
  if (includeCjk) return concept.terms
  const latin = concept.terms.filter(term => !hasCjk(term))
  return latin.length > 0 ? latin : concept.terms
}

function safeQuoted(term) {
  return term.replace(/["“”]/gu, ' ').replace(/\s+/gu, ' ').trim()
}

function quotedGroup(terms, field = '') {
  const rendered = terms.map(term => `${field ? `${field}:` : ''}"${safeQuoted(term)}"`)
  return `(${rendered.join(' OR ')})`
}

function booleanCore(plan, kind) {
  const includeCjk = kind === 'openalex' || kind === 'semanticscholar'
  const groups = plan.concepts.map(concept => {
    const terms = coreTerms(concept, includeCjk).slice(0, MAX_QUERY_TERMS_PER_CONCEPT)
    if (kind === 'arxiv') return quotedGroup(terms, 'all')
    if (kind === 'pubmed') return `(${terms.map(term => `"${safeQuoted(term)}"[tiab]`).join(' OR ')})`
    if (kind === 'europepmc') return quotedGroup(terms, 'TITLE_ABS')
    return quotedGroup(terms)
  })
  let query = groups.join(' AND ')

  const excludes = plan.exclude.slice(0, 4).map(safeQuoted).filter(Boolean)
  if (excludes.length > 0) {
    if (kind === 'arxiv') {
      for (const term of excludes) query += ` ANDNOT all:"${term}"`
    } else if (kind === 'pubmed') {
      query += ` NOT (${excludes.map(term => `"${term}"[tiab]`).join(' OR ')})`
    } else if (kind === 'europepmc') {
      query += ` NOT ${quotedGroup(excludes, 'TITLE_ABS')}`
    }
  }
  return query
}

/** Natural-language query from the first term of each group (Latin preferred). */
export function naturalPrimaryQuery(plan) {
  return plan.concepts
    .map(concept => coreTerms(concept)[0] ?? concept.label)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/** Broader web query: several synonyms from every group, kept in one language. */
function webTermBag(plan, language) {
  const terms = []
  for (const concept of plan.concepts) {
    const matching = concept.terms.filter(term => language === 'zh' ? hasCjk(term) : !hasCjk(term))
    const chosen = (matching.length > 0 ? matching : concept.terms).slice(0, 3)
    terms.push(...chosen)
  }
  return uniqueStrings(terms).join(' ')
}

/**
 * Compile one normalized plan for every source. Returned query strings are
 * already encoded by the adapter when placed in URLs.
 */
export function compileSourceQueries(plan) {
  const englishWeb = webTermBag(plan, 'en')
  const chineseWeb = webTermBag(plan, 'zh')
  const web = []
  if (englishWeb) web.push(englishWeb)
  if (chineseWeb && chineseWeb.toLowerCase() !== englishWeb.toLowerCase()) web.push(chineseWeb)
  const natural = naturalPrimaryQuery(plan)
  const europePmc = booleanCore(plan, 'europepmc')
  return {
    arxiv: [booleanCore(plan, 'arxiv')],
    pubmed: [booleanCore(plan, 'pubmed')],
    europepmc: [europePmc],
    biorxiv: [europePmc],
    medrxiv: [europePmc],
    openalex: [booleanCore(plan, 'openalex')],
    semanticscholar: [natural],
    crossref: [natural],
    dblp: [natural],
    dsh: web,
    tavily: web,
    searxng: web,
    google_scholar: web,
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Build a forgiving term matcher: flexible whitespace/hyphenation, plural
 * suffix for Latin terms, word-ish boundaries for Latin acronyms. CJK terms
 * use plain substring matching.
 */
export function termMatcher(term) {
  const cleaned = collapseWhitespace(term).replace(/^["'“”]+|["'“”]+$/gu, '')
  if (cleaned.length < 2) return null
  const parts = cleaned.split(/[\s\-‐–—]+/u).filter(Boolean).map(escapeRegExp)
  if (parts.length === 0) return null
  const body = parts.join('[\\s\\-_‐–—]+')
  const latin = !hasCjk(cleaned) && /[a-z0-9]$/iu.test(cleaned)
  const left = latin ? '(?<![\\p{L}\\p{N}])' : ''
  const right = latin ? '(?![\\p{L}\\p{N}])' : ''
  const plural = latin && !/[sx]$/iu.test(cleaned) ? '(?:s|es)?' : ''
  return new RegExp(`${left}${body}${plural}${right}`, 'iu')
}

/** Return matched term metadata for one concept without building evidence. */
export function matchConceptTerms(text, terms) {
  const haystack = String(text ?? '')
  const matched = []
  for (const term of terms) {
    const regex = termMatcher(term)
    if (!regex) continue
    const found = regex.exec(haystack)
    if (found) matched.push({ term, index: found.index, length: found[0].length })
  }
  return matched
}

function evidenceAround(text, index, length, radius = 170) {
  if (index < 0) return ''
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + length + radius)
  const before = text.slice(start, index)
  const after = text.slice(index + length, end)
  const quote = collapseWhitespace(`${before}[${text.slice(index, index + length)}]${after}`)
  return `${start > 0 ? '…' : ''}${quote}${end < text.length ? '…' : ''}`
}

/**
 * Coverage of the plan's concept groups in one text. Evidence quotes are
 * returned separately per concept, with the source field when available.
 */
export function assessCoverage(plan, fields = {}) {
  const candidates = [
    ['page', fields.page],
    ['abstract', fields.abstract],
    ['title', fields.title],
  ].filter(([, text]) => typeof text === 'string' && text.trim().length > 0)

  const details = plan.concepts.map((concept) => {
    const allMatched = new Map()
    let evidence = null
    for (const [source, text] of candidates) {
      const matches = matchConceptTerms(text, concept.terms)
      for (const match of matches) {
        if (!allMatched.has(match.term)) allMatched.set(match.term, source)
      }
      if (!evidence && matches.length > 0) {
        const first = matches.reduce((a, b) => a.index <= b.index ? a : b)
        evidence = {
          source,
          term: first.term,
          quote: evidenceAround(text, first.index, first.length),
        }
      }
    }
    const matchedTerms = [...allMatched.keys()]
    return {
      label: concept.label,
      covered: matchedTerms.length > 0,
      matchedTerms: matchedTerms.slice(0, 6),
      evidence,
    }
  })

  const covered = details.filter(item => item.covered).length
  return {
    total: details.length,
    covered,
    complete: covered === details.length,
    concepts: details,
  }
}

/** Lightweight count used for pre-ranking search candidates. */
export function quickCoverage(plan, text) {
  const details = plan.concepts.map((concept) => ({
    covered: matchConceptTerms(text, concept.terms).length > 0,
  }))
  const covered = details.filter(item => item.covered).length
  return { covered, total: details.length, complete: covered === details.length }
}

export function coverageLabel(coverage) {
  if (!coverage) return ''
  if (coverage.covered === coverage.total) return '全部概念命中'
  if (coverage.covered > 0) return `${coverage.covered}/${coverage.total} 概念命中`
  return '未命中概念组'
}

export function compactPlanForOutput(plan) {
  return {
    question: plan.question,
    concepts: plan.concepts.map(concept => ({ label: concept.label, terms: concept.terms })),
    ...(plan.exclude.length > 0 ? { exclude: plan.exclude } : {}),
    ...(plan.yearFrom !== null ? { yearFrom: plan.yearFrom } : {}),
    ...(plan.yearTo !== null ? { yearTo: plan.yearTo } : {}),
  }
}

export function clipQuote(quote, max = 420) {
  return clip(quote, max)
}
