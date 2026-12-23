// Called only for /beta and its children, after canonical host redirects.
const versionPattern = /^2\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const robots = 'noindex, nofollow, noarchive'
const headers = {
  'X-Robots-Tag': robots,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
}

function page(version, size, path) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="${robots}">
<title>HQ 2 Preview — Mac beta</title>
<link rel="icon" href="/icon.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header class="preview-bar"><div class="bar wrap">
  <a class="brand" href="/"><img src="/art/cloud.svg" width="40" height="40" alt="">HQ</a>
  <a class="discord" href="https://discord.gg/KP9cDXD6ET">Discord</a>
  <a class="button" href="/support">Support</a>
</div></header>
<main>
  <section class="beta night" aria-labelledby="title">
    <div class="wrap">
      <div>
        <p class="kicker">Mac beta · Version ${version}</p>
        <h1 id="title">HQ 2 Preview</h1>
        <p class="lead">Try the new desktop app for your Hermes agents. Keep your current HQ app installed alongside it.</p>
        <div class="actions">
          <a class="button" href="${path}" download>Download for Mac <svg class="icon" aria-hidden="true"><use href="/art/icons.svg#download"/></svg></a>
          <span>ZIP · ${Math.round(size / 1e6)} MB</span>
        </div>
        <p class="requirements">Apple silicon · macOS 26 or later</p>
      </div>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="/art/desktop-dark.webp?v=2">
        <img src="/art/desktop-light.webp?v=2" width="1440" height="900" alt="HQ 2 with pinned Bots, Jasper’s chat about Friday’s design review and the Activity panel">
      </picture>
    </div>
  </section>
  <section class="install wrap">
    <img src="/icon.png" width="82" height="82" alt="">
    <div>
      <h2>Install the preview</h2>
      <p>Quit any previous preview and its Workspace. Unzip the download and drag <strong>HQ 2 Preview</strong> to Applications. Open it there to receive beta updates.</p>
      <p>The app checks automatically. To check now, choose <strong>HQ 2 Preview → Check for Updates…</strong> in the Mac menu bar.</p>
    </div>
  </section>
</main>
<footer><div class="wrap">
  <nav aria-label="Footer"><a href="/#download">Get the stable release</a><a href="/privacy">Privacy</a></nav>
  <p>HQ is an independent app. It is not affiliated with, endorsed by or sponsored by Nous Research, the makers of Hermes Agent.</p>
</div></footer>
</body>
</html>`
}

export async function beta(request, bucket, serveFile) {
  const { pathname } = new URL(request.url)
  const head = request.method === 'HEAD'
  if (!head && request.method !== 'GET') {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } })
  }
  const zip = /^\/beta\/HQ-2-Preview-([0-9.]+)-arm64\.zip$/.exec(pathname)
  if (zip && versionPattern.test(zip[1])) {
    const result = await serveFile({ key: pathname.slice(1), type: 'application/zip' })
    for (const [name, value] of Object.entries(headers)) result.headers.set(name, value)
    result.headers.set('Content-Disposition', 'attachment; filename="' + pathname.slice(6) + '"')
    return result
  }

  const landing = pathname === '/beta' || pathname === '/beta/'
  const current = /^\/beta\/mac\/arm64\/([0-9.]+)$/.exec(pathname)?.[1]
  if (!landing && !versionPattern.test(current)) return new Response(null, { status: 404, headers })

  // One pointer switches the page and Squirrel feed after a verified upload.
  const manifest = await bucket.get('beta/latest.json')
  let parsed = null
  if (manifest) {
    try {
      parsed = await manifest.json()
    } catch {
      return new Response(null, { status: 503, headers })
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return new Response(null, { status: 503, headers })
  }
  const { version, sha256, size } = parsed
  if (typeof version !== 'string' || !versionPattern.test(version) || !Number.isSafeInteger(size) ||
      size <= 0 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    return new Response(null, { status: 503, headers })
  }
  const path = '/beta/HQ-2-Preview-' + version + '-arm64.zip'
  if (landing) {
    return new Response(head ? null : page(version, size, path), {
      headers: {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    })
  }
  const [, minor, patch] = current.split('.').map(Number)
  const [, nextMinor, nextPatch] = version.split('.').map(Number)
  if (minor > nextMinor || (minor === nextMinor && patch >= nextPatch)) {
    return new Response(null, { status: 204, headers })
  }
  const update = { name: version, url: 'https://gethqapp.com' + path, sha256, size }
  return new Response(head ? null : JSON.stringify(update), {
    headers: { ...headers, 'Content-Type': 'application/json' },
  })
}
