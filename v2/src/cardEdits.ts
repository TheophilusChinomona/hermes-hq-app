import { useSyncExternalStore } from 'react'

// Words typed into a card but not sent yet, by chat, card and action. They stay on this computer until the answer is
// in the chat or the words are cleared, so a quit or a scrolled-away card never loses them. Same shape as on iPhone.
const store = 'hq.draftEdits.v1'
const maxEdits = 100

// Used only for words that storage refused, so typing never stops working.
const unsaved = new Map<string, string>()
const watchers = new Set<() => void>()

function all(): [string, string][] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(store) || '[]')
    return Array.isArray(rows)
      ? rows.filter(
          (row): row is [string, string] =>
            Array.isArray(row) && row.length === 2 && row.every((part) => typeof part === 'string'),
        )
      : []
  } catch {
    return []
  }
}
function write(rows: [string, string][]) {
  if (rows.length) localStorage.setItem(store, JSON.stringify(rows.slice(-maxEdits)))
  else localStorage.removeItem(store)
}
/** `card` is the card's own ID, which is the same after a restart. */
export const cardEditKey = (chat: { profile: string; sid?: string }, card: string, action: string) =>
  chat.sid && card ? JSON.stringify([chat.profile, chat.sid, card, action]) : ''

export function readCardEdit(key: string): string | undefined {
  return key ? (unsaved.get(key) ?? all().find(([saved]) => saved === key)?.[1]) : undefined
}
/** Blank words forget the edit. */
export function saveCardEdit(key: string, words?: string) {
  if (!key) return
  const old = all()
  const rows = old.filter(([saved]) => saved !== key)
  const held = unsaved.delete(key)
  const text = words?.trim() ? words : undefined
  if (!text && !held && rows.length === old.length) return
  try {
    write(text ? [...rows, [key, text]] : rows)
  } catch {
    if (text) unsaved.set(key, text)
  }
  for (const watch of watchers) watch()
}
function rewrite(change: (key: string) => string | undefined) {
  for (const [key, text] of [...unsaved]) {
    const next = change(key)
    if (next === key) continue
    unsaved.delete(key)
    if (next) unsaved.set(next, text)
  }
  const rows = all()
  const next = rows.flatMap(([key, text]): [string, string][] => {
    const moved = change(key)
    return moved ? [[moved, text]] : []
  })
  if (JSON.stringify(next) !== JSON.stringify(rows)) write(next)
  for (const watch of watchers) watch()
}
const parts = (key: string): unknown[] => {
  try {
    const value: unknown = JSON.parse(key)
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}
export const forgetCardEdits = (profile: string) =>
  rewrite((key) => (parts(key)[0] === profile ? undefined : key))
export const moveCardEdits = (profile: string, next: string) =>
  rewrite((key) => {
    const [owner, ...rest] = parts(key)
    return owner === profile ? JSON.stringify([next, ...rest]) : key
  })

function watch(changed: () => void) {
  watchers.add(changed)
  window.addEventListener('storage', changed)
  return () => {
    watchers.delete(changed)
    window.removeEventListener('storage', changed)
  }
}
export const useCardEdit = (key: string) => useSyncExternalStore(watch, () => readCardEdit(key))

// A question card can list only the parts still open, so its answers are kept by question, not by position.
const flat = (question: string) =>
  question
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ')
export function readAnswers(key: string, questions: string[]): string[] {
  let saved: unknown
  try {
    saved = JSON.parse(readCardEdit(key) ?? 'null')
  } catch {
    saved = undefined
  }
  const answers =
    saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {}
  return questions.map((question) => {
    const answer = Object.hasOwn(answers, flat(question)) ? answers[flat(question)] : undefined
    return typeof answer === 'string' ? answer : ''
  })
}
export function saveAnswers(key: string, questions: string[], answers: string[]) {
  const filled = questions.flatMap((question, i) =>
    answers[i]?.trim() ? [[flat(question), answers[i]]] : [],
  )
  saveCardEdit(key, filled.length ? JSON.stringify(Object.fromEntries(filled)) : undefined)
}
