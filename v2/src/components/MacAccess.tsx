import { uiText } from '../shared/localization'
import { useEffect, useRef, useState } from 'react'
import {
  AlarmClock,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  Contact,
  Images,
  ListChecks,
  Mail,
  MapPin,
  Music,
  RefreshCw,
} from 'lucide-react'
import { errorText } from '../shared/identity'
import {
  accessKinds,
  isAccessKind,
  macRequests,
  macSharing,
  toggleGrant,
  type AccessGrant,
  type AccessKind,
  type AccessView,
  type MacAccessInput,
} from '../shared/macAccess'
import { useHQ } from '../store'
import type { FeatureProps } from './agent/AgentHub'
import { PushAddOn } from './AddOnSheet'
import { Button, Row, Section, Spinner, Toggle } from './ui'
import './MacAccess.css'

const icons = {
  contacts: Contact,
  calendar: CalendarDays,
  reminders: ListChecks,
  location: MapPin,
  photos: Images,
  drafts: Mail,
  alarms: AlarmClock,
  music: Music,
}
const outcome = {
  answered: 'Answered',
  unavailable: 'Unavailable',
  failed: 'Failed',
  undelivered: 'Delivery unconfirmed',
}
const permission = {
  allowed: 'Allowed',
  limited: 'Selected items',
  denied: 'Blocked',
  unknown: 'Not requested',
  unavailable: 'Unavailable',
}
const date = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
// 2024-01-01 was a Monday.
const weekday = (day: string) =>
  new Date(2024, 0, 1 + ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(day)).toLocaleDateString(undefined, { weekday: 'short' })
function focusKind(label?: string) {
  return accessKinds.find((kind) => macSharing[kind].title === label)
}
function choices(kind: AccessKind) {
  return Object.entries(macSharing[kind].choices).map(([id, label]) => ({
    id: (kind + '.' + id) as AccessGrant,
    label: uiText(label),
  }))
}
function summary(kind: AccessKind, grants: AccessGrant[]) {
  const enabled = choices(kind).filter(({ id }) => grants.includes(id))
  if (!enabled.length) return uiText('Off')
  if (kind === 'location') return enabled.filter(({ id }) => id !== 'location.locked').at(-1)?.label
  if (enabled.length === choices(kind).length) return uiText('On')
  return enabled.map((item) => item.label).join(', ')
}

export function MacAccessSettings({ protect, focus }: Pick<FeatureProps, 'protect'> & { focus?: string }) {
  const host = useHQ((s) => s.host)
  const [page, go] = useState<AccessKind | 'recent' | 'mail' | undefined>(focus === 'mail' || focus === 'alarms' ? focus : focusKind(focus))
  const [view, show] = useState<AccessView>()
  const [draft, edit] = useState<Pick<AccessView, 'grants' | 'revision'>>()
  const [confirm, ask] = useState('')
  const [operation, wait] = useState<MacAccessInput['action']>()
  const busy = operation !== undefined
  const [error, fail] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const serial = useRef(0)
  const dirty = !!draft
  const pending = useRef(false)
  const account = host?.gatewayName || 'Local Hermes'
  // A permission lookup can finish after leaving. It has no edits to discard.
  const protectEdit = dirty || (busy && operation !== 'status')
  useEffect(() => {
    protect(protectEdit ? 'setting edit' : undefined)
    return () => protect()
  }, [protectEdit, protect])
  useEffect(() => {
    const button = ref.current?.querySelector<HTMLButtonElement>('button[data-access-back]')
    if (button) {
      button.focus({ preventScroll: true })
      button.scrollIntoView({ block: 'nearest' })
    }
  }, [page, !!view])
  const invoke = async (input: MacAccessInput, move = false) => {
    if (pending.current) return
    pending.current = true
    const id = ++serial.current
    wait(input.action)
    fail('')
    try {
      const result = await window.hq.call('macAccess', input)
      if (serial.current !== id) return
      show(result)
      if (move) {
        edit(undefined)
        go(undefined)
      }
      ask('')
    } catch (e) {
      if (serial.current === id) fail(errorText(e))
    } finally {
      if (serial.current === id) {
        pending.current = false
        wait(undefined)
      }
    }
  }
  useEffect(() => {
    void invoke({ action: 'status' })
    const stop = window.hq.listen((event) => {
      if (event.kind === 'macAccessChanged' && !pending.current) void invoke({ action: 'status' })
    })
    return () => {
      ++serial.current
      pending.current = false
      stop()
    }
  }, [])
  const back = () => {
    if (busy) return
    edit(undefined)
    go(undefined)
    ask('')
    fail('')
  }
  const header = page && (
    <button className="secondary mac-back" data-access-back disabled={busy} onClick={back}>
      <ChevronLeft size={15} />
      {dirty ? uiText("Cancel") : uiText("Device Access")}
    </button>
  )
  const warning = error ? (
    <p role="alert" className="danger">
      {uiText(error)}
    </p>
  ) : view?.notice ? (
    <p className="settings-note" role="status">
      {view.notice}
    </p>
  ) : null
  if (!view)
    return (
      <>
        {warning}
        {busy ? (
          <Spinner />
        ) : (
          <button className="secondary" onClick={() => void invoke({ action: 'status' })}>
            {uiText("Try again")}
          </button>
        )}
      </>
    )
  const readOnly = !!host?.readOnly
  const grants = draft?.grants || view.grants
  const changed = dirty && draft.revision !== view.revision
  const reload = (
    <Button
      icon={RefreshCw}
      label={uiText("Refresh permissions")}
      plain
      disabled={busy}
      onClick={() => void invoke({ action: 'status' })}
    />
  )
  return (
    <div ref={ref} className="mac-access">
      {page && (
        <div className="mac-permission-actions">
          {header}
          {dirty && (
            <button
              className="primary"
              disabled={readOnly || busy || changed || !view.available}
              onClick={() => void invoke({ action: 'save', ...draft }, true)}
            >
              {busy ? uiText("Saving…") : 'Save access'}
            </button>
          )}
        </div>
      )}
      {warning}
      {page === 'mail' ? (
        <Section title={uiText('Email & text drafts')}>
          {view.drafts.length === 0 && <Row>{uiText("No pending drafts")}</Row>}
          {view.drafts.map((d) => (
            <div className="mac-mail" key={d.id}>
              <Row detail={d.profile + ' · ' + date(d.at)}>{d.kind === 'text' ? uiText('Text message') : d.subject || 'No subject'}</Row>
              <Row detail={d.to.join(', ')}>To</Row>
              {d.cc.length > 0 && <Row detail={d.cc.join(', ')}>Cc</Row>}
              {d.attachments?.map(file => (
                <Row key={file.name} detail={file.bytes.toLocaleString() + ' bytes'}>{file.name}</Row>
              ))}
              <div className="mac-letter" tabIndex={0}>
                {d.body}
              </div>
              <div className="mac-access-actions">
                {confirm === d.id ? (
                  <>
                    <button className="secondary" disabled={busy} onClick={() => ask('')}>
                      {uiText("Cancel")}
                    </button>
                    <button
                      className="secondary danger"
                      disabled={busy}
                      onClick={() => void invoke({ action: 'discard', id: d.id })}
                    >
                      Delete draft
                    </button>
                  </>
                ) : (
                  <>
                    <button className="secondary" disabled={busy} onClick={() => ask(d.id)}>
                      {uiText("Discard")}
                    </button>
                    <button
                      className="primary"
                      disabled={busy || readOnly}
                      onClick={() => void invoke({ action: 'compose', id: d.id })}
                    >
                      {uiText(d.kind === 'text' ? 'Review in Messages' : 'Review in Mail')}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </Section>
      ) : page === 'recent' ? (
        <>
          <p className="settings-note">
            This Mac keeps the last 40 outcomes for {account}. The log leaves out request details and results.
          </p>
          <Section title={uiText("Recent requests")} action={reload}>
            {!view.recent.length && <Row>{uiText("No recent requests")}</Row>}
            {view.recent.map((r, i) => (
              <Row
                key={i}
                detail={[
                  r.profile,
                  date(r.at),
                  outcome[r.outcome],
                  r.count === undefined ? '' : r.count + ' found',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                {uiText(macRequests[r.op])}
              </Row>
            ))}
          </Section>
          {view.recent.length > 0 && (
            <div className="mac-access-actions">
              {confirm === 'clear' && (
                <button className="secondary" disabled={busy} onClick={() => ask('')}>
                  {uiText("Cancel")}
                </button>
              )}
              <button
                className="secondary"
                disabled={busy}
                onClick={() => (confirm === 'clear' ? void invoke({ action: 'clear' }) : ask('clear'))}
              >
                {confirm === 'clear' ? 'Clear recent requests' : uiText("Clear history")}
              </button>
            </div>
          )}
        </>
      ) : isAccessKind(page) ? (
        <>
          <p className="settings-note">{uiText(macSharing[page].note)}</p>
          <Section title={uiText(macSharing[page].title) + ' · ' + account} action={reload}>
            {choices(page).map(({ id, label }) => (
              <Row
                key={id}
                right={
                  <Toggle
                    label={label}
                    on={grants.includes(id)}
                    disabled={
                      readOnly ||
                      busy ||
                      changed ||
                      !view.available ||
                      (id === 'location.locked' && !grants.includes('location.city'))
                    }
                    change={(on) => {
                      const next = toggleGrant(grants, id, on)
                      edit(
                        next.join() === view.grants.join()
                          ? undefined
                          : { grants: next, revision: view.revision },
                      )
                    }}
                  />
                }
              >
                {label}
              </Row>
            ))}
            {page !== 'drafts' && page !== 'alarms' && (
              <Row
                icon={ArrowUpRight}
                detail={permission[view.permissions[page] ?? 'unavailable']}
                action={() => void invoke({ action: 'privacy', kind: page })}
              >
                System Settings
              </Row>
            )}
          </Section>
          {page === 'alarms' && view.alarms.length > 0 && (
            <Section title={uiText('Set by Bots')}>
              {view.alarms.map((alarm) => (
                <Row key={alarm.id}
                  detail={[alarm.profile, alarm.ringing ? uiText('Ringing now') : date(alarm.at),
                    alarm.repeat.length === 7 ? uiText('Every day') : alarm.repeat.map((day) => weekday(day)).join(', ')].filter(Boolean).join(' · ')}
                  right={
                    <button className={alarm.ringing ? 'primary' : 'secondary'} disabled={busy}
                      onClick={() => void invoke({ action: alarm.ringing ? 'alarmStop' : 'alarmCancel', id: alarm.id })}>
                      {uiText(alarm.ringing ? 'Stop' : 'Cancel')}
                    </button>
                  }>
                  {[alarm.time, alarm.label || uiText(alarm.kind === 'timer' ? 'Timer' : 'Alarm')].filter(Boolean).join(' · ')}
                </Row>
              ))}
            </Section>
          )}
          <p className="settings-note">
            Applies to all Bots on {account}. New access requires approval on this Mac.
          </p>
          {changed && (
            <p role="alert" className="danger">
              These permissions changed in another window. Cancel and review the latest choices.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="settings-note">
            Choose what Bots on {account} can request while HQ is running. Each gateway has its own
            permissions on this Mac.
          </p>
          {!view.available ? (
            <p className="settings-note">
              To share data, use the installed Mac app with Hermes HQ Push on the gateway.
            </p>
          ) : readOnly ? (
            <p className="settings-note">{uiText("Read-only mode pauses access. You can still turn sharing off.")}</p>
          ) : null}
          {view.drafts.length > 0 && (
            <Section>
              <Row icon={Mail} detail={view.drafts.length + ' waiting for review'} action={() => go('mail')}>
                {uiText('Review drafts')}
              </Row>
            </Section>
          )}
          <Section title={uiText("Shared on this Mac")} action={busy ? <Spinner /> : reload}>
            {accessKinds.map((kind) => (
              <Row
                key={kind}
                label={uiText(macSharing[kind].title)}
                icon={icons[kind]}
                action={() => {
                  go(kind)
                  ask('')
                }}
                detail={summary(kind, view.grants)}
              >
                {uiText(macSharing[kind].title)}
              </Row>
            ))}
          </Section>
          <PushAddOn />
          <Section title={uiText("Activity")}>
            <Row
              action={() => go('recent')}
              detail={view.recent.length ? date(view.recent[0].at) : 'No requests yet'}
            >
              {uiText("Recent requests")}
            </Row>
            {!readOnly && (view.grants.length > 0 || view.notice) && (
              <Row action={() => void invoke({ action: 'sync' })}>{uiText("Check for requests")}</Row>
            )}
            {view.grants.length > 0 && (
              <Row className="danger" action={() => void invoke({ action: 'stop' }, true)}>
                {uiText("Stop sharing")}
              </Row>
            )}
          </Section>
        </>
      )}
    </div>
  )
}
