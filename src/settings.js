// Settings-page helpers shared by the Host route and its tests. Pure data
// shaping/validation lives here; the Host entry owns the actual configEditor
// and credentials calls.

import {
  ALL_SOURCES,
  AUX_SOURCES,
  SOURCE_LABELS,
  isPlainObject,
  normalizeSourceId,
} from './util.js'
import { normalizeConfig } from './runtime.js'

const NUMERIC_FIELDS = Object.freeze({
  limit: [1, 30],
  perSourceLimit: [1, 20],
  auxQueryLimit: [1, 4],
  requestTimeoutMs: [3000, 120000],
  pageMaxChars: [2000, 200000],
})

const BOOLEAN_FIELDS = Object.freeze(['searxngGoogleScholar', 'readWorkspaceEnv'])

/** Values the settings form edits, in the form the form renders. */
export function settingsFields(config) {
  return {
    enabledSources: config.enabledSources.length > 0 ? [...config.enabledSources] : [...ALL_SOURCES],
    dataDir: config.dataDir,
    searxngUrl: config.searxngUrl,
    searxngGoogleScholar: config.searxngGoogleScholar,
    limit: config.limit,
    perSourceLimit: config.perSourceLimit,
    auxQueryLimit: config.auxQueryLimit,
    requestTimeoutMs: config.requestTimeoutMs,
    pageMaxChars: config.pageMaxChars,
    readWorkspaceEnv: config.readWorkspaceEnv,
  }
}

export function settingsDefaults() {
  return settingsFields(normalizeConfig({}))
}

export function sourceOptions() {
  return ALL_SOURCES.map((id) => ({
    id,
    label: SOURCE_LABELS[id] ?? id,
    kind: AUX_SOURCES.includes(id) ? 'aux' : 'core',
  }))
}

/** API-key credentials the settings page can address, using the resolved refs. */
export function credentialSpecs(config) {
  return [
    {
      id: 'tavily',
      label: 'Tavily',
      refs: [...config.refs.tavily],
      description: '辅助网页发现；TAVILY_API_KEY。',
    },
    {
      id: 'ncbi',
      label: 'PubMed / NCBI',
      refs: [...config.refs.ncbi],
      description: 'NCBI E-utilities API Key；可提高 PubMed 限额。',
    },
    {
      id: 'serpapi',
      label: 'SerpAPI（Google Scholar）',
      refs: [...config.refs.serp],
      description: 'Google Scholar 的第三方 API；SERPAPI_API_KEY。',
    },
    {
      id: 'semanticScholar',
      label: 'Semantic Scholar',
      refs: [...config.refs.semanticScholar],
      description: '可提高 Semantic Scholar API 限额；SEMANTIC_SCHOLAR_API_KEY。',
    },
    {
      id: 'openalex',
      label: 'OpenAlex',
      refs: [...config.refs.openalex],
      description: '可选的 OpenAlex API Key。',
    },
  ]
}

function parseInteger(value, label, min, max) {
  const number = typeof value === 'number' ? value : Number(String(value ?? '').trim())
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${label} 必须是 ${min}–${max} 的整数。`)
  }
  return number
}

/**
 * Validate a settings-page save payload. Returns the raw config overrides to
 * write (or null when no config change was supplied) and concrete credential
 * operations with resolved refs and trimmed values.
 */
export function validateSettingsPayload(payload, config) {
  if (!isPlainObject(payload)) throw new Error('请求体必须是 JSON 对象。')
  const result = { configPatch: null, keyOps: [] }

  if (payload.config !== undefined) {
    if (!isPlainObject(payload.config)) throw new Error('config 必须是对象。')
    const input = payload.config
    const patch = {}

    if (Object.prototype.hasOwnProperty.call(input, 'enabledSources')) {
      if (!Array.isArray(input.enabledSources)) throw new Error('enabledSources 必须是来源 id 数组。')
      const ids = []
      for (const raw of input.enabledSources) {
        const id = normalizeSourceId(raw)
        if (!id) throw new Error(`未知来源：${String(raw)}`)
        if (!ids.includes(id)) ids.push(id)
      }
      if (ids.length === 0) throw new Error('至少启用一个来源。')
      patch.enabledSources = ids.length === ALL_SOURCES.length ? [] : ids
    }

    for (const [key, [min, max]] of Object.entries(NUMERIC_FIELDS)) {
      if (Object.prototype.hasOwnProperty.call(input, key)) {
        patch[key] = parseInteger(input[key], key, min, max)
      }
    }
    for (const key of BOOLEAN_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(input, key)) {
        if (typeof input[key] !== 'boolean') throw new Error(`${key} 必须是布尔值。`)
        patch[key] = input[key]
      }
    }
    if (Object.prototype.hasOwnProperty.call(input, 'dataDir')) {
      if (typeof input.dataDir !== 'string') throw new Error('dataDir 必须是字符串。')
      const value = input.dataDir.trim()
      if (value.length > 240) throw new Error('dataDir 太长。')
      patch.dataDir = value || '.litkb'
    }
    if (Object.prototype.hasOwnProperty.call(input, 'searxngUrl')) {
      if (typeof input.searxngUrl !== 'string') throw new Error('searxngUrl 必须是字符串。')
      const value = input.searxngUrl.trim()
      if (value.length > 2000) throw new Error('searxngUrl 太长。')
      if (value !== '') {
        let parsed
        try { parsed = new URL(value) } catch { throw new Error('searxngUrl 不是合法的 URL。') }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('searxngUrl 只支持 http:// 或 https://。')
      }
      patch.searxngUrl = value
    }
    result.configPatch = patch
  }

  if (payload.keys !== undefined) {
    if (!isPlainObject(payload.keys)) throw new Error('keys 必须是对象。')
    const specs = new Map(credentialSpecs(config).map(spec => [spec.id, spec]))
    for (const [id, operation] of Object.entries(payload.keys)) {
      const spec = specs.get(id)
      if (!spec) throw new Error(`未知凭据项：${id}`)
      if (!isPlainObject(operation)) throw new Error(`凭据 ${id} 的操作必须是对象。`)
      if (!spec.refs[0]) throw new Error(`凭据 ${id} 没有可用的引用名。`)
      if (operation.action === 'clear') {
        result.keyOps.push({ id, ref: spec.refs[0], action: 'clear' })
      } else if (operation.action === 'set') {
        if (typeof operation.value !== 'string') throw new Error(`凭据 ${id} 的值必须是字符串。`)
        const value = operation.value.trim()
        if (!value) throw new Error(`凭据 ${id} 的值不能为空；要删除请用 clear。`)
        if (value.length > 4096) throw new Error(`凭据 ${id} 的值太长。`)
        result.keyOps.push({ id, ref: spec.refs[0], action: 'set', value })
      } else {
        throw new Error(`凭据 ${id} 的 action 只能是 set 或 clear。`)
      }
    }
  }
  return result
}

/**
 * Read credential presence without ever returning a value. The credentials
 * service owns the layering; workspace `.env` (read by the plugin at search
 * time) is intentionally not part of this global status.
 */
export async function credentialStates(credentials, config) {
  const specs = credentialSpecs(config)
  const out = []
  for (const spec of specs) {
    let configured = false
    let source = null
    let writable = false
    if (credentials && typeof credentials.describe === 'function') {
      for (const ref of spec.refs) {
        try {
          const info = await credentials.describe(ref)
          if (info?.writable === true) writable = true
          if (info?.configured === true) {
            configured = true
            source = typeof info.source === 'string' ? info.source : null
            if (info.writable === true) writable = true
            break
          }
        } catch {
          // One unreadable reference should not hide the remaining ones.
        }
      }
    }
    out.push({ ...spec, configured, source, writable })
  }
  return out
}

/** Read a small JSON POST body for a settings route. */
export async function readJsonBody(request, maxBytes = 65536) {
  const mediaType = String(request.headers?.['content-type'] ?? '')
    .split(';', 1)[0].trim().toLowerCase()
  if (mediaType !== 'application/json') {
    return { ok: false, status: 415, message: 'content-type must be application/json' }
  }
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buffer.byteLength
    if (size > maxBytes) {
      if (typeof request.resume === 'function') request.resume()
      return { ok: false, status: 413, message: '请求体太大。' }
    }
    chunks.push(buffer)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
    if (!isPlainObject(body)) return { ok: false, status: 400, message: '请求体必须是 JSON 对象。' }
    return { ok: true, body }
  } catch {
    return { ok: false, status: 400, message: '请求体不是合法的 JSON。' }
  }
}

export function sendJson(response, status, payload) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(payload))
}
