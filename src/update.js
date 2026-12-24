// Self-update helpers for dsh-literature.
//
// The update source is the project's public GitHub repository. Release assets
// are preferred when a GitHub Release exists; otherwise the tagged
// dist/dsh-literature-<version>.zip artifact is fetched through the GitHub API
// (with raw.githubusercontent.com as a fallback). Every archive is checked
// against its published SHA-256 before extraction. The zip reader is a small
// purpose-built implementation for the release artifact (stored/deflated
// entries, no encryption, no symlinks, no ZIP64) so no extra dependency or
// shell command is required.

import { createHash } from 'node:crypto'
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'

export const PLUGIN_REPO = 'xieyuan11111/dsh-literature'
export const PLUGIN_PACKAGE_NAME = '@local/dsh-literature'
export const DEFAULT_UPDATE_TIMEOUT_MS = 20000
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60000
export const MAX_UPDATE_ZIP_BYTES = 20 * 1024 * 1024
export const MAX_EXTRACTED_BYTES = 50 * 1024 * 1024

export class UpdateError extends Error {
  constructor(message, code = 'update-error', status = null) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
    this.status = status
  }
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

/** Parse a release/tag version, accepting an optional leading v. */
export function parseSemver(value) {
  const match = SEMVER_RE.exec(String(value ?? '').trim())
  if (!match) return null
  const prerelease = match[4] ? match[4].split('.') : []
  if (prerelease.some(part => part === '')) return null
  return {
    raw: String(value).trim(),
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  }
}

export function formatSemver(parsed) {
  if (!parsed) return ''
  return `${parsed.major}.${parsed.minor}.${parsed.patch}${parsed.prerelease.length > 0 ? `-${parsed.prerelease.join('.')}` : ''}`
}

function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0
  if (left.length === 0) return 1
  if (right.length === 0) return -1
  const count = Math.max(left.length, right.length)
  for (let index = 0; index < count; index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    if (a === b) continue
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) return Number(a) < Number(b) ? -1 : 1
    if (aNumeric) return -1
    if (bNumeric) return 1
    return a < b ? -1 : 1
  }
  return 0
}

/** Semver precedence comparison; accepts strings or parseSemver results. */
export function compareSemver(left, right) {
  const a = typeof left === 'string' ? parseSemver(left) : left
  const b = typeof right === 'string' ? parseSemver(right) : right
  if (!a || !b) throw new UpdateError('无法比较无效的版本号。', 'invalid-version')
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1
  }
  return comparePrerelease(a.prerelease, b.prerelease)
}

export function isNewerVersion(latest, current) {
  return compareSemver(latest, current) > 0
}

export function releaseAssetNames(version) {
  return {
    zip: `dsh-literature-${version}.zip`,
    sha256: `dsh-literature-${version}.zip.sha256`,
  }
}

function githubHeaders(userAgent, accept = 'application/vnd.github+json') {
  return {
    'user-agent': userAgent,
    accept,
    'x-github-api-version': '2022-11-28',
  }
}

async function requestWithTimeout(request, url, init, timeoutMs, outerSignal) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1000, Number(timeoutMs) || DEFAULT_UPDATE_TIMEOUT_MS))
  timer.unref?.()
  let onAbort
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort()
    else {
      onAbort = () => controller.abort()
      outerSignal.addEventListener('abort', onAbort, { once: true })
    }
  }
  try {
    return await request(url, { ...init, signal: controller.signal, redirect: 'follow' })
  } catch (error) {
    if (timedOut) throw new UpdateError('请求超时，请检查网络后重试。', 'timeout')
    if (outerSignal?.aborted) throw new UpdateError('请求已取消。', 'aborted')
    throw new UpdateError(`网络请求失败：${error?.message ?? String(error)}`, 'network-error')
  } finally {
    clearTimeout(timer)
    if (onAbort) outerSignal.removeEventListener('abort', onAbort)
  }
}

function rateLimitHint(status, message = '') {
  if (status === 429 || (status === 403 && /rate limit|abuse/i.test(message))) {
    return 'GitHub API 限流：请稍后再试。'
  }
  return ''
}

async function getGithubJson(request, url, headers, timeoutMs, signal) {
  const response = await requestWithTimeout(request, url, { headers }, timeoutMs, signal)
  if (response.status === 404) return { notFound: true, response }
  if (!response.ok) {
    let detail = ''
    try { detail = await response.text() } catch { detail = '' }
    let apiMessage = ''
    try { apiMessage = String(JSON.parse(detail)?.message ?? '') } catch { apiMessage = '' }
    const hint = rateLimitHint(response.status, apiMessage || detail)
    throw new UpdateError(
      `GitHub 请求失败（HTTP ${response.status}）${hint ? `：${hint}` : apiMessage ? `：${apiMessage}` : ''}`,
      'github-error',
      response.status,
    )
  }
  let data
  try { data = await response.json() } catch { throw new UpdateError('GitHub 返回了无法解析的响应。', 'bad-response') }
  return { data, response }
}

/**
 * Check GitHub releases and tags for the newest published version.
 * Returns download descriptors that stay on the Host; callers should expose
 * only publicUpdateInfo() to the browser or model.
 */
export async function checkForUpdate(options = {}) {
  const currentVersion = String(options.currentVersion ?? '').trim()
  if (!parseSemver(currentVersion)) throw new UpdateError('当前插件版本号无效，无法检查更新。', 'invalid-current-version')
  const repo = options.repo || PLUGIN_REPO
  const apiBase = String(options.apiBase || 'https://api.github.com').replace(/\/+$/, '')
  const rawBase = String(options.rawBase || 'https://raw.githubusercontent.com').replace(/\/+$/, '')
  const userAgent = options.userAgent || `dsh-literature/${currentVersion}`
  const request = options.request || globalThis.fetch
  const timeoutMs = options.timeoutMs || DEFAULT_UPDATE_TIMEOUT_MS
  const signal = options.signal
  const headers = githubHeaders(userAgent)

  const releasesResponse = await getGithubJson(
    request,
    `${apiBase}/repos/${repo}/releases?per_page=100`,
    headers,
    timeoutMs,
    signal,
  )
  const releases = !releasesResponse.notFound && Array.isArray(releasesResponse.data)
    ? releasesResponse.data
      .filter(release => release && !release.draft && parseSemver(release.tag_name))
      .sort((a, b) => compareSemver(b.tag_name, a.tag_name))
    : []

  let releaseCandidate = null
  for (const release of releases) {
    const parsed = parseSemver(release.tag_name)
    const version = formatSemver(parsed)
    const names = releaseAssetNames(version)
    const zipAsset = Array.isArray(release.assets)
      ? release.assets.find(asset => asset && asset.name === names.zip && typeof asset.browser_download_url === 'string')
      : null
    if (!zipAsset) continue
    const shaAsset = Array.isArray(release.assets)
      ? release.assets.find(asset => asset && asset.name === names.sha256 && typeof asset.browser_download_url === 'string')
      : null
    releaseCandidate = {
      source: 'release',
      version,
      tag: release.tag_name,
      name: release.name || release.tag_name,
      publishedAt: release.published_at || null,
      notes: release.body || '',
      htmlUrl: release.html_url || `https://github.com/${repo}/releases/tag/${encodeURIComponent(release.tag_name)}`,
      releaseZipUrl: zipAsset.browser_download_url,
      releaseShaUrl: shaAsset?.browser_download_url || null,
      releaseZipSize: Number.isFinite(Number(zipAsset.size)) ? Number(zipAsset.size) : null,
    }
    break
  }

  const tagsResponse = await getGithubJson(
    request,
    `${apiBase}/repos/${repo}/tags?per_page=100`,
    headers,
    timeoutMs,
    signal,
  )
  const tags = !tagsResponse.notFound && Array.isArray(tagsResponse.data)
    ? tagsResponse.data
      .filter(tag => tag && parseSemver(tag.name))
      .sort((a, b) => compareSemver(b.name, a.name))
    : []
  const tagCandidate = tags.length > 0
    ? {
        source: 'tag',
        version: formatSemver(parseSemver(tags[0].name)),
        tag: tags[0].name,
        name: tags[0].name,
        publishedAt: null,
        notes: '',
        htmlUrl: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tags[0].name)}`,
        releaseZipUrl: null,
        releaseShaUrl: null,
        releaseZipSize: null,
      }
    : null

  let candidate = releaseCandidate
  if (!candidate || (tagCandidate && compareSemver(tagCandidate.version, candidate.version) > 0)) {
    candidate = tagCandidate
  }
  if (!candidate) {
    throw new UpdateError('没有找到可用的发布版本（GitHub Releases 与 Tags 均为空）。', 'no-release')
  }

  const names = releaseAssetNames(candidate.version)
  const apiContentsHeaders = githubHeaders(userAgent, 'application/vnd.github.raw+json')
  const zipUrls = []
  if (candidate.releaseZipUrl) zipUrls.push({ url: candidate.releaseZipUrl, headers: githubHeaders(userAgent, 'application/octet-stream') })
  zipUrls.push({
    url: `${apiBase}/repos/${repo}/contents/dist/${encodeURIComponent(names.zip)}?ref=${encodeURIComponent(candidate.tag)}`,
    headers: apiContentsHeaders,
  })
  zipUrls.push({
    url: `${rawBase}/${repo}/${encodeURIComponent(candidate.tag)}/dist/${encodeURIComponent(names.zip)}`,
    headers: githubHeaders(userAgent, '*/*'),
  })
  const shaUrls = []
  if (candidate.releaseShaUrl) shaUrls.push({ url: candidate.releaseShaUrl, headers: githubHeaders(userAgent, 'application/octet-stream') })
  shaUrls.push({
    url: `${apiBase}/repos/${repo}/contents/dist/${encodeURIComponent(names.sha256)}?ref=${encodeURIComponent(candidate.tag)}`,
    headers: apiContentsHeaders,
  })
  shaUrls.push({
    url: `${rawBase}/${repo}/${encodeURIComponent(candidate.tag)}/dist/${encodeURIComponent(names.sha256)}`,
    headers: githubHeaders(userAgent, '*/*'),
  })

  return {
    currentVersion,
    latestVersion: candidate.version,
    updateAvailable: isNewerVersion(candidate.version, currentVersion),
    source: candidate.source,
    checkedAt: new Date().toISOString(),
    latest: {
      version: candidate.version,
      tag: candidate.tag,
      name: candidate.name,
      publishedAt: candidate.publishedAt,
      notes: candidate.notes,
      htmlUrl: candidate.htmlUrl,
    },
    asset: {
      zipName: names.zip,
      shaName: names.sha256,
      size: candidate.releaseZipSize,
      zipUrls,
      shaUrls,
    },
  }
}

/** Strip internal download descriptors before sending update metadata out. */
export function publicUpdateInfo(info) {
  return {
    currentVersion: info.currentVersion,
    latestVersion: info.latestVersion,
    updateAvailable: info.updateAvailable === true,
    source: info.source,
    checkedAt: info.checkedAt,
    latest: {
      version: info.latest?.version ?? info.latestVersion,
      tag: info.latest?.tag ?? '',
      name: info.latest?.name ?? '',
      publishedAt: info.latest?.publishedAt ?? null,
      notes: info.latest?.notes ?? '',
      htmlUrl: info.latest?.htmlUrl ?? '',
    },
    asset: {
      name: info.asset?.zipName ?? '',
      size: info.asset?.size ?? null,
    },
  }
}

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function parseSha256File(value) {
  const match = /\b([0-9a-fA-F]{64})\b/.exec(String(value ?? ''))
  if (!match) throw new UpdateError('更新包缺少有效的 SHA-256 校验值，已拒绝安装。', 'missing-checksum')
  return match[1].toLowerCase()
}

/** Download the update archive and verify it against the published SHA-256. */
export async function downloadUpdate(info, options = {}) {
  const asset = info?.asset
  if (!asset || !Array.isArray(asset.zipUrls) || asset.zipUrls.length === 0) {
    throw new UpdateError('更新信息缺少下载地址，请重新检查更新。', 'missing-asset')
  }
  if (!Array.isArray(asset.shaUrls) || asset.shaUrls.length === 0) {
    throw new UpdateError('更新信息缺少 SHA-256 校验地址，已拒绝安装。', 'missing-checksum')
  }
  const request = options.request || globalThis.fetch
  const timeoutMs = options.timeoutMs || DEFAULT_DOWNLOAD_TIMEOUT_MS
  const signal = options.signal
  const maxZipBytes = Number(options.maxZipBytes) || MAX_UPDATE_ZIP_BYTES
  const userAgent = options.userAgent || `dsh-literature/${info.currentVersion || 'update'}`
  const errors = []
  let zip = null
  let zipUrl = ''
  for (const candidate of asset.zipUrls) {
    try {
      const response = await requestWithTimeout(request, candidate.url, {
        headers: { ...githubHeaders(userAgent, '*/*'), ...(candidate.headers || {}) },
      }, timeoutMs, signal)
      if (!response.ok) {
        const hint = rateLimitHint(response.status)
        throw new UpdateError(`下载更新包失败（HTTP ${response.status}）${hint ? `：${hint}` : ''}`, 'download-failed', response.status)
      }
      const declared = Number(response.headers?.get?.('content-length') ?? 0)
      if (Number.isFinite(declared) && declared > maxZipBytes) {
        throw new UpdateError('更新包超过允许的大小上限。', 'too-large')
      }
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length > maxZipBytes) throw new UpdateError('更新包超过允许的大小上限。', 'too-large')
      if (buffer.length === 0) throw new UpdateError('下载到的更新包为空。', 'empty-asset')
      zip = buffer
      zipUrl = candidate.url
      break
    } catch (error) {
      errors.push(error?.message ?? String(error))
    }
  }
  if (!zip) {
    throw new UpdateError(`下载更新包失败：${errors[errors.length - 1] || '所有下载地址均不可用'}`, 'download-failed')
  }

  let shaText = null
  let shaUrl = ''
  const shaErrors = []
  for (const candidate of asset.shaUrls) {
    try {
      const response = await requestWithTimeout(request, candidate.url, {
        headers: { ...githubHeaders(userAgent, '*/*'), ...(candidate.headers || {}) },
      }, timeoutMs, signal)
      if (!response.ok) throw new UpdateError(`下载校验值失败（HTTP ${response.status}）`, 'checksum-download-failed', response.status)
      shaText = await response.text()
      shaUrl = candidate.url
      break
    } catch (error) {
      shaErrors.push(error?.message ?? String(error))
    }
  }
  if (shaText === null) {
    throw new UpdateError(`无法取得 SHA-256 校验值，已拒绝安装：${shaErrors[shaErrors.length - 1] || '所有校验地址均不可用'}`, 'checksum-download-failed')
  }
  const expected = parseSha256File(shaText)
  const actual = sha256Hex(zip)
  if (actual !== expected) {
    throw new UpdateError(`更新包 SHA-256 校验失败，已拒绝安装。期望 ${expected}，实际 ${actual}。`, 'checksum-mismatch')
  }
  return { zip, sha256: actual, expectedSha256: expected, zipUrl, shaUrl }
}

let crcTable = null

function crc32(buffer) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let index = 0; index < buffer.length; index += 1) {
    crc = crcTable[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function assertSafeEntryPath(name) {
  if (typeof name !== 'string' || name === '') throw new UpdateError('更新包包含空文件名。', 'unsafe-archive')
  if (name.includes('\0') || name.includes('\\')) throw new UpdateError(`更新包包含非法路径：${name}`, 'unsafe-archive')
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new UpdateError(`更新包包含绝对路径：${name}`, 'unsafe-archive')
  const parts = name.split('/')
  if (parts.some(part => part === '..' || part === '.' || part === '')) {
    throw new UpdateError(`更新包包含不安全的路径：${name}`, 'unsafe-archive')
  }
}

/**
 * Read a release zip (stored/deflated entries only) into memory.
 * Returns [{path, data}] with any single common root directory stripped.
 */
export function readReleaseZip(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new UpdateError('更新包不是有效的 ZIP 文件。', 'bad-archive')
  const maxExtracted = Number(options.maxExtractedBytes) || MAX_EXTRACTED_BYTES
  const eocdMin = Math.max(0, buffer.length - 22 - 0xffff)
  let eocd = -1
  for (let offset = buffer.length - 22; offset >= eocdMin; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break }
  }
  if (eocd < 0) throw new UpdateError('更新包不是有效的 ZIP 文件（找不到目录结尾）。', 'bad-archive')
  const total = buffer.readUInt16LE(eocd + 10)
  const centralSize = buffer.readUInt32LE(eocd + 12)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  if (total === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new UpdateError('更新包使用了不支持的 ZIP64 格式。', 'unsupported-archive')
  }
  if (centralOffset + centralSize > buffer.length) throw new UpdateError('更新包目录超出文件范围。', 'bad-archive')
  const entries = []
  const seen = new Set()
  let cursor = centralOffset
  let totalBytes = 0
  for (let index = 0; index < total; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new UpdateError('更新包中央目录损坏。', 'bad-archive')
    }
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const crc = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const externalAttributes = buffer.readUInt32LE(cursor + 38)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    if (cursor + 46 + nameLength + extraLength + commentLength > buffer.length) {
      throw new UpdateError('更新包中央目录项超出文件范围。', 'bad-archive')
    }
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    cursor += 46 + nameLength + extraLength + commentLength
    if (flags & 0x1) throw new UpdateError('更新包包含加密条目，已拒绝安装。', 'unsupported-archive')
    if ((externalAttributes >>> 16) & 0xf000 === 0xa000) {
      throw new UpdateError(`更新包包含符号链接：${name}`, 'unsafe-archive')
    }
    if (name.endsWith('/')) continue
    assertSafeEntryPath(name)
    if (seen.has(name)) throw new UpdateError(`更新包包含重复路径：${name}`, 'bad-archive')
    seen.add(name)
    if (method !== 0 && method !== 8) throw new UpdateError(`更新包使用了不支持的压缩方式（${method}）：${name}`, 'unsupported-archive')
    if (uncompressedSize > maxExtracted || totalBytes + uncompressedSize > maxExtracted) {
      throw new UpdateError('更新包解压后的内容超过大小上限。', 'too-large')
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new UpdateError(`更新包本地文件头损坏：${name}`, 'bad-archive')
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    if (dataStart + compressedSize > buffer.length) throw new UpdateError(`更新包条目数据超出文件范围：${name}`, 'bad-archive')
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    let data
    try {
      data = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed)
    } catch {
      throw new UpdateError(`更新包条目解压失败：${name}`, 'bad-archive')
    }
    if (data.length !== uncompressedSize) throw new UpdateError(`更新包条目大小不一致：${name}`, 'bad-archive')
    if (crc32(data) !== crc) throw new UpdateError(`更新包条目 CRC 校验失败：${name}`, 'bad-archive')
    totalBytes += data.length
    entries.push({ path: name, data })
  }
  if (cursor > centralOffset + centralSize + 1) throw new UpdateError('更新包中央目录大小不一致。', 'bad-archive')
  if (entries.length === 0) throw new UpdateError('更新包为空。', 'bad-archive')

  // Release archives built by this project contain one top-level directory
  // named after the package. Strip it when every file shares that directory.
  const firstSegments = new Set(entries.map(entry => entry.path.split('/')[0]))
  let strip = ''
  if (firstSegments.size === 1 && entries.every(entry => entry.path.includes('/'))) {
    strip = `${entries[0].path.split('/')[0]}/`
  }
  const normalized = entries.map(entry => ({
    path: strip ? entry.path.slice(strip.length) : entry.path,
    data: entry.data,
  }))
  for (const entry of normalized) {
    if (entry.path === '') throw new UpdateError('更新包包含空文件名。', 'bad-archive')
  }
  return normalized
}

const ALLOWED_TOP_LEVEL = new Set([
  'package.json', 'index.js', 'client.js', 'cordis.patch.yml', 'README.md',
  'LICENSE', 'icon.svg', '.gitignore',
])
const ALLOWED_DIRECTORIES = ['src/', 'tests/', 'locale/']

/** Validate the extracted release before any installed file is touched. */
export function validateReleaseFiles(entries, expectedVersion) {
  if (!Array.isArray(entries) || entries.length === 0) throw new UpdateError('更新包为空。', 'bad-archive')
  const files = new Map()
  const lowerSeen = new Set()
  for (const entry of entries) {
    const path = entry.path
    assertSafeEntryPath(path)
    const lower = path.toLowerCase()
    if (lowerSeen.has(lower)) throw new UpdateError(`更新包包含重复或仅大小写不同的路径：${path}`, 'bad-archive')
    lowerSeen.add(lower)
    const allowed = ALLOWED_TOP_LEVEL.has(path) || ALLOWED_DIRECTORIES.some(prefix => path.startsWith(prefix) && path.length > prefix.length)
    if (!allowed) throw new UpdateError(`更新包包含不允许的文件：${path}`, 'unexpected-file')
    files.set(path, entry.data)
  }
  for (const required of ['package.json', 'index.js', 'client.js', 'cordis.patch.yml']) {
    if (!files.has(required)) throw new UpdateError(`更新包缺少必要文件：${required}`, 'bad-archive')
  }
  let manifest
  try { manifest = JSON.parse(files.get('package.json').toString('utf8')) } catch {
    throw new UpdateError('更新包中的 package.json 无法解析。', 'bad-archive')
  }
  if (manifest?.name !== PLUGIN_PACKAGE_NAME) {
    throw new UpdateError(`更新包不是 ${PLUGIN_PACKAGE_NAME}。`, 'wrong-package')
  }
  if (!parseSemver(manifest?.version)) throw new UpdateError('更新包中的版本号无效。', 'bad-archive')
  if (expectedVersion && formatSemver(parseSemver(manifest.version)) !== formatSemver(parseSemver(expectedVersion))) {
    throw new UpdateError(`更新包版本 ${manifest.version} 与预期版本 ${expectedVersion} 不一致。`, 'version-mismatch')
  }
  return {
    version: manifest.version,
    files: [...files.entries()].map(([path, data]) => ({ path, data })),
  }
}

export function extractReleaseZip(buffer, options = {}) {
  const entries = readReleaseZip(buffer, options)
  return validateReleaseFiles(entries, options.expectedVersion)
}

function withinDirectory(root, target) {
  const rel = relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function backupFileFor(backupDir, rel) {
  return join(backupDir, 'files', ...rel.split('/'))
}

/**
 * Back up overwritten files, then write each release file through a sibling
 * temporary and rename. On any write failure the already-processed files are
 * restored from the backup before the error is rethrown.
 */
export async function applyReleaseFiles({ packageDir, files, backupDir, version }) {
  if (!packageDir || !backupDir || !Array.isArray(files) || files.length === 0) {
    throw new UpdateError('缺少更新文件或目标目录。', 'invalid-apply')
  }
  const root = resolve(packageDir)
  const backupRoot = resolve(backupDir)
  if (root === backupRoot || backupRoot.startsWith(`${root}${sep}`)) {
    throw new UpdateError('备份目录必须位于插件目录之外。', 'invalid-backup-dir')
  }
  const rootInfo = await stat(root).catch(() => null)
  if (!rootInfo || !rootInfo.isDirectory()) throw new UpdateError('插件目录不存在。', 'invalid-package-dir')
  await mkdir(join(backupRoot, 'files'), { recursive: true })
  const manifest = {
    version: version || '',
    createdAt: new Date().toISOString(),
    files: [],
  }
  for (const file of files) {
    const target = resolve(root, ...file.path.split('/'))
    if (!withinDirectory(root, target)) throw new UpdateError(`目标路径越出插件目录：${file.path}`, 'unsafe-target')
    const info = await lstat(target).catch(error => {
      if (error?.code === 'ENOENT') return null
      throw error
    })
    if (info?.isSymbolicLink()) throw new UpdateError(`拒绝覆盖符号链接：${file.path}`, 'unsafe-target')
    if (info && !info.isFile()) throw new UpdateError(`目标不是普通文件：${file.path}`, 'unsafe-target')
    manifest.files.push({ path: file.path, existed: Boolean(info) })
    if (info) {
      const backupTarget = backupFileFor(backupRoot, file.path)
      await mkdir(dirname(backupTarget), { recursive: true })
      await copyFile(target, backupTarget)
    }
  }
  await writeFile(join(backupRoot, 'backup.json'), JSON.stringify(manifest, null, 2), 'utf8')

  const written = []
  try {
    for (const file of files) {
      const target = resolve(root, ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      const temp = `${target}.dsh-update-${process.pid}-${Date.now().toString(36)}.tmp`
      try {
        await writeFile(temp, file.data)
        try {
          await rename(temp, target)
        } catch (error) {
          if (error?.code !== 'EEXIST' && error?.code !== 'EPERM') throw error
          await unlink(target).catch(() => {})
          await rename(temp, target)
        }
      } finally {
        await rm(temp, { force: true }).catch(() => {})
      }
      written.push(file.path)
    }
  } catch (error) {
    await restoreBackup(backupRoot, root).catch(() => {})
    throw new UpdateError(`写入更新文件失败，已尝试从备份恢复：${error?.message ?? String(error)}`, 'apply-failed')
  }
  return { ok: true, backupDir: backupRoot, written }
}

/** Restore files recorded in a backup created by applyReleaseFiles(). */
export async function restoreBackup(backupDir, packageDir) {
  const backupRoot = resolve(backupDir)
  const root = resolve(packageDir)
  let manifest
  try { manifest = JSON.parse(await readFile(join(backupRoot, 'backup.json'), 'utf8')) } catch {
    throw new UpdateError('备份清单不存在或无法读取。', 'bad-backup')
  }
  if (!Array.isArray(manifest?.files)) throw new UpdateError('备份清单格式无效。', 'bad-backup')
  let restored = 0
  for (const item of [...manifest.files].reverse()) {
    const target = resolve(root, ...String(item.path).split('/'))
    if (!withinDirectory(root, target)) throw new UpdateError(`备份路径越出插件目录：${item.path}`, 'bad-backup')
    if (item.existed) {
      const source = backupFileFor(backupRoot, item.path)
      await mkdir(dirname(target), { recursive: true })
      await copyFile(source, target)
    } else {
      await rm(target, { force: true })
    }
    restored += 1
  }
  return { ok: true, restored }
}

export const updateInternals = Object.freeze({
  crc32,
  githubHeaders,
  assertSafeEntryPath,
  withinDirectory,
})
