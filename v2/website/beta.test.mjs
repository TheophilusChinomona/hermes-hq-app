import test from 'node:test'
import assert from 'node:assert/strict'
import { beta } from './beta.mjs'

const origin = 'https://gethqapp.com'
const latest = { version: '2.1.10', sha256: 'a'.repeat(64), size: 220000000 }
const key = 'beta/HQ-2-Preview-2.1.10-arm64.zip'
function load(path, method = 'GET', manifest = latest) {
  const bucket = {
    async get(name) {
      if (name === 'beta/desktop.json') return manifest?.mac ? { json: async () => manifest } : null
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
  assert.doesNotMatch(html, /x64\.zip|Download for Intel/)
  assert.equal((await load('/mac/x64/2.1.9')).status, 204)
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

const desktop = {
  version: latest.version,
  mac: {
    arm64: { size: latest.size, sha256: latest.sha256 },
    x64: { size: 245000000, sha256: 'b'.repeat(64) },
  },
  windows: {
    x64: { size: 125000000, sha256: 'c'.repeat(64) },
    arm64: { size: 122000000, sha256: 'd'.repeat(64) },
  },
}

test('one release controls the four downloads, installers and per-architecture feeds', async () => {
  const html = await (await load('/', 'GET', desktop)).text()
  assert.equal(html.match(/ download aria-label=/g)?.length, 4)
  for (const label of ['Apple silicon', 'Intel', 'Windows x64', 'Windows ARM64']) assert(html.includes('Download for ' + label))
  assert.match(html, /macOS 26/)
  assert.match(html, /About This Mac/)
  for (const platform of ['mac', 'windows']) {
    for (const arch of ['arm64', 'x64']) {
      const file = desktop[platform][arch]
      const suffix = platform === 'mac' ? '.zip' : '-setup.exe'
      const path = `/beta/HQ-2-Preview-${desktop.version}-${arch}${suffix}`
      assert(html.includes('href="' + path + '" download'))
      const feed = `/${platform}/${arch}/`
      const response = await load(feed + '2.1.9', 'GET', desktop)
      assertSecurityHeaders(response)
      assert.deepEqual(await response.json(), { name: desktop.version, url: origin + path, ...file })
      assert.equal((await load(feed + '2.1.9', 'HEAD', desktop)).body, null)
      for (const version of ['2.1.10', '2.1.11', '2.2.0']) {
        assert.equal((await load(feed + version, 'GET', desktop)).status, 204)
      }
      const download = await beta(new Request(origin + path), {}, (item) => {
        assert.equal(item.key, path.slice(1))
        assert.equal(item.type, platform === 'mac' ? 'application/zip' : 'application/vnd.microsoft.portable-executable')
        return new Response(null, { status: 206 })
      })
      assertSecurityHeaders(download)
      assert.equal(download.status, 206)
      assert.equal(download.headers.get('Content-Disposition'), 'attachment; filename="' + path.slice(6) + '"')
    }
  }
})

test('an incomplete or mixed release cannot advance any download or feed', async () => {
  for (const bad of [
    { ...desktop, mac: { arm64: desktop.mac.arm64 } },
    { ...desktop, windows: { x64: desktop.windows.x64 } },
    { ...desktop, windows: { ...desktop.windows, arm64: { ...desktop.windows.arm64, version: '2.1.9' } } },
    { ...desktop, mac: { ...desktop.mac, x64: { ...desktop.mac.x64, sha256: 'bad' } } },
  ]) {
    for (const path of ['', '/mac/arm64/2.1.9', '/windows/x64/2.1.9']) assert.equal((await load(path, 'GET', bad)).status, 503)
  }
})

test('the preview uses local artwork without scripts or third-party resources', async () => {
  const response = await load('')
  const html = await response.text()
  const policy = response.headers.get('Content-Security-Policy')
  assert.match(policy, /default-src 'none'/)
  for (const source of ['style', 'font', 'img']) assert(policy.includes(source + "-src 'self';"))
  assert.doesNotMatch(html, /<script|(?:src|srcset)="(?!\/[^/])/)
  assert.match(html, /href="\/inside\.css\?v=/)
  assert.match(html, /href="\/#download"/)
  assert.match(html, /src="\/hq2\/desktop-dark-\w+\.webp"/)
  assert.match(html, /Version 2\.1\.10/)
  assert.match(html, /ZIP, 220 MB/)
  const head = await load('', 'HEAD')
  assert.equal(head.body, null)
  assert.equal(head.headers.get('Content-Security-Policy'), policy)
  assert.match(head.headers.get('X-Robots-Tag'), /noindex/)
})

test('the beta feed never downgrades or offers updates to other channels', async () => {
  for (const installed of ['2.1.10', '2.1.11', '2.2.0', '2.10.0']) {
    assert.equal((await load('/mac/arm64/' + installed)).status, 204)
  }
  for (const path of ['/mac/ia32/2.1.1', '/mac/x64/1.0.0', '/mac/arm64/1.0.0', '/mac/arm64/2.x',
    '/latest.json', '/desktop.json', '/HQ-2-Preview-2.1.1-ia32.zip', '/other.zip']) {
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
      assert(['beta/latest.json', 'beta/desktop.json'].includes(name))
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

test('both Windows channels stay quiet and hidden until signed installers are published', async () => {
  const { windows, ...macOnly } = desktop
  const html = await (await load('', 'GET', macOnly)).text()
  assert.doesNotMatch(html, /-setup\.exe|Windows/)
  for (const arch of ['x64', 'arm64']) {
    assert.equal((await load('/windows/' + arch + '/2.1.3', 'GET', macOnly)).status, 204)
  }
})
