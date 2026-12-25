import WS from 'ws'
import type { GatewayHttp } from './gatewayHttp'
import { GatewayHttpError } from './gatewayHttp'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { fundingNotice, liveRefusal, noGemini } from './liveAccess'
import { reasonText } from './gatewayReason'
import { GeminiClosed, GeminiLive } from './geminiLive'
import { SpokenResult } from '../src/shared/spokenResult'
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
  gemini?: GeminiLive
  release?: string
  watch?: NodeJS.Timeout
  keepAlive?: NodeJS.Timeout
  renew?: NodeJS.Timeout
  renewing?: boolean
  delegated: Set<string>
  engine: Start['engine']
  ready?: boolean
  calls: Set<string>
  answered: Set<string>
  playing?: boolean
  /** The chat a renewed session starts from. */
  seed?: ReturnType<typeof wireHistory>
  began?: number
  /** Requests of the session before this one. Their results can only be spoken. */
  carried: Set<string>
  /** Words that came while the next session was opening. */
  waiting: Extract<VoiceControl, { action: 'answer' | 'say' }>[]
  result: SpokenResult
}
type Start = Extract<VoiceControl, { action: 'start' }>
type Dial = (url: string, protocol: string | string[]) => WS
const dial: Dial = (url, protocol) =>
  new WS(url, typeof protocol === 'string' ? [protocol] : protocol, {
    maxPayload: 1048576,
    perMessageDeflate: false,
    followRedirects: false,
    handshakeTimeout: 15000,
  })
const changed = 'This voice session has ended. Start a new call.'
// ElevenLabs ends a session after ten minutes. Its close can land a little early.
const sessionLimit = 595000
const longestCall = 60 * 60 * 1000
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

export function elevenEndpoint(raw: unknown) {
  const url = URL.parse(string(raw))
  if (
    !url ||
    url.protocol !== 'wss:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.host !== 'api.elevenlabs.io' ||
    !/^\/v1\/convai\/realtime\/?$/.test(url.pathname)
  )
    throw Error('The gateway returned an invalid ElevenLabs Live address.')
  return url.href
}

function socketSetup(response: Record<string, unknown>, eleven: boolean) {
  const setup = record(response.session_update)
  if (setup.type === 'session.update') {
    const audio = record(record(setup.session).audio)
    const rate = (key: string) => record(record(audio[key]).format).rate
    if (rate('input') == null && rate('output') == null) return { setup, rate: eleven ? 24000 : 16000 }
    if (rate('output') !== 24000 || ![16000, 24000].includes(Number(rate('input'))))
      throw Error('Check the Grok Live audio format.')
    return { setup, rate: Number(rate('input')) }
  }
  if (eleven) throw Error('Missing ElevenLabs session setup.')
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
  private speak(s: Active, text: string) {
    const words = maskSecrets(text).slice(0, 4000)
    if (s.engine === 'elevenlabs-live') {
      const safe = words.replace(/<\/?system>/gi, (tag) => tag.slice(0, -1) + '\u200b>')
      this.post(s, {
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'user',
          content: [
            { type: 'input_text', text: '<system>Say this verbatim, then stop: ' + safe + '</system>' },
          ],
        },
      })
      this.post(s, { type: 'response.create', response: { tool_choice: 'none' } })
    } else {
      this.post(s, {
        type: 'conversation.item.create',
        item: {
          type: 'force_message',
          role: 'assistant',
          interruptible: true,
          content: [{ type: 'output_text', text: words }],
        },
      })
    }
  }
  private say(s: Active, q: Extract<VoiceControl, { action: 'say' }>) {
    this.speak(s, q.text)
    if (q.result === true) s.result.say(q.text)
  }
  private answer(
    s: Active,
    call: string,
    text: string,
    status?: Extract<VoiceControl, { action: 'answer' }>['status'],
  ) {
    if (s.carried.has(call)) {
      if (status) return
      s.carried.delete(call)
      if (typeof text === 'string' && text.trim()) {
        this.speak(s, text)
        s.result.say(text)
      }
      return
    }
    if (s.delegated.delete(call)) {
      if (status || typeof text !== 'string') throw Error(changed)
      this.speak(s, text)
      s.result.say(text)
      return
    }
    if (!callId(call) || typeof text !== 'string' || !s.calls.delete(call))
      throw Error('Check the active voice request.')
    s.answered.add(call)
    if (status === 'working') s.delegated.add(call)
    this.post(s, {
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: call,
        output: JSON.stringify(status ? { status } : { answer: maskSecrets(text).slice(0, 4000) }),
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
    clearTimeout(s.renew)
    clearInterval(s.keepAlive)
    s.socket?.terminate()
    s.gemini?.close()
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
    const s: Active = {
      profile,
      owner,
      id,
      engine,
      delegated: new Set(),
      calls: new Set(),
      answered: new Set(),
      carried: new Set(),
      waiting: [],
      result: new SpokenResult(),
      ...(history.length ? { seed: history } : {}),
    }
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
      const modern = !!record(status).engines
      if (
        row.available !== true &&
        !(engine === 'gpt-live' && !modern && record(status).available === true)
      ) {
        if (engine !== 'grok-live' || row.available === false) {
          const message =
            engine === 'gemini-live' && row.available !== false ? noGemini : reasonText(row.reason)
          throw Object.assign(new GatewayHttpError(409, message), { reason: { message } })
        }
        const extra = await this.http({ ...request, path: grok + 'status' })
        if (extra.ok !== true || extra.available !== true) throw Error('Unavailable')
        legacy = true
      }
      if (!this.current(s)) throw Error(changed)
      const response = await this.http({
        ...request,
        path: (legacy ? grok : root) + 'session',
        method: 'POST',
        explain: true,
        body: legacy
          ? {}
          : {
              ...(modern ? { engine } : {}),
              ...(engine === 'gpt-live' ? { sdp: q.sdp } : {}),
              ...(history.length ? { history } : {}),
            },
      })
      if (engine === 'gpt-live' && callId(response.release_id)) s.release = response.release_id
      if (!this.current(s)) {
        await this.release(s)
        throw Error(changed)
      }
      if (response.ok === false || (response.engine && response.engine !== engine)) throw Error('Unavailable')
      const greeting = string(response.greeting).slice(0, 1000)
      this.watchLength(s)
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
        const notice = fundingNotice(engine, response.auth_fallback)
        const protocol = parseLiveProtocol(response.protocol)
        return { sdp, greeting, protocol, ...(notice ? { notice } : {}) }
      }
      if (engine === 'gemini-live') return await this.openGemini(s, response, history, greeting)
      return this.openSocket(s, response, history, legacy, greeting)
    } catch (error) {
      const open = this.current(s)
      if (this.active === s) await this.close()
      const refused =
        open && (error instanceof GeminiClosed ? { message: error.message } : liveRefusal(error))
      if (refused) return { refused }
      throw Error('Could not start live voice. Check the Bot’s voice engine and provider sign-in.')
    }
  }
  private watchLength(s: Active) {
    clearTimeout(s.watch)
    s.watch = setTimeout(() => this.fire(s, { kind: 'closed' }), longestCall)
    s.watch.unref()
  }
  private async openGemini(
    s: Active,
    response: Record<string, unknown>,
    history: ReturnType<typeof wireHistory>,
    greeting: string,
  ) {
    const gemini = new GeminiLive({
      mint: async (body) => {
        if (!this.current(s)) throw Error(changed)
        return this.http({
          profile: s.profile,
          includeDefaultProfile: true,
          path: root + 'session',
          method: 'POST',
          explain: true,
          timeout: 35000,
          body: { engine: s.engine, ...body },
        })
      },
      connect: (url) => this.connect(url, []),
      emit: (event) => this.fire(s, event),
    })
    s.gemini = gemini
    await gemini.start(response, history, greeting)
    if (!this.current(s)) throw Error(changed)
    s.ready = true
    this.fire(s, { kind: 'ready' })
    return { rate: 16000, greeting }
  }
  private openSocket(
    s: Active,
    response: Record<string, unknown>,
    history: ReturnType<typeof wireHistory>,
    legacy: boolean,
    greeting: string,
  ) {
    const secret =
      string(response.token) || string(response.client_secret) || string(record(response.client_secret).value)
    const expires = response.expires_at ?? record(response.client_secret).expires_at
    if (typeof expires === 'number' && expires <= Date.now() / 1000) throw Error('Unavailable')
    if (!/^[a-zA-Z0-9_.-]{1,8192}$/.test(secret)) throw Error('Unavailable')
    const eleven = s.engine === 'elevenlabs-live'
    const { setup, rate } = socketSetup(response, eleven)
    if (eleven && rate !== 24000) throw Error('Unsupported audio rate')
    const socket = eleven
      ? this.connect(elevenEndpoint(response.url), ['realtime', 'openai-insecure-api-key.' + secret])
      : this.connect(grokEndpoint(response.url), 'xai-client-secret.' + secret)
    const audioIds = new Set<string>()
    s.socket = socket
    socket.on('error', () => {
      if (s.socket === socket) this.fire(s, { kind: 'error' })
    })
    socket.on('close', () => {
      if (s.socket !== socket) return
      // The service's own limit is no failure. The call goes on in a new session.
      if (eleven && s.ready && s.began !== undefined && Date.now() - s.began >= sessionLimit)
        return void this.renewEleven(s)
      this.fire(s, { kind: 'closed' })
    })
    socket.once('open', () => {
      if (s.socket !== socket) return
      try {
        this.post(s, setup)
        if (legacy) for (const item of history) this.post(s, { type: 'conversation.item.create', item })
      } catch {
        this.fire(s, { kind: 'error' })
      }
    })
    socket.on('message', (raw, binary) => {
      if (s.socket !== socket) return
      if (!this.current(s)) {
        if (this.active === s) void this.close()
        return
      }
      if (binary) return
      let refused: string | undefined
      const event = voiceEvent(raw.toString(), s.engine, (id) => {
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
      if (event.kind === 'ready' && !s.ready) {
        s.ready = true
        if (s.renewing) this.fire(s, { kind: 'speech', is: 'lost' })
        s.renewing = false
        s.began = Date.now()
        const waiting = s.waiting.splice(0)
        if (waiting.length)
          try {
            for (const q of waiting)
              q.action === 'say' ? this.say(s, q) : this.answer(s, q.call, q.text, q.status)
          } catch {
            return this.fire(s, { kind: 'error' })
          }
        if (greeting && !legacy) {
          try {
            this.speak(s, greeting)
          } catch {
            return this.fire(s, { kind: 'error' })
          }
        }
        if (eleven) {
          clearTimeout(s.renew)
          s.renew = setTimeout(() => void this.renewEleven(s), sessionLimit)
          s.renew.unref()
          s.keepAlive = setInterval(() => {
            try {
              this.post(s, { type: 'input_audio_buffer.append', audio: '' })
            } catch {
              this.fire(s, { kind: 'error' })
            }
          }, 45000)
          s.keepAlive.unref()
        }
      }
      if (event.kind === 'audio') {
        if (replayedVoiceEvent(audioIds, event.eventId)) return
        s.playing = true
      }
      if (event.kind === 'ended') s.playing = false
      const again = s.result.accept(event)
      if (again) {
        try {
          this.speak(s, again)
        } catch {
          return this.fire(s, { kind: 'error' })
        }
      }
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
    const notice = fundingNotice(s.engine, response.auth_fallback)
    return { rate, greeting, ...(notice ? { notice } : {}) }
  }
  private async renewEleven(s: Active) {
    if (!this.current(s) || s.engine !== 'elevenlabs-live') return
    const old = s.socket
    s.socket = undefined
    s.ready = false
    s.renewing = true
    s.playing = false
    // The next session does not know these requests.
    for (const call of [...s.calls, ...s.delegated]) s.carried.add(call)
    s.calls.clear()
    s.delegated.clear()
    // The microphone's sound goes nowhere until the next session is ready.
    this.fire(s, { kind: 'speech', is: 'lost' })
    clearInterval(s.keepAlive)
    clearTimeout(s.renew)
    old?.terminate()
    this.watchLength(s)
    s.renew = setTimeout(() => this.fire(s, { kind: 'error' }), 45000)
    s.renew.unref()
    try {
      const response = await this.http({
        profile: s.profile,
        includeDefaultProfile: true,
        path: root + 'session',
        method: 'POST',
        timeout: 35000,
        body: { engine: s.engine, ...(s.seed?.length ? { history: s.seed } : {}) },
      })
      if (!this.current(s)) return
      if (response.ok === false || (response.engine && response.engine !== s.engine)) throw Error(changed)
      this.openSocket(s, response, [], false, '')
    } catch {
      this.fire(s, { kind: 'error' })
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
    if (q.action === 'seed') {
      s.seed = wireHistory(q.history)
      return {}
    }
    if (s.renewing) {
      if (q.action === 'answer' || q.action === 'say') {
        if (
          typeof q.text !== 'string' ||
          q.text.length > 40000 ||
          s.waiting.length >= 20 ||
          (q.action === 'answer' && !callId(q.call))
        )
          throw Error('Check the words to speak.')
        if (q.action === 'answer' || q.text.trim()) s.waiting.push(q)
      }
      return {}
    }
    if (!s.ready || !(s.socket || s.gemini)) throw Error(changed)
    switch (q.action) {
      case 'audio':
        if (
          !(q.data instanceof ArrayBuffer) ||
          !q.data.byteLength ||
          q.data.byteLength > 9600 ||
          q.data.byteLength % 2
        )
          throw Error('Invalid microphone audio.')
        if (s.gemini) s.gemini.mic(q.data)
        else
          this.post(s, { type: 'input_audio_buffer.append', audio: Buffer.from(q.data).toString('base64') })
        break
      case 'answer':
        if (s.gemini) s.gemini.answer(q.call, q.text, q.status)
        else this.answer(s, q.call, q.text, q.status)
        break
      case 'say':
        if (typeof q.text !== 'string' || !q.text.trim() || q.text.length > 40000)
          throw Error('Check the words to speak.')
        if (s.gemini) s.gemini.say(q.text, q.result === true)
        else this.say(s, q)
        break
      case 'clear':
        if (s.gemini) s.gemini.pauseInput()
        else this.post(s, { type: 'input_audio_buffer.clear' })
        break
      case 'interrupt':
        s.playing = false
        if (s.gemini) s.gemini.interrupt()
        else this.post(s, { type: 'response.cancel' })
        break
      case 'respond':
        if (!s.gemini) this.post(s, { type: 'response.create' })
        break
      default:
        throw Error(changed)
    }
    return {}
  }
}
