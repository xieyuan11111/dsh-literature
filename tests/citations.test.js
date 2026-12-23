import test from 'node:test'
import assert from 'node:assert/strict'
import { internals } from '../index.js'
import {
  citationInternals,
  parseCitationIdentifier,
  resolveOpenAlexWork,
  searchCitations,
} from '../src/citations.js'
import { HttpError } from '../src/util.js'

function work(id, title, year, cited, extra = {}) {
  return {
    id: `https://openalex.org/${id}`,
    doi: `https://doi.org/10.1000/${id.toLowerCase()}`,
    display_name: title,
    title,
    publication_year: year,
    publication_date: `${year}-01-01`,
    authorships: [{ author: { display_name: 'Ada Example' } }, { author: { display_name: 'Ben Example' } }],
    primary_location: { landing_page_url: `https://example.org/${id}`, source: { display_name: 'Journal of Examples' } },
    abstract_inverted_index: { Study: [0], of: [1], examples: [2] },
    cited_by_count: cited,
    referenced_works: [],
    referenced_works_count: 0,
    type: 'article',
    open_access: { is_oa: false },
    best_oa_location: null,
    ids: {},
    ...extra,
  }
}

test('citation identifiers accept DOI/PMID/OpenAlex/arXiv/candidate prefixes and title fallback', () => {
  assert.deepEqual(parseCitationIdentifier('doi:10.1000/ABC'), { kind: 'doi', value: '10.1000/abc' })
  assert.deepEqual(parseCitationIdentifier('https://doi.org/10.1000/ABC'), { kind: 'doi', value: '10.1000/abc' })
  assert.deepEqual(parseCitationIdentifier('pmid:12345'), { kind: 'pmid', value: '12345' })
  assert.deepEqual(parseCitationIdentifier('https://pubmed.ncbi.nlm.nih.gov/12345/'), { kind: 'pmid', value: '12345' })
  assert.deepEqual(parseCitationIdentifier('https://openalex.org/W12345'), { kind: 'openalex', value: 'W12345' })
  assert.deepEqual(parseCitationIdentifier('openalex:W12345'), { kind: 'openalex', value: 'W12345' })
  assert.deepEqual(parseCitationIdentifier('arxiv:2401.12345v2'), { kind: 'arxiv', value: '2401.12345' })
  assert.deepEqual(parseCitationIdentifier('paper:doi:10.1000/abc'), { kind: 'doi', value: '10.1000/abc' })
  assert.deepEqual(parseCitationIdentifier('Attention Is All You Need'), { kind: 'title', value: 'Attention Is All You Need' })
  assert.throws(() => parseCitationIdentifier('   '), /id 不能为空/u)
  assert.throws(() => parseCitationIdentifier('https://example.org/not-a-paper'), /无法从该 URL 识别/u)
})

test('searchCitations returns seed, ranked references and forward citations from one request flow', async () => {
  const requests = []
  const seedWork = work('W100', 'A seed paper', 2020, 42, {
    referenced_works: ['https://openalex.org/W201', 'https://openalex.org/W202', 'https://openalex.org/W203'],
    referenced_works_count: 3,
  })
  const references = [
    work('W201', 'Old highly cited foundation', 2005, 500),
    work('W202', 'Recent moderately cited paper', 2023, 20),
    work('W203', 'Another recent paper', 2024, 20),
  ]
  const citing = [
    work('W301', 'Highly cited follow-up', 2022, 250),
    work('W302', 'Less cited follow-up', 2024, 5),
  ]
  const request = async (url) => {
    requests.push(url)
    if (url.includes('/works/https://doi.org/10.1000/abc?')) return { data: seedWork }
    if (url.includes('filter=cites%3AW100') || url.includes('filter=cites:W100')) {
      return { data: { meta: { count: 57 }, results: citing } }
    }
    if (url.includes('filter=openalex_id')) return { data: { meta: { count: 3 }, results: references } }
    throw new Error(`unexpected url ${url}`)
  }
  const result = await searchCitations(
    { id: 'doi:10.1000/ABC', direction: 'both', limit: 2, sort: 'cited' },
    { request, email: 'test@example.org', apiKey: 'test-openalex-key' },
  )
  assert.equal(result.ok, true)
  assert.equal(result.source, 'OpenAlex')
  assert.equal(result.resolvedBy, 'doi')
  assert.equal(result.seed.title, 'A seed paper')
  assert.equal(result.seed.openalexId, 'W100')
  assert.equal(result.seed.doi, '10.1000/w100')
  assert.equal(result.seed.citedByCount, 42)
  assert.equal(result.seed.referencedWorksCount, 3)
  assert.equal(result.references.total, 3)
  assert.equal(result.references.returned, 2)
  assert.deepEqual(result.references.items.map(item => item.openalexId), ['W201', 'W202'])
  assert.equal(result.references.items[0].citedByCount, 500)
  assert.equal(result.references.items[0].abstractSnippet, 'Study of examples')
  assert.equal(result.citations.total, 57)
  assert.deepEqual(result.citations.items.map(item => item.openalexId), ['W301', 'W302'])
  assert.equal(result.citations.returned, 2)
  const citationUrl = requests.find(url => url.includes('filter=cites'))
  assert.match(citationUrl, /sort=cited_by_count%3Adesc/u)
  assert.match(citationUrl, /per-page=2/u)
  assert.match(requests[0], /mailto=test%40example\.org/u)
  assert.match(requests[0], /api_key=test-openalex-key/u)
  assert.ok(!JSON.stringify(result).includes('test-openalex-key'))
  assert.ok(result.notices.some(notice => notice.includes('OpenAlex')))
  assert.match(internals.renderCitationValue(result)[0].text, /参考文献（它引用了谁）/u)
  assert.match(internals.renderCitationValue(result)[0].text, /引用它的论文（谁引用了它）/u)
  assert.match(internals.renderCitationValue(result)[0].text, /Old highly cited foundation/u)
})

test('direction references skips the citing query and newest sort uses publication dates', async () => {
  const requests = []
  const seedWork = work('W100', 'Seed', 2020, 3, {
    referenced_works: ['https://openalex.org/W201', 'https://openalex.org/W202'],
    referenced_works_count: 2,
  })
  const older = work('W201', 'Older', 2015, 100)
  const newer = work('W202', 'Newer', 2024, 1)
  const request = async (url) => {
    requests.push(url)
    if (url.includes('/works/W100?')) return { data: seedWork }
    if (url.includes('filter=openalex_id')) return { data: { results: [older, newer] } }
    throw new Error(`unexpected url ${url}`)
  }
  const result = await searchCitations({ id: 'openalex:W100', direction: 'references', limit: 1, sort: 'newest' }, { request })
  assert.equal(result.citations, undefined)
  assert.equal(result.references.total, 2)
  assert.equal(result.references.items[0].title, 'Newer')
  assert.ok(!requests.some(url => url.includes('filter=cites')))
  assert.equal(result.references.scanned, 2)
  assert.equal(result.references.scanTruncated, false)
})

test('title fallback resolves a seed and 404 produces an input error; sort and limit validate', async () => {
  const seedWork = work('W999', 'Attention Is All You Need', 2017, 100)
  const request = async (url) => {
    if (url.includes('/works?search=')) return { data: { meta: { count: 1 }, results: [seedWork] } }
    if (url.includes('filter=cites')) return { data: { meta: { count: 0 }, results: [] } }
    throw new Error(`unexpected url ${url}`)
  }
  const result = await searchCitations({ id: 'Attention Is All You Need', direction: 'citations', sort: 'newest' }, { request })
  assert.equal(result.resolvedBy, 'title-search')
  assert.equal(result.seed.openalexId, 'W999')
  assert.equal(result.citations.total, 0)
  assert.equal(result.citations.returned, 0)
  assert.match(internals.renderCitationValue(result)[0].text, /通过标题匹配/u)
  await assert.rejects(() => resolveOpenAlexWork('doi:10.1000/missing', { request: async () => { throw new HttpError(404, 'Not Found') } }), /OpenAlex 未找到/u)
  await assert.rejects(() => searchCitations({ id: 'doi:10.1000/x', limit: 0 }, { request }), /1–25/u)
  await assert.rejects(() => searchCitations({ id: 'doi:10.1000/x', sort: 'hot' }, { request }), /sort 只能是/u)
  await assert.rejects(() => searchCitations({ id: 'doi:10.1000/x', direction: 'sideways' }, { request }), /direction 只能是/u)
  assert.equal(citationInternals.normalizeLimit(undefined), 8)
})
