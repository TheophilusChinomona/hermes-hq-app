import { useSyncExternalStore } from 'react'
import { uiText } from './shared/localization'
import type { SteerOutcome } from './shared/types'
import { gatewayScope } from './sessionReads'
import { get, loadChat, toast } from './store'

export type SteerNote = { id: string; sid: string; text: string; outcome?: SteerOutcome }
const none: SteerNote[] = []
let notes: Record<string, SteerNote[]> = {}
const listeners = new Set<() => void>()
function change(key: string, id: string, note?: SteerNote) {
  const rest = (notes[key] ?? none).filter(n => n.id !== id)
  notes = { ...notes, [key]: note ? [...rest, note].slice(-5) : rest }
  listeners.forEach(tell => tell())
}
export function useSteerNotes(key: string, sid?: string) {
  const all = useSyncExternalStore(tell => {
    listeners.add(tell)
    return () => void listeners.delete(tell)
  }, () => notes[key] ?? none)
  return all.length && all.some(n => n.sid !== sid) ? all.filter(n => n.sid === sid) : all
}
export const dismissSteerNote = (key: string, id: string) => change(key, id)

export function steerSentence(outcome?: SteerOutcome) {
  if (!outcome) return uiText('Checking whether the Bot received this…')
  if (outcome === 'consumed') return uiText('The Bot received this correction.')
  if (outcome === 'needs_confirmation') return uiText('The Bot may not have seen this. Check its reply.')
  return uiText('Could not confirm that the Bot received this.')
}

// Returns false when the answer was lost and the outcome is being read back.
export async function steerNow(key: string, admission: string, text: string) {
  const chat = get().threads[key]
  if (!chat?.sid || notes[key]?.some(n => n.id === admission)) return false
  const { profile, sid } = chat
  const scope = gatewayScope(get().host, get().gatewayTabs?.id)
  const result = await window.hq.call('steerQueued', { profile, sid, admission })
  if (result.sent) return true
  const note = { id: admission, sid, text }
  change(key, admission, { ...note, outcome: result.outcome })
  if (!result.outcome) void window.hq.call('steerReceipt', { profile, sid, admission })
    .catch((): SteerOutcome => 'unknown')
    .then(outcome => {
      if (scope !== gatewayScope(get().host, get().gatewayTabs?.id)) return change(key, admission)
      const shown = outcome === 'consumed' || outcome === 'needs_confirmation' || outcome === 'unknown'
      change(key, admission, shown ? { ...note, outcome } : undefined)
      if (outcome === 'unsupported') toast(result.error)
      if (get().threads[key]?.sid === sid && !get().threads[key]?.running) void loadChat(key, true)
    })
  return false
}
