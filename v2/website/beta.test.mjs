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
