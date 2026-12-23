import test from 'node:test'
import assert from 'node:assert/strict'
import { parseEuropePmc, providerInternals, searchBiorxiv, searchMedrxiv } from '../src/providers.js'
import { normalizeSourceId } from '../src/util.js'

function preprintResult(overrides = {}) {
  return {
    id: 'PPR1395939', source: 'PPR', title: 'A preprint about <italic>cancer</italic>',
    doi: '10.1101/2026.12.15.774156', authorString: 'Doe J, Roe A, et al.',
    pubYear: '2026', firstPublicationDate: '2026-12-16',
    bookOrReportDetails: { publisher: 'bioRxiv' }, abstractText: '<p>Preprint abstract.</p>',
    isOpenAccess: 'N', inEPMC: 'N', hasPDF: 'N',
    ...overrides,
  }
}

test('parseEuropePmc labels preprint sources, publishers and publication type', () => {
  const bio = parseEuropePmc({ resultList: { result: [preprintResult()] } }, 'biorxiv')[0]
  assert.equal(bio.source, 'biorxiv')
  assert.equal(bio.venue, 'bioRxiv')
  assert.equal(bio.type, 'preprint')
  assert.deepEqual(bio.publicationTypes, ['Preprint'])
  assert.equal(bio.title, 'A preprint about cancer')
  assert.equal(bio.year, 2026)
  assert.deepEqual(bio.authors, ['Doe J', 'Roe A'])
  assert.equal(bio.url, 'https://europepmc.org/article/PPR/PPR1395939')
  assert.equal(bio.doi, '10.1101/2026.12.15.774156')
  const med = parseEuropePmc({ resultList: { result: [preprintResult({ bookOrReportDetails: { publisher: 'medRxiv' } })] } }, 'medrxiv')[0]
  assert.equal(med.source, 'medrxiv')
  assert.equal(med.venue, 'medRxiv')
  assert.equal(normalizeSourceId('bioRxiv'), 'biorxiv')
  assert.equal(normalizeSourceId('medRxiv'), 'medrxiv')
})

test('preprint search adapters constrain Europe PMC to the selected publisher', async () => {
  const urls = []
  const fetchImpl = async (url) => {
    urls.push(url)
    return new Response(JSON.stringify({ resultList: { result: [preprintResult()] } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  const query = '(TITLE_ABS:"cancer" OR TITLE_ABS:"tumor") AND TITLE_ABS:"model"'
  const bio = await searchBiorxiv(query, { limit: 3, fetchImpl })
  const med = await searchMedrxiv(query, { limit: 2, fetchImpl })
  assert.equal(bio.length, 1)
  assert.equal(bio[0].source, 'biorxiv')
  assert.equal(med[0].source, 'medrxiv')
  const bioParams = new URL(urls[0]).searchParams
  assert.equal(bioParams.get('query'), `SRC:PPR AND PUBLISHER:"bioRxiv" AND (${query})`)
  assert.equal(bioParams.get('pageSize'), '3')
  assert.equal(bioParams.get('resultType'), 'core')
  assert.match(new URL(urls[1]).searchParams.get('query'), /PUBLISHER:"medRxiv"/u)
  assert.equal(providerInternals.searchBiorxiv, searchBiorxiv)
  assert.equal(providerInternals.searchMedrxiv, searchMedrxiv)
})
