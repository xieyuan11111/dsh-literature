import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { screenPaper } from '../src/screen.js'
import { normalizeQueryPlan } from '../src/query-plan.js'

const plan = normalizeQueryPlan({
  question: 'LLMs for academic writing',
  concepts: [
    { label: '大语言模型', terms: ['large language model', 'LLM'] },
    { label: '学术写作', terms: ['academic writing', 'scientific writing'] },
  ],
  yearFrom: 2022,
})

const candidate = {
  ref: 'c1', id: 'doi:10.1000/abc', title: 'Large language models for academic writing',
  authors: ['A'], year: 2024, venue: 'Journal', abstract: 'We study LLM use in academic writing.',
  doi: '10.1000/abc', url: 'https://example.org/article', arxivId: null, pmid: null, pmcid: null,
}

test('screenPaper without page fetch judges from title and abstract', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lit-screen-'))
  try {
    const result = await screenPaper(candidate, plan, { fetchPages: false, dataDir: dir })
    assert.equal(result.ruleVerdict, 'relevant')
    assert.equal(result.coverage.covered, 2)
    assert.equal(result.abstractSource, 'api')
    assert.equal(result.page.fetched, false)
    assert.ok(result.coverage.concepts[0].evidence.quote.includes('LLM'))
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
})

test('screenPaper uses a fetched page and fills a missing abstract from page metadata', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lit-screen-'))
  try {
    const html = `<html><head>
      <meta name="citation_title" content="LLMs and scientific writing">
      <meta name="citation_abstract" content="Large language models are used in scientific writing.">
    </head><body><article><h1>LLMs and scientific writing</h1><p>Large language models are used in scientific writing.</p></article></body></html>`
    const webService = {
      async fetch({ url }) {
        return { url, statusCode: 200, truncated: false, body: { kind: 'html', content: html } }
      },
    }
    const paper = { ...candidate, abstract: null, doi: null, url: 'https://example.org/article' }
    const result = await screenPaper(paper, plan, { fetchPages: true, dataDir: dir, webService })
    assert.equal(result.page.fetched, true)
    assert.equal(result.page.via, 'dsh-web')
    assert.equal(result.abstractSource, 'page')
    assert.equal(result.ruleVerdict, 'relevant')
    assert.ok(result.page.pageFile.endsWith('.md'))
    assert.equal(result.page.cached, false)
    // Second call reads the page cache.
    const again = await screenPaper(paper, plan, { fetchPages: true, dataDir: dir, webService })
    assert.equal(again.page.cached, true)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
})

test('screenPaper reports missing evidence as insufficient instead of irrelevant', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lit-screen-'))
  try {
    const paper = { ...candidate, title: 'Untitled record', abstract: null, doi: null, url: null }
    const result = await screenPaper(paper, plan, { fetchPages: false, dataDir: dir })
    assert.equal(result.ruleVerdict, 'insufficient')
    assert.equal(result.coverage.covered, 0)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
})

test('imported records without a QueryPlan are marked unplanned, not judged irrelevant', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lit-screen-'))
  try {
    const importedPlan = { question: '导入文献', concepts: [], exclude: [], yearFrom: null, yearTo: null, unplanned: true }
    const result = await screenPaper(candidate, importedPlan, { fetchPages: false, dataDir: dir })
    assert.equal(result.ruleVerdict, 'unplanned')
    assert.equal(result.coverage.total, 0)
    assert.equal(result.abstractSource, 'api')
    assert.ok(result.notes.some(note => note.includes('导入题录没有 QueryPlan')))
    assert.ok(!result.notes.some(note => note.includes('缺少可判断的摘要')))
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
})
