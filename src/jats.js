// Minimal, dependency-free JATS XML to readable Markdown conversion for
// Europe PMC open-access full text. It deliberately keeps prose, section
// headings, lists, captions and table cells, while omitting reference lists.
// The result is a reading/search aid, not a layout-perfect rendering.

import { collapseWhitespace, decodeEntities } from './util.js'

function cleanJatsXml(xml) {
  return String(xml ?? '')
    .replace(/^\uFEFF/u, '')
    .replace(/<!DOCTYPE[^>]*>/giu, '')
    .replace(/<\?[\s\S]*?\?>/gu, '')
    .replace(/<!--[\s\S]*?-->/gu, '')
    // A CDATA block is text, not markup. Escape its contents so the tokenizer
    // keeps it verbatim.
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, (_, inner) => inner.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;'))
}

function findElement(xml, tag) {
  const match = String(xml).match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'iu'))
  return match ? match[1] : ''
}

function textOf(fragment) {
  return collapseWhitespace(decodeEntities(String(fragment ?? '').replace(/<[^>]*>/gu, ' ')))
}

function convertFragment(fragment, startLevel = 2) {
  let out = ''
  let secDepth = 0
  let listItemDepth = 0
  let captionDepth = 0
  const skipStack = []
  const tagRe = /<(\/?)([A-Za-z][\w:.-]*)([^<>]*?)(\/?)>/gu
  let last = 0
  let match

  const appendText = (text) => {
    if (!text) return
    out += decodeEntities(text).replace(/\s+/gu, ' ')
  }

  while ((match = tagRe.exec(fragment)) !== null) {
    const between = fragment.slice(last, match.index)
    last = match.index + match[0].length
    const isClose = match[1] === '/'
    const name = match[2].toLowerCase()
    const selfClosing = match[0].endsWith('/>')

    if (skipStack.length > 0) {
      if (isClose) {
        const index = skipStack.lastIndexOf(name)
        if (index >= 0) skipStack.length = index
      } else if (!selfClosing) {
        skipStack.push(name)
      }
      continue
    }
    appendText(between)
    if (!isClose && name === 'ref-list') {
      if (!selfClosing) skipStack.push(name)
      continue
    }

    if (name === 'sec') {
      if (isClose) secDepth = Math.max(0, secDepth - 1)
      else secDepth += 1
      out += '\n\n'
    } else if (name === 'title') {
      if (isClose) {
        out += captionDepth > 0 ? ' ' : '\n\n'
      } else if (captionDepth > 0) {
        out += ' '
      } else {
        const level = Math.min(6, startLevel + Math.max(0, secDepth - 1))
        out += `\n\n${'#'.repeat(level)} `
      }
    } else if (name === 'p') {
      if (listItemDepth > 0) out += isClose ? '\n' : ' '
      else out += '\n\n'
    } else if (name === 'list-item') {
      if (isClose) {
        listItemDepth = Math.max(0, listItemDepth - 1)
        out += '\n'
      } else {
        listItemDepth += 1
        out += '\n- '
      }
    } else if (name === 'list') {
      out += isClose ? '\n' : '\n'
    } else if (name === 'caption') {
      if (isClose) {
        captionDepth = Math.max(0, captionDepth - 1)
        out += '\n'
      } else {
        captionDepth += 1
        out += '\n'
      }
    } else if (name === 'table-wrap' || name === 'fig' || name === 'figure' || name === 'disp-formula' || name === 'disp-quote' || name === 'boxed-text') {
      out += '\n\n'
    } else if (name === 'tr') {
      out += '\n'
    } else if (name === 'td' || name === 'th') {
      if (!isClose) out += ' | '
    } else if (name === 'break') {
      out += '\n'
    } else if (name === 'table-wrap-foot' || name === 'fn-group') {
      out += '\n'
    }
  }
  if (skipStack.length === 0) appendText(fragment.slice(last))

  return out
    .replace(/\u00a0/gu, ' ')
    .replace(/[ \t]+/gu, ' ')
    .replace(/ *\n */gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

export function parseJatsArticle(xml) {
  const source = cleanJatsXml(xml)
  if (!/<article\b/iu.test(source)) throw new Error('返回内容不是 JATS 文章 XML。')
  const title = textOf(findElement(source, 'article-title'))
  const journal = textOf(findElement(source, 'journal-title'))
  const abstractParts = []
  for (const match of source.matchAll(/<abstract\b([^>]*)>([\s\S]*?)<\/abstract>/giu)) {
    const attrs = match[1] ?? ''
    if (/abstract-type\s*=\s*["'](?:graphical|video|audio|other)["']/iu.test(attrs)) continue
    const rendered = convertFragment(match[2], 3)
    if (rendered) abstractParts.push(rendered)
  }
  const abstract = abstractParts.join('\n\n')
  const bodyMatch = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/iu)
  const body = bodyMatch ? convertFragment(bodyMatch[1], 2) : ''
  const parts = []
  if (title) parts.push(`# ${title}`)
  if (journal) parts.push(`*${journal}*`)
  if (abstract) parts.push(`## Abstract\n\n${abstract}`)
  if (body) parts.push(body)
  const markdown = parts.join('\n\n').replace(/\n{3,}/gu, '\n\n').trim()
  const sections = [...body.matchAll(/^(#{2,6})\s+(.+)$/gmu)].map(item => ({
    level: item[1].length,
    title: collapseWhitespace(item[2]),
  }))
  return { title, journal, abstract, markdown, sections, hasBody: Boolean(body) }
}

export function jatsToMarkdown(xml) {
  return parseJatsArticle(xml).markdown
}

export const jatsInternals = { convertFragment, cleanJatsXml }
