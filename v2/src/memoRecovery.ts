import { takeSlot, type MemoTake, type TakeRef } from './shared/memoTakes'
import { errorText, keyFor } from './shared/identity'
import type { MemoClip } from './voice'

// Keep the pending decode as well as the take, and never reuse a recording in
// a different gateway or chat. The app's encrypted store holds each take until
// it is sent or discarded, so quitting cannot lose it. Consent is never saved.
type Recovery = {
  clip: Promise<MemoClip | undefined>
  transcript?: string
  /** What was recognized, until it is sent. Never saved. */
  heard?: string
  rate?: number
  locked?: boolean
  damaged?: boolean
}
export function memoScope(owner: string, key: string, profile?: string, sid?: string) {
  return JSON.stringify([owner, key, profile, sid])
}
type ChatRef = TakeRef & { sid?: string }
// The composer asks on every keystroke, so each scope is read only once.
const refs = new Map<string, ChatRef | undefined>()
function refOf(scope: string): ChatRef | undefined {
  if (refs.has(scope)) return refs.get(scope)
  let ref: ChatRef | undefined
  try {
    const [, key, profile, sid] = JSON.parse(scope)
    if (typeof key === 'string') ref = { key, profile: profile ?? undefined, sid: sid ?? undefined }
  } catch {
    /* Not a chat. */
  }
  if (refs.size >= 200) refs.clear()
  refs.set(scope, ref)
  return ref
}

const takes = new Map<string, Recovery>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

// What the encrypted store holds. Undefined until the app starts it.
let kept: Map<string, MemoTake> | undefined
let warn: (error: unknown) => void = () => {}
/** The take whose audio each chat's saved recording already has. */
const stored = new Map<string, MemoClip>()
let work = Promise.resolve()
const queue = (job: () => Promise<void>) => {
  work = work.then(job).catch((error) => warn(error))
}
/** The Bot Chat's session can change while a recording waits, so its key decides. A side chat can also be found by its session. */
function saved(scope: string) {
  const ref = refOf(scope)
  if (!ref || !kept) return
  const own = kept.get(takeSlot(ref))
  if (own || !ref.profile) return own
  return [...kept.values()].find(
    (take) =>
      take.profile === ref.profile &&
      !!take.sid &&
      (take.sid === ref.sid || keyFor(take.profile!, take.sid) === ref.key),
  )
}
function trim() {
  for (const scope of takes.keys()) {
    if (takes.size <= 4) return
    // The oldest leave memory. One that is not in the store yet stays, or it would be lost.
    const own = saved(scope)
    if (kept && !own) continue
    takes.delete(scope)
    if (own) stored.delete(takeSlot(own))
  }
}
function persist(scope: string, value: Recovery) {
  const ref = refOf(scope)
  if (!kept || !ref) return
  void value.clip.then((clip) => {
    if (!clip) return
    queue(async () => {
      // Only the newest edit is written. A discarded take never is.
      if (takes.get(scope) !== value) return
      const { key, profile } = saved(scope) ?? ref
      const slot = takeSlot({ key, profile })
      const fresh = stored.get(slot) !== clip
      await window.hq.call('memoTakes', {
        action: 'save',
        key,
        profile,
        sid: ref.sid,
        transcript: value.transcript,
        rate: value.rate,
        ...(fresh && { clip }),
      })
      stored.set(slot, clip)
      if (takes.has(scope))
        kept!.set(slot, {
          key,
          profile,
          sid: ref.sid,
          transcript: value.transcript,
          rate: value.rate,
          seconds: clip.seconds,
          time: Date.now(),
        })
      trim()
    })
  })
}
function open(scope: string, take: MemoTake): Recovery {
  const { key, profile, transcript, rate } = take
  const value: Recovery = {
    transcript,
    rate,
    clip: window.hq.call('memoTake', { key, profile }).then(
      (clip) => {
        if (clip) stored.set(takeSlot(take), clip)
        return clip ?? undefined
      },
      (error) => {
        // Locked storage is not an empty take. Leave the saved copy for the next try.
        value.locked = true
        // The store opened, but this one recording did not. It never will.
        value.damaged = errorText(error).includes('This recording could not be opened.')
        if (takes.get(scope) === value) takes.delete(scope)
        if (!value.damaged) warn(error)
        return undefined
      },
    ),
  }
  takes.set(scope, value)
  trim()
  return value
}
export const memoRecovery = {
  has: (scope: string) => takes.has(scope) || !!saved(scope),
  get(scope: string) {
    const take = takes.has(scope) ? undefined : saved(scope)
    return take ? open(scope, take) : takes.get(scope)
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  forget(scope: string, expected?: Recovery) {
    if (expected && takes.get(scope) !== expected) return
    const ref = saved(scope) ?? refOf(scope)
    const known = takes.delete(scope)
    if (kept && ref && (known || saved(scope))) {
      const { key, profile } = ref
      const slot = takeSlot(ref)
      kept.delete(slot)
      queue(async () => {
        // A new take can already be waiting to replace this one.
        await window.hq.call('memoTakes', { action: 'remove', key, profile })
        stored.delete(slot)
        kept!.delete(slot)
      })
      notify()
    } else if (known) notify()
  },
  remember(scope: string, value: Recovery) {
    takes.delete(scope)
    takes.set(scope, value)
    trim()
    notify()
    persist(scope, value)
    void value.clip.then((clip) => {
      if (!value.locked && (!clip || clip.seconds < 0.15)) memoRecovery.forget(scope, value)
    })
  },
  /** A new chat got its own key when its first message was sent. */
  move(profile: string, key: string, to: string) {
    queue(async () => {
      const from = takeSlot({ profile, key })
      const take = kept?.get(from)
      if (!take || kept!.has(takeSlot({ profile, key: to }))) return
      await window.hq.call('memoTakes', { action: 'move', profile, key, to })
      const next = { ...take, key: to }
      kept!.delete(from)
      kept!.set(takeSlot(next), next)
      const clip = stored.get(from)
      stored.delete(from)
      if (clip) stored.set(takeSlot(next), clip)
      for (const scope of [...takes.keys()]) {
        const ref = refOf(scope)
        if (ref?.profile === profile && ref.key === key) takes.delete(scope)
      }
      notify()
    })
  },
  /** Load what earlier runs kept. Call again after the gateway's account changes. */
  async start(report: (error: unknown) => void) {
    warn = report
    kept ??= new Map()
    queue(async () => {
      const rows = await window.hq.call('memoTakes', { action: 'list' })
      kept = new Map(rows.map((take) => [takeSlot(take), take]))
      stored.clear()
      notify()
    })
    await work
  },
  /** For the tests, and before the window closes. */
  settled: () => work,
}
