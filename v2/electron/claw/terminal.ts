import { string } from '../../src/shared/identity'
import { maxKeys, validSize, type ShellSize } from '../../src/shared/shells'
import type { LiveAction } from '../../src/shared/clawLive'
import { label, parts, rows, safe, text, type Data } from './fields'
import { row, screen, type Page } from './page'
import { terminalSession } from './terminalTabs'

export class TerminalOffset {
  constructor(private offset?: number) {}
  consume(data: string, seq?: number) {
    if (seq === undefined) {
      if (this.offset !== undefined) this.offset += data.length
      return data
    }
    if (!Number.isSafeInteger(seq) || seq < 0) return null
    const last = this.offset
    if (last !== undefined && seq <= last) return ''
    const start = seq - data.length
    if (last !== undefined && start > last) return null
    this.offset = seq
    return last === undefined ? data : data.slice(Math.max(0, last - start))
  }
}
const failPath = () => {
  throw Error('File uploaded, but its path cannot be entered safely. Check the terminal workspace.')
}
export function quoteUpload(path: string, shell: string, native = false) {
  if (
    !path ||
    path.length > 8192 ||
    path.startsWith('-') ||
    /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(path)
  )
    return failPath()
  const name = shell
    .trim()
    .split(/[\\/]/)
    .at(-1)
    ?.toLowerCase()
    .replace(/\.exe$/, '')
  if (name === 'powershell' || name === 'pwsh')
    return "'" + path.replace(/['\u2018-\u201b]/g, (quote) => quote + quote) + "'"
  if (name === 'cmd' || (native && /^(?:[a-z]:[\\/]|\\\\)/i.test(path))) {
    if (/["%!$\x60]/.test(path)) return failPath()
    return '"' + path + '"'
  }
  if (!name) {
    if (/^\/[\w./-]+$/.test(path)) return path
    return failPath()
  }
  if (native && !path.startsWith('/')) return failPath()
  if (!/^(?:(?:ba|da|a|k|z)?sh|fish)$/.test(name)) return failPath()
  if (/^[\w@%+=:,./-]+$/.test(path)) return path
  if (name === 'fish') path = path.replaceAll('\\', '\\\\')
  return "'" + path.replaceAll("'", "'\\''") + "'"
}
export const title = (d: Data) => label(d, 'title', 'shell', 'sessionId')
const stamp = (d: Data) =>
  JSON.stringify([d.sessionId, d.title, d.shell, d.owner, d.agentId, d.attached, d.startedAt, d.createdAt])
export async function list(p: Page) {
  return rows((await p.call('terminal.list', {}, 'admin')).sessions).filter((d) => !!text(d.sessionId))
}
export async function verify(p: Page, d: Data) {
  const matches = (await list(p)).filter((t) => t.sessionId === d.sessionId)
  if (matches.length !== 1 || stamp(d) !== stamp(matches[0]))
    throw Error('Terminal ownership changed. Refresh before taking control.')
}
function session(info: Data) {
  return screen('Terminal', (p) => terminalSession(p, info))
}
// One shell on a live page. Several can be open at once, each with its own replay and input order.
export function shellStream(p: Page, info: Data) {
  p.assert('terminal.attach', 'admin')
  const sessionId = text(info.sessionId)
  if (!sessionId || !p.wire.listen) throw Error('The gateway does not support live terminals.')
  const send = (data: import('../../src/shared/clawLive').LiveData) => p.send(data, sessionId)
  const upload = p.can('terminal.upload', 'admin') && !!p.host.terminalFiles
  let attempts = 0
  let connected = false,
    ended = false,
    lost = false,
    attaching = false,
    sending = false,
    uploading = false
  let size: ShellSize | undefined,
    shell = text(info.shell),
    offset = new TerminalOffset()
  let buffered: Data[] = [],
    waiting = 0,
    delivered = 0,
    inFlight = 0
  const status = (phase: 'connecting' | 'connected' | 'stopped' | 'ended', message: string, reset = false) =>
    send({ kind: 'status', phase, message, reset })
  const output = (data: string) => {
    if (!data) return
    const bytes = new TextEncoder().encode(data)
    delivered += bytes.byteLength
    if (delivered > 8 * 1024 * 1024) {
      stop('Output is too fast. Reconnect to replay the terminal.')
      return
    }
    send({ kind: 'output', data: bytes })
  }
  function stop(message: string, exited = false) {
    connected = false
    ended ||= exited
    buffered = []
    waiting = 0
    status(ended ? 'ended' : 'stopped', message)
  }
  function receive(payload: Data) {
    const content = string(payload.data ?? payload.chunk)
    const seq = typeof payload.seq === 'number' ? payload.seq : undefined
    if (attaching) {
      waiting += content.length
      if (waiting > 2048 * 1024 || buffered.length >= 2048) {
        // Give up on this attempt. Reconnect asks for a fresh replay.
        attempts++
        attaching = false
        stop('Too much output arrived during replay. Reconnect to try again.')
        return
      }
      buffered.push(payload)
      return
    }
    if (!connected) return
    const result = offset.consume(content, seq)
    if (result === null) void attach().catch(() => {})
    else output(result)
  }
  const off = p.wire.listen((name, d) => {
    if (ended || p.signal.aborted) return
    if (name === 'connection.gap' && connected && !attaching) {
      void attach().catch(() => {})
      return
    }
    if (label(d, 'sessionId', 'id') !== sessionId) return
    if (name === 'terminal.data') receive(d)
    if (name === 'terminal.exit') {
      lost = d.reason === 'detached'
      stop(
        d.reason === 'detached'
          ? 'Another operator took control.'
          : parts(
              'Shell ended',
              d.exitCode != null ? 'Exit ' + text(d.exitCode) : '',
              d.signal,
              safe(d.error),
            ),
        true,
      )
    }
  })
  function drop() {
    ended = true
    connected = false
    buffered = []
    off()
    p.signal.removeEventListener('abort', drop)
  }
  p.signal.addEventListener('abort', drop, { once: true })
  async function resize() {
    if (!size || !connected || ended || !p.can('terminal.resize', 'admin')) return
    await p.call(
      'terminal.resize',
      { sessionId, cols: Math.max(2, Math.min(size.cols, 500)), rows: Math.max(2, Math.min(size.rows, 200)) },
      'admin',
      10000,
    )
  }
  async function attach() {
    if (ended || attaching) return
    const attempt = ++attempts
    attaching = true
    connected = false
    buffered = []
    waiting = 0
    status('connecting', 'Syncing terminal…')
    try {
      const result = await p.call('terminal.attach', { sessionId }, 'admin', 15000)
      if (ended || attempts !== attempt) return
      if (result.sessionId && result.sessionId !== sessionId) throw Error('The terminal changed.')
      shell = text(result.shell) || shell
      offset = new TerminalOffset(typeof result.seq === 'number' ? result.seq : undefined)
      attaching = false
      connected = true
      status('connected', 'Connected', true)
      output(string(result.buffer))
      const pending = buffered
      buffered = []
      for (const packet of pending) receive(packet)
      if (connected) await resize().catch(() => {})
    } catch (e) {
      if (!ended && attempts === attempt)
        stop('Could not attach to this terminal. Check its status and try again.')
      throw e
    } finally {
      if (attempts === attempt) attaching = false
    }
  }
  let chain = Promise.resolve()
  const assertReady = () => {
    if (ended || !connected || p.signal.aborted || !p.wire.valid() || !p.writable())
      throw Error('Reconnect before typing in this terminal.')
  }
  async function handle(event: LiveAction) {
    switch (event.action) {
      case 'ack':
        if (Number.isSafeInteger(event.bytes) && event.bytes > 0)
          delivered = Math.max(0, delivered - event.bytes)
        return
      case 'start':
      case 'retry':
        if (ended) throw Error('This terminal ended. Go back and select a session.')
        if (connected || attaching) return
        return attach()
      case 'resize':
        if (!validSize(event.size)) throw Error('Invalid terminal size.')
        size = { cols: event.size.cols, rows: event.size.rows }
        if (!sending) {
          sending = true
          try {
            let sent: ShellSize
            do {
              sent = size
              await resize()
            } while (size !== sent && connected && !ended)
          } finally {
            sending = false
          }
        }
        return
      case 'keys': {
        assertReady()
        if (
          typeof event.value !== 'string' ||
          !event.value ||
          Buffer.byteLength(event.value) > maxKeys ||
          inFlight > 2 * maxKeys
        )
          throw Error('Send less text to the terminal at once.')
        const data = event.value
        const count = Buffer.byteLength(data)
        inFlight += count
        const write = chain
          .then(async () => {
            assertReady()
            await p.call('terminal.input', { sessionId, data }, 'admin', 10000)
          })
          .finally(() => {
            inFlight -= count
          })
        chain = write.catch(() => {
          if (!ended) stop('Input was not confirmed. Reconnect before typing.')
        })
        return write
      }
      case 'upload': {
        assertReady()
        if (uploading || !upload || !p.host.terminalFiles) throw Error('File upload is unavailable.')
        uploading = true
        try {
          const files = await p.host.terminalFiles()
          const paths: string[] = []
          for (const file of files) {
            assertReady()
            if (!file.name || /[\x00-\x1f/\\]/.test(file.name) || file.data.length > 16 * 1024 * 1024)
              throw Error('Choose a file of up to 16 MB.')
            const response = await p.call(
              'terminal.upload',
              { sessionId, name: file.name, contentBase64: file.data.toString('base64') },
              'admin',
              120000,
            )
            paths.push(quoteUpload(string(response.path), shell, response.uploadPathStyle === 'native'))
          }
          assertReady()
          if (paths.length) send({ kind: 'paths', value: paths.join(' ') })
        } finally {
          uploading = false
        }
        return
      }
      default:
        throw Error('Choose a terminal action.')
    }
  }
  return {
    handle,
    drop,
    upload,
    ended: () => ended,
    // Another operator holds it now, so connecting again has to ask.
    lost: () => lost,
  }
}

export async function openShell(p: Page) {
  const result = await p.call('terminal.open', { cols: 80, rows: 24 }, 'admin')
  if (!text(result.sessionId))
    throw Error('The gateway did not return a terminal session. Refresh before creating another.')
  return result
}
export async function terminals(p: Page) {
  if (!p.can('terminal.attach', 'admin') || !p.can('terminal.input', 'admin')) {
    p.group('Terminal', [
      row('Terminal unavailable', 'The gateway must support live terminals and grant management access.'),
    ])
    return
  }
  p.watch('terminal.exit')
  const create = p.edit(
    'New terminal',
    'terminal.open',
    [],
    'Open a shell on this gateway. Commands run with its account permissions.',
    async () => ({ notice: 'Terminal opened.', next: session(await openShell(p)) }),
    { sensitive: true },
  )
  if (create)
    p.group('Terminal', [
      row('Open a shell', 'Leaving a terminal keeps its shell running on the gateway.', create),
    ])
  if (!p.can('terminal.list', 'admin')) return
  const items = await list(p)
  p.group(
    'Running shells',
    items.length
      ? items.map((d) => {
          const name = title(d)
          const agent = text(d.owner).startsWith('agent:')
          const takeover = d.attached === true || agent
          return row(
            name,
            parts(
              d.shell,
              d.cwd,
              d.agentId ? '@' + d.agentId : d.owner,
              d.attached ? 'Attached' : 'Available',
            ),
            p.edit(
              takeover ? 'Take over' : 'Attach',
              'terminal.attach',
              [],
              'Connect to ' +
                name +
                ' (' +
                text(d.sessionId) +
                '). ' +
                (agent ? 'This terminal belongs to an agent. ' : '') +
                (d.attached ? 'This will disconnect the current operator.' : 'Commands run on the gateway.'),
              async () => {
                await verify(p, d)
                return { notice: 'Terminal selected.', next: session(d) }
              },
              { sensitive: true, danger: takeover },
            ),
            p.edit(
              'End terminal',
              'terminal.close',
              [],
              'Stop ' +
                name +
                ' (' +
                text(d.sessionId) +
                ') and any running commands. Unsaved changes may be lost.',
              async () => {
                await verify(p, d)
                await p.call('terminal.close', { sessionId: d.sessionId }, 'admin')
                return 'Terminal ended.'
              },
              { danger: true },
            ),
          )
        })
      : [row('No running shells')],
  )
}
