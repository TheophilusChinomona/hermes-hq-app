import { record, string } from './identity'
import type { Message } from './types'
import { maskSecrets } from './maskSecrets'
import { fixDictation, stopTalk, type WordFix } from './talk'
import { voiceTextAllowed } from './voicePreferences'
import { makeVoiceRecord, voiceRecordTitle, type VoiceTurn } from './voiceRecord'

export const liveEngines = {
  'gpt-live': 'GPT-Live',
  'grok-live': 'Grok Live',
  'gemini-live': 'Gemini Live',
  'elevenlabs-live': 'ElevenLabs Live',
} as const
export type VoiceEngine = keyof typeof liveEngines
export type Spoken = { role: 'user' | 'assistant'; text: string }
export type Handoff = 'ask_hermes' | 'steer_hermes' | 'cancel_hermes'
export type LiveEvent =
  | { kind: 'ready' | 'closed' | 'ended' }
  /** `speech`: the engine heard the person begin. Their words follow as an `input`, with this item if it has one. */
  | { kind: 'interrupt'; speech?: boolean; item?: string }
  /** The microphone heard the person begin. For spoken approvals only: the voice is not stopped.
   * `on`: their sound goes on. `noise`: that last start was only a click. `lost`: sound the engine never got.
   * `over`: sound while the voice played. It may be the voice itself. */
  | { kind: 'speech'; is?: 'on' | 'noise' | 'lost' | 'over' }
  | { kind: 'error'; message?: string }
  | { kind: 'input'; text: string; item?: string; final?: boolean; eventId?: string }
  | { kind: 'output'; text: string; eventId?: string }
  | { kind: 'audio'; data: string; eventId?: string }
  | { kind: 'ask'; call: string; request?: string; tool?: Handoff }
export type VoiceControl = { profile: string; id: string } & (
  | { action: 'start'; engine: VoiceEngine; history: Spoken[]; sdp?: string }
  | { action: 'audio'; data: ArrayBuffer }
  | {
      action: 'answer'
      call: string
      text: string
      status?: 'working' | 'steered' | 'cancelled' | 'not_sent'
    }
  /** `result`: the Bot's own reply, said whole and offered again when it was talked over. */
  | { action: 'say'; text: string; result?: true }
  | { action: 'seed'; history: Spoken[] }
  | { action: 'close' | 'interrupt' | 'clear' | 'respond' }
)
export type LiveWireProtocol = 'live' | 'frameless_bidi'
export function parseLiveProtocol(value: unknown): LiveWireProtocol {
  return value === 'frameless_bidi' ? 'frameless_bidi' : 'live'
}
/** A lost connection, which explains nothing the person could change. */
export const voiceLost = 'Live voice disconnected. Check your connection before starting again.'
/** The gateway's reason for not starting a call. `key` names the provider key to replace. */
export type LiveRefusal = { message: string; key?: string }
export type LiveVoiceOps = {
  liveVoice: [
    VoiceControl,
    {
      sdp?: string
      greeting?: string
      rate?: number
      notice?: string
      protocol?: LiveWireProtocol
      refused?: LiveRefusal
    },
  ]
}
export type VoiceEvent = { kind: 'liveVoice'; profile: string; id: string; event: LiveEvent }

export function voiceHistory(rows: Message[]): Spoken[] {
  const history: Spoken[] = []
  let budget = 12000
  for (let i = rows.length - 1; i >= 0 && history.length < 20 && budget > 0; i--) {
    const row = rows[i]
    if (!voiceTextAllowed(row) || row.voiceTitle || (row.role === 'user' && voiceRecordTitle(row.text)))
      continue
    const text = maskSecrets(row.text.trim()).slice(0, Math.min(budget, 2000))
    history.unshift({ role: row.role, text })
    budget -= text.length
  }
  return history
}
/** What a renewed session is told: the chat as shared, then what was said in this call. The newest words win. */
export function renewalHistory(chat: Spoken[], call: Spoken[]): Spoken[] {
  const history: Spoken[] = []
  let budget = 12000
  for (const { role, text } of [...chat, ...call].reverse()) {
    if (history.length >= 20 || budget <= 0) break
    const words = maskSecrets(text.trim()).slice(0, Math.min(budget, 2000))
    if (!words) continue
    history.unshift({ role, text: words })
    budget -= words.length
  }
  return history
}
export function wireHistory(history: Spoken[]) {
  let budget = 12000
  if (!Array.isArray(history) || history.length > 20) throw Error('Share fewer messages.')
  return history.map(({ role, text }) => {
    if (
      !['user', 'assistant'].includes(role) ||
      typeof text !== 'string' ||
      text.length > 2000 ||
      (budget -= text.length) < 0
    )
      throw Error('Review the recent chat before sharing it.')
    return {
      type: 'message',
      role,
      content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: maskSecrets(text) }],
    }
  })
}
export const callId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/.test(id)

// Retries can replay a frame. Identical words or samples with distinct IDs
// are still part of the conversation. Bound the window for long calls.
export function replayedVoiceEvent(seen: Set<string>, id?: string) {
  if (!id) return false
  if (seen.has(id)) return true
  if (seen.size >= 2048) seen.delete(seen.values().next().value!)
  seen.add(id)
  return false
}

export function voiceEvent(
  raw: string,
  engine: VoiceEngine,
  refuse?: (call: string) => void,
  protocol: LiveWireProtocol = 'live',
): LiveEvent | undefined {
  if (typeof raw !== 'string' || raw.length > 1048576) return
  try {
    const data = record(JSON.parse(raw)),
      type = string(data.type)
    const delta = string(data.delta).slice(0, 8000)
    const marker = callId(data.event_id) ? { eventId: data.event_id } : {}
    if (type === 'error') {
      const { code, message } = record(data.error)
      if (code === 'response_cancel_not_active' || code === 'context_injection_incomplete') return
      if (engine === 'grok-live' && !code && /no active response/i.test(string(message))) return
      return { kind: 'error' }
    }
    if (type === 'session.closed') return { kind: 'closed' }
    if (type === 'input_audio_buffer.speech_started')
      return {
        kind: 'interrupt',
        speech: true,
        ...(string(data.item_id) && { item: string(data.item_id).slice(0, 200) }),
      }
    if (type === 'response.cancelled') return { kind: 'interrupt' }
    if (type === 'response.done') {
      const status = string(record(data.response).status)
      if (status === 'failed') return { kind: 'error' }
      return { kind: ['incomplete', 'cancelled'].includes(status) ? 'interrupt' : 'ended' }
    }
    if (engine === 'gpt-live') {
      if (protocol === 'frameless_bidi') {
        if (type === 'input_transcript.added' || type === 'output_transcript.added') {
          const text = string(record(data.item).text).slice(0, 8000)
          return { kind: type === 'input_transcript.added' ? 'input' : 'output', text, ...marker }
        }
        if (type === 'delegation.created') {
          const item = record(data.item)
          if (item.type === 'delegation' && item.target === 'client' && callId(item.id))
            return { kind: 'ask', call: item.id }
          return
        }
      }
      if (type === 'session.started') return { kind: 'ready' }
      if (type === 'session.input_transcript.delta') return { kind: 'input', text: delta, ...marker }
      if (type === 'session.output_transcript.delta') return { kind: 'output', text: delta, ...marker }
      if (type === 'session.delegation.created') {
        const call = record(data.delegation).id
        if (callId(call)) return { kind: 'ask', call }
      }
      return
    }
    if (type === 'session.updated') return { kind: 'ready' }
    if (
      [
        'conversation.item.input_audio_transcription.delta',
        'conversation.item.input_audio_transcription.updated',
        'conversation.item.input_audio_transcription.completed',
      ].includes(type)
    ) {
      const final = type.endsWith('.completed')
      return {
        kind: 'input',
        text: (final ? string(data.transcript) : delta || string(data.transcript)).slice(0, 8000),
        item: string(data.item_id).slice(0, 200),
        final,
        ...marker,
      }
    }
    if (type === 'response.output_audio_transcript.delta' || type === 'response.audio_transcript.delta')
      return { kind: 'output', text: delta, ...marker }
    if (type === 'response.output_audio.delta' || type === 'response.audio.delta') {
      const audio = string(data.delta)
      if (audio && audio.length <= 512000 && /^[a-z0-9+/]+=*$/i.test(audio))
        return { kind: 'audio', data: audio, ...marker }
    }
    if (type === 'response.function_call_arguments.done' && callId(data.call_id)) {
      if (data.name === 'cancel_hermes')
        return {
          kind: 'ask',
          call: data.call_id,
          tool: data.name,
          request: 'Stop the current spoken request',
        }
      if (data.name === 'ask_agent' || data.name === 'ask_hermes' || data.name === 'steer_hermes') {
        try {
          const args = record(JSON.parse(string(data.arguments)))
          const request = string(data.name === 'steer_hermes' ? args.message : args.request)
            .trim()
            .slice(0, 6000)
          if (request)
            return {
              kind: 'ask',
              call: data.call_id,
              request,
              ...(data.name !== 'ask_agent' && { tool: data.name }),
            }
        } catch {
          // The provider still expects a result for a malformed tool call.
        }
      }
      refuse?.(data.call_id)
    }
  } catch {
    /* Ignore non-protocol frames without surfacing provider text. */
  }
}

export type VoiceRequest = { call: string; request: string; context: string; tool?: Handoff }
type Line = Spoken & { item?: string; raw?: string; final?: boolean; consumed?: boolean }
export class SpokenExchange {
  private seen = new Set<string>()
  private frames = new Set<string>()
  private ended = new Set<string>()
  private lines: Line[] = []
  private previous: Spoken[] = []
  private previousSize = 0
  private omitted = false
  private delegated: VoiceTurn[] = []
  heardReply(prompt: string, reply: string) {
    this.delegated.push({ users: prompt.split('[Additional user correction]'), answers: [reply] })
  }
  /** The Bot's own list, once it is known. */
  stopPhrases?: string[]
  constructor(private fixes: WordFix[] = []) {}
  record(elapsed: number) {
    return makeVoiceRecord(
      [...this.previous, ...this.transcript],
      elapsed,
      this.omitted,
      this.delegated,
      this.stopPhrases,
    )
  }
  get transcript() {
    return this.lines.filter((m) => m.text).map(({ role, text }) => ({ role, text }))
  }
  discardInput(muted = true) {
    for (const line of this.lines) {
      if (line.role !== 'user') continue
      line.consumed = true
      if (muted && line.item) this.ended.add(line.item)
    }
  }
  accept(event: LiveEvent, listening = true): VoiceRequest | 'finish' | 'unheard' | undefined {
    if (event.kind === 'ask') {
      if (this.seen.has(event.call)) return
      this.seen.add(event.call)
      if (this.seen.size > 500) return 'finish'
      const heard = this.lines
        .filter((m) => m.role === 'user' && !m.consumed)
        .map((m) => m.text.trim())
        .filter(Boolean)
        .join(' ')
        .slice(-6000)
      this.discardInput(false)
      if (!heard || !listening) return 'unheard'
      if (stopTalk(heard, this.stopPhrases)) return 'finish'
      const request = event.request ? fixDictation(event.request, this.fixes) : heard
      const context = this.transcript
        .map((m) => (m.role === 'user' ? 'User' : 'Voice') + ': ' + m.text)
        .join('\n')
        .slice(-5700)
      return {
        call: event.call,
        request: request.slice(-6000),
        context,
        ...(event.tool && { tool: event.tool }),
      }
    }
    if (event.kind !== 'input' && event.kind !== 'output') return
    if (replayedVoiceEvent(this.frames, event.eventId)) return
    const last = this.lines.at(-1)
    if (event.kind === 'output') {
      if (!event.text) return
      const words = (last?.role === 'assistant' ? last.text : '') + event.text
      if (words.length > 24000) this.omitted = true
      if (last?.role === 'assistant') last.text = words.slice(-24000)
      else this.lines.push({ role: 'assistant', text: words.slice(-24000) })
    } else {
      // A final can arrive after another speaker, item or even a handoff.
      // Correct the same line in place, retaining its original consumption state.
      if (event.item && this.ended.has(event.item)) return
      const prior = event.item
        ? this.lines.find((line) => line.item === event.item)
        : last?.role === 'user' && !last.item && !last.final && !last.consumed
          ? last
          : undefined
      if (event.item && (event.final || !listening)) this.ended.add(event.item)
      if (!listening && !(prior && event.final)) return
      if (!event.text && !(prior && event.final)) return
      const line: Line = prior ?? { role: 'user', text: '', item: event.item }
      const words = (event.final ? '' : line.raw || '') + event.text
      if (words.length > 24000) this.omitted = true
      line.raw = words.slice(-24000)
      line.text = fixDictation(line.raw, this.fixes).slice(-24000)
      line.final = event.final
      if (event.final && !line.consumed && stopTalk(line.text, this.stopPhrases)) return 'finish'
      if (!prior) this.lines.push(line)
    }
    if (this.lines.length > 40) {
      const removed = this.lines.shift()
      if (removed?.item) this.ended.add(removed.item)
      // The review can include more than the 40 recent lines sent as
      // optional handoff context. Bound older words to one transcript.
      if (removed?.text) {
        this.previous.push({ role: removed.role, text: removed.text })
        this.previousSize += removed.text.length + 1
        while (this.previousSize > 24000) {
          this.previousSize -= this.previous.shift()!.text.length + 1
          this.omitted = true
        }
      }
    }
  }
}

function framelessContext(text: string, channel: 'commentary' | 'speakable', call?: string): string[] {
  const clean = text.replace(/[\uD800-\uDBFF]$/, '')
  if (!clean) return []
  const encoder = new TextEncoder()
  const frames: string[] = []
  const target = call
    ? { type: 'delegation.context.append', delegation_item_id: call, channel }
    : { type: 'session.context.append', channel }
  let piece = ''
  let bytes = 0
  const flush = () => {
    frames.push(JSON.stringify({ ...target, content: [{ type: 'input_text', text: piece }] }))
    piece = ''
    bytes = 0
  }
  for (const char of clean) {
    const size = encoder.encode(char).length
    if (bytes + size > 500 && piece) flush()
    piece += char
    bytes += size
  }
  if (piece) flush()
  return frames
}

export function liveInstructions(content: string, protocol: LiveWireProtocol = 'live'): string[] {
  const clean = content
    .trim()
    .slice(0, 1400)
    .replace(/[\uD800-\uDBFF]$/, '')
  if (!clean) return []
  if (protocol === 'frameless_bidi') return framelessContext(clean, 'commentary')
  return [JSON.stringify({ type: 'session.instructions.append', content: clean, delegation_id: null })]
}

export function liveGreeting(content: string, protocol: LiveWireProtocol = 'live'): string[] {
  const clean = content
    .trim()
    .slice(0, 1000)
    .replace(/[\uD800-\uDBFF]$/, '')
  if (!clean) return []
  if (protocol === 'frameless_bidi') return framelessContext(clean, 'speakable')
  return [JSON.stringify({ type: 'session.commentary.append', content: clean, delegation_id: null })]
}

export function liveMute(muted: boolean, protocol: LiveWireProtocol = 'live'): string[] {
  if (protocol === 'frameless_bidi')
    return [JSON.stringify({ type: muted ? 'input_audio.pause' : 'input_audio.resume' })]
  return [JSON.stringify({ type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute' })]
}

export function liveAnswer(call: string, text: string, protocol: LiveWireProtocol = 'live'): string[] {
  return callId(call) ? speech(text, protocol, call) : []
}

/** Words for the voice to say that answer no request, such as a question from the Bot. */
export function liveSay(text: string, protocol: LiveWireProtocol = 'live'): string[] {
  return text.trim() ? speech(text, protocol) : []
}

function speech(text: string, protocol: LiveWireProtocol, call?: string): string[] {
  const safe =
    maskSecrets(text.trim())
      .slice(0, 6000)
      .replace(/[\uD800-\uDBFF]$/, '') || 'No spoken result.'
  if (protocol === 'frameless_bidi') return framelessContext(safe, 'speakable', call)
  const frames: string[] = []
  for (let offset = 0; offset < safe.length; offset += 1500)
    frames.push(
      JSON.stringify({
        type: 'session.commentary.append',
        delegation_id: call ?? null,
        content: safe.slice(offset, offset + 1500),
      }),
    )
  return frames
}
