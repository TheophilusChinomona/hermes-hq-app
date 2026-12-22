import { uiText } from '../../shared/localization'
import { createContext, useContext, type ReactNode } from 'react'
import { get, selectBot, set, toast, useHQ } from '../../store'
import type { QuickAction } from '../../shared/quickActions'
import { Prompt } from '../Prompts'
import { useResource } from '../ui'
import { activityRows, gatewayHealth, type ActivityRead } from './activityModel'
import { safeSummary, savedSession } from './savedSession'

export const reportsActivity = (a: QuickAction) =>
  a.kind === 'gateway-status' || a.kind === 'active-runs' || a.kind === 'needs-you'

async function readActivity(profiles: string[], profile: string) {
  const status = window.hq.call('favoriteStatus', { profile }).catch(() => undefined)
  const reads: ActivityRead[] = []
  for (let i = 0; i < profiles.length; i += 3) {
    reads.push(
      ...(await Promise.all(
        profiles.slice(i, i + 3).map(async (bot) => {
          const [live, delegation] = await Promise.all([
            window.hq.call('sessions', { profile: bot, scope: 'live' }).catch(() => undefined),
            window.hq.rpc(bot, 'delegation.status', {}).catch(() => undefined),
          ])
          return {
            profile: bot,
            sessions: Array.isArray(live?.sessions) ? live.sessions : undefined,
            more: !!live?.next_cursor || (live?.sessions?.length || 0) >= 200,
            helpers: Array.isArray(delegation?.active) ? delegation.active : undefined,
          }
        }),
      )),
    )
  }
  return { reads, report: await status }
}

type Snapshot = Awaited<ReturnType<typeof readActivity>>
const Context = createContext<{ snapshot?: Snapshot; loading: boolean }>({ loading: false })

// One bounded read per refresh, shared by every expanded activity card.
export function ActivityProvider({
  profile,
  enabled,
  tick,
  children,
}: {
  profile: string
  enabled: boolean
  tick: number
  children: ReactNode
}) {
  const bots = useHQ((s) => s.bots)
  const online = useHQ((s) => s.status === 'online')
  const gateway = useHQ((s) => s.host?.gatewayId)
  const profiles = bots.filter((b) => !b.hidden && !b.members).map((b) => b.id)
  // A non-default profile query scopes /api/status to that one Bot and can
  // hide a failure on another channel. Use the account report when available.
  const selected = profiles.includes('default')
    ? 'default'
    : profiles.includes(profile)
      ? profile
      : profiles[0]
  const scope = JSON.stringify([gateway, selected, profiles])
  const { value, loading } = useResource(
    async () => {
      if (enabled && online && selected) return { scope, data: await readActivity(profiles, selected) }
    },
    [scope, enabled, online, tick],
    true,
  )
  const snapshot = value?.scope === scope && online ? value.data : undefined
  return <Context.Provider value={{ snapshot, loading }}>{children}</Context.Provider>
}

async function openOwner(profile: string, sid: string) {
  const { workspace, host, prefs } = get()
  try {
    const row = await savedSession(profile, sid)
    const current = get()
    if (
      current.workspace !== workspace ||
      current.prefs.quickPage !== prefs.quickPage ||
      current.host?.gatewayId !== host?.gatewayId
    )
      return
    if (
      row &&
      current.status === 'online' &&
      current.bots.some((b) => b.id === profile && !b.hidden && !b.members)
    )
      return await selectBot(profile, sid, false, row)
  } catch {
    /* A missing owner must never redirect to the Bot's main chat. */
  }
  toast('This conversation is unavailable. Refresh Favorites.')
}

export function Activity({ a }: { a: QuickAction }) {
  const { snapshot, loading } = useContext(Context)
  const threads = useHQ((s) => s.threads)
  const bots = useHQ((s) => s.bots).filter((b) => !b.hidden && !b.members)
  const online = useHQ((s) => s.status === 'online')
  const name = (profile: string) => bots.find((b) => b.id === profile)?.name || profile
  const requests = Object.entries(threads).filter(
    ([, t]) =>
      t.prompts.length &&
      !t.archived &&
      bots.some((b) => b.id === t.profile) &&
      (!a.bot || a.bot === t.profile),
  )
  const [key, t] = requests[0] || []
  const count = requests.reduce((n, [, th]) => n + th.prompts.length, 0)
  const { chats, helpers, partial } = activityRows(
    (snapshot?.reads ?? bots.map((b) => ({ profile: b.id }))).filter((r) => !a.bot || r.profile === a.bot),
    Object.values(threads),
  )
  const health = gatewayHealth(snapshot?.report)
  const aggregate = !a.bot ? snapshot?.report?.active : undefined
  const total = Math.max(chats.length, aggregate || 0)
  const warning = !online
    ? 'Offline · Activity may be stale.'
    : !snapshot && loading
      ? 'Checking activity…'
      : [
          health.stale && 'Stale gateway report',
          (partial || health.partial || total > chats.length) && 'Partial report',
        ]
          .filter(Boolean)
          .join(' · ')
  const totals =
    total +
    (total === 1 ? ' active chat' : ' active chats') +
    ' · ' +
    helpers.length +
    (helpers.length === 1 ? ' helper' : ' helpers')
  if (a.kind === 'gateway-status')
    return (
      <>
        <strong>
          {!online ? uiText("Offline") : !snapshot && loading ? 'Checking gateway…' : health.label}
          {!!health.outages.length && ' · ' + health.outages.length + ' down'}
        </strong>
        {warning && <small role="status">{warning}</small>}
        {online && snapshot && <small>{totals}</small>}
        {health.outages.slice(0, 4).map((p) => (
          <small className="qa-late" key={p.label}>
            {p.label} · {p.state}
          </small>
        ))}
        <button className="link" onClick={() => set({ gatewayOpen: true })}>
          {uiText("Gateways")}
        </button>
      </>
    )
  return (
    <>
      {a.kind !== 'active-runs' && (
        <>
          <small>{count ? count + ' waiting' : 'No pending requests in open chats.'}</small>
          {t && (
            <>
              <button className="link" onClick={() => void selectBot(t.profile, t.sid)}>
                {uiText("Open")} {name(t.profile)}
              </button>
              {t.prompts[0].type === 'approval' ? (
                <Prompt key={key + t.prompts[0].id} q={t.prompts[0]} t={t} chatKey={key} />
              ) : (
                <small>{uiText("A reply is needed.")}</small>
              )}
            </>
          )}
        </>
      )}
      {a.kind !== 'approvals' && (
        <>
          {warning && <small role="status">{warning}</small>}
          {online && (snapshot || chats.length + helpers.length > 0) && (
            <>
              <small>
                {total} running · {helpers.length} {helpers.length === 1 ? 'helper' : 'helpers'}
              </small>
              {chats.map((c) => (
                <button
                  className="link"
                  key={c.profile + '|' + c.sid}
                  onClick={() => void openOwner(c.profile, c.sid)}
                >
                  {name(c.profile)} · {safeSummary(c.title)}
                </button>
              ))}
              {helpers.map((h) => (
                <button
                  className="link"
                  key={'helper|' + h.profile + '|' + h.id}
                  disabled={!h.owner}
                  onClick={() => void openOwner(h.profile, h.owner)}
                >
                  Helper · {name(h.profile)} · {safeSummary(h.goal)}
                  {!h.owner && ' · Owner unavailable'}
                </button>
              ))}
            </>
          )}
        </>
      )}
    </>
  )
}
