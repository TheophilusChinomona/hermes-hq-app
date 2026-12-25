import { CheckCheck } from 'lucide-react'
import { create } from 'zustand'
import { uiText } from './shared/localization'
import { isTaskRow } from './shared/taskChatIndex'
import { ordinaryChat } from './shared/sessionVisibility'
import { reviewStamp } from './shared/sessionReview'
import { storedId } from './shared/identity'
import type { Bot } from './shared/types'
import { sessionIndex, unreadPages } from './sessionPage'
import { collect, gatewayScope, invalidateSessionCache } from './sessionReads'
import { recentSessions, rememberRead, type SessionRow } from './sessionActions'
import { lockedSession, useSessionChanges } from './sessionChanges'
import { get, markSeen } from './store'
import type { Action } from './components/ui'

// `rows` is missing when the Bot's unread list itself could not be read.
export type MarkFailure = { profile: string; rows?: SessionRow[] }
export const useMarkAll = create<{ busy: boolean; scope?: string; failed: MarkFailure[] }>(() => ({
  busy: false,
  failed: [],
}))

const currentScope = () => gatewayScope(get().host, get().gatewayTabs?.id)

async function unreadRows(profile: string) {
  let partial = false
  const read = (scope: 'unread' | 'stored' | 'live') =>
    unreadPages(async (cursor) => {
      const page = await sessionIndex({ profile, scope, cursor }, false)
      partial ||= page.partial
      return page
    })
  const rows = [...recentSessions(profile, 'unread', ''), ...(await read('unread'))]
  // Without an unread index the chat list still carries each chat's own mark.
  if (partial)
    for (const scope of ['stored', 'live'] as const)
      rows.push(...(await read(scope)).filter((row) => row.unread))
  return rows
}

async function markBot(profile: string, scope: string, listed?: SessionRow[]): Promise<SessionRow[]> {
  const stale = () => currentScope() !== scope
  const rows = listed ?? (await unreadRows(profile))
  if (stale()) return []
  const bot = get().bots.find((item) => item.id === profile)
  const known = new Map<string, SessionRow>()
  // A server row carries the review stamp a write needs, so it replaces the local copy.
  for (const row of rows) {
    const sid = storedId(row)
    if (
      sid &&
      sid !== bot?.session &&
      ordinaryChat(row) &&
      row.title !== 'Bot Chat' &&
      row.root_title !== 'Bot Chat'
    )
      known.set(sid, row)
  }
  const failed: SessionRow[] = []
  for (const [sid, row] of known) {
    if (stale()) return []
    const threads = Object.values(get().threads).filter(
      (t) => t.profile === profile && (t.sid === sid || t.requested === sid),
    )
    // Work in progress is not finished news. Its dot is cleared here, and
    // the answer marks the chat again. Tasks owns its hidden sessions.
    if (
      isTaskRow(row) ||
      row.running ||
      lockedSession(profile, sid) ||
      threads.some((t) => t.running || t.submitting || t.prompts.length)
    )
      continue
    try {
      await window.hq.call('sessionAction', { profile, sid, action: 'read', listed: reviewStamp(row) })
      if (stale()) return []
      rememberRead(profile, sid, row, scope)
    } catch {
      failed.push(row)
    }
  }
  return failed
}

export async function markAllChats(targets: MarkFailure[]) {
  if (useMarkAll.getState().busy || !targets.length) return
  const scope = currentScope()
  const readOnly = !!get().host?.readOnly
  useMarkAll.setState({ busy: true, scope, failed: [] })
  const byProfile = new Map(targets.map((target) => [target.profile, target.rows]))
  const failed: MarkFailure[] = []
  try {
    // Clear what this device knows at once. A read-only gateway stops here.
    for (const profile of byProfile.keys()) markSeen(profile, Date.now(), true)
    if (readOnly) return
    const result = await collect(
      [...byProfile.keys()],
      (profile) => markBot(profile, scope, byProfile.get(profile)),
      undefined,
      undefined,
      { concurrency: 4 },
    )
    for (const [profile, rows] of result.results) if (rows.length) failed.push({ profile, rows })
    for (const profile of result.failures) failed.push({ profile })
  } finally {
    for (const profile of byProfile.keys()) invalidateSessionCache({ scope, profile, domain: 'sessions' })
    invalidateSessionCache({ scope, domain: 'search' })
    useSessionChanges.setState((s) => ({ version: s.version + 1 }))
    useMarkAll.setState({ busy: false, failed })
  }
}

export function markAllAction(bots: Bot[]): Action {
  return {
    label: uiText('Mark all as read'),
    icon: CheckCheck,
    divider: true,
    disabled: useMarkAll.getState().busy || !bots.length || get().status !== 'online',
    action: () => void markAllChats(bots.map((bot) => ({ profile: bot.id }))),
  }
}
