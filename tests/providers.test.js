import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseArxivFeed,
  parseCrossref,
  parseDblp,
  parseEuropePmc,
  parseOpenAlex,
  parsePubmedXml,
  parseSemanticScholar,
  searchArxiv,
  searchDblp,
} from '../src/providers.js'

test('parseArxivFeed extracts metadata and identifiers', () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
    <entry>
      <id>http://arxiv.org/abs/2403.01234v2</id>
      <title>Large Language Models &amp; Academic Writing</title>
      <summary>We study the effect.  It is large.</summary>
      <published>2024-03-02T12:00:00Z</published>
      <author><name>Alice Smith</name></author>
      <author><name>Bob Jones</name></author>
      <arxiv:doi>10.1234/ABC.567</arxiv:doi>
      <link href="https://arxiv.org/abs/2403.01234v2" rel="alternate" type="text/html"/>
      <link title="pdf" href="https://arxiv.org/pdf/2403.01234v2" rel="related" type="application/pdf"/>
    </entry></feed>`
  const papers = parseArxivFeed(xml)
  assert.equal(papers.length, 1)
  assert.equal(papers[0].arxivId, '2403.01234')
  assert.equal(papers[0].title, 'Large Language Models & Academic Writing')
  assert.deepEqual(papers[0].authors, ['Alice Smith', 'Bob Jones'])
  assert.equal(papers[0].doi, '10.1234/abc.567')
  assert.equal(papers[0].url, 'https://arxiv.org/abs/2403.01234')
  assert.equal(papers[0].year, 2024)
})

test('searchArxiv targets the Atom API and returns parsed papers', async () => {
  let requestedUrl = ''
  const fetchImpl = async (url) => {
    requestedUrl = String(url)
    return new Response(`<feed><entry><id>http://arxiv.org/abs/2401.00001v1</id><title>T</title><summary>S</summary><published>2024-01-01T00:00:00Z</published></entry></feed>`)
  }
  const papers = await searchArxiv('all:"x"', { fetchImpl, pace: false, limit: 3, userAgent: 'test' })
  assert.equal(papers.length, 1)
  assert.match(requestedUrl, /export\.arxiv\.org\/api\/query\?/)
  assert.match(requestedUrl, /max_results=3/)
  assert.equal(papers[0].arxivId, '2401.00001')
})

test('parseOpenAlex reconstructs abstracts and merges ids', () => {
  const data = {
    results: [{
      id: 'https://openalex.org/W123',
      doi: 'https://doi.org/10.1000/ABC',
      title: 'A <i>test</i> paper',
      publication_year: 2024,
      authorships: [{ author: { display_name: 'A. Author' } }, { author: { display_name: 'B. Author' } }],
      primary_location: { source: { display_name: 'Journal X' }, landing_page_url: 'https://example.org/x' },
      abstract_inverted_index: { Hello: [0], world: [1] },
      cited_by_count: 5,
      open_access: { is_oa: true, oa_url: 'https://example.org/x.pdf' },
      ids: {
        pmid: 'https://pubmed.ncbi.nlm.nih.gov/12345',
        pmcid: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6789/',
      },
      type: 'article',
    }],
  }
  const [paper] = parseOpenAlex(data)
  assert.equal(paper.openalexId, 'W123')
  assert.equal(paper.doi, '10.1000/abc')
  assert.equal(paper.title, 'A test paper')
  assert.equal(paper.abstract, 'Hello world')
  assert.equal(paper.pmid, '12345')
  assert.equal(paper.pmcid, 'PMC6789')
  assert.equal(paper.venue, 'Journal X')
  assert.equal(paper.citationCount, 5)
  assert.equal(paper.isOpenAccess, true)
})

test('parseCrossref maps a Crossref work', () => {
  const data = { message: { items: [{
    DOI: '10.5555/X',
    title: ['A <jats:i>study</jats:i> &amp; thing'],
    author: [{ given: 'Jane', family: 'Doe' }, { name: 'Consortium' }],
    issued: { 'date-parts': [[2023, 5, 1]] },
    'container-title': ['Journal X'],
    abstract: '<jats:p>We show <b>results</b>.</jats:p>',
    type: 'journal-article',
    URL: 'https://doi.org/10.5555/x',
    'is-referenced-by-count': 7,
  }] } }
  const [paper] = parseCrossref(data)
  assert.equal(paper.doi, '10.5555/x')
  assert.match(paper.title, /A study & thing/)
  assert.deepEqual(paper.authors, ['Jane Doe', 'Consortium'])
  assert.equal(paper.year, 2023)
  assert.equal(paper.venue, 'Journal X')
  assert.match(paper.abstract, /We show results/)
  assert.equal(paper.citationCount, 7)
})

test('parseSemanticScholar maps external ids and open access', () => {
  const data = { data: [{
    paperId: '0123abcd', title: 'S2 paper', abstract: 'An abstract.', year: 2024,
    venue: 'Venue', authors: [{ name: 'Alice' }], citationCount: 4,
    externalIds: { DOI: '10.1234/xyz', ArXiv: '2401.12345', PubMed: '87654321' },
    openAccessPdf: { url: 'https://example.org/p.pdf' },
    url: 'https://www.semanticscholar.org/paper/0123abcd',
    publicationTypes: ['JournalArticle'], publicationDate: '2024-01-01',
    tldr: { text: 'Short summary' },
  }] }
  const [paper] = parseSemanticScholar(data)
  assert.equal(paper.s2Id, '0123abcd')
  assert.equal(paper.doi, '10.1234/xyz')
  assert.equal(paper.arxivId, '2401.12345')
  assert.equal(paper.pmid, '87654321')
  assert.equal(paper.isOpenAccess, true)
  assert.equal(paper.tldr, 'Short summary')
  assert.equal(paper.rank, 1)
})

test('parsePubmedXml handles structured abstracts, authors and ids', () => {
  const xml = `<PubmedArticleSet><PubmedArticle>
  <MedlineCitation>
    <PMID Version="1">12345</PMID>
    <Article PubModel="Print">
      <Journal><Title>Journal of Tests</Title><JournalIssue><PubDate><Year>2022</Year></PubDate></JournalIssue></Journal>
      <ArticleTitle>A <i>real</i> paper &amp; title</ArticleTitle>
      <Abstract>
        <AbstractText Label="BACKGROUND">First part</AbstractText>
        <AbstractText>Second part</AbstractText>
      </Abstract>
      <AuthorList>
        <Author><LastName>Doe</LastName><ForeName>Jane</ForeName></Author>
        <Author><CollectiveName>Study Group</CollectiveName></Author>
      </AuthorList>
      <Language>eng</Language>
      <PublicationTypeList><PublicationType>Journal Article</PublicationType></PublicationTypeList>
      <ELocationID EIdType="doi">10.1000/XYZ</ELocationID>
    </Article>
  </MedlineCitation>
  <PubmedData><ArticleIdList>
    <ArticleId IdType="pubmed">12345</ArticleId>
    <ArticleId IdType="doi">10.1000/xyz</ArticleId>
    <ArticleId IdType="pmc">PMC123456</ArticleId>
  </ArticleIdList></PubmedData>
</PubmedArticle></PubmedArticleSet>`
  const [paper] = parsePubmedXml(xml)
  assert.equal(paper.pmid, '12345')
  assert.match(paper.title, /A real paper & title/)
  assert.equal(paper.year, 2022)
  assert.equal(paper.venue, 'Journal of Tests')
  assert.match(paper.abstract, /BACKGROUND: First part/)
  assert.match(paper.abstract, /Second part/)
  assert.deepEqual(paper.authors, ['Jane Doe', 'Study Group'])
  assert.equal(paper.doi, '10.1000/xyz')
  assert.equal(paper.pmcid, 'PMC123456')
  assert.equal(paper.url, 'https://pubmed.ncbi.nlm.nih.gov/12345/')
})

test('parseEuropePmc maps its core result shape', () => {
  const data = { resultList: { result: [{
    id: 'MED/12345', source: 'MED', pmid: '12345', pmcid: 'PMC123456',
    doi: '10.1000/XYZ', title: 'EPMC paper', authorString: 'Smith A, Doe B',
    journalTitle: 'J Testing', pubYear: '2024', abstractText: 'An <i>abstract</i>.',
    citedByCount: 9, isOpenAccess: 'Y',
    fullTextUrlList: { fullTextUrl: [{ documentStyle: 'pdf', url: 'https://example.org/a.pdf' }] },
    pubTypeList: { pubType: ['review'] },
  }] } }
  const [paper] = parseEuropePmc(data)
  assert.equal(paper.source, 'europepmc')
  assert.equal(paper.pmid, '12345')
  assert.equal(paper.doi, '10.1000/xyz')
  assert.equal(paper.title, 'EPMC paper')
  assert.equal(paper.abstract, 'An abstract.')
  assert.equal(paper.url, 'https://europepmc.org/article/MED/12345')
  assert.equal(paper.pdfUrl, 'https://example.org/a.pdf')
  assert.equal(paper.isOpenAccess, true)
  assert.deepEqual(paper.authors, ['Smith A', 'Doe B'])
})

test('parseDblp strips trailing period and maps metadata', () => {
  const data = { result: { hits: { '@total': '1', hit: [{
    info: {
      title: 'A DBLP paper.',
      authors: { author: [{ text: 'A One', '@pid': '1/1' }, { text: 'B Two' }] },
      year: '2024', venue: 'NeurIPS', type: 'Conference and Workshop Papers',
      key: 'conf/x/y', doi: '10.1000/abc', ee: 'https://doi.org/10.1000/abc',
      access: 'open', url: 'https://dblp.org/rec/conf/x/y',
    },
  }] } } }
  const [paper] = parseDblp(data)
  assert.equal(paper.title, 'A DBLP paper')
  assert.deepEqual(paper.authors, ['A One', 'B Two'])
  assert.equal(paper.dblpKey, 'conf/x/y')
  assert.equal(paper.doi, '10.1000/abc')
  assert.equal(paper.venue, 'NeurIPS')
  assert.equal(paper.isOpenAccess, true)
  assert.equal(paper.abstract, null)
})

test('searchDblp uses the DSH web.fetch service first and does not touch direct HTTP', async () => {
  const data = { result: { hits: { hit: { info: {
    title: 'A paper.', authors: { author: { text: 'A One' } }, year: '2024', venue: 'NeurIPS', key: 'conf/x/y',
  } } } } }
  let seenUrl = ''
  const webService = {
    async fetch({ url }) {
      seenUrl = url
      return { url, statusCode: 200, truncated: false, body: { kind: 'text', content: JSON.stringify(data) } }
    },
  }
  const papers = await searchDblp('large language model', {
    webService,
    limit: 3,
    fetchImpl: async () => { throw new Error('direct fetch should not be called') },
  })
  assert.equal(papers.length, 1)
  assert.equal(papers[0].title, 'A paper')
  assert.match(seenUrl, /dblp\.org\/search\/publ\/api\?/)
  assert.match(seenUrl, /format=json/)
})
