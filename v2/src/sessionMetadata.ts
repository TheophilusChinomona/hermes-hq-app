import { readDraftTitle } from './draftTitle'
import { useSessionChanges } from './sessionChanges'
import type { Thread } from './shared/types'

// Display hints only. A destructive action always rechecks storage directly.
const presence = new Map<string, boolean>()
const titles = new Map<string, string | undefined>()
const marks = new Map<string, unknown>()
const limit = 4096
function cached<T>(entries: Map<string, T>, key: string, read: () => T) {
  if (entries.has(key)) {
    const value = entries.get(key)!
    entries.delete(key)
    entries.set(key, value)
    return value
  }
  const result = read()
  if (entries.size >= limit) {
    const oldest = entries.keys().next().value
    if (oldest !== undefined) entries.delete(oldest)
  }
  entries.set(key, result)
  return result
}

export function listDraftTitle(key: string) {
  return cached(titles, key, () => readDraftTitle(key))
}

export function draftInList(key: string, t?: Thread) {
  if (t?.draft || t?.draftTitle || t?.files.length || t?.links?.length || t?.quoted || t?.rows.some(row => row.delivery)) return true
  return cached(presence, key, () => {
    try {
      return !!JSON.parse(localStorage.getItem('hq.draft:' + key) ?? 'null') || !!listDraftTitle(key)
    } catch {
      return true
    }
  })
}

export function listMarks<T>(profile: string, read: (profile: string) => T) {
  return cached(marks, profile, () => read(profile)) as T
}

export function forgetMetadata(key?: string) {
  if (key == null) {
    presence.clear()
    titles.clear()
    marks.clear()
  } else if (key.startsWith('hq.session-index.')) {
    marks.delete(key.slice('hq.session-index.'.length))
  } else if (key.startsWith('hq.draft:')) {
    const draft = key.slice('hq.draft:'.length)
    presence.delete(draft)
    if (draft.endsWith('::title')) {
      const base = draft.slice(0, -'::title'.length)
      presence.delete(base)
      titles.delete(base)
    }
  } else return false
  return true
}

export function storageChanged(event: StorageEvent) {
  if (event.storageArea && event.storageArea !== localStorage) return
  if (forgetMetadata(event.key ?? undefined)) {
    if (event.key?.startsWith('hq.draft:') && !event.key.endsWith('::title')) {
      try {
        if (!!JSON.parse(event.oldValue ?? 'null') === !!JSON.parse(event.newValue ?? 'null')) return
      } catch { /* Recheck invalid entries in the list. */ }
    }
    // Publish a local change without forcing directory network requests.
    useSessionChanges.setState(state => ({ localRevision: (state.localRevision ?? 0) + 1 }))
  }
}

export type Mark = {
  source?: string | null
  title: string
  count: number
  time: number | null
  pinned?: boolean
  unread?: boolean
  archived?: boolean
}

// Some Hermes gateway versions only provide the default picker over RPC.
// Keep a compact index of explicit actions for those clients. No message bodies,
// credentials or attachment paths belong here. Never use this index to authorize edits.
export const cacheKey = (profile: string) => 'hq.session-index.' + profile
export function sessionMarks(profile: string): Record<string, Mark> {
  try {
    const map = JSON.parse(localStorage.getItem(cacheKey(profile)) ?? '{}')
    if (map && typeof map === 'object' && !Array.isArray(map)) return map
  } catch {
    /* Corrupt cached metadata must not block a real list refresh. */
  }
  return {}
}
export function sessionListMarks(profile: string) {
  return listMarks(profile, sessionMarks)
}
