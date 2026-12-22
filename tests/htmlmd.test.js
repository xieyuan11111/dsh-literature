import test from 'node:test'
import assert from 'node:assert/strict'
import { extractPageInfo, htmlToMarkdown } from '../src/htmlmd.js'

test('htmlToMarkdown removes active content while preserving readable structure', () => {
  const html = `<html><head><title>My paper</title><style>.x{color:red}</style></head>
  <body><nav>menu here</nav><article>
  <h1>Large Language Models</h1><script>alert(1)</script>
  <p>We study <b>academic</b> writing. <a href="https://example.org/x">Read more</a>.</p>
  <ul><li>First point</li><li>Second point</li></ul>
  </article><footer>copyright</footer></body></html>`
  const md = htmlToMarkdown(html)
  assert.match(md, /^# Large Language Models/mu)
  assert.match(md, /We study academic writing/)
  assert.match(md, /Read more \(https:\/\/example\.org\/x\)/)
  assert.match(md, /- First point/)
  assert.ok(!md.includes('alert(1)'))
  assert.ok(!md.includes('menu here'))
  assert.ok(!md.includes('copyright'))
  assert.ok(!md.includes('color:red'))
})

test('extractPageInfo reads citation meta tags and JSON-LD', () => {
  const html = `<html><head>
    <title>Ignored site title</title>
    <meta name="citation_title" content="A &amp; B: the paper">
    <meta name="citation_author" content="Alice Smith">
    <meta name="citation_author" content="Bob Jones">
    <meta name="citation_journal_title" content="Journal of Tests">
    <meta name="citation_publication_date" content="2024/05/01">
    <meta name="citation_doi" content="10.1234/abc">
    <meta name="citation_abstract" content="We examine &lt;i&gt;things&lt;/i&gt; in detail.">
  </head><body><article><h1>A &amp; B</h1><p>Body text about LLMs.</p></article></body></html>`
  const info = extractPageInfo(html, 'https://example.org/paper')
  assert.equal(info.title, 'A & B: the paper')
  assert.deepEqual(info.authors, ['Alice Smith', 'Bob Jones'])
  assert.equal(info.venue, 'Journal of Tests')
  assert.equal(info.doi, '10.1234/abc')
  assert.equal(info.year, 2024)
  assert.match(info.abstract, /We examine things in detail/)
  assert.match(info.markdown, /Body text about LLMs/)
  assert.equal(info.siteName, 'example.org')
})

test('extractPageInfo falls back to JSON-LD', () => {
  const html = `<html><body><script type="application/ld+json">${JSON.stringify({
    '@type': 'ScholarlyArticle',
    headline: 'A JSON-LD paper',
    abstract: 'Abstract from JSON-LD.',
    author: [{ '@type': 'Person', name: 'Jane Doe' }],
    datePublished: '2023-04-01',
    isPartOf: { name: 'Conf' },
    identifier: { '@type': 'PropertyValue', value: '10.5555/json' },
  })}</script><p>Some body text.</p></body></html>`
  const info = extractPageInfo(html, 'https://example.org/conf/1')
  assert.equal(info.title, 'A JSON-LD paper')
  assert.equal(info.abstract, 'Abstract from JSON-LD.')
  assert.deepEqual(info.authors, ['Jane Doe'])
  assert.equal(info.doi, '10.5555/json')
  assert.equal(info.year, 2023)
})
