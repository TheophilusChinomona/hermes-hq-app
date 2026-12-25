import test from 'node:test'
import assert from 'node:assert/strict'
import { beta } from './beta.mjs'

const origin = 'https://gethqapp.com'
const latest = { version: '2.1.10', sha256: 'a'.repeat(64), size: 220000000 }
const key = 'beta/HQ-2-Preview-2.1.10-arm64.zip'
function load(path, method = 'GET', manifest = latest) {
  const bucket = {
    async get(name) {
      assert.equal(name, 'beta/latest.json')
      return { json: async () => manifest }
    },
  }
  return beta(new Request(origin + '/beta' + path, { method }), bucket, (file) => {
    assert.deepEqual(file, { key, type: 'application/zip' })
    return new Response(null, { status: 206, headers: { 'Accept-Ranges': 'bytes' } })
  })
}

test('the unlisted page and older clients use the same versioned ZIP', async () => {
  const page = await load('')
  const html = await page.text()
  assert.match(page.headers.get('X-Robots-Tag'), /noindex/)
  assert.match(html, /name="robots" content="noindex/)
  assert(html.includes('href="/' + key + '" download'))
  const feed = await load('/mac/arm64/2.1.9')
  assert.equal(feed.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await feed.json(), {
    name: latest.version,
    url: origin + '/' + key,
    size: latest.size,
    sha256: latest.sha256,
  })
  const range = await load('/HQ-2-Preview-2.1.10-arm64.zip')
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('Accept-Ranges'), 'bytes')
  assert.match(range.headers.get('X-Robots-Tag'), /noindex/)
})

test('the preview uses local artwork without scripts or third-party resources', async () => {
  const response = await load('')
  const html = await response.text()
  const policy = response.headers.get('Content-Security-Policy')
  assert.match(policy, /default-src 'none'/)
  for (const source of ['style', 'font', 'img']) assert(policy.includes(source + "-src 'self';"))
  assert.doesNotMatch(html, /<script|(?:src|srcset)="(?!\/[^/])/)
  assert.match(html, /href="\/style\.css"/)
  assert.match(html, /href="\/#download"/)
  assert(html.includes('srcset="/art/desktop-dark.webp?v=2"'))
  assert(html.includes('src="/art/desktop-light.webp?v=2"'))
  assert.match(html, /Version 2\.1\.10/)
  assert.match(html, /ZIP · 220 MB/)
  const head = await load('', 'HEAD')
  assert.equal(head.body, null)
  assert.equal(head.headers.get('Content-Security-Policy'), policy)
  assert.match(head.headers.get('X-Robots-Tag'), /noindex/)
})

test('the beta feed never downgrades or offers updates to other channels', async () => {
  for (const installed of ['2.1.10', '2.1.11', '2.2.0', '2.10.0']) {
    assert.equal((await load('/mac/arm64/' + installed)).status, 204)
  }
  for (const path of ['/mac/x64/2.1.1', '/mac/arm64/1.0.0', '/mac/arm64/2.x', '/latest.json', '/other.zip']) {
    assert.equal((await load(path)).status, 404)
  }
  assert.equal((await load('', 'POST')).status, 405)
  assert.equal((await load('', 'GET', { ...latest, version: '2.1.0<script>' })).status, 503)
})

function assertSecurityHeaders(response) {
  assert.match(response.headers.get('X-Robots-Tag'), /noindex/)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(response.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains')
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY')
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
}

test('malformed or non-object manifests fail closed with 503 and full security headers', async () => {
  const brokenBucket = {
    async get(name) {
      assert.equal(name, 'beta/latest.json')
      return {
        async json() {
          throw new SyntaxError('Unexpected token')
        },
      }
    },
  }
  const malformed = await beta(new Request(origin + '/beta'), brokenBucket, () => {
    throw new Error('should not serve file')
  })
  assert.equal(malformed.status, 503)
  assertSecurityHeaders(malformed)

  const missingBucket = {
    async get() {
      return null
    },
  }
  const missing = await beta(new Request(origin + '/beta/mac/arm64/2.1.9'), missingBucket, () => {
    throw new Error('should not serve file')
  })
  assert.equal(missing.status, 503)
  assertSecurityHeaders(missing)

  for (const invalid of [null, [], '2.1.10', 42]) {
    const response = await load('', 'GET', invalid)
    assert.equal(response.status, 503)
    assertSecurityHeaders(response)
  }
})

test('all beta responses carry full security headers including ZIP downloads', async () => {
  for (const response of [
    await load(''),
    await load('', 'HEAD'),
    await load('/mac/arm64/2.1.9'),
    await load('/mac/arm64/2.1.10'),
    await load('/HQ-2-Preview-2.1.10-arm64.zip'),
    await load('/other.zip'),
    await load('', 'POST'),
  ]) {
    assertSecurityHeaders(response)
  }
})

test('Windows has its own release record, installers and quiet answer before the first release', async () => {
  const release = { version: '2.1.4', x64: { sha256: 'b'.repeat(64), size: 130000000 } }
  const files = []
  const ask = (path, record = release) => beta(new Request(origin + '/beta' + path), {
    async get(name) {
      assert.equal(name, 'beta/latest-windows.json')
      return record && { json: async () => record }
    },
  }, (file) => {
    files.push(file)
    return new Response('setup')
  })
  assert.deepEqual(await (await ask('/windows/x64/2.1.3')).json(), {
    name: '2.1.4', url: origin + '/beta/HQ-2-Preview-2.1.4-x64-setup.exe', ...release.x64,
  })
  assert.equal((await ask('/windows/x64/2.1.4')).status, 204)
  assert.equal((await ask('/windows/x64/2.1.3', null)).status, 204)
  assert.equal((await ask('/windows/arm64/2.1.3')).status, 503)
  const setup = await ask('/HQ-2-Preview-2.1.4-x64-setup.exe')
  assert.equal(files[0].key, 'beta/HQ-2-Preview-2.1.4-x64-setup.exe')
  assert.match(setup.headers.get('Content-Disposition'), /2\.1\.4-x64-setup\.exe/)
  assert.equal(setup.headers.get('X-Content-Type-Options'), 'nosniff')
})
