import type { Event, WebContents, WebContentsWillFrameNavigateEventParams } from 'electron'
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
    // Only the page viewer offers hermes.send. HQ checks and confirms every prompt.
    const talks = typeof event.data?.talks === 'string'
    const html = preview ? event.data.tile : talks ? event.data.talks : event.data?.page ?? event.data
    // Proves to HQ that a link came from the reader's own click, not the page's script.
    const links = typeof event.data?.links === 'string' ? event.data.links : ''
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
    const readAttribute = uncurry(Element.prototype.getAttribute)
    // isTrusted cannot be replaced on an event the browser made.
    const trusted = e => e.isTrusted === true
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
    // The app's theme changed. Only its style changes, so the page keeps its place.
    const byId = typeof Document !== 'undefined' ? Document.prototype.getElementById : undefined
    const styled = byId ? uncurry(byId) : ((d, id) => d.getElementById(id))
    const contentSet = typeof Node !== 'undefined' ? getDesc(Node.prototype, 'textContent')?.set : undefined
    const restyle = contentSet ? uncurry(contentSet) : ((el, css) => { el.textContent = css })
    addEventListener('message', e => {
      try {
        const css = sourceOf(e) === host && dataOf(e)?.hqTheme
        const el = typeof css === 'string' && styled(document, 'hq-theme')
        if (el && matches(el, 'style')) restyle(el, css)
      } catch {}
    })
    addEventListener('click', e => {
      try {
        let href = ''
        if (some(composedPath(e), el => {
          try {
            if (!matches(el, 'a[href]:not([href^="#"]),area[href],input[type=file]')) return false
            // A link that cannot be read is still blocked.
            try { if (matches(el, 'a[href]')) href = readAttribute(el, 'href') } catch {}
            return true
          } catch {
            return false
          }
        })) {
          preventDefault(e)
          if (links && href && trusted(e)) postParent(host, {__proto__: null, hqOpen: href, links}, '*')
        }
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
    if (talks) {
      const PromiseType = Promise
      const text = String
      const waiting = {__proto__: null}
      const closest = uncurry(Element.prototype.closest)
      const attribute = uncurry(Element.prototype.getAttribute)
      const at = uncurry(Array.prototype.at)
      const isElement = el => { try { return matches(el, '*') } catch { return false } }
      let last = 0
      const send = prompt => new PromiseType(resolve => {
        const id = ++last
        waiting[id] = resolve
        postParent(host, {hqSend: id, prompt: text(prompt ?? '')}, '*')
      })
      define(window, 'hermes', {value: Object.freeze({send}), configurable: false, writable: false})
      addEventListener('message', e => {
        try {
          if (sourceOf(e) !== host) return
          const data = dataOf(e)
          const id = data?.hqSent
          if (typeof id !== 'number' || !waiting[id]) return
          const resolve = waiting[id]
          delete waiting[id]
          resolve(data.result)
        } catch {}
      })
      addEventListener('click', e => {
        try {
          const el = at(composedPath(e), 0)
          const control = e.isTrusted && isElement(el) && closest(el, '[data-hermes-send]')
          if (!control) return
          preventDefault(e)
          void send(attribute(control, 'data-hermes-send'))
        } catch {}
      }, true)
    }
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

// One OpenClaw dashboard widget. An unknown or closed id serves nothing.
export const clawFrameURL = 'hq-plugin://claw/'
// A sandbox also needs a guard against replacing its own document. A widget may
// not start a page of its own either, which would begin without HQ's limits.
export function guardFrames(event: Event<WebContentsWillFrameNavigateEventParams>) {
  if (event.isMainFrame) return
  const widget = [event.initiator?.url, event.frame?.parent?.url].some((url) => url?.startsWith(clawFrameURL))
  const nested = widget && !event.url.startsWith(clawFrameURL)
  if (
    nested ||
    (event.url !== inlinePageURL &&
      !event.url.startsWith(clawFrameURL) &&
      event.url !== 'about:srcdoc' &&
      event.url !== 'about:blank')
  )
    event.preventDefault()
}

export function bindInlinePage(web: WebContents, widget?: (url: string) => Response | undefined) {
  const { protocol } = web.session
  protocol.handle('hq-plugin', (request) => {
    if (request.method === 'GET' && request.url.startsWith(clawFrameURL))
      return widget?.(request.url) ?? new Response(null, { status: 404 })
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
  web.on('will-frame-navigate', guardFrames)
  web.once('destroyed', () => protocol.unhandle('hq-plugin'))
}
