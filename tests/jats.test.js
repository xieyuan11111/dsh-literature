import test from 'node:test'
import assert from 'node:assert/strict'
import { jatsToMarkdown, parseJatsArticle } from '../src/jats.js'

const fixture = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE article PUBLIC "-//NLM//DTD JATS" "JATS.dtd">
<?test instruction?>
<article article-type="research-article">
  <front>
    <journal-meta><journal-title-group><journal-title>Journal of Tests</journal-title></journal-title-group></journal-meta>
    <article-meta>
      <title-group><article-title>An <italic>Open</italic> Article</article-title></title-group>
      <abstract abstract-type="graphical"><p>GRAPHICAL_SHOULD_NOT_APPEAR</p></abstract>
      <abstract>
        <sec><title>Background</title>
          <p>Studies show <bold>benefit</bold> &amp; more<xref ref-type="bibr">1</xref>.</p>
        </sec>
      </abstract>
    </article-meta>
  </front>
  <body>
    <sec id="s1"><title>Introduction</title>
      <p>First paragraph with <ext-link>a link</ext-link>.</p>
      <list list-type="bullet">
        <list-item><p>First item</p></list-item>
        <list-item><p>Second item</p></list-item>
      </list>
      <sec><title>Subsection</title><p>Nested paragraph.</p></sec>
    </sec>
    <sec id="s2"><title>Methods</title>
      <p>We used a sample.</p>
      <table-wrap>
        <label>Table 1</label>
        <caption><title>Baseline</title><p>Characteristics</p></caption>
        <table>
          <thead><tr><th>Age</th><th>N</th></tr></thead>
          <tbody><tr><td>30</td><td>5</td></tr></tbody>
        </table>
      </table-wrap>
      <fig><label>Figure 1</label><caption><title>Study flow</title><p>Flow diagram text.</p></caption></fig>
    </sec>
  </body>
  <back>
    <ref-list><title>References</title><ref id="r1"><mixed-citation>REFERENCE_SHOULD_NOT_LEAK</mixed-citation></ref></ref-list>
  </back>
</article>`

test('parseJatsArticle converts article metadata, structured abstract and nested body sections', () => {
  const article = parseJatsArticle(fixture)
  assert.equal(article.title, 'An Open Article')
  assert.equal(article.journal, 'Journal of Tests')
  assert.equal(article.hasBody, true)
  assert.match(article.abstract, /Background/u)
  assert.match(article.abstract, /benefit & more/u)
  assert.match(article.markdown, /^# An Open Article/mu)
  assert.match(article.markdown, /\*Journal of Tests\*/u)
  assert.match(article.markdown, /## Abstract/u)
  assert.match(article.markdown, /### Background/u)
  assert.match(article.markdown, /## Introduction/u)
  assert.match(article.markdown, /### Subsection/u)
  assert.match(article.markdown, /## Methods/u)
  assert.match(article.markdown, /- First item/u)
  assert.match(article.markdown, /- Second item/u)
  assert.match(article.markdown, /Baseline/u)
  assert.match(article.markdown, /Table 1/u)
  assert.match(article.markdown, /Study flow/u)
  assert.match(article.markdown, /Flow diagram text/u)
  assert.deepEqual(article.sections.map(item => item.title), ['Introduction', 'Subsection', 'Methods'])
  assert.ok(!article.markdown.includes('GRAPHICAL_SHOULD_NOT_APPEAR'))
  assert.ok(!article.markdown.includes('REFERENCE_SHOULD_NOT_LEAK'))
  assert.ok(!article.markdown.includes('References'))
  assert.ok(!article.markdown.includes('<?test'))
})

test('jatsToMarkdown handles paragraphs, inline markup, footnotes and invalid input', () => {
  const md = jatsToMarkdown('<article><body><p>Hello <italic>world</italic> and <sub>2</sub>.</p></body></article>')
  assert.equal(md, 'Hello world and 2.')
  const plain = jatsToMarkdown('<article><front><abstract><p>Only abstract</p></abstract></front></article>')
  assert.match(plain, /## Abstract/u)
  assert.match(plain, /Only abstract/u)
  assert.throws(() => parseJatsArticle('<html><body>not a JATS article</body></html>'), /不是 JATS/u)
})
