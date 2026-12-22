// A dependency-free HTML → Markdown reducer for the screening pass. It is not
// a browser: it discards active/hidden content, keeps headings, paragraphs,
// list items and table cell boundaries, extracts highwire/JSON-LD metadata,
// and is deliberately bounded. DSH's native web_fetch already does richer
// conversion for the model; this helper serves the plugin's internal screen.

import {
  collapseWhitespace,
  decodeEntities,
  normalizeDoi,
  normalizeTitle,
  stripHtmlToText,
  uniqueStrings,
} from './util.js'

function parseAttributes(value) {
  const attrs = {}
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gu
  let match
  while ((match = re.exec(value)) !== null) {
    const key = match[1].toLowerCase()
    if (!key || key === '/') continue
    attrs[key] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attrs
}

function collectMeta(html) {
  const map = new Map()
  const ordered = []
  for (const match of html.matchAll(/<meta\b([^>]*?)\/?>/giu)) {
    const attrs = parseAttributes(match[1])
    const key = (attrs.name ?? attrs.property ?? attrs.itemprop ?? '').toLowerCase().trim()
    const content = collapseWhitespace(attrs.content ?? '')
    if (!key || !content) continue
    ordered.push({ key, content })
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(content)
  }
  return { map, ordered }
}

function firstMeta(map, keys) {
  for (const key of keys) {
    const value = map.get(key.toLowerCase())?.[0]
    if (value) return value
  }
  return ''
}

function collectJsonLdObjects(html) {
  const objects = []
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu)) {
    const raw = match[1].trim()
    if (!raw) continue
    try {
      const parsed = JSON.parse(raw)
      const queue = [parsed]
      while (queue.length > 0) {
        const item = queue.shift()
        if (Array.isArray(item)) { queue.push(...item); continue }
        if (!item || typeof item !== 'object') continue
        objects.push(item)
        if (Array.isArray(item['@graph'])) queue.push(...item['@graph'])
        if (item.mainEntity && typeof item.mainEntity === 'object') queue.push(item.mainEntity)
      }
    } catch {
      // Malformed JSON-LD is common; metadata tags and body text still work.
    }
  }
  return objects
}

function isArticleLike(object) {
  const raw = Array.isArray(object?.['@type']) ? object['@type'].join(' ') : String(object?.['@type'] ?? '')
  return /article|paper|scholarly|publication|chapter/i.test(raw)
}

function jsonLdAuthors(object) {
  const author = object?.author
  const list = Array.isArray(author) ? author : author ? [author] : []
  return uniqueStrings(list.map((item) => {
    if (typeof item === 'string') return item
    if (item && typeof item === 'object') return item.name ?? [item.givenName, item.familyName].filter(Boolean).join(' ')
    return ''
  }))
}

function extractJsonLdFields(html) {
  const objects = collectJsonLdObjects(html).filter(isArticleLike)
  for (const object of objects) {
    const abstract = typeof object.abstract === 'string' ? collapseWhitespace(object.abstract) : ''
    const title = collapseWhitespace(object.headline ?? object.name ?? '')
    const authors = jsonLdAuthors(object)
    const venue = collapseWhitespace(object.isPartOf?.name ?? object.publication?.name ?? '')
    const date = String(object.datePublished ?? '')
    const identifiers = []
    for (const value of [object.doi, object.identifier, ...(Array.isArray(object.sameAs) ? object.sameAs : [object.sameAs])]) {
      if (typeof value === 'string') identifiers.push(value)
      else if (value && typeof value === 'object' && typeof value.value === 'string') identifiers.push(value.value)
    }
    let doi = null
    for (const identifier of identifiers) {
      doi = normalizeDoi(identifier) ?? (identifier.match(/10\.\d{4,9}\/[^\s"'<>]+/u)?.[0] ? normalizeDoi(identifier.match(/10\.\d{4,9}\/[^\s"'<>]+/u)[0]) : null)
      if (doi) break
    }
    if (title || abstract || authors.length > 0 || venue || date) {
      return { title, abstract, authors, venue, date, doi }
    }
  }
  return {}
}

function firstHeading(markdown) {
  const match = markdown.match(/^#\s+(.+)$/mu)
  return match ? collapseWhitespace(match[1]) : ''
}

function pickMainHtml(html) {
  const articles = [...html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/giu)]
    .map(match => match[0])
    .sort((a, b) => b.length - a.length)
  if (articles[0]?.length > 500) return articles[0]
  const main = html.match(/<main\b[^>]*>[\s\S]*?<\/main>/iu)?.[0]
  if (main && main.length > 500) return main
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/iu)?.[1]
  return body ?? html
}

/** Convert a compact HTML fragment to readable Markdown-ish text. */
export function htmlToMarkdown(html, options = {}) {
  const maxInputChars = options.maxInputChars ?? 2_000_000
  let text = String(html ?? '').slice(0, maxInputChars)
  text = text.replace(/<!--[\s\S]*?-->/gu, ' ')
  text = text.replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed|form|button)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ')
  text = text.replace(/<(nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ')
  text = text.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/giu, ' ')

  // Headings first so inner markup doesn't hide the heading structure.
  text = text.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/giu, (_, level, inner) => {
    return `\n\n${'#'.repeat(Number(level))} ${collapseWhitespace(decodeEntities(inner.replace(/<[^>]+>/gu, ' ')))}\n\n`
  })
  text = text.replace(/<li\b[^>]*>/giu, '\n- ')
  text = text.replace(/<\/li\s*>/giu, '\n')
  text = text.replace(/<(td|th)\b[^>]*>/giu, ' | ')
  text = text.replace(/<\/?(tr|table|thead|tbody|tfoot)\b[^>]*>/giu, '\n')
  text = text.replace(/<br\b[^>]*?\/?>/giu, '\n')
  text = text.replace(/<hr\b[^>]*?\/?>/giu, '\n\n---\n\n')
  text = text.replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/giu, (_m, d, s, u, inner) => {
    const label = collapseWhitespace(decodeEntities(inner.replace(/<[^>]+>/gu, ' ')))
    const href = collapseWhitespace(d ?? s ?? u ?? '')
    if (!href || /^(?:javascript|data):/iu.test(href)) return label
    return label ? `${label} (${href})` : href
  })
  text = text.replace(/<img\b[^>]*>/giu, (match) => {
    const attrs = parseAttributes(match.replace(/^<img\b/iu, '').replace(/\/?>$/u, ''))
    return attrs.alt ? `[图片：${collapseWhitespace(attrs.alt)}]` : ' '
  })
  text = text.replace(/<\/?(?:p|div|section|article|main|header|blockquote|pre|figure|figcaption|dl|dt|dd)\b[^>]*>/giu, '\n\n')
  text = text.replace(/<[^>]*>/gu, ' ')
  text = decodeEntities(text)

  const lines = text.split(/\r?\n/u).map(line => line.replace(/[ \t\f\v]+/gu, ' ').trim())
  let markdown = lines.join('\n').replace(/\n{3,}/gu, '\n\n').trim()
  const maxChars = options.maxChars ?? 60_000
  if (markdown.length > maxChars) markdown = `${markdown.slice(0, maxChars)}\n\n…（已截断）`
  return markdown
}

function yearFromDate(value) {
  const match = String(value ?? '').match(/(?:^|\D)((?:18|19|20|21)\d{2})(?:\D|$)/u)
  return match ? Number(match[1]) : null
}

/**
 * Extract useful page metadata and Markdown from one fetched HTML document.
 * Precedence: citation_* tags → description/OG → JSON-LD → headings/title.
 */
export function extractPageInfo(html, url = '', options = {}) {
  const source = String(html ?? '')
  const meta = collectMeta(source)
  const jsonld = extractJsonLdFields(source)
  const work = pickMainHtml(source)
  const markdown = htmlToMarkdown(work, options)
  const titleTag = collapseWhitespace(decodeEntities(
    source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1]?.replace(/<[^>]+>/gu, ' ') ?? '',
  ))

  const citationAuthors = meta.map.get('citation_author') ?? []
  const dcAuthors = [...(meta.map.get('dc.creator') ?? []), ...(meta.map.get('dcterms.creator') ?? [])]
  const authors = uniqueStrings([...citationAuthors, ...dcAuthors, ...(jsonld.authors ?? [])])
  const metaTitle = firstMeta(meta.map, ['citation_title', 'dc.title', 'og:title', 'twitter:title'])
  const title = collapseWhitespace(metaTitle) || jsonld.title || firstHeading(markdown) || titleTag
  const metaAbstract = firstMeta(meta.map, ['citation_abstract', 'dc.description', 'dcterms.abstract', 'description', 'og:description'])
  const abstract = collapseWhitespace(stripHtmlToText(metaAbstract)) || collapseWhitespace(stripHtmlToText(jsonld.abstract ?? '')) || ''

  let doi = normalizeDoi(firstMeta(meta.map, ['citation_doi']))
  if (!doi) {
    for (const candidate of [...(meta.map.get('dc.identifier') ?? []), ...(meta.map.get('dcterms.identifier') ?? [])]) {
      const match = String(candidate).match(/10\.\d{4,9}\/[^\s"'<>]+/u)
      if (match) { doi = normalizeDoi(match[0]); if (doi) break }
    }
  }
  if (!doi) doi = jsonld.doi ?? null

  const venue = firstMeta(meta.map, ['citation_journal_title', 'citation_conference_title', 'citation_book_title', 'dc.source']) || jsonld.venue || ''
  const date = firstMeta(meta.map, ['citation_publication_date', 'citation_date', 'citation_online_date', 'article:published_time', 'dc.date', 'date']) || jsonld.date || ''
  const pdfUrl = firstMeta(meta.map, ['citation_pdf_url']) || ''
  const description = firstMeta(meta.map, ['og:description', 'description'])
  const siteName = firstMeta(meta.map, ['og:site_name']) || (() => { try { return new URL(url).hostname } catch { return '' } })()

  return {
    title: collapseWhitespace(title) || markdown.match(/^#\s+(.+)$/mu)?.[1]?.trim() || titleTag,
    markdown,
    abstract: abstract || null,
    authors,
    venue: collapseWhitespace(venue) || null,
    doi,
    year: yearFromDate(date),
    publishedAt: date || null,
    pdfUrl: pdfUrl || null,
    description: description || null,
    siteName: siteName || null,
    titleTag: titleTag || null,
    metadata: {
      metaKeys: meta.ordered.map(item => item.key),
      hasJsonLd: Object.keys(jsonld).length > 0,
    },
  }
}

/** Compact identity used in caches and evidence provenance. */
export function pageTitleKey(title) {
  return normalizeTitle(title).slice(0, 120)
}
