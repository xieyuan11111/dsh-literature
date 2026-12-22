// Configuration normalization and late-bound secret resolution. Secrets are
// never stored in the returned diagnostics and never written into search
// records: callers only get the short-lived values needed for one operation.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeSourceId, userAgent } from './util.js'

const DEFAULT_CONFIG = Object.freeze({
  dataDir: '.litkb',
  enabledSources: [],
  searxngUrl: '',
  searxngGoogleScholar: false,
  searxngScholarEngines: 'google scholar',
  requestTimeoutMs: 20000,
  pageMaxChars: 50000,
  pageCacheTtlMs: 7 * 24 * 60 * 60 * 1000,
  auxQueryLimit: 2,
  limit: 12,
  perSourceLimit: 8,
  readWorkspaceEnv: true,
})

function asNumber(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(number)))
}

function asBool(value, fallback) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (/^(?:1|true|yes|on)$/iu.test(value.trim())) return true
    if (/^(?:0|false|no|off)$/iu.test(value.trim())) return false
  }
  if (typeof value === 'number') return value !== 0
  return fallback
}

function sourceList(value) {
  if (!value) return []
  const values = Array.isArray(value) ? value : String(value).split(/[,\s]+/u)
  const out = []
  for (const raw of values) {
    const id = normalizeSourceId(raw)
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

function refList(value, fallback) {
  const values = value === undefined || value === null || value === ''
    ? fallback
    : Array.isArray(value) ? value : [value]
  return [...new Set(values.map(v => String(v).trim()).filter(v => /^[A-Za-z_][A-Za-z0-9_]*$/u.test(v)))]
}

export function normalizeConfig(raw = {}) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const config = {
    dataDir: typeof input.dataDir === 'string' && input.dataDir.trim() ? input.dataDir.trim() : DEFAULT_CONFIG.dataDir,
    enabledSources: sourceList(input.enabledSources ?? input.sources),
    searxngUrl: typeof input.searxngUrl === 'string' ? input.searxngUrl.trim() : '',
    searxngGoogleScholar: asBool(input.searxngGoogleScholar, DEFAULT_CONFIG.searxngGoogleScholar),
    searxngScholarEngines: typeof input.searxngScholarEngines === 'string' && input.searxngScholarEngines.trim()
      ? input.searxngScholarEngines.trim()
      : DEFAULT_CONFIG.searxngScholarEngines,
    requestTimeoutMs: asNumber(input.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs, 3000, 120000),
    pageMaxChars: asNumber(input.pageMaxChars, DEFAULT_CONFIG.pageMaxChars, 2000, 200000),
    pageCacheTtlMs: asNumber(input.pageCacheTtlMs, DEFAULT_CONFIG.pageCacheTtlMs, 0, 30 * 24 * 60 * 60 * 1000),
    auxQueryLimit: asNumber(input.auxQueryLimit, DEFAULT_CONFIG.auxQueryLimit, 1, 4),
    limit: asNumber(input.limit, DEFAULT_CONFIG.limit, 1, 30),
    perSourceLimit: asNumber(input.perSourceLimit, DEFAULT_CONFIG.perSourceLimit, 1, 20),
    readWorkspaceEnv: asBool(input.readWorkspaceEnv, DEFAULT_CONFIG.readWorkspaceEnv),
    refs: {
      tavily: refList(input.tavilyKeyRef, ['TAVILY_API_KEY']),
      ncbi: refList(input.ncbiKeyRef, ['NCBI_API_KEY', 'PUBMED_API_KEY']),
      serp: refList(input.serpApiKeyRef, ['SERPAPI_API_KEY']),
      semanticScholar: refList(input.semanticScholarKeyRef, ['SEMANTIC_SCHOLAR_API_KEY']),
      openalex: refList(input.openAlexKeyRef, ['OPENALEX_API_KEY']),
      searxngUrl: refList(input.searxngUrlRef, ['SEARXNG_URL']),
      openalexEmail: refList(input.openAlexEmailRef, ['OPENALEX_EMAIL']),
      crossrefEmail: refList(input.crossrefEmailRef, ['CROSSREF_EMAIL']),
      ncbiEmail: refList(input.ncbiEmailRef, ['NCBI_EMAIL']),
    },
  }
  return config
}

function parseEnvFile(text) {
  const env = {}
  for (const rawLine of String(text ?? '').split(/\r?\n/u)) {
    let line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('export ')) line = line.slice(7).trim()
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u)
    if (!match) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (value) env[match[1]] = value
  }
  return env
}

export async function loadWorkspaceEnv(cwd) {
  if (!cwd) return {}
  try {
    return parseEnvFile(await readFile(join(cwd, '.env'), 'utf8'))
  } catch {
    return {}
  }
}

async function resolveRef(credentials, envFile, ref) {
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const hit = await credentials.resolve(ref)
      if (hit?.value) return { value: hit.value, source: hit.source ?? 'credential' }
    } catch {
      // Fall through to the environment; an unusable store must not disable search.
    }
  }
  if (process.env[ref]) return { value: process.env[ref], source: 'environment' }
  if (envFile[ref]) return { value: envFile[ref], source: 'workspace .env' }
  return null
}

async function resolveFirst(credentials, envFile, refs) {
  for (const ref of refs) {
    const hit = await resolveRef(credentials, envFile, ref)
    if (hit?.value) return hit.value
  }
  return ''
}

/** Resolve per-operation settings. No secret value is ever returned in output. */
export async function resolveRuntime({ cwd, config, credentials, webService }) {
  const envFile = config.readWorkspaceEnv ? await loadWorkspaceEnv(cwd) : {}
  const secrets = {
    tavily: await resolveFirst(credentials, envFile, config.refs.tavily),
    ncbi: await resolveFirst(credentials, envFile, config.refs.ncbi),
    serpApi: await resolveFirst(credentials, envFile, config.refs.serp),
    semanticScholar: await resolveFirst(credentials, envFile, config.refs.semanticScholar),
    openalex: await resolveFirst(credentials, envFile, config.refs.openalex),
  }
  const searxngUrl = config.searxngUrl || await resolveFirst(credentials, envFile, config.refs.searxngUrl)
  const emails = {
    openalex: await resolveFirst(credentials, envFile, config.refs.openalexEmail),
    crossref: await resolveFirst(credentials, envFile, config.refs.crossrefEmail),
    ncbi: await resolveFirst(credentials, envFile, config.refs.ncbiEmail),
  }
  return {
    config,
    secrets,
    searxngUrl,
    emails,
    webService,
    userAgent: userAgent(emails.ncbi || emails.openalex || emails.crossref || ''),
  }
}

export function hasGoogleScholarEntry(runtime) {
  return Boolean(runtime.secrets.serpApi || (runtime.searxngUrl && runtime.config.searxngGoogleScholar))
}

export const runtimeInternals = { parseEnvFile }
