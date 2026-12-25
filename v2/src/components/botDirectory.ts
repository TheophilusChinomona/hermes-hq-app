import { useEffect, useMemo, useReducer } from 'react'
import { sessionDirectoryRevision, sessionDirectoryScope } from '../store'
import { useSessionChanges } from '../sessionChanges'
import { storedId } from '../shared/identity'
import { carryRows } from '../shared/chatTabs'
import { snoozedUntil } from '../shared/clawSessionList'
import { sessionListMarks } from '../sessionMetadata'
import type { SessionRow } from '../sessionActions'
import { fetchSessionsPage, useGatewayScope } from './sessionDirectory'

const FRESH_MS = 15_000
const SETTLE_MS = 500
const RETRY_MS = 4_000
const MAX_RETRIES = 2

type Listed = { rows: SessionRow[]; more: boolean; cursor?: string | null }
type Read = {
  value?: Listed
  stamp?: string
  at: number
  reading?: string
  again?: boolean
  failures: number
  retry?: ReturnType<typeof setTimeout>
}
type Entry = { scope: string; stored: Read; live: Read }
const entries = new Map<string, Entry>()
const watchers = new Map<string, Set<() => void>>()
const publish = (profile: string) => watchers.get(profile)?.forEach(run => run())

function entryFor(profile: string, scope: string) {
  const held = entries.get(profile)
  if (held?.scope === scope) return held
  clearTimeout(held?.stored.retry)
  clearTimeout(held?.live.retry)
  const entry: Entry = { scope, stored: { at: 0, failures: 0 }, live: { at: 0, failures: 0 } }
  entries.set(profile, entry)
  return entry
}

// At most one request per list. A slow live list must never block saved chats,
// including when another change arrives while that live request is pending.
async function read(profile: string, gateway: string, entry: Entry, kind: 'stored' | 'live', stamp: string) {
  const list = entry[kind]
  if (list.reading !== undefined) {
    if (list.reading !== stamp) list.again = true
    return
  }
  if (list.stamp === stamp && (list.failures || Date.now() - list.at < FRESH_MS)) return
  if (list.stamp !== undefined && list.stamp !== stamp) list.failures = 0
  clearTimeout(list.retry)
  list.reading = stamp
  list.again = false
  list.stamp = stamp
  try {
    const page = await fetchSessionsPage(gateway, profile, kind, { force: !!list.value })
    if (entries.get(profile) !== entry) return
    // Snoozed OpenClaw chats wait in Sessions.
    const asleep = new Set(page.sessions.filter(row => snoozedUntil(row)).map(storedId))
    const next = { rows: page.sessions.filter(row => !snoozedUntil(row)), more: !!page.next_cursor, cursor: page.next_cursor }
    if (kind === 'stored' && list.value && next.more) {
      const marks = sessionListMarks(profile)
      const before = list.value.rows.filter(row => !marks[storedId(row)!]?.archived && !asleep.has(storedId(row)))
      next.rows = carryRows(before, next)
    }
    list.value = next
    list.at = Date.now()
    list.failures = 0
    publish(profile)
  } catch {
    // A failed read is not an empty page. Keep the last successful result.
    if (entries.get(profile) !== entry) return
    if (++list.failures <= MAX_RETRIES) {
      list.retry = setTimeout(() => {
        list.stamp = undefined
        publish(profile)
      }, RETRY_MS)
    }
  } finally {
    list.reading = undefined
    if (list.again && entries.get(profile) === entry) publish(profile)
  }
}

// The strip and children in the sidebar share one directory per Bot. A
// refresh retains the last list, but an account or handle change cannot.
export function useBotDirectory(profile: string, online: boolean, activity: number, revalidate = false): Listed | undefined {
  const [tick, wake] = useReducer((n: number) => n + 1, 0)
  const gateway = useGatewayScope()
  const version = useSessionChanges(s => s.version)
  const scope = sessionDirectoryScope(profile)
  useEffect(() => {
    const group = watchers.get(profile) ?? new Set()
    watchers.set(profile, group.add(wake))
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.hq.listen(event => {
      if (event.kind === 'usageChanged' && event.accounts && event.profile === profile) return wake()
      if (event.kind !== 'refresh' || event.rooms || event.jobs || event.tasks || event.profile !== profile) return
      timer ??= setTimeout(() => { timer = undefined; wake() }, SETTLE_MS)
    })
    return () => {
      off()
      clearTimeout(timer)
      group.delete(wake)
      if (!group.size) watchers.delete(profile)
    }
  }, [profile])
  useEffect(() => {
    const entry = entryFor(profile, scope)
    for (const list of [entry.stored, entry.live]) {
      if (!list.reading && (revalidate || list.failures || !online)) {
        list.stamp = undefined
        list.failures = 0
      }
    }
  }, [profile, scope, revalidate, online])
  useEffect(() => {
    if (!online) return
    const entry = entryFor(profile, scope)
    const stamp = JSON.stringify([version, activity, sessionDirectoryRevision(profile)])
    void read(profile, gateway, entry, 'stored', stamp)
    void read(profile, gateway, entry, 'live', stamp)
  }, [profile, gateway, scope, online, version, activity, tick])
  const entry = entries.get(profile)
  const stored = entry?.scope === scope ? entry.stored.value : undefined
  const live = entry?.scope === scope ? entry.live.value : undefined
  return useMemo(() => stored && { ...stored, rows: [...stored.rows, ...live?.rows ?? []] }, [stored, live])
}
