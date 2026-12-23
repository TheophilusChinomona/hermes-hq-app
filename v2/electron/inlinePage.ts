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

export const inlinePageShell = `<!doctype html><meta charset="utf-8"><script>
  addEventListener('message', function receive(event) {
    if (event.source !== parent) return
    const preview = typeof event.data?.tile === 'string'
    const html = preview ? event.data.tile : event.data
    if (typeof html !== 'string') return
    removeEventListener('message', receive)
    // Keep the response policy and opaque origin when replacing the parser.
    document.open()
    const define = Object.defineProperty
    const getDesc = Object.getOwnPropertyDescriptor
    const bind = Function.prototype.bind
    const call = Function.prototype.call
    const uncurry = fn => bind.call(call, fn)
    const preventDefault = uncurry(Event.prototype.preventDefault)
    const stopImmediate = uncurry(Event.prototype.stopImmediatePropagation)
    const composedPath = uncurry(Event.prototype.composedPath)
    const matches = uncurry(Element.prototype.matches)
    const some = uncurry(Array.prototype.some)
    const host = parent
    const postParent = uncurry(host.postMessage)
    const keyGet = typeof KeyboardEvent !== 'undefined' ? getDesc(KeyboardEvent.prototype, 'key')?.get : undefined
    const keyOf = keyGet ? uncurry(keyGet) : (e => e.key)
    const sourceGet = typeof MessageEvent !== 'undefined' ? getDesc(MessageEvent.prototype, 'source')?.get : undefined
    const dataGet = typeof MessageEvent !== 'undefined' ? getDesc(MessageEvent.prototype, 'data')?.get : undefined
    const sourceOf = sourceGet ? uncurry(sourceGet) : (e => e.source)
    const dataOf = dataGet ? uncurry(dataGet) : (e => e.data)
    const dragTransferGet = typeof DragEvent !== 'undefined' ? getDesc(DragEvent.prototype, 'dataTransfer')?.get : undefined
    const clipTransferGet = typeof ClipboardEvent !== 'undefined' ? getDesc(ClipboardEvent.prototype, 'clipboardData')?.get : undefined
    const filesGet = typeof DataTransfer !== 'undefined' ? getDesc(DataTransfer.prototype, 'files')?.get : undefined
    const filesLenGet = typeof FileList !== 'undefined' ? getDesc(FileList.prototype, 'length')?.get : undefined
    const dragTransferOf = dragTransferGet ? uncurry(dragTransferGet) : (e => e.dataTransfer)
    const clipTransferOf = clipTransferGet ? uncurry(clipTransferGet) : (e => e.clipboardData)
    const filesOf = filesGet ? uncurry(filesGet) : (d => d.files)
    const filesLen = filesLenGet ? uncurry(filesLenGet) : (f => f.length)
    const bodyGet = typeof Document !== 'undefined' ? getDesc(Document.prototype, 'body')?.get : undefined
    const bodyOf = bodyGet ? uncurry(bodyGet) : (d => d.body)
    const querySelector = uncurry(Element.prototype.querySelector)
    const innerTextGet = typeof HTMLElement !== 'undefined' ? getDesc(HTMLElement.prototype, 'innerText')?.get : undefined
    const innerTextOf = innerTextGet ? uncurry(innerTextGet) : (b => b.innerText)
    const trim = uncurry(String.prototype.trim)
    const testEmpty = bind.call(RegExp.prototype.test, /^(?:loading(?: (?:tile|data))?[. …]*)?$/i)
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
      define(window, name, {value: undefined, configurable: false, writable: false})
    }
    if (typeof HTMLInputElement !== 'undefined') {
      define(HTMLInputElement.prototype, 'showPicker', {value: undefined, configurable: false, writable: false})
    }
    addEventListener('keydown', e => {
      try {
        if (e.isTrusted && keyOf(e) === 'Escape') postParent(host, 'hq-collapse-page', '*')
      } catch {}
    }, true)
    addEventListener('message', e => {
      try {
        if (sourceOf(e) === host && dataOf(e) === 'hq-page-check') postParent(host, 'hq-page-running', '*')
      } catch {}
    })
    addEventListener('click', e => {
      try {
        if (some(composedPath(e), el => {
          try {
            return matches(el, 'a[href]:not([href^="#"]),area[href],input[type=file]')
          } catch {
            return false
          }
        })) preventDefault(e)
      } catch {
        preventDefault(e)
      }
    }, true)
    const hasFiles = (e, type) => {
      try {
        const dt = type === 'drop' ? dragTransferOf(e) : clipTransferOf(e)
        if (!dt) return false
        const files = filesOf(dt)
        return Boolean(files && filesLen(files))
      } catch {
        return false
      }
    }
    for (const type of ['drop', 'paste']) addEventListener(type, e => {
      if (hasFiles(e, type)) {
        preventDefault(e)
        stopImmediate(e)
      }
    }, true)
    if (preview) {
      setTimeout(() => {
        try {
          const body = bodyOf(document)
          if (!body || (!querySelector(body, 'svg > *,canvas,img') &&
              testEmpty(trim(innerTextOf(body))))) {
            postParent(host, 'hq-page-empty', '*')
          }
        } catch {}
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
    return new Response(inlinePageShell, {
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
