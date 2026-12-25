import { useSyncExternalStore } from 'react'
import { scrubVoice, type VoiceEvent } from './shared/voiceReport'

const limit = 30
let events: VoiceEvent[] = []
const listeners = new Set<() => void>()
/** Short facts about what the microphone, speaker and voice services did. Kept in this window only. */
export function noteVoice(text: string, at = Date.now()) {
  events = [...events, { at, text: scrubVoice(text) }].slice(-limit)
  for (const listener of listeners) listener()
}
export const voiceEvents = () => events
function listen(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const useVoiceEvents = () => useSyncExternalStore(listen, voiceEvents)

/** The kind of a conversation's stop that is waiting in the bar, for Voice Diagnostics. */
let stop: string | undefined
export const talkStopKind = () => stop
export function noteTalkStop(kind?: string) {
  stop = kind
}
