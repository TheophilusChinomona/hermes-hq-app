import { useEffect, useRef, useState, type ReactNode } from 'react'
import { EyeOff, Users, type LucideIcon } from 'lucide-react'
import { needsReauth } from '../shared/gateways'
import { isOpenClaw, isRemote } from '../shared/availability'
import { uiText } from '../shared/localization'
import { plainReason, rosterRead, slowAfter, staleNote, type RosterEmpty } from '../shared/rosterNotice'
import { loadRoster, modal, pref, set, useHQ } from '../store'
import { Spinner } from './ui'

/** Above the rows: the list is slow to load, or it could not be refreshed and what is shown is old. */
export function RosterNotice() {
  const status = useHQ((s) => s.status)
  const error = useHQ((s) => s.error)
  const host = useHQ((s) => s.host)
  const [slow, reveal] = useState(false)
  // A retry keeps the note in place, so the rows do not jump each time HQ tries again.
  const failed = useRef<string | undefined>(undefined)
  if (status === 'offline') failed.current = error ?? ''
  if (status === 'online') failed.current = undefined
  useEffect(() => {
    reveal(false)
    if (status !== 'connecting') return
    const timer = setTimeout(() => reveal(true), slowAfter)
    return () => clearTimeout(timer)
  }, [status])
  const stale = failed.current !== undefined
  if (status === 'online' || (!stale && !slow)) return null
  const reason = plainReason(failed.current)
  const reauth = isRemote(host) && needsReauth(failed.current)
  const busy = status === 'connecting' && !slow
  return (
    <div className="roster-note" role="status">
      <p>
        {slow
          ? uiText('Still loading your bots… Your gateway is taking longer than usual.')
          : staleNote(!reason, rosterRead(host?.gatewayId))}
      </p>
      {!slow && reason && <p>{uiText(reason)}</p>}
      <div className="roster-note-actions">
        <button className="secondary" disabled={busy} onClick={() => void loadRoster('retry')}>
          {busy && <Spinner size={14} />}
          {uiText('Try Again')}
        </button>
        {!slow && reauth && (
          <button className="secondary" onClick={() => set({ gatewayOpen: 'reauth' })}>
            {uiText('Sign in again')}
          </button>
        )}
      </div>
    </div>
  )
}

function Empty({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon: LucideIcon
  title: string
  text: string
  children?: ReactNode
}) {
  return (
    <div className="roster-empty" role="status">
      <Icon size={26} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  )
}

/** The Bots list with nothing in it: why, and the way out. */
export function EmptyRoster({ kind }: { kind: RosterEmpty }) {
  const host = useHQ((s) => s.host)
  const collapsed = useHQ((s) => s.prefs.collapsed)
  const canGroup = useHQ(
    (s) => s.status === 'online' && s.bots.filter((b) => !b.members && !b.hidden).length > 1,
  )
  if (kind === 'groups')
    return (
      <Empty
        icon={Users}
        title={uiText('No Group Chats')}
        text={uiText('A group chat lets 2 to 6 bots talk together.')}
      >
        {canGroup && !host?.readOnly && !isOpenClaw(host) && (
          <button className="secondary" onClick={() => modal('group')}>
            {uiText('New Group Chat')}
          </button>
        )}
      </Empty>
    )
  return (
    <Empty
      icon={EyeOff}
      title={uiText('All Bots Are Hidden')}
      text={uiText('Hidden bots keep working; they just aren’t listed.')}
    >
      <button
        className="secondary"
        onClick={() =>
          pref({
            showHiddenBots: true,
            collapsed: collapsed.filter((name) => name !== 'Hidden Bots'),
          })
        }
      >
        {uiText('Show Hidden Bots')}
      </button>
    </Empty>
  )
}
