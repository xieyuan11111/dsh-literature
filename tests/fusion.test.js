import test from 'node:test'
import assert from 'node:assert/strict'
import { fuseAndRank, mergePapers } from '../src/fusion.js'
import { normalizeQueryPlan } from '../src/query-plan.js'

const plan = normalizeQueryPlan({
  question: 'LLMs for academic writing',
  concepts: [
    { label: '大语言模型', terms: ['large language model', 'LLM'] },
    { label: '学术写作', terms: ['academic writing', 'scientific writing'] },
  ],
  yearFrom: 2022,
})

const arxivPaper = {
  source: 'arxiv', rank: 1,
  title: 'Large language models for academic writing',
  authors: ['Alice'], year: 2024, venue: 'arXiv',
  abstract: 'We examine LLM use in academic writing.',
  arxivId: '2401.12345', doi: null, url: 'https://arxiv.org/abs/2401.12345',
  sources: ['arxiv'], coverage: null,
}
const s2Paper = {
  source: 'semanticscholar', rank: 2,
  title: 'Large Language Models for Academic Writing', authors: ['Alice', 'Bob'],
  year: 2024, venue: 'Journal X', abstract: 'A longer abstract about LLMs and scientific writing.',
  s2Id: 'abc', arxivId: '2401.12345', doi: '10.1000/xyz', url: 'https://example.org',
}
const unrelated = {
  source: 'openalex', rank: 1, title: 'Protein folding in yeast', authors: ['C'],
  year: 2024, venue: 'Bio', abstract: 'We fold proteins.', doi: '10.1000/other',
}
const oldPaper = { ...unrelated, doi: '10.1000/old', year: 2010, title: 'LLM academic writing old' }

test('mergePapers merges by arXiv id and DOI, unioning sources and choosing richer fields', () => {
  const merged = mergePapers([arxivPaper, s2Paper])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 'doi:10.1000/xyz')
  assert.deepEqual(merged[0].sources.sort(), ['arxiv', 'semanticscholar'])
  assert.deepEqual(merged[0].authors, ['Alice', 'Bob'])
  assert.match(merged[0].abstract, /longer abstract/)
  assert.equal(merged[0].year, 2024)
  assert.deepEqual(merged[0].sourceRanks, { arxiv: 1, semanticscholar: 2 })
})

test('fuseAndRank filters years, prioritises concept coverage and assigns refs', () => {
  const result = fuseAndRank([unrelated, oldPaper, arxivPaper, s2Paper], plan, { limit: 10 })
  assert.equal(result.filteredByYear, 1)
  assert.equal(result.candidates.length, 2)
  const first = result.candidates[0]
  assert.equal(first.ref, 'c1')
  assert.equal(first.coverage.covered, 2)
  assert.ok(first.sources.includes('arxiv'))
  assert.equal(result.candidates[1].coverage.covered, 0)
})

test('title-based dedupe links a web lead to a structured record', () => {
  const webLead = {
    source: 'tavily', rank: 1, title: 'Large language models for academic writing',
    authors: [], year: null, venue: 'example.com', abstract: 'Snippet',
    url: 'https://example.com/article', doi: null, arxivId: null, s2Id: null,
  }
  const merged = mergePapers([webLead, arxivPaper])
  assert.equal(merged.length, 1)
  assert.ok(merged[0].sources.includes('tavily'))
  assert.equal(merged[0].id, 'arxiv:2401.12345')
})
