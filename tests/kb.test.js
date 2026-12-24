import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GraphStore, savePaper, searchKb, getNeighbors, linkNodes } from '../src/kb.js'

const paper = {
  id: 'doi:10.1000/abc',
  title: 'Large language models for academic writing',
  authors: ['Alice Smith', 'Bob Jones'],
  year: 2024,
  venue: 'Journal of Tests',
  abstract: 'We study LLM use in academic writing.',
  url: 'https://doi.org/10.1000/abc',
  doi: '10.1000/abc',
  sources: ['crossref'],
}

test('graph knowledge base saves, searches, connects and updates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'litkb-test-'))
  try {
    const store = new GraphStore(join(dir, 'graph.json'))
    const saved = await savePaper(store, paper, {
      summary: '用 LLM 辅助学术写作。',
      notes: '第一轮笔记。',
      topics: [
        { name: 'academic writing', evidence: 'We study LLM use in academic writing.' },
        { name: 'LLM' },
      ],
    })
    assert.equal(saved.created, true)
    assert.equal(saved.nodeId, 'paper:doi:10.1000/abc')
    assert.equal(saved.addedNodes, 6) // paper + 2 authors + venue + 2 topics
    assert.equal(saved.addedEdges, 5)

    const graph = await store.read()
    assert.equal(graph.nodes['paper:doi:10.1000/abc'].summary, '用 LLM 辅助学术写作。')
    assert.equal(graph.nodes['paper:doi:10.1000/abc'].notes, '第一轮笔记。')
    assert.equal(graph.nodes['paper:doi:10.1000/abc'].sources[0], 'crossref')

    const result = await searchKb(store, { query: 'academic writing', detail: true })
    assert.equal(result.total, 1)
    assert.equal(result.items[0].title, paper.title)
    assert.ok(result.items[0].topics.includes('LLM'))
    assert.match(result.items[0].abstract, /We study/)
    assert.match(result.items[0].summary, /LLM/)

    const tagged = await searchKb(store, { tag: 'academic writing' })
    assert.equal(tagged.matched, 1)
    const noMatch = await searchKb(store, { query: 'quantum chromodynamics' })
    assert.equal(noMatch.matched, 0)

    const neighbors = await getNeighbors(store, { id: saved.nodeId })
    assert.equal(neighbors.node.id, saved.nodeId)
    assert.equal(neighbors.total, 5)
    assert.ok(neighbors.neighbors.some(n => n.edgeType === 'AUTHORED_BY' && n.label === 'Alice Smith'))
    assert.ok(neighbors.neighbors.some(n => n.edgeType === 'HAS_TOPIC' && n.evidence?.includes('academic writing')))
    const onlyTopics = await getNeighbors(store, { id: saved.nodeId, edgeTypes: ['HAS_TOPIC'] })
    assert.equal(onlyTopics.total, 2)

    // Update summary without erasing notes or adding duplicate edges.
    const updated = await savePaper(store, paper, { summary: '更新后的总结。' })
    assert.equal(updated.created, false)
    assert.equal(updated.addedEdges, 0)
    const graph2 = await store.read()
    assert.equal(graph2.nodes[saved.nodeId].notes, '第一轮笔记。')
    assert.equal(graph2.nodes[saved.nodeId].summary, '更新后的总结。')
    assert.equal(graph2.edges.filter(edge => edge.type === 'AUTHORED_BY').length, 2)
    assert.equal(graph2.edges.filter(edge => edge.type === 'HAS_TOPIC').length, 2)

    // A second paper + a CITES edge, then re-link is idempotent.
    const second = { ...paper, id: 'doi:10.1000/def', title: 'A follow-up paper', doi: '10.1000/def' }
    const saved2 = await savePaper(store, second, { summary: '第二篇。' })
    const linked = await linkNodes(store, { from: saved2.nodeId, to: saved.nodeId, type: 'CITES', evidence: 'References [1].' })
    assert.equal(linked.added, true)
    assert.equal(linked.edge.evidence, 'References [1].')
    const linkedAgain = await linkNodes(store, { from: saved2.nodeId, to: saved.nodeId, type: 'CITES' })
    assert.equal(linkedAgain.added, false)
    await assert.rejects(() => linkNodes(store, { from: saved2.nodeId, to: saved.nodeId, type: 'HAS_TOPIC' }), /HAS_TOPIC/)
    const cited = await getNeighbors(store, { id: saved2.nodeId, edgeTypes: ['CITES'] })
    assert.equal(cited.total, 1)
    assert.equal(cited.neighbors[0].direction, 'out')
    assert.equal(cited.neighbors[0].id, saved.nodeId)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
