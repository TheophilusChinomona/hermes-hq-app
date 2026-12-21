import type { MemoClip } from './voice'

// Keep the pending decode as well as the take. Never persist samples or
// consent, and never reuse a recording in a different gateway or chat.
type Recovery = { clip: Promise<MemoClip | undefined>; transcript?: string; rate?: number }
export function memoScope(owner: string, key: string, profile?: string, sid?: string) {
  return JSON.stringify([owner, key, profile, sid])
}

const takes = new Map<string, Recovery>()
const listeners = new Set<() => void>()
export const memoRecovery = {
  get: (scope: string) => takes.get(scope),
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  forget(scope: string, expected?: Recovery) {
    if (expected && takes.get(scope) !== expected) return
    if (takes.delete(scope)) listeners.forEach((listener) => listener())
  },
  remember(scope: string, value: Recovery) {
    takes.delete(scope)
    takes.set(scope, value)
    if (takes.size > 4) takes.delete(takes.keys().next().value!)
    listeners.forEach((listener) => listener())
    void value.clip.then((clip) => {
      if (!clip || clip.seconds < 0.15) memoRecovery.forget(scope, value)
    })
  },
}
