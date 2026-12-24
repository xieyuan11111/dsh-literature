import test from 'node:test'
import assert from 'node:assert/strict'
import { internals } from '../index.js'
import { searchCitations } from '../src/citations.js'
import { searchRelated } from '../src/related.js'
import { HttpError } from '../src/util.js'

function oaWork(id, title, year, cited, extra = {}) {
  return {
    id: `https://openalex.org/${id}`, doi: `https://doi.org/10.1000/${id.toLowerCase()}`,
    display_name: title, title, publication_year: year, publication_date: `${year}-01-01`,
    authorships: [{ author: { display_name: 'Ada Example' } }],
    primary_location: { landing_page_url: `https://example.org/${id}`, source: { display_name: 'Open Journal' } },
    abstract_inverted_index: { Related: [0], work: [1] }, cited_by_count: cited,
    referenced_works: [], referenced_works_count: 0, related_works: [], type: 'article',
    open_access: { is_oa: true }, best_oa_location: null, ids: {},
    ...extra,
  }
}

const s2Seed = {
  paperId: 'f4de50b3dc5d1d850d281ef0cfefb80be2af34f2', title: 'A seed paper', year: 2021,
  venue: 'Journal &amp; Test', citationCount: 42, externalIds: { DOI: '10.1000/seed', PubMed: '33782057' },
  url: 'https://www.semanticscholar.org/paper/f4de50b3dc5d1d850d281ef0cfefb80be2af34f2',
  authors: [{ name: 'Ada Example' }], abstract: '<p>S2 abstract.</p>',
  openAccessPdf: { url: 'https://example.org/s2.pdf' },
}

function semanticRequest(url) {
  if (url.includes('/citations?')) {
    return Promise.resolve({
      data: {
        data: [
          {
            contexts: ['We follow <b>seed</b> & methods.', 'Another context.'], intents: ['methodology'], isInfluential: true,
            citingPaper: { paperId: 'c1', title: 'Citing paper one', year: 2024, venue: 'Journal &amp; Test', authors: [{ name: 'Citer One' }], externalIds: { DOI: '10.1000/c1', PubMed: '123' }, url: 'https://www.semanticscholar.org/paper/c1' },
          },
          { contexts: [], intents: [], isInfluential: false, citingPaper: { paperId: 'c2', title: 'No context', year: 2023, externalIds: { ArXiv: '2401.00001' } } },
          { contexts: ['Third snippet'], intents: ['background'], isInfluential: false, citingPaper: { paperId: 'c3', title: 'Citing paper three' } },
        ],
      },
    })
  }
  if (url.includes('/recommendations/v1/papers/forpaper/')) {
    return Promise.resolve({
      data: {
        recommendedPapers: [
          { paperId: 'r1', title: 'Recommended one', year: 2025, venue: 'Rec Journal', citationCount: 100, externalIds: { DOI: '10.1000/r1' }, authors: [{ name: 'Rec Author' }], url: 'https://www.semanticscholar.org/paper/r1' },
          { paperId: 'r2', title: 'Recommended two', year: 2024, citationCount: 5, externalIds: { ArXiv: '2412.00002' } },
        ],
      },
    })
  }
  if (url.includes('/paper/search?')) {
    return Promise.resolve({ data: { data: [s2Seed] } })
  }
  if (url.includes('/graph/v1/paper/')) return Promise.resolve({ data: s2Seed })
  throw new Error(`unexpected S2 url ${url}`)
}

test('lit_citations contexts:true enriches Semantic Scholar snippets without changing OpenAlex counts', async () => {
  const oaRequests = []
  const s2Requests = []
  const seedWork = oaWork('W100', 'A seed paper', 2021, 42, { referenced_works: [], referenced_works_count: 0 })
  const citing = [
    oaWork('W301', 'Citing paper one', 2024, 15),
    oaWork('W302', 'Citing paper two', 2023, 8),
  ]
  const request = async (url) => {
    oaRequests.push(url)
    if (url.includes('/works/https://doi.org/10.1000/seed?')) return { data: seedWork }
    if (url.includes('filter=cites')) return { data: { meta: { count: 57 }, results: citing } }
    throw new Error(`unexpected OA url ${url}`)
  }
  const semantic = async (url) => {
    s2Requests.push(url)
    return semanticRequest(url)
  }
  const result = await searchCitations(
    { id: 'doi:10.1000/seed', direction: 'citations', limit: 2, contexts: true, contextLimit: 3 },
    { request, semanticRequest: semantic, email: 'test@example.org', apiKey: 'oa-key', semanticScholarKey: 's2-key' },
  )
  assert.equal(result.citations.total, 57)
  assert.equal(result.citations.items.length, 2)
  assert.equal(result.citations.items[0].title, 'Citing paper one')
  assert.equal(result.references, undefined)
  assert.equal(result.citationContexts.available, true)
  assert.equal(result.citationContexts.source, 'Semantic Scholar')
  assert.equal(result.citationContexts.total, 42)
  assert.equal(result.citationContexts.sampled, 3)
  assert.equal(result.citationContexts.returned, 2)
  assert.equal(result.citationContexts.items[0].title, 'Citing paper one')
  assert.deepEqual(result.citationContexts.items[0].contexts, ['We follow seed & methods.', 'Another context.'])
  assert.deepEqual(result.citationContexts.items[0].intents, ['methodology'])
  assert.equal(result.citationContexts.items[0].isInfluential, true)
  assert.equal(result.citationContexts.items[0].doi, '10.1000/c1')
  assert.equal(result.citationContexts.items[0].venue, 'Journal & Test')
  assert.equal(result.citationContexts.items[1].isInfluential, false)
  assert.ok(s2Requests.some(url => url.includes('/citations?') && url.includes('limit=3')))
  assert.ok(s2Requests.some(url => url.includes('fields=contexts') && url.includes('isInfluential')))
  assert.ok(s2Requests.some(url => url.includes('/graph/v1/paper/') && !url.includes('/citations?')))
  const text = internals.renderCitationValue(result)[0].text
  assert.match(text, /引文语境（Semantic Scholar/u)
  assert.match(text, /We follow seed & methods\./u)
  assert.match(text, /S2 标记为有影响力引用/u)
  assert.match(text, /引用意图：methodology/u)
  assert.ok(!JSON.stringify(result).includes('s2-key'))
})

test('citation contexts failure is reported without losing OpenAlex citations; default omits S2', async () => {
  const seedWork = oaWork('W100', 'Seed', 2021, 3, { referenced_works: [], referenced_works_count: 0 })
  const citing = [oaWork('W301', 'Citing paper', 2024, 5)]
  const request = async (url) => {
    if (url.includes('/works/https://doi.org/10.1000/seed?')) return { data: seedWork }
    if (url.includes('filter=cites')) return { data: { meta: { count: 1 }, results: citing } }
    throw new Error(`unexpected OA url ${url}`)
  }
  let s2Calls = 0
  const semantic = async () => { s2Calls += 1; throw new HttpError(429, 'Too Many Requests') }
  const blocked = await searchCitations(
    { id: 'doi:10.1000/seed', direction: 'citations', contexts: true, contextLimit: 5 },
    { request, semanticRequest: semantic, semanticScholarKey: 'secret' },
  )
  assert.equal(blocked.citations.total, 1)
  assert.equal(blocked.citationContexts.available, false)
  assert.match(blocked.citationContexts.reason, /HTTP 429.*SEMANTIC_SCHOLAR_API_KEY/u)
  assert.ok(blocked.notices.some(notice => notice.includes('引文语境未取得')))
  assert.match(internals.renderCitationValue(blocked)[0].text, /未取得引文语境/u)
  assert.equal(s2Calls, 1)
  const plain = await searchCitations({ id: 'doi:10.1000/seed', direction: 'citations' }, { request, semanticRequest: semantic })
  assert.equal(s2Calls, 1)
  assert.equal(plain.citationContexts, undefined)
  await assert.rejects(() => searchCitations({ id: 'doi:10.1000/seed', contexts: true, contextLimit: 51 }, { request }), /contextLimit/u)
})

test('lit_related returns OpenAlex related works in source order and Semantic Scholar recommendations', async () => {
  const seedWork = oaWork('W100', 'A seed paper', 2021, 42, {
    related_works: ['https://openalex.org/W203', 'https://openalex.org/W201', 'https://openalex.org/W202'],
  })
  const relatedWorks = [
    oaWork('W202', 'Related two', 2022, 30),
    oaWork('W201', 'Related one', 2020, 20),
  ]
  const oaRequests = []
  const request = async (url) => {
    oaRequests.push(url)
    if (url.includes('/works/https://doi.org/10.1000/seed?')) return { data: seedWork }
    if (url.includes('filter=openalex_id')) return { data: { results: relatedWorks } }
    throw new Error(`unexpected OA url ${url}`)
  }
  const s2Requests = []
  const semantic = async (url) => { s2Requests.push(url); return semanticRequest(url) }
  const result = await searchRelated({ id: 'doi:10.1000/seed', limit: 2 }, { request, semanticRequest: semantic })
  assert.equal(result.ok, true)
  assert.equal(result.action, 'related')
  assert.equal(result.resolvedBy, 'doi')
  assert.equal(result.seed.title, 'A seed paper')
  assert.equal(result.related.available, true)
  assert.equal(result.related.total, 3)
  assert.equal(result.related.scanned, 3)
  assert.equal(result.related.returned, 2)
  assert.deepEqual(result.related.items.map(item => item.openalexId), ['W201', 'W202'])
  assert.equal(result.related.items[0].title, 'Related one')
  assert.equal(result.related.items[0].citedByCount, 20)
  assert.equal(result.related.items[0].abstractSnippet, 'Related work')
  assert.equal(result.recommendations.available, true)
  assert.equal(result.recommendations.returned, 2)
  assert.equal(result.recommendations.items[0].title, 'Recommended one')
  assert.equal(result.recommendations.items[0].doi, '10.1000/r1')
  assert.equal(result.recommendations.items[0].s2Id, 'r1')
  assert.ok(s2Requests.some(url => url.includes('/recommendations/v1/papers/forpaper/f4de50b3dc5d1d850d281ef0cfefb80be2af34f2?fields=')))
  assert.ok(result.notices.some(notice => notice.includes('只用于发现候选')))
  const text = internals.renderRelatedValue(result)[0].text
  assert.match(text, /相关文献（OpenAlex related_works）/u)
  assert.match(text, /推荐文献（Semantic Scholar recommendations）/u)
  assert.match(text, /Recommended one/u)
})

test('lit_related degrades independently: OpenAlex failure still returns S2 recommendations; all failures reject', async () => {
  const oaDown = async () => { throw new HttpError(429, 'Too Many Requests') }
  const semantic = async (url) => semanticRequest(url)
  const result = await searchRelated({ id: 'doi:10.1000/seed', limit: 1 }, { request: oaDown, semanticRequest: semantic })
  assert.equal(result.ok, true)
  assert.equal(result.resolvedBy, 'semantic-scholar')
  assert.equal(result.seed.title, 'A seed paper')
  assert.equal(result.related.available, false)
  assert.match(result.related.reason, /OpenAlex 引文查询失败.*429/u)
  assert.equal(result.recommendations.available, true)
  assert.equal(result.recommendations.returned, 1)
  assert.ok(result.notices.some(notice => notice.includes('OpenAlex 相关文献未取得')))
  const s2Down = async () => { throw new HttpError(429, 'Too Many Requests') }
  await assert.rejects(() => searchRelated({ id: 'doi:10.1000/missing' }, { request: oaDown, semanticRequest: s2Down }), /相关文献查询失败/u)
  const withoutS2 = await searchRelated({ id: 'doi:10.1000/seed', limit: 1 }, { request: async (url) => {
    if (url.includes('filter=openalex_id')) return { data: { results: [] } }
    return { data: oaWork('W100', 'Seed', 2021, 1) }
  }, semanticRequest: s2Down })
  assert.equal(withoutS2.recommendations.available, false)
  assert.match(withoutS2.recommendations.reason, /429/u)
  await assert.rejects(() => searchRelated({ id: 'doi:10.1000/x', limit: 0 }), /limit 必须是 1–25/u)
  await assert.rejects(() => searchRelated({}), /需要 id/u)
})
