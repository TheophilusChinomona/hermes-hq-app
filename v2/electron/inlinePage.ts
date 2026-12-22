import type { WebContents } from 'electron'
import { inlinePageURL } from '../src/shared/inlinePage'

// A separate document lets a reply run its own scripts without loosening the
// app's script policy. The protocol serves the same empty shell on every GET.
// It has no file access, source registry, preload or request bridge.
const policy = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "connect-src 'none'",
].join('; ')

const shell = `<!doctype html><meta charset="utf-8"><script>
  addEventListener('message', function receive(event) {
    if (event.source !== parent) return
    const preview = typeof event.data?.tile === 'string'
    const html = preview ? event.data.tile : event.data
    if (typeof html !== 'string') return
    removeEventListener('message', receive)
    // Keep the response policy and opaque origin when replacing the parser.
    document.open()
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
      Object.defineProperty(window, name, {value: undefined, configurable: false, writable: false})
    }
    addEventListener('keydown', e => {
      if (e.isTrusted && e.key === 'Escape') parent.postMessage('hq-collapse-page', '*')
    }, true)
    addEventListener('message', e => {
      if (e.source === parent && e.data === 'hq-page-check') parent.postMessage('hq-page-running', '*')
    })
    addEventListener('click', e => {
      if (e.composedPath().some(el => el.matches?.('a[href]:not([href^="#"]),area[href],input[type=file]'))) e.preventDefault()
    }, true)
    for (const type of ['drop', 'paste']) addEventListener(type, e => {
      if ((e.dataTransfer ?? e.clipboardData)?.files.length) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }, true)
    if (preview) {
      setTimeout(() => {
        const body = document.body
        if (!body || (!body.querySelector('svg > *,canvas,img') &&
            /^(?:loading(?: (?:tile|data))?[. …]*)?$/i.test(body.innerText.trim()))) {
          parent.postMessage('hq-page-empty', '*')
        }
      }, 1500)
    }
    document.write(html)
    document.close()
  })
</script>`

export function bindInlinePage(web: WebContents) {
  const { protocol } = web.session
  protocol.handle('hq-plugin', (request) => {
    if (request.url !== inlinePageURL || request.method !== 'GET') return new Response(null, { status: 404 })
    return new Response(shell, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': policy,
        'Referrer-Policy': 'no-referrer',
        'X-DNS-Prefetch-Control': 'off',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Permissions-Policy':
          'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), payment=()',
      },
    })
  })
  // A sandbox also needs a guard against replacing its own document.
  web.on('will-frame-navigate', (event) => {
    if (
      !event.isMainFrame &&
      event.url !== inlinePageURL &&
      event.url !== 'about:srcdoc' &&
      event.url !== 'about:blank'
    )
      event.preventDefault()
  })
  web.once('destroyed', () => protocol.unhandle('hq-plugin'))
}
