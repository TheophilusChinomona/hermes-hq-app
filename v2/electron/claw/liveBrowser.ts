import type WebSocket from 'ws'
import type { LiveAction, LiveData } from '../../src/shared/clawLive'
import { record } from '../../src/shared/identity'
import { browserAddress, browserFrame, browserLink, imageSize } from './browserImages'
import { label, parts, pick, rows, safe, text, textField, toggle, validKey, type Data } from './fields'
import { buffer, socket, streamUrl } from './liveSocket'
import { row, screen, type Page, type Screen } from './page'
import { decoded } from './transfers'

const api = 'browser.request'
type Frame = Extract<LiveData, { kind: 'frame' }>
function rpc(p: Page, profile: string, method: 'GET' | 'POST' | 'DELETE', path: string, body?: Data) {
  return p.call(
    api,
    { method, path, ...(body ? { body } : {}), ...(profile ? { profile } : {}) },
    'admin',
    25000,
  )
}
function tabId(item: Data) {
  return label(item, 'targetId', 'id')
}
async function tabs(p: Page, profile: string) {
  const data = await rpc(p, profile, 'GET', '/tabs')
  return rows(data.tabs ?? data.items).filter((d) => validKey(tabId(d)) && !['.', '..'].includes(tabId(d)))
}
function address(d: Data) {
  return browserAddress(d.url, true)
}
function tabTitle(d: Data) {
  return safe(d.title === d.url ? address(d) : text(d.title) || address(d) || 'Browser tab', 220)
}
async function verify(p: Page, profile: string, d: Data) {
  const same = (await tabs(p, profile)).filter((t) => tabId(t) === tabId(d))
  if (same.length !== 1 || same[0].url !== d.url)
    throw Error('This tab changed. Refresh the browser before continuing.')
}
function openView(profile: string, d: Data, control: boolean) {
  return screen('Browser tab', (p) => browserSession(p, profile, d, control))
}
export function browserHome(profile = ''): Screen {
  return screen('Browser', async (p) => {
    const status = await rpc(p, profile, 'GET', '/')
    const running = status.running === true
    let names: string[] = []
    await p.part('Browser profiles', async () => {
      const data = await rpc(p, profile, 'GET', '/profiles')
      const all = data.profiles ?? data.items
      if (Array.isArray(all))
        names = all
          .map((d) => text(d) || label(record(d), 'name', 'id'))
          .filter((d) => validKey(d) && safe(d) === d)
    })
    const active = profile || text(status.profile) || ''
    p.group('Browser', [
      row(
        active || 'Default profile',
        running ? 'Running' : 'Stopped',
        names.length > 0 &&
          p.link('Choose profile', (v) => browserHome(v.profile), [
            pick('profile', 'Browser profile', names, active),
          ]),
        p.edit(
          running ? 'Stop browser' : 'Start browser',
          api,
          [],
          (running
            ? 'Stop the gateway browser. Other people may lose unsaved work.'
            : 'Start the gateway browser.') +
            ' ' +
            (active || 'Default profile') +
            '.',
          async () => {
            await rpc(p, profile, 'POST', running ? '/stop' : '/start')
            return running ? 'Stop requested.' : 'Start requested.'
          },
          { danger: running, sensitive: true },
        ),
      ),
    ])
    if (!running) return
    const items = await tabs(p, profile)
    p.group('Tabs', [
      row(
        'New tab',
        'Start with a blank page or an HTTP or HTTPS address.',
        p.edit(
          'Open tab',
          api,
          [textField('url', 'Address', '', true), toggle('control', 'Interactive control')],
          'Open a new tab on the gateway in ' +
            (active || 'the default profile') +
            '. Interactive control can type and click on the remote page.',
          async (v) => {
            const result = await rpc(p, profile, 'POST', '/tabs/open', { url: browserAddress(v.url) })
            if (!validKey(tabId(result))) return 'Tab opened. Choose it from the list.'
            return { notice: 'Tab opened.', next: openView(profile, result, v.control === 'true') }
          },
          {
            sensitive: true,
            validate: (v) => {
              browserAddress(v.url)
            },
          },
        ),
      ),
      ...items.map((d) =>
        row(
          tabTitle(d),
          parts(address(d), d.active ? 'Active' : ''),
          p.edit(
            'Watch tab',
            api,
            [],
            'View ' + tabTitle(d) + ' on the gateway. The stream may contain private information.',
            async () => {
              await verify(p, profile, d)
              return { notice: 'Watching tab.', next: openView(profile, d, false) }
            },
            { sensitive: true },
          ),
          p.edit(
            'Control tab',
            api,
            [],
            'Focus ' +
              tabTitle(d) +
              ' in ' +
              (active || 'the default profile') +
              '. Clicks, scrolling and typing affect the remote browser.',
            async () => {
              await verify(p, profile, d)
              await rpc(p, profile, 'POST', '/tabs/focus', { targetId: tabId(d) })
              return { notice: 'Control enabled.', next: openView(profile, d, true) }
            },
            { sensitive: true },
          ),
          p.edit(
            'Close tab',
            api,
            [],
            'Close ' + tabTitle(d) + ' on the gateway. Unsaved work may be lost.',
            async () => {
              await verify(p, profile, d)
              await rpc(p, profile, 'DELETE', '/tabs/' + encodeURIComponent(tabId(d)))
              return 'Tab closed.'
            },
            { danger: true },
          ),
        ),
      ),
      !items.length && row('No open tabs'),
    ])
  })
}
const keyName =
  /^(?:(?:Shift|Control|Alt|Meta)\+){0,3}(?:[a-z0-9]|Arrow(?:Up|Down|Left|Right)|Tab|Backspace|Delete|Enter|Home|End|Escape|Space|Page(?:Up|Down)|F(?:[1-9]|1[0-2]))$/i
export function browserGesture(q: LiveAction, size: { width: number; height: number }): Data {
  switch (q.action) {
    case 'type':
      if (
        typeof q.value === 'string' &&
        q.value.length > 0 &&
        q.value.length <= 16000 &&
        !q.value.includes('\x00')
      )
        return { kind: 'insertText', text: q.value }
      break
    case 'press':
      if (typeof q.value === 'string' && keyName.test(q.value)) return { kind: 'press', key: q.value }
      break
    case 'wheel':
      if (Number.isFinite(q.x) && Number.isFinite(q.y) && Math.abs(q.x) <= 8192 && Math.abs(q.y) <= 8192)
        return {
          kind: 'evaluate',
          fn: '() => window.scrollBy(' + Math.round(q.x) + ', ' + Math.round(q.y) + ')',
        }
      break
    case 'click':
      if ([q.x, q.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1))
        return {
          kind: 'clickCoords',
          x: Math.min(Math.round(q.x * size.width), Math.ceil(size.width) - 1),
          y: Math.min(Math.round(q.y * size.height), Math.ceil(size.height) - 1),
        }
      break
    case 'reload':
      return { kind: 'evaluate', fn: '() => location.reload()' }
    case 'stopLoading':
      return { kind: 'evaluate', fn: '() => window.stop()' }
    case 'back':
      return { kind: 'evaluate', fn: '() => history.back()' }
    case 'forward':
      return { kind: 'evaluate', fn: '() => history.forward()' }
  }
  throw Error('Choose a supported browser action.')
}
export function browserSession(p: Page, profile: string, d: Data, control: boolean) {
  p.assert(api, 'admin')
  const targetId = tabId(d)
  let url = address(d)
  let link = browserLink(d.url)
  const post = (path: string, body: Data = {}) => rpc(p, profile, 'POST', path, { ...body, targetId })
  let generation = 0,
    stream: WebSocket | undefined,
    timer: ReturnType<typeof setTimeout> | undefined
  let shown: { width: number; height: number } | undefined,
    last: Frame | undefined,
    next: Frame | undefined,
    waiting = false,
    started = false,
    busy = false
  const valid = (g: number) => g === generation && !p.signal.aborted && p.wire.valid() && p.can(api, 'admin')
  const send = (frame: Frame) => {
    if (waiting) {
      next = frame
      return
    }
    last = frame
    waiting = true
    p.send(frame)
  }
  const disconnect = () => {
    clearTimeout(timer)
    generation++
    stream?.terminate()
    stream = undefined
    next = undefined
    last = undefined
    shown = undefined
    waiting = false
  }
  p.signal.addEventListener('abort', disconnect, { once: true })
  async function snapshot() {
    disconnect()
    const g = generation
    p.send({ kind: 'status', phase: 'connecting', message: 'Loading screenshot…' })
    try {
      const result = await post('/screenshot')
      if (!valid(g)) return
      const path = text(result.path)
      const data =
        path && p.host.media ? await p.host.media(path, p.signal) : decoded(result.base64 ?? result.data)
      if (!valid(g)) return
      const size = imageSize(data)
      if (!size || data.length > 8 * 1024 * 1024) throw Error('Invalid screenshot.')
      send({ kind: 'frame', data: new Uint8Array(data), ...size, url, fallback: true })
      p.send({
        kind: 'status',
        phase: 'connected',
        message: 'Screenshot · Use Refresh image to see changes.',
      })
    } catch {
      if (valid(g))
        p.send({
          kind: 'status',
          phase: 'stopped',
          message: 'No browser image available. Reconnect or select another tab.',
        })
    }
  }
  async function connect() {
    disconnect()
    const g = generation
    p.send({ kind: 'status', phase: 'connecting', message: 'Connecting to the browser…' })
    try {
      const result = await post('/screencast', { maxWidth: 1280, maxHeight: 800, quality: 72 })
      if (!valid(g)) return
      const path =
        text(result.wsPath) ||
        (text(result.token) ? '/browser/screencast?token=' + encodeURIComponent(text(result.token)) : '')
      const base = p.host.gateway?.()
      const address = base && streamUrl(base, path)
      if (!address) throw Error()
      const ws = (stream = socket(p, address, 8 * 1024 * 1024))
      timer = setTimeout(() => {
        if (valid(g)) void snapshot()
      }, 15000)
      ws.on('message', (raw, binary) => {
        if (!valid(g)) return
        const bytes = buffer(raw)
        if (!binary) {
          if (bytes.length < 65536)
            try {
              const value = record(JSON.parse(bytes.toString('utf8')))
              if (value.url) {
                url = browserAddress(value.url, true)
                link = browserLink(value.url)
              }
            } catch {}
          return
        }
        const parsed = browserFrame(bytes)
        if (!parsed) return
        const { link: shownLink, ...frame } = parsed
        if (shownLink !== undefined) link = shownLink
        clearTimeout(timer)
        if (!last)
          p.send({
            kind: 'status',
            phase: 'connected',
            message: control ? 'Interactive control' : 'View only',
          })
        url = frame.url || url
        send({ ...frame, kind: 'frame', url, fallback: false })
      })
      ws.once('close', () => {
        if (valid(g)) void snapshot()
      })
    } catch {
      if (valid(g)) await snapshot()
    }
  }
  let queue = Promise.resolve(),
    queued = 0
  async function handle(event: LiveAction) {
    if (event.action === 'ack') {
      if (!waiting || !last || last.data.byteLength !== event.bytes) return
      waiting = false
      if (event.invalid) {
        shown = undefined
        if (last.fallback) {
          disconnect()
          p.send({ kind: 'status', phase: 'stopped', message: 'The gateway returned an unreadable image.' })
          return
        }
        if (!next) {
          await snapshot()
          return
        }
      } else shown = { width: last.width, height: last.height }
      if (next) {
        const pending = next
        next = undefined
        send(pending)
      }
      return
    }
    if (['start', 'retry', 'snapshot'].includes(event.action)) {
      if (busy || (started && event.action === 'start')) return
      started = busy = true
      try {
        await (event.action === 'snapshot' ? snapshot() : connect())
      } finally {
        busy = false
      }
      return
    }
    // Reading the address changes nothing on the page, so watching is enough.
    if (event.action === 'copyAddress' || event.action === 'openAddress') {
      if (!link) throw Error('This page has no web address.')
      if (event.action === 'openAddress') {
        if (!p.host.browse) throw Error('Opening links is unavailable.')
        return p.host.browse(link)
      }
      if (!p.host.copy) throw Error('Copying is unavailable.')
      return p.host.copy(link)
    }
    if (!control) throw Error('This browser is view only.')
    if (!shown || !valid(generation)) throw Error('Wait for the browser to connect.')
    if (queued > 48) throw Error('Wait for the browser to catch up.')
    const g = generation
    const params =
      event.action === 'navigate' ? { url: browserAddress(event.value) } : browserGesture(event, shown)
    if (event.action === 'navigate' && (typeof event.value !== 'string' || !event.value.trim()))
      throw Error('Enter an address.')
    const path = event.action === 'navigate' ? '/navigate' : '/act'
    queued++
    const call = queue
      .then(async () => {
        if (!valid(g)) throw Error('The browser changed. Reconnect to continue.')
        await post(path, params)
      })
      .finally(() => queued--)
    queue = call.catch(() => {})
    return call
  }
  p.bind({ view: { kind: 'browser', control, url, name: tabTitle(d) }, handle })
}
