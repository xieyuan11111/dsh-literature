// Small, local, human-readable caches and search records under the workspace
// `.litkb` directory. Graph state lives in kb.js.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { shortHash } from './util.js'

export function resolveDataDir(cwd, configured) {
  const base = cwd && String(cwd).trim() ? String(cwd) : process.cwd()
  const value = configured === undefined || configured === null || String(configured).trim() === ''
    ? '.litkb'
    : String(configured).trim()
  return resolve(base, value)
}

export const paths = Object.freeze({
  graph: dataDir => join(dataDir, 'graph.json'),
  searchDir: dataDir => join(dataDir, 'cache', 'searches'),
  search: (dataDir, id) => join(dataDir, 'cache', 'searches', `${id}.json`),
  pageDir: dataDir => join(dataDir, 'cache', 'pages'),
  page: (dataDir, url) => join(dataDir, 'cache', 'pages', `${shortHash(url, 20)}.json`),
  pageMarkdown: (dataDir, url) => join(dataDir, 'cache', 'pages', `${shortHash(url, 20)}.md`),
})

export function isSafeSearchId(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{4,64}$/iu.test(value)
}

export function isSafeCacheKey(value) {
  return typeof value === 'string' && /^[a-f0-9]{8,40}$/iu.test(value)
}

export async function readJson(path, fallback = undefined) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
}

export async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
  try {
    await rename(temp, path)
  } catch (error) {
    // A rare Windows sharing violation should not lose the existing file.
    await writeFile(path, JSON.stringify(value, null, 2), 'utf8').catch(() => {})
    await writeFile(temp, '', 'utf8').catch(() => {})
    throw error
  }
}

export async function saveSearchRecord(dataDir, record) {
  await mkdir(paths.searchDir(dataDir), { recursive: true })
  const path = paths.search(dataDir, record.searchId)
  await writeJsonAtomic(path, record)
  return path
}

export async function loadSearchRecord(dataDir, searchId) {
  if (!isSafeSearchId(searchId)) throw new Error('无效的 searchId。')
  return readJson(paths.search(dataDir, searchId), null)
}

export async function readPageCache(dataDir, url, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const value = await readJson(paths.page(dataDir, url), null)
  if (!value || !value.ok) return null
  if (ttlMs >= 0 && Date.now() - Number(value.fetchedAt ?? 0) > ttlMs) return null
  return value
}

export async function writePageCache(dataDir, url, value) {
  await mkdir(paths.pageDir(dataDir), { recursive: true })
  const record = { ...value, fetchedAt: Date.now() }
  await writeJsonAtomic(paths.page(dataDir, url), record)
  if (typeof record.markdown === 'string') {
    await writeFile(paths.pageMarkdown(dataDir, url), record.markdown, 'utf8').catch(() => {})
  }
  return record
}

export function pageMarkdownPath(dataDir, url) {
  return paths.pageMarkdown(dataDir, url)
}
