import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import {
  applyReleaseFiles,
  checkForUpdate,
  compareSemver,
  downloadUpdate,
  extractReleaseZip,
  parseSemver,
  parseSha256File,
  publicUpdateInfo,
  restoreBackup,
  sha256Hex,
  updateInternals,
} from '../src/update.js'

function makeZip(entries, method = 8) {
  const chunks = []
  const central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '')
    const compressed = method === 0 ? data : deflateRawSync(data)
    const crc = updateInternals.crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    chunks.push(local, name, compressed)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(0, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(compressed.length, 20)
    header.writeUInt32LE(data.length, 24)
    header.writeUInt16LE(name.length, 28)
    header.writeUInt32LE(0, 38)
    header.writeUInt32LE(offset, 42)
    central.push(header, name)
    offset += 30 + name.length + compressed.length
  }
  const centralBuffer = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuffer.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuffer, eocd])
}

function releaseEntries(version = '0.6.0', extra = []) {
  return [
    { path: 'dsh-literature/package.json', data: JSON.stringify({ name: '@local/dsh-literature', version }) },
    { path: 'dsh-literature/index.js', data: '// index' },
    { path: 'dsh-literature/client.js', data: '// client' },
    { path: 'dsh-literature/cordis.patch.yml', data: '- insert: []\n' },
    { path: 'dsh-literature/src/new.js', data: 'export const fresh = true\n' },
    ...extra,
  ]
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

test('semver parsing and precedence handle tags, releases and prereleases', () => {
  assert.deepEqual(parseSemver('v0.6.0'), { raw: 'v0.6.0', major: 0, minor: 6, patch: 0, prerelease: [] })
  assert.equal(parseSemver('not-a-version'), null)
  assert.equal(compareSemver('0.5.0', '0.6.0'), -1)
  assert.equal(compareSemver('v0.6.0', '0.6.0'), 0)
  assert.equal(compareSemver('0.6.0-rc.1', '0.6.0'), -1)
  assert.equal(compareSemver('0.6.0-alpha.2', '0.6.0-alpha.10'), -1)
  assert.equal(compareSemver('0.6.0', '0.6.0-rc.1'), 1)
})

test('checkForUpdate falls back to GitHub tags and points at the tagged dist artifact', async () => {
  const calls = []
  const request = async (url) => {
    calls.push(String(url))
    if (String(url).includes('/releases?')) return jsonResponse([])
    if (String(url).includes('/tags?')) return jsonResponse([{ name: 'v0.5.0' }, { name: 'v0.6.0' }, { name: 'draft' }])
    throw new Error('unexpected request ' + url)
  }
  const info = await checkForUpdate({ currentVersion: '0.5.0', request, userAgent: 'dsh-literature/test' })
  assert.equal(info.latestVersion, '0.6.0')
  assert.equal(info.updateAvailable, true)
  assert.equal(info.source, 'tag')
  assert.equal(info.latest.tag, 'v0.6.0')
  assert.equal(info.asset.zipName, 'dsh-literature-0.6.0.zip')
  assert.ok(info.asset.zipUrls.some(item => item.url.includes('/contents/dist/dsh-literature-0.6.0.zip?ref=v0.6.0')))
  assert.ok(info.asset.shaUrls.some(item => item.url.includes('.zip.sha256?ref=v0.6.0')))
  assert.ok(calls.some(url => url.includes('/releases?')))
  assert.ok(calls.some(url => url.includes('/tags?')))
  const pub = publicUpdateInfo(info)
  assert.equal(pub.latestVersion, '0.6.0')
  assert.equal('zipUrls' in pub.asset, false)
  assert.equal(JSON.stringify(pub).includes('api.github.com/repos'), false)
  const same = await checkForUpdate({ currentVersion: '0.6.0', request })
  assert.equal(same.updateAvailable, false)
})

test('checkForUpdate prefers a GitHub Release with assets and carries release notes', async () => {
  const request = async (url) => {
    if (String(url).includes('/releases?')) {
      return jsonResponse([{
        tag_name: 'v0.7.0', name: 'v0.7.0 notes', draft: false, published_at: '2026-12-24T00:00:00Z',
        body: 'Adds something useful.', html_url: 'https://github.com/xieyuan11111/dsh-literature/releases/tag/v0.7.0',
        assets: [
          { name: 'dsh-literature-0.7.0.zip', browser_download_url: 'https://example.test/0.7.0.zip', size: 1234 },
          { name: 'dsh-literature-0.7.0.zip.sha256', browser_download_url: 'https://example.test/0.7.0.zip.sha256' },
        ],
      }])
    }
    if (String(url).includes('/tags?')) return jsonResponse([{ name: 'v0.6.0' }])
    throw new Error('unexpected request ' + url)
  }
  const info = await checkForUpdate({ currentVersion: '0.6.0', request })
  assert.equal(info.source, 'release')
  assert.equal(info.latestVersion, '0.7.0')
  assert.equal(info.latest.notes, 'Adds something useful.')
  assert.equal(info.asset.zipUrls[0].url, 'https://example.test/0.7.0.zip')
  assert.equal(info.asset.shaUrls[0].url, 'https://example.test/0.7.0.zip.sha256')
  assert.equal(info.asset.size, 1234)
})

test('checkForUpdate reports GitHub rate limiting clearly', async () => {
  const request = async () => jsonResponse({ message: 'API rate limit exceeded' }, 403)
  await assert.rejects(
    () => checkForUpdate({ currentVersion: '0.5.0', request }),
    error => error.code === 'github-error' && /限流/.test(error.message),
  )
})

test('downloadUpdate verifies SHA-256 and tries fallback URLs', async () => {
  const zip = makeZip(releaseEntries('0.6.0'))
  const sha = sha256Hex(zip)
  const request = async (url) => {
    if (String(url).includes('sha256')) return new Response(`${sha}  dsh-literature-0.6.0.zip\n`)
    if (String(url).includes('first.invalid')) return new Response('missing', { status: 404 })
    return new Response(zip, { headers: { 'content-type': 'application/zip' } })
  }
  const info = {
    currentVersion: '0.5.0',
    asset: {
      zipUrls: [{ url: 'https://first.invalid/a.zip' }, { url: 'https://second.test/a.zip' }],
      shaUrls: [{ url: 'https://second.test/a.zip.sha256' }],
    },
  }
  const downloaded = await downloadUpdate(info, { request })
  assert.equal(downloaded.sha256, sha)
  assert.equal(downloaded.zip.length, zip.length)
  assert.equal(downloaded.zipUrl, 'https://second.test/a.zip')
  const wrong = { ...info, asset: { ...info.asset, shaUrls: [{ url: 'https://second.test/wrong.sha256' }] } }
  await assert.rejects(
    () => downloadUpdate(wrong, { request: async (url) => String(url).includes('wrong') ? new Response('0'.repeat(64)) : new Response(zip) }),
    error => error.code === 'checksum-mismatch',
  )
  await assert.rejects(
    () => downloadUpdate({ currentVersion: '0.5.0', asset: { zipUrls: [{ url: 'https://x' }], shaUrls: [] } }, { request }),
    error => error.code === 'missing-checksum',
  )
})

test('extractReleaseZip reads stored and deflated release archives and validates manifest', () => {
  for (const method of [0, 8]) {
    const zip = makeZip(releaseEntries('0.6.0'), method)
    const release = extractReleaseZip(zip, { expectedVersion: '0.6.0' })
    assert.equal(release.version, '0.6.0')
    assert.equal(release.files.length, 5)
    assert.equal(release.files.find(file => file.path === 'index.js').data.toString(), '// index')
  }
  const mismatch = makeZip(releaseEntries('0.5.0'))
  assert.throws(() => extractReleaseZip(mismatch, { expectedVersion: '0.6.0' }), /版本.*不一致/)
  const traversal = makeZip(releaseEntries('0.6.0', [{ path: 'dsh-literature/../evil.js', data: 'x' }]))
  assert.throws(() => extractReleaseZip(traversal), /不安全的路径/)
  const forbidden = makeZip(releaseEntries('0.6.0', [{ path: 'dsh-literature/.env', data: 'SECRET=1' }]))
  assert.throws(() => extractReleaseZip(forbidden), /不允许的文件/)
  assert.throws(() => parseSha256File('not a checksum'), /SHA-256/)
  assert.equal(parseSha256File(`${'AB'.repeat(32)}  file.zip`), 'ab'.repeat(32))
})

test('applyReleaseFiles backs up, writes and restores files; rejects a backup inside the package', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsl-update-test-'))
  const pkg = join(root, 'pkg')
  const backup = join(root, 'backup')
  try {
    await mkdir(join(pkg, 'src'), { recursive: true })
    await writeFile(join(pkg, 'index.js'), 'old index')
    await writeFile(join(pkg, 'src', 'old.js'), 'old module')
    const files = [
      { path: 'index.js', data: Buffer.from('new index') },
      { path: 'src/old.js', data: Buffer.from('new module') },
      { path: 'src/new.js', data: Buffer.from('brand new') },
    ]
    const applied = await applyReleaseFiles({ packageDir: pkg, files, backupDir: backup, version: '0.6.0' })
    assert.equal(applied.written.length, 3)
    assert.equal(await readFile(join(pkg, 'index.js'), 'utf8'), 'new index')
    assert.equal(await readFile(join(pkg, 'src', 'new.js'), 'utf8'), 'brand new')
    const manifest = JSON.parse(await readFile(join(backup, 'backup.json'), 'utf8'))
    assert.equal(manifest.version, '0.6.0')
    assert.equal(manifest.files.find(item => item.path === 'src/new.js').existed, false)
    assert.equal(await readFile(join(backup, 'files', 'index.js'), 'utf8'), 'old index')
    const restored = await restoreBackup(backup, pkg)
    assert.equal(restored.restored, 3)
    assert.equal(await readFile(join(pkg, 'index.js'), 'utf8'), 'old index')
    assert.equal(await readFile(join(pkg, 'src', 'old.js'), 'utf8'), 'old module')
    await assert.rejects(() => stat(join(pkg, 'src', 'new.js')), error => error.code === 'ENOENT')
    await assert.rejects(
      () => applyReleaseFiles({ packageDir: pkg, files, backupDir: join(pkg, '.backup'), version: '0.6.0' }),
      /备份目录必须位于插件目录之外/,
    )
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
