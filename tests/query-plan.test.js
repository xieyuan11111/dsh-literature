import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assessCoverage,
  compileSourceQueries,
  normalizeQueryPlan,
  termMatcher,
} from '../src/query-plan.js'

const sample = {
  question: '大语言模型对学术写作的影响',
  concepts: [
    { label: '大语言模型', terms: ['大语言模型', 'large language model', 'LLM', 'ChatGPT'] },
    { label: '学术写作', terms: ['学术写作', 'academic writing', 'scientific writing'] },
  ],
  yearFrom: 2022,
}

test('normalizeQueryPlan trims, deduplicates and validates', () => {
  const plan = normalizeQueryPlan(sample)
  assert.equal(plan.concepts.length, 2)
  assert.equal(plan.yearFrom, 2022)
  assert.equal(plan.yearTo, null)
  assert.deepEqual(plan.concepts[0].terms, ['大语言模型', 'large language model', 'LLM', 'ChatGPT'])
  assert.throws(() => normalizeQueryPlan({ question: 'x', concepts: [] }), /concepts/)
  assert.throws(() => normalizeQueryPlan({ question: 'x', concepts: sample.concepts, yearFrom: 2024, yearTo: 2020 }), /yearFrom/)
})

test('compileSourceQueries builds boolean queries per source and bilingual web queries', () => {
  const plan = normalizeQueryPlan(sample)
  const queries = compileSourceQueries(plan)
  assert.match(queries.arxiv[0], /all:"large language model" OR all:"LLM"/)
  assert.match(queries.arxiv[0], /\) AND \(/)
  assert.match(queries.pubmed[0], /"large language model"\[tiab\]/)
  assert.match(queries.europepmc[0], /TITLE_ABS:"large language model"/)
  assert.equal(queries.biorxiv[0], queries.europepmc[0])
  assert.equal(queries.medrxiv[0], queries.europepmc[0])
  assert.match(queries.openalex[0], /"large language model" OR "LLM"/)
  assert.equal(queries.semanticscholar.length, 1)
  assert.match(queries.semanticscholar[0], /large language model academic writing/)
  assert.equal(queries.dsh.length, 2)
  assert.ok(queries.dsh.some(query => /[\u4e00-\u9fff]/u.test(query)))
  assert.ok(queries.dsh.some(query => /large language model/u.test(query)))
})

test('exclude is compiled only where supported', () => {
  const plan = normalizeQueryPlan({ ...sample, exclude: ['medical', 'law'] })
  const queries = compileSourceQueries(plan)
  assert.match(queries.arxiv[0], /ANDNOT all:"medical"/)
  assert.match(queries.pubmed[0], / NOT \(/)
  assert.match(queries.europepmc[0], / NOT \(TITLE_ABS:"medical" OR TITLE_ABS:"law"\)/)
  assert.ok(!queries.openalex[0].includes('medical'))
})

test('term matcher handles phrases, plurals and avoids substring acronym matches', () => {
  assert.ok(termMatcher('LLM').test('Recent LLMs are useful.'))
  assert.equal(termMatcher('AI').test('She said hello.'), false)
  assert.ok(termMatcher('large language model').test('Large-language models are here.'))
  assert.ok(termMatcher('大语言模型').test('近期大语言模型的研究'))
})

test('assessCoverage reports concept coverage and evidence source', () => {
  const plan = normalizeQueryPlan(sample)
  const cov = assessCoverage(plan, {
    title: 'Large language models in the classroom',
    abstract: 'We study LLM use in academic writing. Findings...',
    page: '',
  })
  assert.equal(cov.total, 2)
  assert.equal(cov.covered, 2)
  assert.equal(cov.complete, true)
  assert.equal(cov.concepts[0].evidence.source, 'abstract')
  assert.ok(cov.concepts[0].evidence.quote.includes('LLM'))
  const none = assessCoverage(plan, { title: 'Unrelated', abstract: 'Nothing here' })
  assert.equal(none.covered, 0)
  assert.equal(none.concepts[0].evidence, null)
})
