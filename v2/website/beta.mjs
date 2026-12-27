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

function page(version, files) {
  const windows = files.some((file) => file.platform === 'windows')
  const links = (platform) => files.filter((file) => file.platform === platform).map(({ arch, path, size }) => {
    const label = platform === 'mac' ? (arch === 'arm64' ? 'Apple silicon' : 'Intel') : (arch === 'arm64' ? 'Windows ARM64' : 'Windows x64')
    const format = platform === 'mac' ? 'ZIP' : 'EXE'
    return `<a class="button" href="${path}" download aria-label="Download for ${label}, ${format}, ${Math.round(size / 1e6)} MB"><svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"></path><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><path d="m7 10 5 5 5-5"></path></g></svg>${label} · ${Math.round(size / 1e6)} MB</a>`
  }).join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>HQ 2 Preview — Desktop beta</title><meta name="description" content="Try the HQ desktop app."><meta name="robots" content="${robots}">
<link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" as="font" type="font/woff2" href="/hq2/font-7607354f1c7c3a.woff2" crossorigin><link rel="license" href="/hq2/inter-license-8bbe335055fe66.txt">
<link rel="stylesheet" href="/hq2/site-0fd604a8b25ee9.css">
<link rel="stylesheet" href="/inside.css?v=f27020263259">
</head>
<body class="inside beta">
<a class="skip" href="#content">Skip to content</a>
<div id="top" class="masthead variant1 preview-page">
<header class="container"><div class="navrow"><a href="/" class="brand"><img src="/hq2/logo-51e18f48f8bff3.svg" class="" alt="" draggable="false">HQ</a><nav aria-label="Main"><a href="/#features" class="">Features</a><a href="/#desktop" class="">Desktop</a><a href="/#guide" class="">Guide</a><a href="/changelog" class="">Changelog</a><a href="/support" class="">Support</a></nav><div class="aside"><a href="https://discord.gg/KP9cDXD6ET" class="community" target="_blank" rel="noreferrer noopener">Discord <svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></g></svg></a><a href="/#download" class="button compact">Get HQ</a><details class="mobile-menu"><summary aria-label="Menu"><svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16"></path><path d="M4 12h16"></path><path d="M4 19h16"></path></g></svg><svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></g></svg></summary><nav id="smallnav" aria-label="Mobile"><a href="/#features" class="">Features</a><a href="/#desktop" class="">Desktop</a><a href="/#guide" class="">Guide</a><a href="/changelog" class="">Changelog</a><a href="/support" class="">Support</a><a href="https://discord.gg/KP9cDXD6ET" class="" target="_blank" rel="noreferrer noopener">Discord <svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></g></svg></a></nav></details></div></div></header>
<div class="container intro"><p class="overline">Desktop beta · Version ${version}</p><h1>HQ <em>Preview</em></h1>
<p>Try the new desktop app for your Hermes agents. You can keep your current HQ app installed alongside it.</p>
<div class="call">${links('mac')}</div>
<p class="requirements">Requires macOS 26 or later. Choose <strong>Apple menu → About This Mac</strong> to check your processor.</p>
${windows ? `<div class="call">${links('windows')}</div>
<p class="requirements">On Windows, check <strong>Settings → System → About → System type</strong>.</p>` : ''}
</div><div class="container"><div class="screen window"><img src="/hq2/desktop-dark-6f21d7225c6630.webp" width="1440" height="900" alt="Chat on Mac with pinned agents, conversation tabs and the activity panel in HQ dark mode" draggable="false"></div></div>
</div>
<main id="content" class="container preview-guide prose"><h2>Install the Mac beta</h2><p>Unzip the download and drag <strong>HQ 2 Preview</strong> to Applications. Open it there to receive beta updates.</p>
    <p>The app checks automatically. To check now, choose <strong>HQ 2 Preview → Check for Updates…</strong> in the Mac menu bar.</p>${windows ? '<h2>Install the Windows beta</h2><p>Run the installer for your processor. The app checks automatically. To check now, choose <strong>Help → Check for Updates…</strong>.</p>' : ''}
    <a class="reference" href="/#download">Get the stable release</a></main>
<footer class="container"><div><a href="/" class="brand"><img src="/hq2/logo-51e18f48f8bff3.svg" class="" alt="" draggable="false">HQ</a><nav aria-label="Footer"><a href="/support" class="">Support</a><a href="/privacy" class="">Privacy</a><a href="/changelog" class="">Changelog</a><a href="https://discord.gg/KP9cDXD6ET" class="" target="_blank" rel="noreferrer noopener">Discord <svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></g></svg></a></nav></div><p>HQ is an independent app. It is not affiliated with, endorsed by or sponsored by Nous Research, the makers of Hermes Agent.</p><a class="site-settings" href="/#site-choice">Homepage test &amp; cookie settings</a></footer>
</body>
</html>`
}

const newer = (version, current) => {
  const [, minor, patch] = version.split('.').map(Number)
  const [, currentMinor, currentPatch] = current.split('.').map(Number)
  return minor > currentMinor || (minor === currentMinor && patch > currentPatch)
}

// A single read selects the same release for the page and every update channel.
// The original Apple silicon record is used only before the first coordinated release.
async function readDesktop(bucket) {
  const record = await bucket.get('beta/desktop.json')
  const release = await (record ?? await bucket.get('beta/latest.json'))?.json()
  const version = release?.version
  if (typeof version !== 'string' || !versionPattern.test(version)) throw Error('Invalid beta version')
  const files = []
  function add(platform, arch, file) {
    if (!Number.isSafeInteger(file?.size) || file.size <= 0 || typeof file.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(file.sha256) || (file.version !== undefined && file.version !== version))
      throw Error('Invalid beta file')
    const suffix = platform === 'mac' ? '.zip' : '-setup.exe'
    const path = `/beta/HQ-2-Preview-${version}-${arch}${suffix}`
    files.push({ platform, arch, size: file.size, sha256: file.sha256, path })
  }
  if (record) {
    for (const arch of ['arm64', 'x64']) add('mac', arch, release.mac?.[arch])
    if ('windows' in release) {
      for (const arch of ['x64', 'arm64']) add('windows', arch, release.windows?.[arch])
    }
  } else add('mac', 'arm64', release)
  return { version, files }
}

export async function beta(request, bucket, serveFile) {
  const { pathname } = new URL(request.url)
  const head = request.method === 'HEAD'
  if (!head && request.method !== 'GET') {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } })
  }
  const download = /^\/beta\/HQ-2-Preview-([0-9.]+)-(?:arm64|x64)(?:\.zip|-setup\.exe)$/.exec(pathname)
  if (download && versionPattern.test(download[1])) {
    const type = pathname.endsWith('.zip') ? 'application/zip' : 'application/vnd.microsoft.portable-executable'
    const result = await serveFile({ key: pathname.slice(1), type })
    for (const [name, value] of Object.entries(headers)) result.headers.set(name, value)
    result.headers.set('Content-Disposition', 'attachment; filename="' + pathname.slice(6) + '"')
    return result
  }

  const landing = pathname === '/beta' || pathname === '/beta/'
  const feed = /^\/beta\/(mac|windows)\/(arm64|x64)\/([0-9.]+)$/.exec(pathname)
  if (!landing && (!feed || !versionPattern.test(feed[3]))) return new Response(null, { status: 404, headers })
  const release = await readDesktop(bucket).catch(() => null)
  if (!release) return new Response(null, { status: 503, headers })
  const { version, files } = release
  if (landing) {
    return new Response(head ? null : page(version, files), {
      headers: {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    })
  }
  const [, platform, arch, current] = feed
  const file = files.find((entry) => entry.platform === platform && entry.arch === arch)
  if (!file || !newer(version, current)) return new Response(null, { status: 204, headers })
  const update = { name: version, url: 'https://gethqapp.com' + file.path, sha256: file.sha256, size: file.size }
  return new Response(head ? null : JSON.stringify(update), {
    headers: { ...headers, 'Content-Type': 'application/json' },
  })
}
