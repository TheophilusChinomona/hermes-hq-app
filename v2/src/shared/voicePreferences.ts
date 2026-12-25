import type { Preferences } from '../store'
import type { Message } from './types'
import type { VoiceEngine } from './liveVoice'

export const memoSpeedKey = 'hq.voice.memoSpeed'
export const engineKey = 'hq.voice.engine'
export const replyKey = 'hq.voice.replyVoice'
export const autoReadKey = 'hq.voice.readRepliesAloud'
export const micKey = 'hq.voice.micButtonMode'

export function memoSpeed(value: unknown) {
  return value === 0.75 || value === 1.5 || value === 2 ? value : 1
}
export function defaultEngine(p: Pick<Preferences, 'appearance'>): VoiceEngine | 'standard' {
  const engine = p.appearance[engineKey]
  return engine === 'gpt-live' ||
    engine === 'grok-live' ||
    engine === 'elevenlabs-live' ||
    engine === 'gemini-live'
    ? engine
    : 'standard'
}
export function talkEngine(p: Pick<Preferences, 'appearance' | 'talkEngine'>, profile: string) {
  return p.talkEngine?.[profile] ?? defaultEngine(p)
}
// “iphone” is the original device-voice wire value, including on Mac.
// A synced preference alone never authorizes sending text for synthesis.
export function gatewayVoiceEnabled(p: Pick<Preferences, 'appearance' | 'gatewaySpeech'>) {
  return !!p.gatewaySpeech && p.appearance[replyKey] !== 'iphone'
}
/** The person's own choice, else the gateway's voice.auto_tts, else off. */
export function readsAloud(p: Pick<Preferences, 'appearance' | 'gatewayReadsReplies'>) {
  const chosen = p.appearance[autoReadKey]
  return typeof chosen === 'boolean' ? chosen : p.gatewayReadsReplies === true
}
export function autoReadable(row: Message) {
  return row.role === 'assistant' && voiceTextAllowed(row)
}
export function voiceTextAllowed(row: Message): row is Message & { role: 'assistant' | 'user' } {
  return !row.pending && readableContent(row)
}

function readableContent(row: Message) {
  return (
    (row.role === 'assistant' || row.role === 'user') &&
    !!row.text?.trim() &&
    !row.stopped &&
    !row.protectedTurn &&
    !row.commentary &&
    !row.outputWarning &&
    !row.delivery &&
    !row.update &&
    !row.decision &&
    !row.author &&
    !row.recovery &&
    !row.roomThread
  )
}

// Only an active Talk request can read part of a reply. Normal Read Aloud and
// automatic playback still require the complete, public message.
export function talkOpening(row: Message, source: string) {
  if (!row.pending || row.role !== 'assistant' || !readableContent(row) || row.files?.length) return
  const text = row.text.trimStart()
  if (text.length < 20 || text.length > 1600 || source.trim() !== text.trimEnd()) return
  // Wait for the final projection for markup, links, code, paths and structured replies.
  if (!/^[\p{L}\p{M}\p{N} ,.!?;:’'“”"–—-]+$/u.test(text) || /\w\.\w|\w:\S/.test(text)) return
  // Match the mobile thresholds. Require a following word so a token split
  // inside a number or abbreviation cannot be mistaken for a pause.
  const end = text.search(/[.!?] +\S/u)
  if (end >= 19) return text.slice(0, end + 1)
  if (text.length < 56) return
  const cuts = [...text.matchAll(/[,;:–—] +\S/gu)]
  const cut = cuts.at(-1)?.index
  if (cut != null && cut >= 27) return text.slice(0, cut + 1)
}
