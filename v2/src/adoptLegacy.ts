import type { Preferences } from './store'
import type { LegacyState } from './shared/legacy'
import { mergeDocument, sameValue, syncNames, type SyncData, type SyncName } from './shared/sync'
import { adopt, outgoing } from './sync'

// Only migrate a document the user chose. Use the same decoding and
// account-key mapping as Sync, without turning on synchronization.
export function legacyPreferences(p: Preferences, state: LegacyState, selected: SyncName[], read: boolean) {
  const synced = syncNames.filter((k) => selected.includes(k) && state.docs[k] !== undefined)
  const local = { ...p, synced }
  const sent = outgoing(local),
    next: SyncData = {}
  for (const k of synced) {
    const restored = state.docs[k]!,
      desktop = sent[k]!
    // Keep device-only edits and add items missing on this Mac. The ordering
    // of the native list wins only when explicitly restoring layout.
    next[k] =
      k === 'settings' || k === 'providers' || k === 'sessions'
        ? mergeDocument(k, undefined, restored, desktop)
        : mergeDocument(k, undefined, desktop, restored)
  }
  const changes = adopt(local, next, sent)
  if (read) {
    const seen = { ...state.seen, ...p.seen }
    const unread = [
      ...new Set([
        ...p.unread,
        ...state.unread.filter((k) => !Object.hasOwn(p.seen, k) && !Object.hasOwn(p.readMarks, k)),
      ]),
    ]
    if (!sameValue(p.unread, unread)) changes.unread = unread
    if (!sameValue(p.seen, seen)) changes.seen = seen
  }
  return changes
}
export function restorePrevious(p: Preferences, prior: Partial<Preferences>, applied: Partial<Preferences>) {
  const keys = Object.keys(applied) as (keyof Preferences)[]
  return Object.fromEntries(
    keys.filter((k) => Object.hasOwn(prior, k) && sameValue(p[k], applied[k])).map((k) => [k, prior[k]]),
  ) as Partial<Preferences>
}
const restorable = new Set([
  'pinned',
  'rowOrder',
  'seen',
  'unread',
  'providerPrefs',
  'hiddenArtifacts',
  'quickBoard',
  'snippets',
  'wordFixes',
  'sessionPrefs',
  'appearance',
  'theme',
  'toolLayout',
  'keepSteps',
  'fileChanges',
])
const receiptKey = (id: string) => 'hq.import-undo.' + id
export function saveImportReceipt(id: string, previous: Preferences, applied: Partial<Preferences>) {
  const keys = (Object.keys(applied) as (keyof Preferences)[]).filter((k) => restorable.has(k))
  if (!keys.length) return
  const before = Object.fromEntries(keys.map((k) => [k, previous[k]]))
  localStorage.setItem(receiptKey(id), JSON.stringify({ before, applied }))
}
export function undoImportReceipt(id: string, prefs: Preferences) {
  const key = receiptKey(id)
  const text = localStorage.getItem(key)
  if (!text) return {}
  const raw = JSON.parse(text)
  const changes = restorePrevious(prefs, raw.before, raw.applied)
  localStorage.removeItem(key)
  return Object.fromEntries(
    Object.entries(changes).filter(([k]) => restorable.has(k)),
  ) as Partial<Preferences>
}
