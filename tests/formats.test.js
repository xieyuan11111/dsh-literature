import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildImportRecord,
  dedupeImportedPapers,
  detectImportFormat,
  normalizeExportFormat,
  parseBibtex,
  parseCslJson,
  parseCsv,
  parseImportedText,
  parseRis,
  serializeExport,
  toBibtex,
  toCsv,
  toRis,
} from '../src/formats.js'

const items = [
  {
    id: 'doi:10.1136/bmj.n71', type: 'article', title: 'PRISMA 2020: An & Updated Guideline',
    authors: ['Page MJ', 'McKenzie JE'], year: 2021, venue: 'BMJ', doi: '10.1136/bmj.n71',
    pmid: '33782057', url: 'https://doi.org/10.1136/bmj.n71', abstract: 'Background & methods.',
    tags: ['reporting guideline', 'systematic review'], summary: 'Summary text', notes: 'Note text',
  },
  {
    id: 'arxiv:2401.12345', type: 'preprint', title: 'A Preprint With {Braces} and_underscore',
    authors: ['Doe Jane', 'Roe, Richard'], year: 2024, venue: 'bioRxiv', arxivId: '2401.12345',
    url: 'https://arxiv.org/abs/2401.12345', abstract: 'Preprint abstract.',
  },
]

test('export formats serialize search/KB items and normalize format aliases', () => {
  assert.equal(normalizeExportFormat('BibTeX'), 'bibtex')
  assert.equal(normalizeExportFormat('csl-json'), 'csljson')
  assert.equal(normalizeExportFormat('md'), 'markdown')
  assert.equal(normalizeExportFormat('docx'), null)
  assert.equal(normalizeExportFormat('RIS'), 'ris')
  const bib = serializeExport(items, 'bibtex')
  assert.equal(bib.format, 'bibtex')
  assert.equal(bib.count, 2)
  assert.match(bib.text, /@article\{page2021prisma2020/u)
  assert.match(bib.text, /author = \{Page, MJ and McKenzie, JE\}/u)
  assert.match(bib.text, /An \\& Updated Guideline/u)
  assert.match(bib.text, /@misc\{/u)
  assert.match(bib.text, /eprint = \{2401\.12345\}/u)
  assert.match(bib.text, /note = \{Summary text Note text\}/u)
  const ris = toRis(items)
  assert.match(ris, /^TY {2}- JOUR/mu)
  assert.match(ris, /^AU {2}- Page, MJ/mu)
  assert.match(ris, /^TI {2}- PRISMA 2020/mu)
  assert.match(ris, /^KW {2}- reporting guideline/mu)
  assert.match(ris, /^N1 {2}- Summary text/mu)
  assert.match(ris, /^ER {2}- /mu)
  const csl = JSON.parse(serializeExport(items, 'csljson').text)
  assert.equal(csl.length, 2)
  assert.equal(csl[0].type, 'article-journal')
  assert.deepEqual(csl[0].author[0], { family: 'Page', given: 'MJ' })
  assert.equal(csl[1].type, 'preprint')
  assert.equal(csl[1].arXiv, '2401.12345')
  assert.equal(csl[0].note, 'Summary text\n\nNote text')
  const csv = toCsv(items)
  assert.match(csv, /^id,title,authors,year,venue,doi,pmid/u)
  assert.match(csv, /,PRISMA 2020: An & Updated Guideline,/u)
  assert.match(csv, /,Page MJ; McKenzie JE,/u)
  assert.match(csv, /"Doe Jane; Roe, Richard"/u)
  const md = serializeExport(items, 'markdown', { name: 'Test export', generatedAt: '2026-12-24T00:00:00Z' }).text
  assert.match(md, /^# Test export/mu)
  assert.match(md, /共 2 条/u)
  assert.match(md, /## 1\. PRISMA 2020/u)
  assert.match(md, /- 总结：Summary text/u)
  assert.match(md, /- 笔记：Note text/u)
  assert.throws(() => serializeExport(items, 'pdf'), /不支持的导出格式/u)
})

test('BibTeX round-trip preserves core metadata, tags, notes and arXiv preprints', () => {
  const bib = toBibtex(items)
  const papers = parseBibtex(bib)
  assert.equal(papers.length, 2)
  const first = papers[0]
  assert.equal(first.title, 'PRISMA 2020: An & Updated Guideline')
  assert.equal(first.doi, '10.1136/bmj.n71')
  assert.equal(first.year, 2021)
  assert.equal(first.venue, 'BMJ')
  assert.equal(first.pmid, '33782057')
  assert.deepEqual(first.authors, ['Page, MJ', 'McKenzie, JE'])
  assert.deepEqual(first.tags, ['reporting guideline', 'systematic review'])
  assert.match(first.notes, /Summary text/u)
  assert.match(first.notes, /Note text/u)
  const second = papers[1]
  assert.equal(second.arxivId, '2401.12345')
  assert.equal(second.type, 'preprint')
  assert.equal(second.venue, 'bioRxiv')
  assert.equal(second.title, 'A Preprint With Braces and_underscore')
  assert.equal(detectImportFormat('x.bib', ''), 'bibtex')
  assert.equal(parseImportedText(bib, 'auto', 'saved.bib')[0].doi, '10.1136/bmj.n71')
})

test('RIS round-trip preserves records, types, authors, tags and notes', () => {
  const ris = toRis(items)
  const papers = parseRis(ris)
  assert.equal(papers.length, 2)
  assert.equal(papers[0].title, 'PRISMA 2020: An & Updated Guideline')
  assert.equal(papers[0].doi, '10.1136/bmj.n71')
  assert.equal(papers[0].pmid, '33782057')
  assert.equal(papers[0].year, 2021)
  assert.equal(papers[0].venue, 'BMJ')
  assert.deepEqual(papers[0].authors, ['Page, MJ', 'McKenzie, JE'])
  assert.deepEqual(papers[0].tags, ['reporting guideline', 'systematic review'])
  assert.match(papers[0].notes, /Summary text/u)
  assert.equal(papers[1].type, 'preprint')
  assert.equal(papers[1].arxivId, '2401.12345')
  assert.equal(parseRis(ris + '\nTY  - JOUR\nTI  - Third\nER  - \n').length, 3)
  assert.equal(detectImportFormat('export.ris', 'TY  - JOUR'), 'ris')
})

test('CSL-JSON and CSV round-trips handle authors, multiline notes and quoted fields', () => {
  const csl = JSON.parse(serializeExport(items, 'csljson').text)
  const cslPapers = parseCslJson(csl)
  assert.equal(cslPapers.length, 2)
  assert.equal(cslPapers[0].doi, '10.1136/bmj.n71')
  assert.equal(cslPapers[0].venue, 'BMJ')
  assert.equal(cslPapers[0].year, 2021)
  assert.equal(cslPapers[0].authors[0], 'MJ Page')
  assert.deepEqual(cslPapers[0].tags, ['reporting guideline', 'systematic review'])
  assert.match(cslPapers[0].notes, /Summary text/u)
  assert.equal(cslPapers[1].type, 'preprint')
  assert.equal(cslPapers[1].arxivId, '2401.12345')
  assert.equal(detectImportFormat('saved.json', '[{"title":"x"}]'), 'csljson')

  const csv = toCsv([
    { ...items[0], title: 'A "Quoted" Title, With Comma', notes: 'line one\nline two', summary: 'Summary, with comma' },
  ])
  const csvPapers = parseCsv(csv)
  assert.equal(csvPapers.length, 1)
  assert.equal(csvPapers[0].title, 'A "Quoted" Title, With Comma')
  assert.equal(csvPapers[0].authors[0], 'Page MJ')
  assert.deepEqual(csvPapers[0].tags, ['reporting guideline', 'systematic review'])
  assert.equal(csvPapers[0].summary, 'Summary, with comma')
  assert.equal(csvPapers[0].notes, 'line one\nline two')
  assert.equal(detectImportFormat('custom.csv', 'Title,Authors,Year\nX,Y,2020'), 'csv')
  assert.throws(() => detectImportFormat('unknown.txt', 'plain words'), /无法识别/u)
})

test('dedupe and buildImportRecord make screening-ready candidates with refs', () => {
  const base = {
    id: 'doi:10.1000/a', title: 'First paper', authors: ['Doe Jane'], year: 2024, venue: 'Journal',
    doi: '10.1000/a', tags: ['t1'], notes: null, abstract: 'Abstract A',
  }
  const duplicate = { ...base, id: 'doi:10.1000/A', tags: ['t2'], notes: 'duplicate note' }
  const other = { ...base, id: 'doi:10.1000/b', title: 'Second paper', doi: '10.1000/b', tags: [] }
  const deduped = dedupeImportedPapers([base, duplicate, other])
  assert.equal(deduped.papers.length, 2)
  assert.equal(deduped.removed, 1)
  assert.deepEqual(deduped.papers[0].tags, ['t1', 't2'])
  const built = buildImportRecord({ papers: [base, duplicate, other], name: 'My import', origin: 'import', searchId: 'imp_test', createdAt: '2026-12-24T00:00:00Z' })
  assert.equal(built.record.searchId, 'imp_test')
  assert.equal(built.duplicatesRemoved, 1)
  assert.equal(built.record.kind, 'import')
  assert.equal(built.record.plan.unplanned, true)
  assert.deepEqual(built.record.candidates.map(candidate => candidate.ref), ['c1', 'c2'])
  assert.deepEqual(built.record.candidates[0].sources, ['import'])
  assert.equal(built.record.candidates[0].coverage, null)
  assert.match(buildImportRecord({ papers: [base], name: 'auto id' }).record.searchId, /^imp[a-f0-9]+$/u)
})
