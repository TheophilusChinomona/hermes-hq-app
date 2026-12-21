import WS from 'ws'
import type { GatewayHttp } from './gatewayHttp'
import { GatewayHttpError } from './gatewayHttp'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import {
  callId,
  liveEngines,
  parseLiveProtocol,
  replayedVoiceEvent,
  voiceEvent,
  wireHistory,
  type VoiceEvent,
  type VoiceControl,
  type LiveVoiceOps,
} from '../src/shared/liveVoice'

const root = '/api/audio/voice-live/'
const grok = '/api/plugins/hermes-hq-push/voice/grok-live/'
type Active = {
  profile: string
  id: string
  owner: string
  socket?: WS
  release?: string
  watch?: NodeJS.Timeout
  ready?: boolean
  calls: Set<string>
  answered: Set<string>
  playing?: boolean
}
type Start = Extract<VoiceControl, { action: 'start' }>
type Dial = (url: string, protocol: string) => WS
const dial: Dial = (url, protocol) =>
  new WS(url, [protocol], {
    maxPayload: 1048576,
    perMessageDeflate: false,
    followRedirects: false,
    handshakeTimeout: 15000,
  })
const changed = 'This voice session has ended. Start a new call.'
export function grokEndpoint(raw: unknown) {
  const url = URL.parse(string(raw))
  if (
    !url ||
    url.protocol !== 'wss:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.host !== 'api.x.ai' ||
    !/^\/(v1\/)?realtime\/?$/.test(url.pathname)
  )
    throw Error('The gateway returned an invalid Grok Live address.')
  return url.href
}

function grokSetup(response: Record<string, unknown>) {
  const setup = record(response.session_update)
  if (setup.type === 'session.update') {
    const audio = record(record(setup.session).audio)
    const rate = (key: string) => record(record(audio[key]).format).rate
    if (rate('output') !== 24000 || ![16000, 24000].includes(Number(rate('input'))))
      throw Error('Check the Grok Live audio format.')
    return { setup, rate: Number(rate('input')) }
  }
  // Older HQ gateways return the voice and instructions separately.
  const pcm = { format: { type: 'audio/pcm', rate: 24000 } }
  return {
    setup: {
      type: 'session.update',
      session: {
        voice: string(response.voice) || undefined,
        instructions: string(response.instructions),
        turn_detection: { type: 'server_vad' },
        audio: { input: pcm, output: pcm },
        tools: [
          {
            type: 'function',
            name: 'ask_agent',
            description: 'Pass a spoken request for work to the Bot for review.',
            parameters: {
              type: 'object',
              properties: { request: { type: 'string' } },
              required: ['request'],
            },
          },
        ],
      },
    },
    rate: 24000,
  }
}

export class LiveVoice {
  private active?: Active
  constructor(
    private http: GatewayHttp,
    private owner: (profile: string) => string | undefined,
    private emit: (event: VoiceEvent) => void,
    private connect: Dial = dial,
  ) {}
  private current(s: Active) {
    return this.active === s && s.owner === this.owner(s.profile)
  }
  private post(s: Active, body: unknown) {
    if (!this.current(s) || s.socket?.readyState !== WS.OPEN || s.socket.bufferedAmount > 512000)
      throw Error(changed)
    s.socket.send(JSON.stringify(body))
  }
  private answer(s: Active, call: string, text: string) {
    if (!callId(call) || typeof text !== 'string' || !s.calls.delete(call))
      throw Error('Check the active voice request.')
    s.answered.add(call)
    this.post(s, {
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: call,
        output: JSON.stringify({ answer: maskSecrets(text).slice(0, 4000) }),
      },
    })
    this.post(s, { type: 'response.create', response: { tool_choice: 'none' } })
  }
  private async release(s: Active) {
    const release_id = s.release
    s.release = undefined
    if (!release_id || s.owner !== this.owner(s.profile)) return
    try {
      await this.http({
        profile: s.profile,
        includeDefaultProfile: true,
        path: root + 'release',
        method: 'POST',
        body: { engine: 'gpt-live', release_id },
        timeout: 10000,
      })
    } catch {
      /* The gateway also expires disconnected sessions. Never replay on another owner. */
    }
  }
  async close() {
    const s = this.active
    if (!s) return
    this.active = undefined
    clearTimeout(s.watch)
    s.socket?.terminate()
    await this.release(s)
  }
  private fire(s: Active, event: VoiceEvent['event']) {
    if (this.current(s)) this.emit({ kind: 'liveVoice', id: s.id, profile: s.profile, event })
    if (this.active === s && (!this.current(s) || event.kind === 'closed' || event.kind === 'error'))
      void this.close()
  }
  private async start(q: Start): Promise<LiveVoiceOps['liveVoice'][1]> {
    const { profile, id, engine } = q
    if (
      !Object.hasOwn(liveEngines, engine) ||
      typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(id) ||
      this.active
    )
      throw Error('Choose a live voice engine and finish any active call.')
    const owner = this.owner(profile)
    if (!owner) throw Error('Connect to a Bot before starting live voice.')
    if (
      engine === 'gpt-live' &&
      (typeof q.sdp !== 'string' ||
        q.sdp.length > 131072 ||
        !q.sdp.startsWith('v=0') ||
        !q.sdp.includes('m=audio ') ||
        /\bm=video |\0/.test(q.sdp))
    )
      throw Error('Create a microphone-only voice connection.')
    const history = wireHistory(q.history)
    const s: Active = { profile, owner, id, calls: new Set(), answered: new Set() }
    this.active = s
    try {
      const request = { profile, includeDefaultProfile: true, timeout: 35000 }
      let legacy = false
      const status = await this.http({ ...request, path: root + 'status' }).catch((e) => {
        if (e instanceof GatewayHttpError && e.status === 404) return {}
        throw e
      })
      if (!this.current(s)) throw Error(changed)
      const row = record(record(record(status).engines)[engine])
      if (row.available !== true && !(record(status).mode === engine && record(status).available === true)) {
        if (engine !== 'grok-live' || row.available === false) throw Error('Unavailable')
        const extra = await this.http({ ...request, path: grok + 'status' })
        if (extra.ok !== true || extra.available !== true) throw Error('Unavailable')
        legacy = true
      }
      if (!this.current(s)) throw Error(changed)
      const response = await this.http({
        ...request,
        path: (legacy ? grok : root) + 'session',
        method: 'POST',
        body: legacy
          ? {}
          : {
              engine,
              ...(engine === 'gpt-live' ? { sdp: q.sdp } : {}),
              ...(history.length ? { history } : {}),
            },
      })
      if (engine === 'gpt-live' && callId(response.release_id)) s.release = response.release_id
      if (!this.current(s)) {
        await this.release(s)
        throw Error(changed)
      }
      if (response.ok === false) throw Error('Unavailable')
      const greeting = string(response.greeting).slice(0, 1000)
      s.watch = setTimeout(() => this.fire(s, { kind: 'closed' }), 60 * 60 * 1000)
      s.watch.unref()
      if (engine === 'gpt-live') {
        const transport = record(response.transport),
          sdp = string(transport.sdp)
        if (
          transport.type !== 'webrtc' ||
          sdp.length > 131072 ||
          !sdp.startsWith('v=0') ||
          !sdp.includes('m=audio ') ||
          /\bm=video |\0/.test(sdp)
        )
          throw Error('Invalid audio answer')
        const fallback = record(response.auth_fallback).to
        const notice = fallback === 'nous' ? 'GPT-Live switched to Nous credits for this call.'
          : fallback === 'api_key' ? 'GPT-Live switched to your API key for this call.'
          : fallback === 'subscription' ? 'GPT-Live switched to your subscription for this call.'
          : undefined
        const protocol = parseLiveProtocol(response.protocol)
        return { sdp, greeting, protocol, ...(notice ? { notice } : {}) }
      }
      const secret =
        string(response.token) ||
        string(response.client_secret) ||
        string(record(response.client_secret).value)
      const expires = response.expires_at ?? record(response.client_secret).expires_at
      if (typeof expires === 'number' && expires <= Date.now() / 1000) throw Error('Unavailable')
      if (!/^[a-zA-Z0-9_.-]{1,8192}$/.test(secret)) throw Error('Unavailable')
      const { setup, rate } = grokSetup(response)
      const socket = this.connect(grokEndpoint(response.url), 'xai-client-secret.' + secret)
      const audioIds = new Set<string>()
      s.socket = socket
      socket.on('error', () => this.fire(s, { kind: 'error' }))
      socket.on('close', () => this.fire(s, { kind: 'closed' }))
      socket.once('open', () => {
        try {
          this.post(s, setup)
          if (legacy) for (const item of history) this.post(s, { type: 'conversation.item.create', item })
        } catch {
          this.fire(s, { kind: 'error' })
        }
      })
      socket.on('message', (raw, binary) => {
        if (!this.current(s)) {
          if (this.active === s) void this.close()
          return
        }
        if (binary) return
        let refused: string | undefined
        const event = voiceEvent(raw.toString(), 'grok-live', (id) => {
          refused = id
        })
        const call = event?.kind === 'ask' ? event.call : refused
        if (call) {
          if (!s.ready || s.calls.has(call) || s.answered.has(call)) return
          if (s.calls.size >= 100 || s.answered.size >= 500) return this.fire(s, { kind: 'error' })
          s.calls.add(call)
          if (refused) {
            try {
              this.answer(s, call, 'This voice request is unavailable. No work was sent.')
            } catch {
              this.fire(s, { kind: 'error' })
            }
            return
          }
        }
        if (!event) return
        if (event.kind === 'ready') s.ready = true
        if (event.kind === 'audio') {
          if (replayedVoiceEvent(audioIds, event.eventId)) return
          s.playing = true
        }
        if (event.kind === 'ended') s.playing = false
        if (event.kind === 'interrupt' && s.playing) {
          s.playing = false
          try {
            this.post(s, { type: 'response.cancel' })
          } catch {
            return this.fire(s, { kind: 'error' })
          }
        }
        this.fire(s, event)
      })
      return { rate, greeting }
    } catch {
      if (this.active === s) await this.close()
      throw Error('Could not start live voice. Check the Bot’s voice engine and provider sign-in.')
    }
  }
  async run(q: VoiceControl): Promise<LiveVoiceOps['liveVoice'][1]> {
    if (q.action === 'start') return this.start(q)
    const s = this.active
    if (!s || q.profile !== s.profile || q.id !== s.id) {
      if (q.action === 'close') return {}
      throw Error(changed)
    }
    if (q.action === 'close') {
      await this.close()
      return {}
    }
    if (!this.current(s)) {
      await this.close()
      throw Error(changed)
    }
    if (!s.ready || !s.socket) throw Error(changed)
    switch (q.action) {
      case 'audio':
        if (
          !(q.data instanceof ArrayBuffer) ||
          !q.data.byteLength ||
          q.data.byteLength > 9600 ||
          q.data.byteLength % 2
        )
          throw Error('Invalid microphone audio.')
        this.post(s, { type: 'input_audio_buffer.append', audio: Buffer.from(q.data).toString('base64') })
        break
      case 'answer':
        this.answer(s, q.call, q.text)
        break
      case 'clear':
        this.post(s, { type: 'input_audio_buffer.clear' })
        break
      case 'interrupt':
        s.playing = false
        this.post(s, { type: 'response.cancel' })
        break
      case 'respond':
        this.post(s, { type: 'response.create' })
        break
      default:
        throw Error(changed)
    }
    return {}
  }
}
