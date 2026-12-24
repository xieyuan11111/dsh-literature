import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_ZOTERO_BASE,
  fetchZoteroItems,
  listZoteroCollections,
  zoteroInternals,
  zoteroItemToPaper,
} from '../src/zotero.js'
import { HttpError } from '../src/util.js'

function entry(key, data) {
  return { key, version: 1, data: { key, ...data } }
}

const items = [
  entry('ABCD1234', {
    itemType: 'journalArticle', title: 'A Zotero Journal <i>Article</i>',
    creators: [{ creatorType: 'author', firstName: 'Jane', lastName: 'Doe' }, { creatorType: 'author', name: 'Example Consortium' }],
    date: '2024-05-01', publicationTitle: 'Journal of Tests', DOI: '10.1000/ZOTERO.1',
    url: 'https://example.org/article', abstractNote: '<p>An abstract &amp; details.</p>',
    tags: [{ tag: 'cancer' }, { tag: 'review' }],
    extra: 'PMID: 12345678\nPMCID: PMC1234567\nfunding: ignored',
  }),
  entry('EFGH5678', {
    itemType: 'preprint', title: 'A Zotero Preprint', creators: [{ firstName: 'Alex', lastName: 'Roe' }],
    date: '2025', repository: 'bioRxiv', archiveID: 'arXiv:2401.12345', tags: [],
  }),
  entry('NOTE1234', { itemType: 'note', note: 'Standalone note should not import' }),
  entry('ATTACH12', { itemType: 'attachment', title: 'PDF attachment', contentType: 'application/pdf' }),
]

test('Zotero item normalization keeps bibliographic metadata and skips notes/attachments', () => {
  const paper = zoteroItemToPaper(items[0])
  assert.equal(paper.title, 'A Zotero Journal Article')
  assert.equal(paper.type, 'journalArticle')
  assert.equal(paper.doi, '10.1000/zotero.1')
  assert.equal(paper.pmid, '12345678')
  assert.equal(paper.pmcid, 'PMC1234567')
  assert.equal(paper.year, 2024)
  assert.equal(paper.venue, 'Journal of Tests')
  assert.equal(paper.abstract, 'An abstract & details.')
  assert.deepEqual(paper.authors, ['Jane Doe', 'Example Consortium'])
  assert.deepEqual(paper.tags, ['cancer', 'review'])
  assert.equal(paper.zoteroKey, 'ABCD1234')
  assert.equal(paper.source, 'zotero')
  assert.equal(paper.id, 'doi:10.1000/zotero.1')
  const preprint = zoteroItemToPaper(items[1])
  assert.equal(preprint.type, 'preprint')
  assert.deepEqual(preprint.publicationTypes, ['preprint'])
  assert.equal(preprint.arxivId, '2401.12345')
  assert.equal(preprint.venue, 'bioRxiv')
  assert.equal(preprint.doi, null)
  assert.equal(preprint.url, 'https://arxiv.org/abs/2401.12345')
  assert.equal(zoteroItemToPaper(items[2]), null)
  assert.equal(zoteroItemToPaper(items[3]), null)
  assert.equal(zoteroItemToPaper({ data: { itemType: 'book', title: ' ' } }), null)
  assert.equal(zoteroInternals.parseExtraIdentifiers('PMID: 42\nPMCID: PMC99\narXiv: 2401.00001').pmid, '42')
})

test('Zotero collections and item queries use local API endpoints and filters', async () => {
  const urls = []
  const request = async (url) => {
    urls.push(url)
    if (url.includes('/collections?')) {
      return { data: [{ key: 'COLL1', data: { key: 'COLL1', name: 'My Collection', parentCollection: false }, meta: { numItems: 2 } }], headers: new Headers({ 'total-results': '1' }) }
    }
    if (url.includes('/items/top')) return { data: items, headers: new Headers({ 'total-results': '5' }) }
    throw new Error(`unexpected ${url}`)
  }
  const collections = await listZoteroCollections({ request, limit: 50, start: 0 })
  assert.equal(collections.total, 1)
  assert.equal(collections.returned, 1)
  assert.equal(collections.items[0].key, 'COLL1')
  assert.equal(collections.items[0].name, 'My Collection')
  assert.equal(collections.items[0].itemCount, 2)
  const firstUrl = new URL(urls[0])
  assert.equal(firstUrl.origin + firstUrl.pathname, `${DEFAULT_ZOTERO_BASE}/users/0/collections`)
  assert.equal(firstUrl.searchParams.get('format'), 'json')
  assert.equal(firstUrl.searchParams.get('limit'), '50')

  const fetched = await fetchZoteroItems({ request, collectionKey: 'COLL1', q: 'cancer therapy', tag: 'review', limit: 10, start: 5 })
  assert.equal(fetched.total, 5)
  assert.equal(fetched.rawReturned, 4)
  assert.equal(fetched.returned, 2)
  assert.equal(fetched.items[0].title, 'A Zotero Journal Article')
  assert.equal(fetched.items[1].type, 'preprint')
  const itemUrl = new URL(urls[1])
  assert.equal(itemUrl.pathname, '/api/users/0/collections/COLL1/items/top')
  assert.equal(itemUrl.searchParams.get('q'), 'cancer therapy')
  assert.equal(itemUrl.searchParams.get('tag'), 'review')
  assert.equal(itemUrl.searchParams.get('limit'), '10')
  assert.equal(itemUrl.searchParams.get('start'), '5')
  const all = await fetchZoteroItems({ request, limit: 20 })
  assert.equal(new URL(urls[2]).pathname, '/api/users/0/items/top')
  assert.equal(all.returned, 2)
})

test('Zotero connection and permission errors become actionable messages', async () => {
  await assert.rejects(() => listZoteroCollections({ request: async () => { throw new Error('fetch failed') } }), /无法连接 Zotero 本地 API.*打开 Zotero.*设置 → 高级/u)
  await assert.rejects(() => listZoteroCollections({ request: async () => { throw new HttpError(403, 'Forbidden') } }), /HTTP 403.*允许此计算机上的其他应用程序/u)
  await assert.rejects(() => fetchZoteroItems({ request: async () => { throw new HttpError(404, 'Not Found') }, collectionKey: 'BADKEY' }), /HTTP 404.*collectionKey/u)
  assert.match(zoteroInternals.zoteroConnectionError(new Error('boom'), 'http://127.0.0.1:23119/api').message, /127\.0\.0\.1:23119\/api/u)
})
