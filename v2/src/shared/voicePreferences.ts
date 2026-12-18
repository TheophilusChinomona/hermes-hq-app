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
  return engine === 'gpt-live' || engine === 'grok-live' ? engine : 'standard'
}
export function talkEngine(p: Pick<Preferences, 'appearance' | 'talkEngine'>, profile: string) {
  return p.talkEngine?.[profile] ?? defaultEngine(p)
}
// “iphone” is the original device-voice wire value, including on Mac.
// A synced preference alone never authorizes sending text for synthesis.
export function gatewayVoiceEnabled(p: Pick<Preferences, 'appearance' | 'gatewaySpeech'>) {
  return !!p.gatewaySpeech && p.appearance[replyKey] !== 'iphone'
}
export function autoReadable(row: Message) {
  return row.role === 'assistant' && voiceTextAllowed(row)
}
export function voiceTextAllowed(row: Message): row is Message & { role: 'assistant' | 'user' } {
  return (
    (row.role === 'assistant' || row.role === 'user') &&
    !!row.text?.trim() &&
    !row.stopped &&
    !row.pending &&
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
