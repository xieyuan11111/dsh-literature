// Bibliographic import/export helpers: RIS, BibTeX, CSL-JSON, CSV and
// Markdown. Pure functions only — the caller decides where files live.

import {
  collapseWhitespace,
  decodeEntities,
  normalizeArxivId,
  normalizeDoi,
  normalizeOpenAlexId,
  normalizePmid,
  normalizeTitle,
  shortHash,
  stripHtmlToText,
  uniqueStrings,
} from './util.js'

export const EXPORT_FORMATS = Object.freeze(['ris', 'bibtex', 'csljson', 'csv', 'markdown'])
export const IMPORT_FORMATS = Object.freeze(['auto', 'ris', 'bibtex', 'csljson', 'csv'])
export const EXPORT_EXTENSIONS = Object.freeze({
  ris: 'ris', bibtex: 'bib', csljson: 'json', csv: 'csv', markdown: 'md',
})

export function normalizeExportFormat(value) {
  const key = String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/gu, '')
  const map = {
    ris: 'ris', bib: 'bibtex', bibtex: 'bibtex', biblatex: 'bibtex',
    csljson: 'csljson', csl: 'csljson', json: 'csljson', csltjson: 'csljson',
    csv: 'csv', md: 'markdown', markdown: 'markdown',
  }
  return map[key] ?? null
}

export function normalizeImportFormat(value, { allowAuto = true } = {}) {
  const key = String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/gu, '')
  if (key === '' || key === 'auto') return allowAuto ? 'auto' : null
  return normalizeExportFormat(key) === 'markdown' ? null : normalizeExportFormat(key)
}

function cleanText(value) {
  return collapseWhitespace(stripHtmlToText(decodeEntities(String(value ?? ''))))
}

function cleanLines(value) {
  return String(value ?? '').replace(/\r\n?/gu, '\n').replace(/[ \t]+/gu, ' ').replace(/\n{3,}/gu, '\n\n').trim()
}

function parseYear(value) {
  if (Number.isInteger(value)) return value >= 1000 && value <= 3000 ? value : null
  const match = String(value ?? '').match(/\b(1\d{3}|2\d{3})\b/u)
  return match ? Number(match[1]) : null
}

function normalizePmcid(value) {
  const match = String(value ?? '').toUpperCase().match(/PMC\d+/u)
  return match ? match[0] : null
}

function safeUrl(value) {
  const text = String(value ?? '').trim()
  return /^https?:\/\//iu.test(text) ? text : null
}

function splitTags(value) {
  if (Array.isArray(value)) return uniqueStrings(value.map(item => collapseWhitespace(String(item ?? ''))).filter(Boolean))
  return uniqueStrings(String(value ?? '').split(/[;,]/u).map(item => collapseWhitespace(item.replace(/^["']|["']$/gu, ''))).filter(Boolean))
}

function normalizeAuthors(value) {
  if (!Array.isArray(value)) return uniqueStrings(String(value ?? '').split(/\s*;\s*/u).map(cleanText).filter(Boolean))
  return uniqueStrings(value.map(author => {
    if (typeof author === 'string') return cleanText(author)
    if (!author || typeof author !== 'object') return ''
    if (author.literal) return cleanText(author.literal)
    if (author.name) return cleanText(author.name)
    const given = cleanText(author.given ?? author.firstName ?? '')
    const family = cleanText(author.family ?? author.lastName ?? '')
    return cleanText([given, family].filter(Boolean).join(' '))
  }).filter(Boolean))
}

export function normalizeImportedPaper(input = {}, options = {}) {
  const title = cleanText(input.title)
  if (!title) return null
  const doi = normalizeDoi(input.doi ?? '')
  const pmid = normalizePmid(input.pmid ?? '')
  const pmcid = normalizePmcid(input.pmcid)
  const arxivId = normalizeArxivId(input.arxivId ?? input.eprint ?? '') ?? null
  const openalexId = normalizeOpenAlexId(input.openalexId ?? '') ?? null
  const year = parseYear(input.year ?? input.publishedAt ?? input.issued)
  const authors = normalizeAuthors(input.authors)
  const venue = cleanText(input.venue ?? input.journal ?? input.booktitle ?? input.publisher ?? '') || null
  const url = safeUrl(input.url) ?? (doi ? `https://doi.org/${doi}` : pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : arxivId ? `https://arxiv.org/abs/${arxivId}` : null)
  let id = String(input.id ?? '').trim()
  if (!id) {
    if (doi) id = `doi:${doi}`
    else if (pmid) id = `pmid:${pmid}`
    else if (arxivId) id = `arxiv:${arxivId.toLowerCase()}`
    else if (openalexId) id = `openalex:${openalexId}`
    else id = `import:${shortHash(`${normalizeTitle(title)}|${year ?? ''}`, 10)}`
  }
  const source = options.source ?? input.source ?? 'import'
  const summary = input.summary == null ? null : String(input.summary).trim() || null
  const notes = input.notes == null ? null : String(input.notes).trim() || null
  return {
    id,
    title,
    authors,
    year,
    venue,
    abstract: cleanText(input.abstract) || null,
    url,
    doi: doi ?? null,
    pmid: pmid ?? null,
    pmcid: pmcid ?? null,
    arxivId: arxivId ?? null,
    openalexId,
    summary,
    notes,
    tags: splitTags(input.tags ?? input.keywords ?? []),
    type: input.type ? String(input.type).trim() : null,
    publicationTypes: Array.isArray(input.publicationTypes) ? uniqueStrings(input.publicationTypes.map(String)) : [],
    isOpenAccess: typeof input.isOpenAccess === 'boolean' ? input.isOpenAccess : null,
    pdfUrl: safeUrl(input.pdfUrl),
    citationCount: Number.isFinite(Number(input.citationCount)) ? Number(input.citationCount) : null,
    ...(input.zoteroKey ? { zoteroKey: String(input.zoteroKey) } : {}),
    ...(options.source ? { source: options.source } : input.source ? { source: input.source } : {}),
  }
}

function dedupeKey(paper) {
  if (paper.doi) return `doi:${paper.doi}`
  if (paper.pmid) return `pmid:${paper.pmid}`
  if (paper.arxivId) return `arxiv:${String(paper.arxivId).toLowerCase()}`
  return `title:${normalizeTitle(paper.title)}|${paper.year ?? ''}`
}

export function dedupeImportedPapers(papers) {
  const byKey = new Map()
  const out = []
  let removed = 0
  for (const paper of papers) {
    if (!paper?.title) continue
    const key = dedupeKey(paper)
    const existing = byKey.get(key)
    if (existing) {
      removed += 1
      existing.tags = uniqueStrings([...(existing.tags ?? []), ...(paper.tags ?? [])])
      existing.notes = existing.notes || paper.notes || null
      existing.summary = existing.summary || paper.summary || null
      continue
    }
    byKey.set(key, paper)
    out.push(paper)
  }
  return { papers: out, removed }
}

export function buildImportRecord({ papers, name, origin = 'import', searchId, createdAt = new Date().toISOString() }) {
  const deduped = dedupeImportedPapers(papers)
  const label = collapseWhitespace(name) || '导入文献'
  const candidates = deduped.papers.map((paper, index) => ({
    ...paper,
    ref: `c${index + 1}`,
    rank: index + 1,
    source: origin,
    sources: [origin],
    sourceCount: 1,
    coverage: null,
    ...(paper.source ? { source: paper.source } : {}),
  }))
  const record = {
    version: 1,
    searchId: searchId ?? `imp${shortHash(`${label}|${createdAt}`, 12)}`,
    createdAt,
    kind: 'import',
    origin,
    name: label,
    question: label,
    plan: { question: label, concepts: [], exclude: [], yearFrom: null, yearTo: null, unplanned: true },
    candidates,
    sourceStatus: [],
    stats: { imported: candidates.length, duplicatesRemoved: deduped.removed, mergedCount: deduped.papers.length, beforeLimit: deduped.papers.length, filteredByYear: 0 },
  }
  return { record, duplicatesRemoved: deduped.removed }
}

function splitAuthorName(name) {
  const text = collapseWhitespace(String(name ?? ''))
  if (!text) return null
  if (text.includes(',')) {
    const [family, ...rest] = text.split(',')
    return { family: family.trim(), given: rest.join(',').trim() }
  }
  const parts = text.split(/\s+/u)
  if (parts.length >= 2 && /^[A-Z]{1,4}$/u.test(parts[parts.length - 1])) {
    return { family: parts.slice(0, -1).join(' '), given: parts[parts.length - 1] }
  }
  if (parts.length === 1) return { family: parts[0], given: '' }
  return { family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }
}

function exportType(item) {
  const text = `${item.type ?? ''} ${(item.publicationTypes ?? []).join(' ')}`.toLowerCase()
  if (text.includes('preprint')) return 'preprint'
  if (text.includes('conference') || text.includes('proceedings')) return 'conferencePaper'
  if (text.includes('chapter') || text.includes('booksection')) return 'bookSection'
  if (text.includes('book')) return 'book'
  if (text.includes('thesis') || text.includes('dissertation')) return 'thesis'
  if (text.includes('report') || text.includes('techreport')) return 'report'
  if (text.includes('web') || text.includes('dataset')) return 'document'
  return 'article'
}

function normalizedExportItem(item) {
  const tags = uniqueStrings([...(Array.isArray(item.tags) ? item.tags : []), ...(Array.isArray(item.topics) ? item.topics : [])])
  const summary = item.summary == null ? null : String(item.summary).trim() || null
  const notes = item.notes == null ? null : String(item.notes).trim() || null
  return {
    ...item,
    id: item.id ?? item.paperId ?? '',
    title: cleanText(item.title ?? item.label ?? ''),
    authors: normalizeAuthors(item.authors),
    year: parseYear(item.year),
    venue: cleanText(item.venue ?? item.journal ?? '') || null,
    abstract: cleanText(item.abstract) || null,
    summary,
    notes,
    tags,
    type: exportType(item),
    doi: normalizeDoi(item.doi ?? '') ?? null,
    pmid: normalizePmid(item.pmid ?? '') ?? null,
    arxivId: normalizeArxivId(item.arxivId ?? '') ?? null,
    url: safeUrl(item.url) ?? (normalizeDoi(item.doi ?? '') ? `https://doi.org/${normalizeDoi(item.doi)}` : null),
  }
}

function combinedNote(item) {
  return [item.summary, item.notes].filter(Boolean).join('\n\n')
}

function bibEscape(value) {
  const map = {
    '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#',
    '_': '\\_', '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  }
  return String(value ?? '').replace(/[\\&%$#_{}~^]/gu, char => map[char])
}

function bibAuthor(name) {
  const parts = splitAuthorName(name)
  if (!parts) return ''
  return parts.given ? `${parts.family}, ${parts.given}` : parts.family
}

function bibEntryType(item) {
  if (item.type === 'preprint') return 'misc'
  if (item.type === 'conferencePaper') return 'inproceedings'
  if (item.type === 'book') return 'book'
  if (item.type === 'bookSection') return 'incollection'
  if (item.type === 'thesis') return 'phdthesis'
  if (item.type === 'report') return 'techreport'
  if (!item.venue) return 'misc'
  return 'article'
}

function asciiSlug(value) {
  return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]/gu, '')
}

function citeKey(item, index, used) {
  const first = item.authors[0] ? splitAuthorName(item.authors[0])?.family : ''
  const base = `${asciiSlug(first || 'ref')}${item.year ?? ''}${asciiSlug(item.title).slice(0, 12)}` || `ref${index + 1}`
  let key = /^[a-z]/u.test(base) ? base : `ref${base}`
  if (!used.has(key)) { used.add(key); return key }
  let suffix = 2
  while (used.has(`${key}${suffix}`)) suffix += 1
  const unique = `${key}${suffix}`
  used.add(unique)
  return unique
}

export function toBibtex(items) {
  const used = new Set()
  return normalizedExportItems(items).map((item, index) => {
    const type = bibEntryType(item)
    const key = citeKey(item, index, used)
    const fields = []
    fields.push(['title', bibEscape(item.title)])
    if (item.authors.length > 0) fields.push(['author', item.authors.map(name => bibEscape(bibAuthor(name))).join(' and ')])
    if (item.year) fields.push(['year', String(item.year)])
    if (item.venue) {
      const field = type === 'inproceedings' ? 'booktitle' : type === 'incollection' ? 'booktitle' : type === 'techreport' ? 'institution' : type === 'phdthesis' ? 'school' : 'journal'
      fields.push([field, bibEscape(item.venue)])
    }
    if (type === 'misc' && item.venue) fields.push(['howpublished', bibEscape(item.venue)])
    if (item.doi) fields.push(['doi', item.doi])
    if (item.pmid) fields.push(['pmid', item.pmid])
    if (item.arxivId) fields.push(['eprint', item.arxivId], ['archiveprefix', 'arXiv'])
    if (item.url) fields.push(['url', item.url])
    if (item.abstract) fields.push(['abstract', bibEscape(item.abstract)])
    if (item.tags.length > 0) fields.push(['keywords', bibEscape(item.tags.join(', '))])
    const note = combinedNote(item)
    if (note) fields.push(['note', bibEscape(collapseWhitespace(note))])
    return `@${type}{${key},\n${fields.map(([name, value]) => `  ${name} = {${value}}`).join(',\n')}\n}`
  }).join('\n\n')
}

export function toRis(items) {
  return normalizedExportItems(items).map((item) => {
    const typeMap = { preprint: 'UNPB', conferencePaper: 'CONF', book: 'BOOK', bookSection: 'CHAP', thesis: 'THES', report: 'RPRT', document: 'GEN' }
    const lines = [`TY  - ${typeMap[item.type] ?? 'JOUR'}`]
    lines.push(`TI  - ${item.title}`)
    for (const author of item.authors) {
      const parts = splitAuthorName(author)
      lines.push(`AU  - ${parts ? (parts.given ? `${parts.family}, ${parts.given}` : parts.family) : author}`)
    }
    if (item.year) lines.push(`PY  - ${item.year}`)
    if (item.venue) lines.push(`JO  - ${item.venue}`)
    if (item.doi) lines.push(`DO  - ${item.doi}`)
    if (item.pmid) lines.push(`PM  - ${item.pmid}`)
    if (item.arxivId) lines.push(`AR  - ${item.arxivId}`)
    if (item.url) lines.push(`UR  - ${item.url}`)
    if (item.abstract) lines.push(`AB  - ${collapseWhitespace(item.abstract)}`)
    for (const tag of item.tags) lines.push(`KW  - ${tag}`)
    if (item.summary) lines.push(`N1  - ${collapseWhitespace(item.summary)}`)
    if (item.notes) lines.push(`N1  - ${collapseWhitespace(item.notes)}`)
    lines.push('ER  - ', '')
    return lines.join('\n')
  }).join('\n')
}

function cslType(item) {
  const map = {
    article: 'article-journal', preprint: 'preprint', conferencePaper: 'paper-conference',
    book: 'book', bookSection: 'chapter', thesis: 'thesis', report: 'report', document: 'webpage',
  }
  return map[item.type] ?? 'article-journal'
}

export function toCslJson(items) {
  return normalizedExportItems(items).map((item, index) => {
    const entry = {
      id: item.id || `item-${index + 1}`,
      type: cslType(item),
      title: item.title,
      author: item.authors.map(name => splitAuthorName(name)).filter(Boolean),
    }
    if (item.year) entry.issued = { 'date-parts': [[item.year]] }
    if (item.venue) entry['container-title'] = item.venue
    if (item.doi) entry.DOI = item.doi
    if (item.url) entry.URL = item.url
    if (item.abstract) entry.abstract = item.abstract
    if (item.pmid) entry.PMID = item.pmid
    if (item.arxivId) entry.arXiv = item.arxivId
    if (item.tags.length > 0) entry.keyword = item.tags.join(', ')
    const note = combinedNote(item)
    if (note) entry.note = note
    return entry
  })
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text
}

const CSV_COLUMNS = ['id', 'title', 'authors', 'year', 'venue', 'doi', 'pmid', 'pmcid', 'arxivId', 'openalexId', 'url', 'abstract', 'summary', 'notes', 'tags', 'type']

export function toCsv(items) {
  const rows = [CSV_COLUMNS]
  for (const item of normalizedExportItems(items)) {
    rows.push(CSV_COLUMNS.map(column => {
      if (column === 'authors') return item.authors.join('; ')
      if (column === 'tags') return item.tags.join('; ')
      if (column === 'type') return item.type ?? ''
      return item[column] ?? ''
    }))
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n')
}

export function toMarkdown(items, options = {}) {
  const list = normalizedExportItems(items)
  const title = options.name ? cleanText(options.name) : 'dsh-literature export'
  const lines = [`# ${title}`, '', `共 ${list.length} 条。`]
  if (options.generatedAt) lines.push(`导出时间：${options.generatedAt}`)
  lines.push('')
  for (const [index, item] of list.entries()) {
    lines.push(`## ${index + 1}. ${item.title}`)
    if (item.authors.length) lines.push(`- 作者：${item.authors.join('; ')}`)
    if (item.year) lines.push(`- 年份：${item.year}`)
    if (item.venue) lines.push(`- 期刊/会议：${item.venue}`)
    if (item.doi) lines.push(`- DOI：${item.doi}`)
    if (item.pmid) lines.push(`- PMID：${item.pmid}`)
    if (item.arxivId) lines.push(`- arXiv：${item.arxivId}`)
    if (item.url) lines.push(`- 链接：${item.url}`)
    if (item.abstract) lines.push(`- 摘要：${item.abstract}`)
    if (item.summary) lines.push(`- 总结：${collapseWhitespace(item.summary)}`)
    if (item.notes) lines.push(`- 笔记：${collapseWhitespace(item.notes)}`)
    if (item.tags.length) lines.push(`- 主题：${item.tags.join('；')}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

function normalizedExportItems(items) {
  return (Array.isArray(items) ? items : []).map(normalizedExportItem)
}

export function serializeExport(items, format, options = {}) {
  const normalized = normalizeExportFormat(format)
  if (!normalized) throw new Error(`不支持的导出格式：${format}。可用格式：${EXPORT_FORMATS.join(', ')}`)
  const list = normalizedExportItems(items)
  let text
  if (normalized === 'bibtex') text = toBibtex(list)
  else if (normalized === 'ris') text = toRis(list)
  else if (normalized === 'csljson') text = `${JSON.stringify(toCslJson(list), null, 2)}\n`
  else if (normalized === 'csv') text = `${toCsv(list)}\n`
  else text = `${toMarkdown(list, options)}\n`
  return { format: normalized, text, count: list.length }
}

function decodeBibValue(value) {
  let text = String(value ?? '')
  text = text.replace(/\\textbackslash\{\}/gu, '\\').replace(/\\([&%$#_{}])/gu, '$1')
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/\\(?:textit|textbf|emph|textrm|mathrm|texttt|textsc|url)\s*\{([^{}]*)\}/gu, '$1')
  }
  return cleanText(text.replace(/[{}]/gu, '').replace(/~/gu, ' '))
}

function splitBibAuthors(value) {
  const text = String(value ?? '').trim()
  if (!text) return []
  return text.split(/\s+and\s+/iu).map(part => decodeBibValue(part)).filter(name => name && !/^others$/iu.test(name))
}

function parseBibEntryBody(body) {
  const fields = {}
  let index = 0
  const skip = () => { while (index < body.length && /[\s,]/u.test(body[index])) index += 1 }
  skip()
  while (index < body.length && body[index] !== ',') index += 1
  index += 1
  while (index < body.length) {
    skip()
    if (index >= body.length) break
    const nameMatch = body.slice(index).match(/^([A-Za-z][A-Za-z0-9_-]*)/u)
    if (!nameMatch) break
    const name = nameMatch[1].toLowerCase()
    index += nameMatch[0].length
    while (index < body.length && /\s/u.test(body[index])) index += 1
    if (body[index] !== '=') break
    index += 1
    while (index < body.length && /\s/u.test(body[index])) index += 1
    let value = ''
    if (body[index] === '{') {
      index += 1
      const start = index
      let depth = 1
      while (index < body.length && depth > 0) {
        if (body[index] === '\\') { index += 2; continue }
        if (body[index] === '{') depth += 1
        else if (body[index] === '}') depth -= 1
        if (depth > 0) index += 1
      }
      value = body.slice(start, index)
      index += 1
    } else if (body[index] === '"') {
      index += 1
      const start = index
      while (index < body.length) {
        if (body[index] === '\\') { index += 2; continue }
        if (body[index] === '"') break
        index += 1
      }
      value = body.slice(start, index)
      index += 1
    } else {
      const start = index
      while (index < body.length && !/[\s,]/u.test(body[index])) index += 1
      value = body.slice(start, index)
    }
    fields[name] = value
    while (index < body.length && /\s/u.test(body[index])) index += 1
    if (body[index] === ',') index += 1
  }
  return fields
}

export function parseBibtex(text) {
  const source = String(text ?? '').replace(/^\uFEFF/u, '')
  const entries = []
  let index = 0
  while (index < source.length) {
    const at = source.indexOf('@', index)
    if (at < 0) break
    const typeMatch = source.slice(at).match(/^@\s*([A-Za-z]+)\s*/u)
    if (!typeMatch) { index = at + 1; continue }
    const type = typeMatch[1].toLowerCase()
    let cursor = at + typeMatch[0].length
    if (!['{', '('].includes(source[cursor])) { index = cursor; continue }
    const close = source[cursor] === '{' ? '}' : ')'
    const bodyStart = cursor + 1
    let depth = 1
    cursor = bodyStart
    while (cursor < source.length && depth > 0) {
      if (source[cursor] === '\\') { cursor += 2; continue }
      if (source[cursor] === source[bodyStart - 1]) depth += 1
      else if (source[cursor] === close) depth -= 1
      cursor += 1
    }
    if (depth !== 0) break
    const body = source.slice(bodyStart, cursor - 1)
    index = cursor
    if (type === 'comment' || type === 'preamble' || type === 'string') continue
    const fields = parseBibEntryBody(body)
    const title = decodeBibValue(fields.title)
    if (!title) continue
    const authors = fields.author ? splitBibAuthors(fields.author) : fields.editor ? splitBibAuthors(fields.editor) : []
    let arxivId = null
    if (fields.eprint && (!fields.archiveprefix || /arxiv/iu.test(fields.archiveprefix))) arxivId = normalizeArxivId(fields.eprint)
    const venue = decodeBibValue(fields.journal ?? fields.booktitle ?? fields.eventtitle ?? fields.publisher ?? fields.school ?? fields.institution ?? fields.howpublished ?? '') || null
    const typeMap = {
      article: 'article', inproceedings: 'conferencePaper', proceedings: 'conferencePaper', incollection: 'bookSection',
      book: 'book', phdthesis: 'thesis', mastersthesis: 'thesis', techreport: 'report', unpublished: 'preprint',
      misc: arxivId ? 'preprint' : 'document',
    }
    entries.push(normalizeImportedPaper({
      title,
      authors,
      year: fields.year ?? fields.date,
      venue,
      abstract: fields.abstract,
      doi: fields.doi,
      pmid: fields.pmid,
      pmcid: fields.pmcid,
      arxivId,
      url: fields.url,
      tags: fields.keywords,
      notes: [fields.note, fields.annote].filter(Boolean).map(decodeBibValue).filter(Boolean).join('\n\n'),
      type: typeMap[type] ?? 'article',
    }))
  }
  return dedupeImportedPapers(entries.filter(Boolean)).papers
}

export function parseRis(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/u, '').split(/\r?\n/u)
  const records = []
  let current = null
  let lastTag = null
  for (const line of lines) {
    if (!line.trim()) continue
    const match = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/u)
    if (match) {
      const tag = match[1]
      const value = match[2].trim()
      if (tag === 'TY') { current = {}; lastTag = null }
      if (!current) continue
      if (tag === 'ER') { records.push(current); current = null; lastTag = null; continue }
      if (!current[tag]) current[tag] = []
      current[tag].push(value)
      lastTag = tag
    } else if (current && lastTag) {
      const list = current[lastTag]
      list[list.length - 1] = `${list[list.length - 1]} ${line.trim()}`.trim()
    }
  }
  if (current) records.push(current)
  const typeMap = {
    JOUR: 'article', EJOUR: 'article', CONF: 'conferencePaper', CPAPER: 'conferencePaper',
    BOOK: 'book', CHAP: 'bookSection', THES: 'thesis', RPRT: 'report', GEN: 'document', UNPB: 'preprint',
  }
  return dedupeImportedPapers(records.map(record => {
    const one = tag => (record[tag]?.[0] ?? '').trim()
    const title = one('TI') || one('T1') || one('CT')
    if (!title) return null
    const authors = [...(record.AU ?? []), ...(record.A1 ?? []), ...(record.A2 ?? [])].map(name => cleanText(name)).filter(Boolean)
    return normalizeImportedPaper({
      title,
      authors: uniqueStrings(authors),
      year: one('PY') || one('Y1') || one('DA'),
      venue: one('JO') || one('JF') || one('T2') || one('JA') || one('J2') || one('PB'),
      abstract: one('AB') || one('N2'),
      doi: one('DO'),
      pmid: one('PM'),
      pmcid: one('PMC'),
      arxivId: one('AR'),
      url: one('UR') || one('L2'),
      tags: record.KW ?? [],
      notes: [...(record.N1 ?? []), ...(record.N2 ?? [])].filter(Boolean).join('\n\n'),
      type: typeMap[record.TY?.[0]?.trim().toUpperCase()] ?? 'article',
    })
  }).filter(Boolean)).papers
}

export function parseCslJson(value) {
  let parsed
  try { parsed = typeof value === 'string' ? JSON.parse(value.replace(/^\uFEFF/u, '')) : value } catch (error) { throw new Error(`CSL-JSON 解析失败：${error.message}`) }
  const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && Array.isArray(parsed.items) ? parsed.items : parsed && typeof parsed === 'object' ? [parsed] : []
  const typeMap = {
    'article-journal': 'article', article: 'article', preprint: 'preprint', 'paper-conference': 'conferencePaper',
    book: 'book', chapter: 'bookSection', thesis: 'thesis', report: 'report', webpage: 'document', document: 'document',
  }
  return dedupeImportedPapers(list.map(entry => {
    if (!entry || typeof entry !== 'object') return null
    const title = cleanText(entry.title)
    if (!title) return null
    const authorList = Array.isArray(entry.author) ? entry.author.map(author => author.literal ?? author.name ?? [author.given, author.family].filter(Boolean).join(' ')) : []
    const issued = entry.issued?.['date-parts']?.[0]?.[0] ?? entry.issued?.['date-parts']?.[0] ?? entry.issued?.raw ?? entry.issued
    const tags = Array.isArray(entry.keyword) ? entry.keyword : String(entry.keyword ?? '').split(/,\s*/u)
    return normalizeImportedPaper({
      id: entry.id,
      title,
      authors: authorList,
      year: issued,
      venue: entry['container-title'] ?? entry.publisher,
      abstract: entry.abstract,
      doi: entry.DOI ?? entry.doi,
      pmid: entry.PMID ?? entry.pmid,
      pmcid: entry.PMCID ?? entry.pmcid,
      arxivId: entry.arXiv ?? entry.arxiv,
      url: entry.URL ?? entry.url,
      tags,
      notes: entry.note,
      type: typeMap[entry.type] ?? 'article',
    })
  }).filter(Boolean)).papers
}

function parseCsvRows(text) {
  const source = String(text ?? '').replace(/^\uFEFF/u, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') { field += '"'; index += 1 }
        else quoted = false
      } else field += char
    } else if (char === '"' && field === '') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1
      row.push(field); field = ''
      if (row.some(cell => cell !== '')) rows.push(row)
      row = []
    } else field += char
  }
  if (field !== '' || row.length > 0) { row.push(field); if (row.some(cell => cell !== '')) rows.push(row) }
  return rows
}

function csvHeaderKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/gu, '')
}

export function parseCsv(text) {
  const rows = parseCsvRows(text)
  if (rows.length === 0) return []
  const header = rows[0].map(csvHeaderKey)
  const positions = new Map()
  const aliases = {
    id: 'id', title: 'title', authors: 'authors', author: 'authors', year: 'year', venue: 'venue', journal: 'venue',
    doi: 'doi', pmid: 'pmid', pmcid: 'pmcid', arxivid: 'arxivId', arxiv: 'arxivId', openalexid: 'openalexId',
    url: 'url', abstract: 'abstract', summary: 'summary', notes: 'notes', note: 'notes', tags: 'tags', keywords: 'tags',
    topics: 'tags', type: 'type',
  }
  header.forEach((key, index) => { if (aliases[key]) positions.set(aliases[key], index) })
  if (!positions.has('title')) throw new Error('CSV 缺少 title 列。')
  const cell = (row, key) => positions.has(key) ? (row[positions.get(key)] ?? '').trim() : ''
  const papers = rows.slice(1).map(row => normalizeImportedPaper({
    id: cell(row, 'id'),
    title: cell(row, 'title'),
    authors: cell(row, 'authors').split(';').map(item => item.trim()).filter(Boolean),
    year: cell(row, 'year'),
    venue: cell(row, 'venue'),
    doi: cell(row, 'doi'),
    pmid: cell(row, 'pmid'),
    pmcid: cell(row, 'pmcid'),
    arxivId: cell(row, 'arxivId'),
    openalexId: cell(row, 'openalexId'),
    url: cell(row, 'url'),
    abstract: cell(row, 'abstract'),
    summary: cell(row, 'summary'),
    notes: cell(row, 'notes'),
    tags: cell(row, 'tags').split(';').map(item => item.trim()).filter(Boolean),
    type: cell(row, 'type'),
  })).filter(Boolean)
  return dedupeImportedPapers(papers).papers
}

export function detectImportFormat(path, text = '') {
  const extension = String(path ?? '').toLowerCase().match(/\.([a-z0-9]+)$/u)?.[1]
  if (extension) {
    const byExt = { bib: 'bibtex', bibtex: 'bibtex', ris: 'ris', json: 'csljson', csl: 'csljson', csv: 'csv' }
    if (byExt[extension]) return byExt[extension]
  }
  const trimmed = String(text ?? '').replace(/^\uFEFF/u, '').trimStart()
  if (trimmed.startsWith('@')) return 'bibtex'
  if (/^TY\s{1,2}-/mu.test(trimmed)) return 'ris'
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return 'csljson'
  if (/^(?:id|title|authors?|year|venue)[,\r\n]/imu.test(trimmed)) return 'csv'
  throw new Error('无法识别导入格式。请指定 format：ris、bibtex、csljson 或 csv。')
}

export function parseImportedText(text, format = 'auto', path = '') {
  const selected = normalizeImportFormat(format) === 'auto' || !format ? detectImportFormat(path, text) : normalizeImportFormat(format)
  if (!selected) throw new Error('不支持的导入格式。可用格式：ris、bibtex、csljson、csv。')
  if (selected === 'bibtex') return parseBibtex(text)
  if (selected === 'ris') return parseRis(text)
  if (selected === 'csljson') return parseCslJson(text)
  if (selected === 'csv') return parseCsv(text)
  throw new Error('不支持的导入格式。')
}

export const formatsInternals = {
  splitAuthorName,
  bibAuthor,
  bibEscape,
  parseCsvRows,
  csvCell,
  cleanText,
}
