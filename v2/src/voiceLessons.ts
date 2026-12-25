import { useSyncExternalStore } from 'react'

// What this Mac's person has already been shown about voice. Each device teaches for itself, as on iPhone.
export type Lesson = 'intro' | 'talk' | 'nowHold' | 'holdToRecord'
const key = 'hq.voiceLessons'
const listeners = new Set<() => void>()
function read(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}
let known: ReadonlySet<string> | undefined
/** A memo tip earned in the recorder, shown when its chat is back in front. */
let earned: { tip: Lesson; key: string } | undefined
const tell = () => listeners.forEach((listener) => listener())
// Learned in another window of this app.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key !== key) return
    known = undefined
    tell()
  })
const lessons = () => (known ??= typeof localStorage === 'undefined' ? new Set() : read())

export const learned = (lesson: Lesson) => lessons().has(lesson)
export function learn(...done: Lesson[]) {
  if (done.every(learned)) return
  // Another window may have taught something since.
  known = new Set([...read(), ...lessons(), ...done])
  if (earned && done.includes(earned.tip)) earned = undefined
  try {
    localStorage.setItem(key, JSON.stringify([...known]))
  } catch {
    /* It is shown again next time. */
  }
  tell()
}
export function earnTip(tip: 'nowHold' | 'holdToRecord', chat: string) {
  if (learned(tip)) return
  earned = { tip, key: chat }
  tell()
}
/** The tip this chat has room for. A memo tip earned its moment over the Talk tip. */
export function useLesson(chat: string, talk: boolean, microphone: boolean): Lesson | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () =>
      earned?.key === chat && !learned(earned.tip)
        ? microphone
          ? earned.tip
          : undefined
        : talk && !learned('talk')
          ? 'talk'
          : undefined,
  )
}
