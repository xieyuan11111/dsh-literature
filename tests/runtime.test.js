import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig, runtimeInternals } from '../src/runtime.js'

test('normalizeConfig clamps numbers and parses sources', () => {
  const config = normalizeConfig({
    enabledSources: 'arxiv, s2, nope',
    requestTimeoutMs: 10,
    pageMaxChars: 99999999,
    limit: 1000,
    perSourceLimit: 0,
    searxngGoogleScholar: 'yes',
  })
  assert.deepEqual(config.enabledSources, ['arxiv', 'semanticscholar'])
  assert.equal(config.requestTimeoutMs, 3000)
  assert.equal(config.pageMaxChars, 200000)
  assert.equal(config.limit, 30)
  assert.equal(config.perSourceLimit, 1)
  assert.equal(config.searxngGoogleScholar, true)
})

test('dotenv parser handles quotes, export and comments', () => {
  const env = runtimeInternals.parseEnvFile([
    '# comment',
    'TAVILY_API_KEY="abc=def"',
    "export NCBI_API_KEY='xyz'",
    'EMPTY=',
    'not valid line',
  ].join('\n'))
  assert.equal(env.TAVILY_API_KEY, 'abc=def')
  assert.equal(env.NCBI_API_KEY, 'xyz')
  assert.equal(env.EMPTY, undefined)
})
