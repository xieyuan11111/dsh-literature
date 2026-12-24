import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { internals } from '../index.js'
import {
  fullTextInternals,
  getOpenAccessFullText,
  lookupEuropePmc,
} from '../src/fulltext.js'
import { HttpError } from '../src/util.js'

const bodyText = `${'Full text words and evidence. '.repeat(220)}`
const jatsXml = `<?xml version="1.0"?><article>
  <front><journal-meta><journal-title-group><journal-title>Open Journal</journal-title></journal-title-group></journal-meta>
    <article-meta><title-group><article-title>Test full text</article-title></title-group>
      <abstract><p>Short abstract.</p></abstract></article-meta></front>
  <body><sec><title>Introduction</title><p>${bodyText}</p></sec><sec><title>Results</title><p>Result paragraph.</p></sec></body>
</article>`

function epmcResult(overrides = {}) {
  return {
    id: 'MED/33782057', source: 'MED', pmid: '33782057', pmcid: 'PMC8005924',
    doi: '10.1136/bmj.n71', title: 'Test full text', authorString: 'Page MJ, McKenzie JE.',
    pubYear: '2021', journalTitle: 'BMJ', abstractText: '<p>Abstract</p>',
    isOpenAccess: 'Y', inEPMC: 'Y', hasPDF: 'Y', ...overrides,
  }
}

function openAlexWork() {
  return {
    id: 'https://openalex.org/W555', doi: 'https://doi.org/10.1136/bmj.n71',
    display_name: 'Test full text', publication_year: 2021, publication_date: '2021-03-29',
    authorships: [{ author: { display_name: 'Ada Example' } }],
    primary_location: { landing_page_url: 'https://example.org/article', source: { display_name: 'Open Journal' } },
    locations: [{ is_oa: true, landing_page_url: 'https://example.org/article', pdf_url: 'https://example.org/article.pdf', source: { display_name: 'Open Journal' } }],
    abstract_inverted_index: null, cited_by_count: 10, referenced_works: [], referenced_works_count: 0,
    ids: {}, open_access: { is_oa: true, oa_status: 'gold', oa_url: 'https://example.org/article.pdf' },
    best_oa_location: { is_oa: true, landing_page_url: 'https://example.org/article', pdf_url: 'https://example.org/article.pdf', source: { display_name: 'Open Journal' } },
    language: 'en', type: 'article',
  }
}

test('fulltext retrieves Europe PMC JATS, resolves OA links, caches Markdown and supports refresh', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-lit-fulltext-'))
  try {
    const requests = []
    let xmlCalls = 0
    const requestJson = async (url) => {
      requests.push(url)
      if (url.includes('/europepmc/webservices/rest/search?')) return { data: { resultList: { result: [epmcResult()] } } }
      if (url.includes('api.openalex.org/works/')) return { data: openAlexWork() }
      if (url.includes('api.unpaywall.org/v2/')) {
        return {
          data: {
            is_oa: true, oa_status: 'gold',
            best_oa_location: { url_for_pdf: 'https://unpaywall.example/paper.pdf', url_for_landing_page: 'https://unpaywall.example/paper', host_type: 'publisher', version: 'publishedVersion', license: 'cc-by' },
            oa_locations: [{ url_for_pdf: 'https://unpaywall.example/paper.pdf', url_for_landing_page: 'https://unpaywall.example/paper', host_type: 'publisher', version: 'publishedVersion', license: 'cc-by' }],
          },
        }
      }
      throw new Error(`unexpected ${url}`)
    }
    const requestXml = async (url) => {
      xmlCalls += 1
      assert.match(url, /\/PMC8005924\/fullTextXML$/u)
      return jatsXml
    }
    const options = {
      dataDir, requestJson, requestXml, userAgent: 'test-agent', timeoutMs: 1000,
      email: 'test@example.org', unpaywallEmail: 'test@example.org',
    }
    const result = await getOpenAccessFullText({ id: 'doi:10.1136/bmj.n71' }, options)
    assert.equal(result.ok, true)
    assert.equal(result.fullTextAvailable, true)
    assert.equal(result.paper.title, 'Test full text')
    assert.equal(result.paper.pmcid, 'PMC8005924')
    assert.equal(result.paper.doi, '10.1136/bmj.n71')
    assert.equal(result.openAccess.isOpenAccess, true)
    assert.equal(result.openAccess.oaStatus, 'gold')
    assert.equal(result.openAccess.pdfUrl, 'https://example.org/article.pdf')
    assert.ok(result.openAccess.locations.some(location => location.source === 'Unpaywall' && location.pdfUrl === 'https://unpaywall.example/paper.pdf'))
    assert.equal(result.fullText.cacheHit, false)
    assert.equal(result.fullText.sections[0].title, 'Introduction')
    assert.equal(result.fullText.excerptTruncated, true)
    assert.ok(result.fullText.excerpt.length <= 6001)
    assert.ok(result.fullText.excerpt.endsWith('…'))
    const saved = await readFile(result.fullText.markdownFile, 'utf8')
    assert.match(saved, /^# Test full text/mu)
    assert.match(saved, /## Introduction/u)
    assert.match(saved, /Full text words and evidence/u)
    assert.equal(saved.length, result.fullText.charCount)
    assert.ok(result.fullText.markdownFile.includes('cache'))
    const epmcSearch = requests.find(url => url.includes('/europepmc/webservices/rest/search?'))
    assert.equal(new URL(epmcSearch).searchParams.get('query'), 'DOI:"10.1136/bmj.n71"')
    assert.ok(requests.some(url => url.includes('api.unpaywall.org/v2/') && url.includes('email=test%40example.org')))
    assert.ok(!JSON.stringify(result).includes('test@example.org'))
    assert.equal(xmlCalls, 1)
    assert.match(internals.renderFullTextValue(result)[0].text, /缓存文件/u)
    assert.match(internals.renderFullTextValue(result)[0].text, /全文节选/u)

    const cached = await getOpenAccessFullText({ id: 'doi:10.1136/bmj.n71' }, options)
    assert.equal(cached.fullText.cacheHit, true)
    assert.equal(cached.fullTextAvailable, true)
    assert.equal(xmlCalls, 1)
    const refreshed = await getOpenAccessFullText({ id: 'doi:10.1136/bmj.n71' }, { ...options, refresh: true })
    assert.equal(refreshed.fullText.cacheHit, false)
    assert.equal(xmlCalls, 2)
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('fulltext reports unavailable OA XML and still returns OA links', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-lit-fulltext-'))
  try {
    let xmlCalls = 0
    const requestJson = async (url) => {
      if (url.includes('/europepmc/webservices/rest/search?')) {
        return { data: { resultList: { result: [epmcResult({ pmcid: null, inEPMC: 'N', isOpenAccess: 'N' })] } } }
      }
      if (url.includes('api.openalex.org/works/')) return { data: openAlexWork() }
      throw new Error(`unexpected ${url}`)
    }
    const requestXml = async () => { xmlCalls += 1; throw new HttpError(404, 'Not Found') }
    const none = await getOpenAccessFullText({ id: 'pmid:33782057' }, { dataDir, requestJson, requestXml })
    assert.equal(none.fullTextAvailable, false)
    assert.equal(none.fullText, null)
    assert.match(none.reason, /PMCID/u)
    assert.equal(none.openAccess.isOpenAccess, true)
    assert.equal(xmlCalls, 0)
    assert.match(internals.renderFullTextValue(none)[0].text, /未能提供可解析全文/u)

    const missingXml = await getOpenAccessFullText({ id: 'pmid:33782057' }, {
      dataDir,
      requestJson: async (url) => {
        if (url.includes('/europepmc/webservices/rest/search?')) return { data: { resultList: { result: [epmcResult()] } } }
        if (url.includes('api.openalex.org/works/')) return { data: openAlexWork() }
        throw new Error(`unexpected ${url}`)
      },
      requestXml,
    })
    assert.equal(missingXml.fullTextAvailable, false)
    assert.match(missingXml.reason, /没有 PMC8005924 的可解析/u)
    assert.equal(xmlCalls, 1)
    assert.ok(missingXml.notices.some(notice => notice.includes('不会下载或解析出版商 PDF')))
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('Europe PMC lookup chooses OA record, falls back cleanly and identifier normalization works', async () => {
  const ids = fullTextInternals.normalizePaperIds({ id: 'paper:doi:10.1136/BMJ.N71', pmcid: 'pmc8005924', openalexId: 'https://openalex.org/W123' })
  assert.deepEqual(ids, { doi: '10.1136/bmj.n71', pmid: null, pmcid: 'PMC8005924', arxivId: null, openalexId: 'W123' })
  const records = [
    epmcResult({ source: 'PPR', pmid: null, pmcid: null, inEPMC: 'N' }),
    epmcResult({ pmid: '33782057', pmcid: 'PMC8005924', inEPMC: 'Y' }),
  ]
  const lookup = await lookupEuropePmc({ doi: '10.1136/bmj.n71' }, {
    requestJson: async () => ({ data: { resultList: { result: records } } }),
  })
  assert.equal(lookup.paper.pmcid, 'PMC8005924')
  assert.equal(lookup.epmc.inEPMC, 'Y')
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-lit-fulltext-'))
  try {
    const none = await getOpenAccessFullText({ id: 'doi:10.1000/closed' }, {
      dataDir,
      requestJson: async (url) => {
        if (url.includes('/europepmc/webservices/rest/search?')) return { data: { resultList: { result: [] } } }
        if (url.includes('api.openalex.org/works/')) throw new HttpError(404, 'Not Found')
        throw new Error(`unexpected ${url}`)
      },
      requestXml: async () => { throw new Error('must not be called') },
    })
    assert.equal(none.fullTextAvailable, false)
    assert.match(none.reason, /PMCID/u)
    assert.ok(none.notices.some(notice => notice.includes('OpenAlex 的开放获取位置查询未成功')))
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
