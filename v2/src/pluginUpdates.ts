import { useEffect, useSyncExternalStore } from 'react'
import { get, useHQ } from './store'
import { isOpenClaw } from './shared/availability'
import type { PluginManagement, PluginReport } from './shared/plugins'

// Each gateway has an Electron storage partition. Never carry the installed
// list, a timestamp or a review token to another account or through sync.
const key = 'hq.pluginUpdateNotices.v1'
const badgeKey = 'hq.pluginUpdateBadgeDismissed.v1'
const interval = 6 * 60 * 60 * 1000
type RecordForBot = { at: number; names: string[] }
const observed = new Map<string, number>()
const listeners = new Set<() => void>()
function load() {
  const cache = new Map<string, RecordForBot>()
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    if (Array.isArray(rows))
      for (const [id, row] of rows) {
        if (
          typeof id === 'string' &&
          Number.isSafeInteger(row.at) &&
          row.at > 0 &&
          row.at <= Date.now() &&
          Array.isArray(row.names) &&
          row.names.every((name: unknown) => typeof name === 'string')
        )
          cache.set(id, row)
      }
  } catch {
    /* A missing cache simply makes the next check due. */
  }
  return cache
}
let snapshot = load()
function publish(next: Map<string, RecordForBot>) {
  snapshot = next
  for (const listener of listeners) listener()
}
function save(next: Map<string, RecordForBot>) {
  try {
    localStorage.setItem(key, JSON.stringify([...next]))
  } catch {
    /* The session still has the latest snapshot. */
  }
  publish(next)
}
function readDismissal() {
  try {
    return localStorage.getItem(badgeKey) === '1'
  } catch {
    return false
  }
}
let dismissed = readDismissal()
function setDismissed(value: boolean) {
  try {
    if (value) localStorage.setItem(badgeKey, '1')
    else localStorage.removeItem(badgeKey)
  } catch {
    /* Keep the choice for this session. */
  }
  dismissed = value
  for (const listener of listeners) listener()
}
function onStorage(event: StorageEvent) {
  if (event.key === badgeKey || event.key === null) {
    dismissed = readDismissal()
    for (const listener of listeners) listener()
  }
  if (event.key === key || event.key === null) publish(load())
}
function subscribe(callback: () => void) {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}

export async function managePlugin(q: PluginManagement): Promise<PluginReport> {
  // Only an explicit check ends dismissal. List reads also run in the background.
  if (q.action === 'check') setDismissed(false)
  const reads = q.action === 'updates' || q.action === 'summary' || q.action === 'check'
  const id = q.profile
  const turn = (observed.get(id) || 0) + 1
  if (reads) observed.set(id, turn)
  const response = await window.hq.call('managePlugin', q)
  if (reads && response.plugins && observed.get(id) === turn) {
    const names = response.plugins.filter((p) => p.updatable).map((p) => p.name)
    const next = load()
    next.set(id, { at: Date.now(), names: [...new Set(names)].sort() })
    save(next)
  } else if (response.outcome === 'done' && q.action === 'confirm') {
    // A partial update may still need review. Read the gateway's actual state.
    void managePlugin({ action: 'summary', profile: id }).catch(() => {})
  }
  return response
}
export function usePluginNotices() {
  const hidden = useSyncExternalStore(subscribe, () => dismissed)
  const cache = useSyncExternalStore(subscribe, () => snapshot)
  const bots = useHQ((s) => s.bots)
  const hermes = useHQ((s) => !!s.host && !isOpenClaw(s.host))
  const groups = hermes
    ? bots.flatMap((bot) => {
        const names = cache.get(bot.id)?.names
        return !bot.hidden && !bot.members && bot.id !== 'all' && names?.length ? [{ bot, names }] : []
      })
    : []
  const count = new Set(groups.flatMap((group) => group.names)).size
  return { count, groups, badgeCount: hidden ? 0 : count, dismiss: () => setDismissed(true) }
}
export function usePluginUpdateChecks() {
  const available = useHQ((s) => !!s.host && !isOpenClaw(s.host) && s.status === 'online')
  const enabled = useHQ((s) => s.prefs.checkPlugins !== false)
  const roster = useHQ((s) =>
    JSON.stringify(s.bots.filter((b) => !b.members && b.id !== 'all').map((b) => [b.id, !b.hidden])),
  )
  useEffect(() => {
    if (!available || window.hq.utility) return
    const profiles = new Map<string, boolean>(JSON.parse(roster))
    const next = new Map([...snapshot].filter(([profile]) => profiles.has(profile)))
    if (next.size !== snapshot.size) save(next)
    if (!enabled) return
    let current = true
    // Read only the cached update flags in plugins.manage list. The network
    // check, the gateway's auto-apply policy and installation are separate.
    const run = async () => {
      for (const [profile, visible] of profiles) {
        if (!current || get().status !== 'online' || get().prefs.checkPlugins === false) return
        if (!visible || Date.now() - (snapshot.get(profile)?.at || 0) < interval) continue
        try {
          await managePlugin({ profile, action: 'summary' })
        } catch {
          /* Older gateways may not offer plugin management. */
        }
      }
    }
    const timer = setTimeout(() => void run(), 1500)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [available, enabled, roster])
}
