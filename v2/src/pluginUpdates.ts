import { useEffect, useSyncExternalStore } from 'react'
import { get, useHQ, type State } from './store'
import { isOpenClaw } from './shared/availability'
import { countsForPluginBadge, type PluginManagement, type PluginReport } from './shared/plugins'

// Each gateway has an Electron storage partition. Never carry the installed
// list, a timestamp or a review token to another account or through sync.
const key = 'hq.pluginUpdateNotices.v2.'
const badgeKey = 'hq.pluginUpdateBadgeDismissed.v2.'
function scope({ host }: State) {
  return host?.pluginAccountScope ?? JSON.stringify([host?.gatewayId, host?.favoriteAccountDigest])
}
const interval = 6 * 60 * 60 * 1000
type RecordForBot = { at: number; names: string[] }
const observed = new Map<string, number>()
const listeners = new Set<() => void>()
function load(account: string) {
  const cache = new Map<string, RecordForBot>()
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key + account) || '[]')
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
const snapshots = new Map<string, Map<string, RecordForBot>>()
const dismissed = new Map<string, boolean>()
function snapshotFor(account: string) {
  if (!snapshots.has(account)) snapshots.set(account, load(account))
  return snapshots.get(account)!
}
function save(account: string, next: Map<string, RecordForBot>) {
  try { localStorage.setItem(key + account, JSON.stringify([...next])) } catch { /* session only */ }
  snapshots.set(account, next)
  for (const listener of listeners) listener()
}
function hiddenFor(account: string) {
  if (!dismissed.has(account)) {
    try { dismissed.set(account, localStorage.getItem(badgeKey + account) === '1') } catch { return false }
  }
  return dismissed.get(account)!
}
function setDismissed(account: string, value: boolean) {
  try {
    if (value) localStorage.setItem(badgeKey + account, '1')
    else localStorage.removeItem(badgeKey + account)
  } catch { /* session only */ }
  dismissed.set(account, value)
  for (const listener of listeners) listener()
}
function onStorage(event: StorageEvent) {
  if (event.key === null || event.key.startsWith(badgeKey) || event.key.startsWith(key)) {
    snapshots.clear()
    dismissed.clear()
    for (const listener of listeners) listener()
  }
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
  const account = scope(get())
  if (q.action === 'check') setDismissed(account, false)
  const reads = q.action === 'updates' || q.action === 'summary' || q.action === 'check'
  const id = q.profile
  const observation = JSON.stringify([account, id])
  const turn = (observed.get(observation) || 0) + 1
  if (reads) observed.set(observation, turn)
  const response = await window.hq.call('managePlugin', q)
  if (account !== scope(get())) throw Error('The account changed. Reopen plugin updates.')
  if (reads && response.plugins && observed.get(observation) === turn) {
    const names = response.plugins.filter((p) => p.updatable || p.requiredVersion).map((p) => p.name)
    const next = load(account)
    next.set(id, { at: Date.now(), names: [...new Set(names)].sort() })
    save(account, next)
  } else if ((response.outcome === 'done' || response.computer?.length) && q.action === 'confirm') {
    // A partial update may still need review. Read the gateway's actual state.
    void managePlugin({ action: 'summary', profile: id }).catch(() => {})
  }
  return response
}
export function usePluginNotices() {
  const account = useHQ(scope)
  const hidden = useSyncExternalStore(subscribe, () => hiddenFor(account))
  const cache = useSyncExternalStore(subscribe, () => snapshotFor(account))
  const bots = useHQ((s) => s.bots)
  const hermes = useHQ((s) => !!s.host && !isOpenClaw(s.host))
  const addOns = hermes ? bots.filter(b => !b.hidden && !b.members && b.id !== 'all' && cache.get(b.id)?.names.some(n => !countsForPluginBadge(n))) : []
  const groups = hermes
    ? bots.flatMap((bot) => {
        const names = cache.get(bot.id)?.names.filter(countsForPluginBadge)
        return !bot.hidden && !bot.members && bot.id !== 'all' && names?.length ? [{ bot, names }] : []
      })
    : []
  const count = new Set(groups.flatMap((group) => group.names)).size
  return { count, groups, addOns, badgeCount: hidden ? 0 : count, dismiss: () => setDismissed(account, true) }
}
export function usePluginUpdateChecks() {
  const account = useHQ(scope)
  const available = useHQ((s) => !!s.host && !isOpenClaw(s.host) && s.status === 'online')
  const enabled = useHQ((s) => s.prefs.checkPlugins !== false)
  const roster = useHQ((s) =>
    JSON.stringify(s.bots.filter((b) => !b.members && b.id !== 'all').map((b) => [b.id, !b.hidden])),
  )
  useEffect(() => {
    if (!available || window.hq.utility) return
    const profiles = new Map<string, boolean>(JSON.parse(roster))
    const snapshot = snapshotFor(account)
    const next = new Map([...snapshot].filter(([profile]) => profiles.has(profile)))
    if (next.size !== snapshot.size) save(account, next)
    if (!enabled) return
    let current = true
    // Read only the cached update flags in plugins.manage list. The network
    // check, the gateway's auto-apply policy and installation are separate.
    const run = async () => {
      for (const [profile, visible] of profiles) {
        if (!current || scope(get()) !== account || get().status !== 'online' || get().prefs.checkPlugins === false) return
        if (!visible || Date.now() - (snapshotFor(account).get(profile)?.at || 0) < interval) continue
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
  }, [account, available, enabled, roster])
}
