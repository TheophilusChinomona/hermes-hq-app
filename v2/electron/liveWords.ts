import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import WS from 'ws'
import type { LanguageStatus, WordsInput, WordsOps } from '../src/shared/liveWords'
import { record, string } from '../src/shared/identity'
import type { AccessToken } from '../src/shared/gateways'
import { gatewayBinding, validProfile } from './connection'
import { localTicket } from './gatewayHttp'
import type { Hermes } from './gateway'
import { socketTicket, type AuthenticatedFetch } from './remoteTransport'
import { accessHeaders, isPrivateCleartextHost } from './remoteAuth'
import { proxiedTlsConnection, resolveProxyRule } from './networkProxy'
import type { SSHSocket } from './sshGateway'

type Remote = {
  base: string | URL
  authenticatedFetch: AuthenticatedFetch
  access?: AccessToken
  ssh?: SSHSocket
}
type Start = Extract<WordsInput, { action: 'start' }>
type Reply = WordsOps['liveWords'][1]
type Report = (line: string) => void
type Sink = {
  audio: (data: Buffer) => void
  finish: () => void
  cancel: () => void
  /** How long the last words may take, in milliseconds. */
  patience?: number
}
export type OpenRecognizer = (q: Start, report: Report, fail: () => void) => Promise<Sink>
const failed = { text: '', failed: true }
const limit = 256 * 1024
const validLanguage = (v: string) =>
  typeof v === 'string' && /^(system|[a-zA-Z]{2,3}([-_][a-zA-Z0-9]{2,8}){0,3})$/.test(v)
const clean = (v: unknown) => string(v).replaceAll('\0', '').slice(0, 40000)

export function nativeCommand(packaged: boolean, mode: 'listen' | 'status' | 'install' | 'languages', lang: string) {
  if (process.platform !== 'darwin' || !validLanguage(lang))
    throw Error('Select a language supported on this Mac.')
  return packaged
    ? { bin: join(process.resourcesPath, 'HQLiveWords'), args: [mode, lang] }
    : { bin: '/usr/bin/xcrun', args: ['swift', join(__dirname, 'LiveWords.swift'), mode, lang] }
}

export async function languageModel(
  packaged: boolean,
  { language, install }: WordsOps['languageModel'][0],
): Promise<LanguageStatus> {
  const { bin, args } = nativeCommand(packaged, install === true ? 'install' : 'status', language)
  try {
    const { stdout } = await promisify(execFile)(bin, args, {
      timeout: install === true ? 600000 : 30000,
      maxBuffer: 64000,
    })
    const result = record(JSON.parse(stdout))
    if (result.type === 'installed' || result.type === 'missing')
      return { state: result.type, language: string(result.language).slice(0, 48) }
  } catch {
    /* Native errors may include local paths. */
  }
  return { language: '', state: 'unavailable' }
}

function localRecognizer(packaged: boolean, q: Start, report: Report, fail: () => void): Sink {
  const { bin, args } = nativeCommand(packaged, 'listen', q.language)
  const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  lines.on('line', report)
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.on('close', fail)
  return {
    audio: (data) => {
      if (child.stdin.writableLength > limit || child.stdin.destroyed) fail()
      else child.stdin.write(data)
    },
    finish: () => child.stdin.end(),
    cancel: () => {
      lines.close()
      child.stdin.destroy()
      if (child.exitCode === null) child.kill()
    },
  }
}

export function gatewayRecognizer(socket: WS, report: Report, fail: () => void): Sink {
  let pending: Buffer[] = [],
    waiting = 0,
    ended = false
  socket.on('error', fail)
  socket.on('close', fail)
  socket.on('message', (data, binary) => {
    if (!binary) report(data.toString())
  })
  const send = (data: Buffer | string) => {
    if (socket.readyState !== WS.OPEN || socket.bufferedAmount > limit) return fail()
    socket.send(data, (error) => {
      if (error) fail()
    })
  }
  const open = () => {
    send('{"sample_rate":16000}')
    for (const data of pending) send(data)
    pending = []
    if (ended) send('{"eos":true}')
  }
  if (socket.readyState === WS.OPEN) open()
  else socket.once('open', open)
  return {
    audio: (data) => {
      if (ended) return
      if (socket.readyState === WS.CONNECTING) {
        waiting += data.byteLength
        if (waiting > limit) return fail()
        pending.push(data)
      } else send(data)
    },
    finish: () => {
      ended = true
      if (socket.readyState === WS.OPEN) send('{"eos":true}')
    },
    cancel: () => {
      pending = []
      socket.terminate()
    },
  }
}

export function openRecognizer(
  hermes: Hermes,
  packaged: boolean,
  remote?: () => Remote,
  /** Recognition on a computer that is not a Mac. */
  here?: OpenRecognizer,
): OpenRecognizer {
  return async (q, report, fail) => {
    if (q.source === 'mac') return here ? here(q, report, fail) : localRecognizer(packaged, q, report, fail)
    const params = new URLSearchParams({
      profile: q.profile,
      purpose: q.conversation ? 'conversation' : 'dictation',
    })
    const path = '/api/audio/transcribe-stream?' + params
    let url: URL,
      protocols: string[] = [],
      headers: Record<string, string> = {}
    if (remote) {
      const host = remote()
      if (host.ssh) return gatewayRecognizer(await host.ssh(path, limit), report, fail)
      url = new URL(host.base)
      const allowedProtocol =
        url.protocol === 'https:' || (url.protocol === 'http:' && isPrivateCleartextHost(url.hostname))
      if (!allowedProtocol || url.hash || url.search || url.username || url.password)
        throw Error('Choose a secure gateway.')
      url = new URL(url.href.replace(/\/+$/, '') + path)
      url.searchParams.set('ticket', await socketTicket(host.authenticatedFetch))
      headers = accessHeaders(host.access)
    } else {
      const client = hermes.client(q.profile)
      if (!gatewayBinding.has(client)) await client.request('plugins.list', {}, 12000)
      const owner = gatewayBinding.get(client)
      if (!owner) throw Error('Connect to this Bot first.')
      const ticket = await localTicket(q.profile, owner, 'interactive')
      if (owner !== gatewayBinding.get(client) || hermes.client(q.profile) !== client)
        throw Error('Reconnect to this Bot.')
      url = new URL(path, owner.origin)
      protocols = ['hermes-gateway-v1', 'hermes-gateway-ticket.' + ticket]
    }
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const proxyRule = url.protocol === 'wss:' ? await resolveProxyRule(url.origin + url.pathname) : undefined
    const createConnection = proxyRule ? proxiedTlsConnection(url.href, undefined, proxyRule) : undefined
    const socket = new WS(url, protocols, {
      headers,
      ...(createConnection ? { createConnection } : {}),
      maxPayload: limit,
      perMessageDeflate: false,
      followRedirects: false,
      handshakeTimeout: 5000,
    })
    return gatewayRecognizer(socket, report, fail)
  }
}

// One active capture per gateway window. Only recover dictation on explicit finish. Never
// reuse a transcript after a reconnect, cancellation or second recording.
export class LiveWords {
  private current?: {
    id: string
    profile: string
    owner: string
    audio: (data: ArrayBuffer) => Reply
    finish: () => Promise<Reply>
    cancel: () => void
  }
  constructor(
    private owner: (profile: string) => string | undefined,
    private open: OpenRecognizer,
  ) {}
  close() {
    this.current?.cancel()
  }
  async run(q: WordsInput): Promise<Reply> {
    if (!validProfile(q.profile) || typeof q.id !== 'string' || !/^[a-f0-9-]{36}$/.test(q.id))
      throw Error('Start a new recording.')
    const owner = this.owner(q.profile)
    if (q.action !== 'start') {
      const session = this.current
      if (!session || session.id !== q.id || session.profile !== q.profile) return failed
      if (!owner || session.owner !== owner || q.action === 'cancel') {
        this.close()
        return failed
      }
      if (q.action === 'audio') return session.audio(q.data)
      if (q.action === 'finish') return session.finish()
      throw Error('Unknown recording action.')
    }
    if (!owner || !['mac', 'gateway'].includes(q.source) || !validLanguage(q.language))
      throw Error('Choose a connected Bot and a live recognizer.')
    this.close()
    let sink: Sink | undefined,
      closed = false,
      ending = false,
      partial = '',
      early = '',
      count = 0
    let settle!: (reply: Reply) => void
    const done = new Promise<Reply>((resolve) => {
      settle = resolve
    })
    let timer = setTimeout(() => end(failed), 10000)
    const end = (reply: Reply) => {
      if (closed) return
      closed = true
      clearTimeout(timer)
      if (this.current === session) this.current = undefined
      settle(reply)
      sink?.cancel()
    }
    const cancel = () => end(failed)
    const recover = () => {
      const text = (early || partial).trim()
      end(!q.conversation && ending && owner === this.owner(q.profile) && text ? { text, incomplete: true } : failed)
    }
    const report = (line: string) => {
      if (closed) return
      if (line.length > limit || owner !== this.owner(q.profile)) return cancel()
      try {
        const event = record(JSON.parse(line))
        if (event.type === 'partial' && clean(event.text).trim()) partial = clean(event.text)
        if (event.type === 'final') {
          const text = clean(event.transcript).trim()
          if (!ending && !q.conversation && (text || partial)) early = text || partial
          else if (ending && text) end({ text })
          else recover()
        } else if (['missing', 'unavailable', 'error'].includes(string(event.type))) cancel()
      } catch {
        cancel()
      }
    }
    const session = {
      id: q.id,
      profile: q.profile,
      owner,
      cancel,
      audio: (data: ArrayBuffer) => {
        if (
          ending ||
          !sink ||
          !(data instanceof ArrayBuffer) ||
          !data.byteLength ||
          data.byteLength > 16000 ||
          data.byteLength % 2 ||
          (count += data.byteLength) > 32000 * 605
        ) {
          cancel()
          return failed
        }
        timer.refresh()
        try {
          if (!early) sink.audio(Buffer.from(data))
        } catch {
          cancel()
        }
        return closed ? failed : { text: (early || partial).slice(-250) }
      },
      finish: () => {
        if (!ending && !closed) {
          ending = true
          clearTimeout(timer)
          timer = setTimeout(recover, sink?.patience ?? 4000)
          if (early) recover()
          else if (!sink) cancel()
          else
            try {
              sink.finish()
            } catch {
              cancel()
            }
        }
        return done
      },
    }
    this.current = session
    try {
      sink = await this.open(q, report, () => { if (!early) cancel() })
      if (closed) {
        sink.cancel()
        return failed
      }
      if (owner !== this.owner(q.profile)) {
        cancel()
        return failed
      }
      return { text: '' }
    } catch {
      cancel()
      return failed
    }
  }
}
