// Lightweight graph knowledge base stored as one JSON document in the
// workspace (.litkb/graph.json). Nodes: paper, author, venue, topic.
// Edges: AUTHORED_BY, PUBLISHED_IN, HAS_TOPIC, CITES, RELATED_TO.
// Metadata edges are generated on save; topic/relation evidence is preserved.

import { readFile } from 'node:fs/promises'
import { writeJsonAtomic } from './storage.js'
import {
  clip,
  collapseWhitespace,
  normalizeTitle,
  nowIso,
  shortHash,
  uniqueStrings,
} from './util.js'

const GRAPH_VERSION = 1
export const EDGE_TYPES = Object.freeze(['AUTHORED_BY', 'PUBLISHED_IN', 'HAS_TOPIC', 'CITES', 'RELATED_TO'])
export const NODE_TYPES = Object.freeze(['paper', 'author', 'venue', 'topic'])

function emptyGraph() {
  return { version: GRAPH_VERSION, updatedAt: null, nodes: {}, edges: [] }
}

export class GraphStore {
  constructor(filePath) {
    this.filePath = filePath
    this._queue = Promise.resolve()
  }

  _normalize(graph) {
    if (!graph || typeof graph !== 'object' || Array.isArray(graph)) return emptyGraph()
    return {
      version: GRAPH_VERSION,
      updatedAt: graph.updatedAt ?? null,
      nodes: graph.nodes && typeof graph.nodes === 'object' && !Array.isArray(graph.nodes) ? graph.nodes : {},
      edges: Array.isArray(graph.edges) ? graph.edges : [],
    }
  }

  async _read() {
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8'))
      return this._normalize(parsed)
    } catch (error) {
      if (error?.code === 'ENOENT') return emptyGraph()
      throw new Error(`无法读取知识库 ${this.filePath}：${error.message}`)
    }
  }

  async _write(graph) {
    await writeJsonAtomic(this.filePath, graph)
  }

  /** Serialized read-after-write snapshot. */
  async read() {
    await this._queue
    return this._read()
  }

  /** Serialize an update in this process; returns mutator's result. */
  async update(mutator) {
    const task = this._queue.then(async () => {
      const graph = await this._read()
      const result = await mutator(graph)
      graph.version = GRAPH_VERSION
      graph.updatedAt = nowIso()
      await this._write(graph)
      return result
    })
    this._queue = task.then(() => undefined, () => undefined)
    return task
  }
}

function idForLabel(type, label) {
  return `${type}:${shortHash(`${type}|${normalizeTitle(label)}`, 16)}`
}

export function paperNodeId(paperId) {
  return `paper:${paperId}`
}

export function authorNodeId(name) {
  return idForLabel('author', name)
}

export function venueNodeId(name) {
  return idForLabel('venue', name)
}

export function topicNodeId(name) {
  return idForLabel('topic', name)
}

function ensureNode(graph, id, initial) {
  const existing = graph.nodes[id]
  if (existing) {
    if (!existing.label && initial.label) existing.label = initial.label
    return { node: existing, created: false }
  }
  const node = { id, ...initial }
  graph.nodes[id] = node
  return { node, created: true }
}

export function edgeIdFor(type, from, to) {
  return `edge:${type}:${shortHash(`${from}|${to}`, 20)}`
}

function addEdge(graph, { type, from, to, evidence = null, provenance = 'model-asserted' }) {
  const existing = graph.edges.find(edge => edge.type === type && edge.from === from && edge.to === to)
  if (existing) {
    let updated = false
    if (evidence && !existing.evidence) { existing.evidence = evidence; updated = true }
    if (evidence && provenance && existing.provenance !== provenance) { existing.provenance = provenance; updated = true }
    return { edge: existing, added: false, updated }
  }
  const edge = {
    id: edgeIdFor(type, from, to),
    type,
    from,
    to,
    provenance,
    ...(evidence ? { evidence } : {}),
    createdAt: nowIso(),
  }
  graph.edges.push(edge)
  return { edge, added: true, updated: false }
}

function pickPaperRecord(paper) {
  const fields = [
    'title', 'authors', 'year', 'venue', 'abstract', 'url', 'doi',
    'arxivId', 'pmid', 'pmcid', 'openalexId', 's2Id', 'dblpKey',
    'citationCount', 'pdfUrl', 'isOpenAccess', 'publicationTypes',
    'publishedAt', 'language', 'tldr', 'sources', 'sourceRanks',
  ]
  const out = {}
  for (const field of fields) {
    if (paper[field] !== undefined) out[field] = paper[field]
  }
  out.authors = Array.isArray(out.authors) ? uniqueStrings(out.authors) : []
  out.title = collapseWhitespace(out.title ?? '')
  out.abstract = out.abstract ? String(out.abstract) : null
  // `type` is reserved for the graph node type (paper/author/...).
  if (paper.type !== undefined && paper.type !== null) out.publicationType = paper.type
  return out
}

function normalizeTopics(topics) {
  if (!Array.isArray(topics)) return []
  const out = []
  for (const raw of topics) {
    const item = typeof raw === 'string' ? { name: raw } : raw
    if (!item || typeof item !== 'object') continue
    const name = collapseWhitespace(item.name ?? item.label ?? '')
    if (!name) continue
    const evidence = collapseWhitespace(item.evidence ?? '')
    out.push({ name, ...(evidence ? { evidence: clip(evidence, 1000) } : {}) })
  }
  return out
}

function normalizeSummary(summary) {
  if (summary === undefined || summary === null) return undefined
  return collapseWhitespace(summary) || null
}

function normalizeNotes(notes) {
  if (notes === undefined || notes === null) return undefined
  return collapseWhitespace(notes) || null
}

/**
 * Insert or update one paper, its author/venue metadata edges, and the
 * topic edges supplied with the save. Existing fields never get erased by an
 * omitted argument; `summary`/`notes` are replaced only when provided.
 */
export async function savePaper(store, paper, input = {}) {
  const topics = normalizeTopics(input.topics)
  const summary = normalizeSummary(input.summary)
  const notes = normalizeNotes(input.notes)
  if (!paper?.id) throw new Error('保存失败：候选缺少 id。')
  return store.update((graph) => {
    const id = paperNodeId(paper.id)
    const now = nowIso()
    const existing = graph.nodes[id]
    const created = !existing
    const record = pickPaperRecord(paper)
    let node = existing
    if (!node) {
      node = {
        id, type: 'paper', label: paper.title ?? '', paperId: paper.id, ...record,
        summary: summary ?? null, notes: notes ?? null, createdAt: now, updatedAt: now,
      }
      graph.nodes[id] = node
    } else {
      Object.assign(node, record)
      node.label = record.title || node.label
      node.updatedAt = now
    }
    if (summary !== undefined) node.summary = summary
    if (notes !== undefined) node.notes = notes
    if (node.summary === undefined) node.summary = null
    if (node.notes === undefined) node.notes = null

    let addedNodes = created ? 1 : 0
    let addedEdges = 0
    let updatedEdges = 0
    const recordEdge = result => {
      if (result.added) addedEdges += 1
      else if (result.updated) updatedEdges += 1
    }
    for (const author of Array.isArray(record.authors) ? record.authors : []) {
      const authorId = authorNodeId(author)
      const ensured = ensureNode(graph, authorId, { type: 'author', label: author, createdAt: now, updatedAt: now })
      if (ensured.created) addedNodes += 1
      recordEdge(addEdge(graph, { type: 'AUTHORED_BY', from: id, to: authorId, provenance: 'metadata' }))
    }
    if (record.venue) {
      const vId = venueNodeId(record.venue)
      const ensured = ensureNode(graph, vId, { type: 'venue', label: record.venue, createdAt: now, updatedAt: now })
      if (ensured.created) addedNodes += 1
      recordEdge(addEdge(graph, { type: 'PUBLISHED_IN', from: id, to: vId, provenance: 'metadata' }))
    }
    const savedTopics = []
    for (const topic of topics) {
      const tId = topicNodeId(topic.name)
      const ensured = ensureNode(graph, tId, { type: 'topic', label: topic.name, createdAt: now, updatedAt: now })
      if (ensured.created) addedNodes += 1
      const result = addEdge(graph, {
        type: 'HAS_TOPIC', from: id, to: tId,
        evidence: topic.evidence ?? null,
        provenance: topic.evidence ? 'abstract-evidence' : 'model-asserted',
      })
      recordEdge(result)
      savedTopics.push(topic.name)
    }
    return {
      created,
      nodeId: id,
      paperId: paper.id,
      title: node.title,
      topics: savedTopics,
      addedNodes,
      addedEdges,
      updatedEdges,
      summaryUpdated: summary !== undefined,
      notesUpdated: notes !== undefined,
    }
  })
}

function topicLabels(graph, paper) {
  const ids = new Set()
  for (const edge of graph.edges) {
    if (edge.type === 'HAS_TOPIC' && edge.from === paper.id) ids.add(edge.to)
  }
  return [...ids].map(id => graph.nodes[id]?.label).filter(Boolean)
}

function tokensOf(text) {
  const query = String(text ?? '').toLowerCase().trim()
  if (!query) return []
  const out = new Set(query.split(/[\s,，。；;、/|]+/u).map(token => token.trim()).filter(Boolean))
  try {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
    for (const part of segmenter.segment(query)) {
      if (part.isWordLike && part.segment.trim()) out.add(part.segment.trim().toLowerCase())
    }
  } catch { /* older runtime: whitespace tokens are enough */ }
  return [...out].filter(token => token.length >= 2)
}

function includesAll(haystack, tokens) {
  return tokens.length > 0 && tokens.every(token => haystack.includes(token))
}

function searchScore(node, graph, query) {
  const q = query.toLowerCase().trim()
  if (!q) return 0
  const topics = topicLabels(graph, node)
  const fields = {
    title: String(node.title ?? node.label ?? '').toLowerCase(),
    summary: String(node.summary ?? '').toLowerCase(),
    abstract: String(node.abstract ?? '').toLowerCase(),
    notes: String(node.notes ?? '').toLowerCase(),
    authors: (node.authors ?? []).join(' ').toLowerCase(),
    venue: String(node.venue ?? '').toLowerCase(),
    topics: topics.join(' ').toLowerCase(),
  }
  let score = 0
  if (fields.title.includes(q)) score += 30
  if (fields.topics.includes(q)) score += 18
  if (fields.summary.includes(q)) score += 16
  if (fields.abstract.includes(q)) score += 8
  if (fields.authors.includes(q)) score += 10
  if (fields.venue.includes(q)) score += 5
  if (fields.notes.includes(q)) score += 6
  for (const token of tokensOf(q)) {
    if (fields.title.includes(token)) score += 6
    if (fields.topics.includes(token)) score += 5
    if (fields.summary.includes(token)) score += 4
    if (fields.abstract.includes(token)) score += 2
    if (fields.authors.includes(token)) score += 3
    if (fields.venue.includes(token)) score += 2
    if (fields.notes.includes(token)) score += 2
  }
  return score
}

export async function searchKb(store, input = {}) {
  const graph = await store.read()
  const query = String(input.query ?? '').trim()
  const tag = String(input.tag ?? '').trim().toLowerCase()
  const limit = Math.max(1, Math.min(50, Number(input.limit) || 20))
  const detail = Boolean(input.detail)
  const all = Object.values(graph.nodes).filter(node => node.type === 'paper')
  const matched = []
  for (const node of all) {
    const topics = topicLabels(graph, node)
    if (tag && !topics.some(topic => topic.toLowerCase().includes(tag))) continue
    const score = searchScore(node, graph, query)
    if (query && score <= 0) continue
    matched.push({
      node, topics, score,
    })
  }
  matched.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return String(b.node.updatedAt ?? '').localeCompare(String(a.node.updatedAt ?? ''))
  })
  const items = matched.slice(0, limit).map(({ node, topics, score }) => ({
    id: node.id,
    paperId: node.paperId,
    title: node.title,
    authors: (node.authors ?? []).slice(0, 8),
    year: node.year ?? null,
    venue: node.venue ?? null,
    doi: node.doi ?? null,
    url: node.url ?? null,
    topics,
    ...(query ? { score } : {}),
    summary: detail ? clip(node.summary ?? '', 4000) : clip(node.summary ?? '', 320),
    ...(detail ? {
      abstract: clip(node.abstract ?? '', 5000),
      notes: clip(node.notes ?? '', 3000),
      sources: node.sources ?? [],
      updatedAt: node.updatedAt,
    } : {}),
  }))
  return { total: all.length, matched: matched.length, items, query, ...(tag ? { tag } : {}) }
}

function resolveNode(graph, id) {
  const raw = String(id ?? '').trim()
  if (!raw) return null
  if (graph.nodes[raw]) return graph.nodes[raw]
  if (graph.nodes[`paper:${raw}`]) return graph.nodes[`paper:${raw}`]
  for (const node of Object.values(graph.nodes)) {
    if (node.paperId === raw) return node
  }
  return null
}

export async function getNeighbors(store, input = {}) {
  const rawId = String(input.id ?? '').trim()
  if (!rawId) throw new Error('需要传入节点 id（来自 lit_kb_search 或 lit_kb_save）。')
  const limit = Math.max(1, Math.min(60, Number(input.limit) || 30))
  const wantedTypes = Array.isArray(input.edgeTypes) && input.edgeTypes.length > 0
    ? new Set(input.edgeTypes.map(type => String(type).trim().toUpperCase()))
    : null
  const graph = await store.read()
  const node = resolveNode(graph, rawId)
  if (!node) throw new Error(`知识库里找不到节点 ${rawId}。请先用 lit_kb_search 获取节点 id。`)
  const neighbors = []
  for (const edge of graph.edges) {
    if (wantedTypes && !wantedTypes.has(edge.type)) continue
    if (edge.from !== node.id && edge.to !== node.id) continue
    const otherId = edge.from === node.id ? edge.to : edge.from
    const other = graph.nodes[otherId]
    if (!other) continue
    neighbors.push({
      id: other.id,
      type: other.type,
      label: other.label,
      edgeType: edge.type,
      direction: edge.from === node.id ? 'out' : 'in',
      ...(other.type === 'paper' ? {
        year: other.year ?? null,
        authors: (other.authors ?? []).slice(0, 5),
        summary: clip(other.summary ?? '', 280),
      } : {}),
      ...(edge.evidence ? { evidence: clip(edge.evidence, 500) } : {}),
      provenance: edge.provenance ?? null,
    })
  }
  const order = { RELATED_TO: 0, CITES: 1, HAS_TOPIC: 2, AUTHORED_BY: 3, PUBLISHED_IN: 4 }
  neighbors.sort((a, b) => (order[a.edgeType] ?? 9) - (order[b.edgeType] ?? 9) || String(a.label).localeCompare(String(b.label)))
  return {
    node: {
      id: node.id,
      type: node.type,
      label: node.label,
      ...(node.type === 'paper' ? {
        paperId: node.paperId,
        year: node.year ?? null,
        authors: node.authors ?? [],
        venue: node.venue ?? null,
        summary: clip(node.summary ?? '', 1000),
        doi: node.doi ?? null,
        url: node.url ?? null,
        topics: topicLabels(graph, node),
      } : {}),
    },
    total: neighbors.length,
    neighbors: neighbors.slice(0, limit),
  }
}

export async function linkNodes(store, input = {}) {
  const types = EDGE_TYPES
  const type = String(input.type ?? '').trim().toUpperCase()
  if (!types.includes(type)) throw new Error(`未知关系类型：${input.type}。可用：${types.join(', ')}`)
  const evidence = input.evidence ? clip(collapseWhitespace(input.evidence), 1200) : null
  if (!input.from || !input.to) throw new Error('lit_kb_link 需要 from 和 to 两个节点 id。')
  return store.update((graph) => {
    const from = resolveNode(graph, input.from)
    const to = resolveNode(graph, input.to)
    if (!from) throw new Error(`找不到 from 节点：${input.from}`)
    if (!to) throw new Error(`找不到 to 节点：${input.to}`)
    if (from.id === to.id) throw new Error('不能把节点连到自身。')
    if (type === 'AUTHORED_BY' && (from.type !== 'paper' || to.type !== 'author')) throw new Error('AUTHORED_BY 必须是 paper → author。')
    if (type === 'PUBLISHED_IN' && (from.type !== 'paper' || to.type !== 'venue')) throw new Error('PUBLISHED_IN 必须是 paper → venue。')
    if (type === 'HAS_TOPIC' && (from.type !== 'paper' || to.type !== 'topic')) throw new Error('HAS_TOPIC 必须是 paper → topic。')
    if (type === 'CITES' && (from.type !== 'paper' || to.type !== 'paper')) throw new Error('CITES 必须是 paper → paper。')
    const result = addEdge(graph, {
      type, from: from.id, to: to.id, evidence,
      provenance: evidence ? 'evidence-provided' : 'model-asserted',
    })
    return {
      added: result.added,
      updated: result.updated,
      edge: result.edge,
      from: { id: from.id, type: from.type, label: from.label },
      to: { id: to.id, type: to.type, label: to.label },
    }
  })
}

export const kbInternals = {
  idForLabel,
  topicLabels,
  tokensOf,
  searchScore,
  normalizeTopics,
  pickPaperRecord,
}
