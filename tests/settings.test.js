import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply } from '../index.js'
import {
  credentialStates,
  settingsDefaults,
  settingsFields,
  validateSettingsPayload,
} from '../src/settings.js'
import { normalizeConfig } from '../src/runtime.js'
import { ALL_SOURCES } from '../src/util.js'

test('settingsFields expands the empty enabledSources inheritance to all sources', () => {
  const fields = settingsFields(normalizeConfig({}))
  assert.deepEqual(fields.enabledSources, [...ALL_SOURCES])
  assert.equal(fields.limit, 12)
  assert.equal(fields.dataDir, '.litkb')
  assert.deepEqual(settingsDefaults(), fields)
})

test('validateSettingsPayload handles source selection, numbers and text', () => {
  const config = normalizeConfig({})
  const all = validateSettingsPayload({ config: { enabledSources: [...ALL_SOURCES] } }, config)
  assert.deepEqual(all.configPatch.enabledSources, [])
  const some = validateSettingsPayload({ config: { enabledSources: ['arxiv', 's2', 'arxiv'] } }, config)
  assert.deepEqual(some.configPatch.enabledSources, ['arxiv', 'semanticscholar'])
  assert.throws(() => validateSettingsPayload({ config: { enabledSources: [] } }, config), /至少启用/)
  assert.throws(() => validateSettingsPayload({ config: { enabledSources: ['nope'] } }, config), /未知来源/)
  assert.throws(() => validateSettingsPayload({ config: { limit: 99 } }, config), /limit/)
  assert.throws(() => validateSettingsPayload({ config: { searxngUrl: 'ftp://x' } }, config), /http/)
  assert.throws(() => validateSettingsPayload({ config: { readWorkspaceEnv: 'yes' } }, config), /布尔/)
  const good = validateSettingsPayload({
    config: {
      dataDir: '  ', limit: 7, perSourceLimit: 3, auxQueryLimit: 1,
      requestTimeoutMs: 15000, pageMaxChars: 40000, searxngUrl: 'https://searx.example',
      searxngGoogleScholar: true, readWorkspaceEnv: false,
    },
  }, config)
  assert.equal(good.configPatch.dataDir, '.litkb')
  assert.equal(good.configPatch.limit, 7)
  assert.equal(good.configPatch.searxngGoogleScholar, true)
})

test('validateSettingsPayload builds credential operations without exposing values', () => {
  const config = normalizeConfig({})
  const result = validateSettingsPayload({
    keys: {
      tavily: { action: 'set', value: '  tvly-test-only  ' },
      ncbi: { action: 'clear' },
    },
  }, config)
  assert.deepEqual(result.keyOps, [
    { id: 'tavily', ref: 'TAVILY_API_KEY', action: 'set', value: 'tvly-test-only' },
    { id: 'ncbi', ref: 'NCBI_API_KEY', action: 'clear' },
  ])
  assert.throws(() => validateSettingsPayload({ keys: { nope: { action: 'clear' } } }, config), /未知凭据项/)
  assert.throws(() => validateSettingsPayload({ keys: { tavily: { action: 'set', value: ' ' } } }, config), /不能为空/)
})

test('credentialStates reports only presence and source from describe', async () => {
  const calls = []
  const credentials = {
    async describe(ref) {
      calls.push(ref)
      if (ref === 'TAVILY_API_KEY') return { configured: true, writable: true, source: 'credential', masked: 'tv…' }
      return { configured: false, writable: true }
    },
  }
  const states = await credentialStates(credentials, normalizeConfig({}))
  const tavily = states.find(item => item.id === 'tavily')
  assert.equal(tavily.configured, true)
  assert.equal(tavily.source, 'credential')
  assert.ok(!('value' in tavily))
  assert.ok(calls.includes('TAVILY_API_KEY'))
  const missing = states.find(item => item.id === 'openalex')
  assert.equal(missing.configured, false)
})

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key.toLowerCase()] = value },
    end(value) { if (value !== undefined) this.body += String(value) },
  }
}

function jsonRequest(method, payload) {
  const body = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))]
  const req = Readable.from(body)
  req.method = method
  req.headers = payload === undefined ? {} : { 'content-type': 'application/json' }
  return req
}

test('settings route serves GET state and POST config/keys through the Host services', async () => {
  const tools = new Map()
  const routes = new Map()
  let skill = null
  let edited = null
  const credentialCalls = []
  const editor = {
    async edit(entry, change) {
      edited = { entry, config: change({ limit: 12, enabledSources: [] }, {}) }
    },
  }
  const credentials = {
    async describe(ref) {
      if (ref === 'TAVILY_API_KEY') return { configured: true, writable: true, source: 'credential' }
      return { configured: false, writable: true }
    },
    async set(ref, value) { credentialCalls.push({ action: 'set', ref, value }) },
    async unset(ref) { credentialCalls.push({ action: 'unset', ref }) },
  }
  const fakeHost = (extra) => ({
    effect(fn) { const disposer = fn(); return typeof disposer === 'function' ? disposer : () => {} },
    ...extra,
  })
  const ctx = {
    fiber: { entry: { id: 'fake-entry' } },
    inject(deps, callback) {
      const extra = {
        ...(deps.includes('webServer') ? { webServer: { register(value) { routes.set(value.path, value); return () => {} } } } : {}),
        ...(deps.includes('credentials') ? { credentials } : {}),
        ...(deps.includes('skills') ? { skills: { register(value) { skill = value; return () => {} } } } : {}),
      }
      callback(fakeHost(extra))
    },
    effect(fn) { return fn() },
    tools: { register(definition) { tools.set(definition.name, definition); return () => {} } },
    get(service) {
      if (service === 'configEditor') return editor
      if (service === 'credentials') return credentials
      return undefined
    },
  }
  apply(ctx, { limit: 12 })
  assert.ok(tools.has('lit_search'))
  assert.ok(tools.has('lit_citations'))
  assert.ok(tools.has('lit_related'))
  assert.ok(tools.has('lit_fulltext'))
  assert.ok(tools.has('lit_export'))
  assert.ok(tools.has('lit_import'))
  assert.ok(tools.has('lit_zotero'))
  assert.ok(tools.has('lit_update'))
  assert.ok(tools.has('biomed_search'))
  assert.ok(tools.has('biomed_get'))
  assert.equal(skill.name, 'literature-review')
  const route = routes.get('/dsh-literature/settings')
  assert.equal(route.path, '/dsh-literature/settings')
  assert.equal(typeof route.handler, 'function')
  assert.ok(routes.has('/dsh-literature/update/check'))
  assert.ok(routes.has('/dsh-literature/update/apply'))

  const getRes = makeResponse()
  await route.handler(jsonRequest('GET'), getRes)
  assert.equal(getRes.statusCode, 200)
  const snapshot = JSON.parse(getRes.body)
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.version, '0.6.0')
  assert.equal(snapshot.sources.length, ALL_SOURCES.length)
  assert.equal(snapshot.config.limit, 12)
  assert.equal(snapshot.canEditConfig, true)
  assert.equal(snapshot.canEditCredentials, true)
  assert.equal(snapshot.credentials.find(item => item.id === 'tavily').configured, true)
  assert.ok(!('value' in snapshot.credentials.find(item => item.id === 'tavily')))

  const postRes = makeResponse()
  await route.handler(jsonRequest('POST', {
    config: { enabledSources: ['arxiv'], limit: 6 },
    keys: { tavily: { action: 'set', value: 'tvly-test-only' }, openalex: { action: 'clear' } },
  }), postRes)
  assert.equal(postRes.statusCode, 200)
  assert.deepEqual(JSON.parse(postRes.body), { ok: true })
  assert.equal(edited.entry.id, 'fake-entry')
  assert.deepEqual(edited.config.enabledSources, ['arxiv'])
  assert.equal(edited.config.limit, 6)
  assert.equal(edited.config.enabledSources.includes('openalex'), false)
  assert.equal(credentialCalls[0].action, 'set')
  assert.equal(credentialCalls[0].ref, 'TAVILY_API_KEY')
  assert.equal(credentialCalls[0].value, 'tvly-test-only')
  assert.equal(credentialCalls[1].action, 'unset')
  assert.equal(credentialCalls[1].ref, 'OPENALEX_API_KEY')

  const badRes = makeResponse()
  await route.handler(jsonRequest('POST', { config: { limit: 1000 } }), badRes)
  assert.equal(badRes.statusCode, 400)
  assert.equal(JSON.parse(badRes.body).ok, false)

  const previousFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const target = String(url)
    if (target.includes('/releases?')) {
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (target.includes('/tags?')) {
      return new Response(JSON.stringify([{ name: 'v0.5.0' }, { name: 'v0.6.0' }]), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }
    throw new Error('unexpected fetch: ' + target)
  }
  try {
    const checkRes = makeResponse()
    await routes.get('/dsh-literature/update/check').handler(jsonRequest('POST', {}), checkRes)
    assert.equal(checkRes.statusCode, 200)
    const checked = JSON.parse(checkRes.body)
    assert.equal(checked.ok, true)
    assert.equal(checked.latestVersion, '0.6.0')
    assert.equal(checked.updateAvailable, false)
    assert.equal('zipUrls' in checked.asset, false)

    const toolResult = await tools.get('lit_update').execute({ action: 'check' }, { signal: undefined })
    assert.equal(toolResult.action, 'check')
    assert.equal(toolResult.updateAvailable, false)
    assert.equal(toolResult.latestVersion, '0.6.0')

    const applyRes = makeResponse()
    await routes.get('/dsh-literature/update/apply').handler(jsonRequest('POST', {}), applyRes)
    assert.equal(applyRes.statusCode, 200)
    const applied = JSON.parse(applyRes.body)
    assert.equal(applied.updated, false)
    assert.equal(applied.upToDate, true)

    const getRes = makeResponse()
    await routes.get('/dsh-literature/update/check').handler(jsonRequest('GET'), getRes)
    assert.equal(getRes.statusCode, 405)
  } finally {
    globalThis.fetch = previousFetch
  }
})
