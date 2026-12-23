import WebSocket from 'ws'
import {
  label,
  parts,
  rows,
  safe,
  secretField,
  text,
  textField,
  toggle,
  validKey,
  type Data,
  type Values,
} from './fields'
import { buffer, observerUrl, socket } from './liveSocket'
import { expired, row, screen, type Page } from './page'

type Source =
  { kind: 'host' } | { kind: 'node'; nodeId: string } | { kind: 'environment'; environmentId: string }
const method = 'desktop.observe'

function target(p: Page, name: string, source: Source, detail = '') {
  const worker = source.kind === 'environment'
  const launch = (app: 'browser' | 'terminal') =>
    worker &&
    p.operation(
      app === 'browser' ? 'Launch browser' : 'Launch terminal',
      'desktop.launch',
      [],
      'Open the ' + app + ' on ' + name + '.',
      { source, app },
      { sensitive: true, done: 'Launch requested.' },
    )
  return row(
    name,
    detail,
    p.edit(
      'Connect to desktop',
      method,
      [
        toggle(
          'control',
          'Interactive control',
          false,
          'When allowed, clicks and keyboard input affect the remote computer.',
        ),
        ...(worker
          ? []
          : [
              textField('username', 'Desktop username', '', true),
              {
                ...secretField(
                  'password',
                  'Desktop password',
                  true,
                  'Only needed when the target requires VNC or Apple Remote Desktop credentials.',
                ),
                verbatim: true,
              },
            ]),
      ],
      'Display ' +
        name +
        ' on this Mac. Private windows may be visible. Leaving this view releases the connection.',
      (v) => observe(p, source, name, v),
      { sensitive: true },
    ),
    launch('browser'),
    launch('terminal'),
  )
}

export async function desktops(p: Page) {
  let status: Data | undefined
  await p.part('Computer status', async () => {
    status = await p.optional('computer.status')
  })
  p.group('Host', [
    target(
      p,
      'Gateway host',
      { kind: 'host' },
      status
        ? parts(
            status.available === true ? 'Available' : 'Unavailable',
            typeof status.generation === 'number' ? 'Generation ' + status.generation : '',
          )
        : '',
    ),
  ])
  await p.part('Nodes', async () => {
    const data = await p.optional('node.list')
    p.group(
      'Nodes',
      rows(data?.nodes).map((d) => {
        const nodeId = text(d.nodeId)
        return (
          validKey(nodeId) && target(p, label(d, 'displayName', 'nodeId'), { kind: 'node', nodeId }, nodeId)
        )
      }),
    )
  })
  await p.part('Cloud workers', async () => {
    const data = await p.optional('environments.list')
    p.group(
      'Cloud workers',
      rows(data?.environments).map((d) => {
        const environmentId = text(d.id)
        return (
          d.type === 'worker' &&
          validKey(environmentId) &&
          target(
            p,
            label(d, 'displayName', 'label', 'id'),
            { kind: 'environment', environmentId },
            environmentId,
          )
        )
      }),
    )
  })
}

async function observe(p: Page, source: Source, name: string, v: Values) {
  p.assert(method, 'admin')
  const control = v.control === 'true'
  const credentials = {
    ...(v.username ? { username: v.username } : {}),
    ...(v.password ? { password: v.password } : {}),
  }
  const params = {
    source,
    control,
    ...(source.kind !== 'environment' && Object.keys(credentials).length ? { credentials } : {}),
  }
  // Capture the ticket even if the user has left during the request so it can still be released.
  let response: Data
  try {
    response = await p.wire.request(method, params, 25000)
  } catch {
    throw Error(
      source.kind === 'environment'
        ? 'Unable to open this worker desktop. Check the worker’s status.'
        : 'Unable to open this desktop. Check the target and any required VNC or Apple Remote Desktop credentials.',
    )
  }
  const path = text(response.wsPath)
  if (!path) throw Error('No desktop stream was returned.')
  let released = false
  const release = () => {
    if (released) return
    released = true
    if (p.wire.valid() && p.wire.supports('desktop.release'))
      void p.wire.request('desktop.release', { wsPath: path }, 12000).catch(() => {})
  }
  const base = p.host.gateway?.()
  const url = base && observerUrl(base, path)
  if (
    !url ||
    response.transport !== 'rfb' ||
    response.ok === false ||
    p.signal.aborted ||
    !p.wire.valid() ||
    !p.writable()
  ) {
    release()
    throw Error(
      p.signal.aborted || !p.wire.valid() || !p.writable() ? expired : 'Unsupported desktop stream.',
    )
  }
  const interactive = control && response.control === true
  p.signal.addEventListener('abort', release, { once: true })
  return {
    notice: 'Desktop connected.',
    next: screen('Remote desktop', (next) => {
      if (released || next.wire.epoch !== p.wire.epoch) throw Error(expired)
      attach(next, url, safe(name, 200), interactive, release)
      p.signal.removeEventListener('abort', release)
    }),
  }
}

// The gateway handles authentication before exposing RFB. While viewing, only
// allow complete negotiation during handshake, then encoding, repaint and
// capability messages from noVNC.
export type ViewerState = 'version' | 'security' | 'clientInit' | 'running'

const extendedClipboardEncoding = 0xc0a1e5ce

export function viewerPacket(data: Buffer) {
  if (!data.length) return false
  switch (data[0]) {
    case 0:
      return data.length === 20 && data[1] === 0 && data[2] === 0 && data[3] === 0
    case 2:
      return data.length >= 4 && data[1] === 0 && data.length === 4 + data.readUInt16BE(2) * 4
    case 3:
    case 150:
      return data.length === 10 && data[1] <= 1
    case 6: {
      if (data.length < 12 || data[1] !== 0 || data[2] !== 0 || data[3] !== 0) return false
      const len = data.readInt32BE(4)
      if (len >= 0 || -len < 4 || -len > 64 || data.length !== 8 - len) return false
      const flags = data.readUInt32BE(8)
      if (flags >>> 8 !== 0x010000) return false
      let formats = 0
      for (let bits = flags & 0xff; bits; bits &= bits - 1) formats++
      return -len === 4 + formats * 4
    }
    case 248:
      return (
        data.length >= 9 &&
        data[1] === 0 &&
        data[2] === 0 &&
        data[3] === 0 &&
        data[8] <= 64 &&
        data.length === 9 + data[8]
      )
    default:
      return false
  }
}

export function stripExtendedClipboard(data: Buffer): Buffer {
  if (data.length < 4 || data[0] !== 2) return data
  const count = data.readUInt16BE(2)
  if (data.length !== 4 + count * 4) return data
  const kept: number[] = []
  let removed = false
  for (let i = 0; i < count; i++) {
    const encoding = data.readUInt32BE(4 + i * 4)
    if (encoding === extendedClipboardEncoding) removed = true
    else kept.push(encoding)
  }
  if (!removed) return data
  const out = Buffer.alloc(4 + kept.length * 4)
  out[0] = 2
  out[1] = 0
  out.writeUInt16BE(kept.length, 2)
  for (let i = 0; i < kept.length; i++) out.writeUInt32BE(kept[i], 4 + i * 4)
  return out
}

export function createViewerFilter() {
  let phase: ViewerState = 'version'
  return {
    state: () => phase,
    accept(data: Buffer): boolean {
      if (!data.length) return false
      switch (phase) {
        case 'version': {
          if (data.length !== 12) return false
          const version = data.toString('latin1')
          if (!/^RFB 003\.00[378]\n$/.test(version)) return false
          phase = version === 'RFB 003.003\n' ? 'clientInit' : 'security'
          return true
        }
        case 'security':
          if (data.length !== 1 || data[0] !== 1) return false
          phase = 'clientInit'
          return true
        case 'clientInit':
          if (data.length !== 1 || data[0] !== 1) return false
          phase = 'running'
          return true
        case 'running':
          return viewerPacket(data)
      }
    },
  }
}

function attach(p: Page, url: URL, name: string, control: boolean, release: () => void) {
  let ws: WebSocket | undefined,
    stopped = false,
    pending = 0
  const filter = createViewerFilter()
  const end = () => {
    if (stopped) return
    stopped = true
    ws?.terminate()
    release()
    p.send({ kind: 'display', type: 'close' })
  }
  p.signal.addEventListener('abort', end, { once: true })
  p.bind({
    view: { kind: 'desktop', control, name },
    handle(event) {
      if (event.action === 'disconnect') return end()
      if (stopped) throw Error('This desktop connection has ended.')
      if (event.action === 'start') {
        if (ws) return
        try {
          ws = socket(p, url, 32 * 1024 * 1024)
        } catch {
          end()
          throw Error('Could not connect to the desktop.')
        }
        ws.on('open', () => p.send({ kind: 'display', type: 'open' }))
        ws.once('close', end)
        ws.on('message', (raw, binary) => {
          if (!binary || stopped || !p.wire.valid() || !p.writable()) return end()
          const bytes = buffer(raw)
          if (!bytes.length) return
          pending += bytes.length
          if (pending > 48 * 1024 * 1024) return end()
          if (pending > 8 * 1024 * 1024) ws?.pause()
          p.send({ kind: 'pixels', data: new Uint8Array(bytes).buffer })
        })
        return
      }
      if (event.action === 'ack') {
        if (Number.isSafeInteger(event.bytes) && event.bytes > 0 && event.bytes <= pending)
          pending -= event.bytes
        if (pending < 4 * 1024 * 1024 && ws?.isPaused) ws.resume()
        return
      }
      if (
        event.action !== 'screen' ||
        !(event.bytes instanceof ArrayBuffer) ||
        !event.bytes.byteLength ||
        event.bytes.byteLength > 1024 * 1024
      )
        throw Error('Invalid desktop input.')
      const data = Buffer.from(event.bytes)
      if (!control && !filter.accept(data)) throw Error('This desktop is view only.')
      const outgoing = !control && filter.state() === 'running' && data[0] === 2 ? stripExtendedClipboard(data) : data
      if (ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > 2 * 1024 * 1024) return end()
      ws.send(outgoing)
    },
  })
}
