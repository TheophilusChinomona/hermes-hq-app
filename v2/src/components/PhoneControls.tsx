import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { Phone, PhoneOff } from 'lucide-react'
import { errorText } from '../shared/identity'
import {
  activeCall,
  phoneLabels,
  type PhoneCall,
  type PhoneInput,
  type PhoneScope,
  type PhoneReview,
  type PhoneResponse,
} from '../shared/phone'
import { useHQ } from '../store'
import { Row, Section, Spinner } from './ui'
import './phone.css'

export { openPhone, returnToCall } from '../store'
export const refreshPhone = () => window.dispatchEvent(new Event('hq-phone-change'))
export function usePhone() {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const held = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function run(q: PhoneInput) {
    if (held.current) return
    held.current = true
    wait(true)
    fail('')
    notify('')
    try {
      const response = await window.hq.call('phone', q)
      if (!mounted.current && response.review) {
        cancelReview(q.profile, response.review.token)
        return
      }
      notify(response.notice || '')
      return response
    } catch (error) {
      fail(errorText(error))
    } finally {
      held.current = false
      wait(false)
      if (
        [
          'apply',
          'connect',
          'replace',
          'disconnect',
          'dial',
          'intervene',
          'hangup',
          'acknowledge',
          'reported',
          'forget',
          'remove',
          'sharing',
        ].includes(q.action)
      )
        refreshPhone()
    }
  }
  return { busy, error, notice, fail, run }
}
function cancelReview(profile: string, token: string) {
  void window.hq.call('phone', { profile, action: 'cancel', token }).catch(() => {})
}
export function PhoneFeedback({
  error,
  busy,
  notice,
}: Pick<ReturnType<typeof usePhone>, 'error' | 'busy' | 'notice'>) {
  return error ? (
    <p className="danger phone-feedback" role="alert">
      {errorWords(error)}
    </p>
  ) : busy ? (
    <Spinner />
  ) : notice ? (
    <p role="status" className="settings-note">
      {notice}
    </p>
  ) : null
}
export function ReviewPhone({
  profile,
  review,
  busy,
  cancel,
  confirm,
}: {
  profile: string
  review: PhoneReview
  busy: boolean
  cancel: () => void
  confirm: () => void
}) {
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    back.current?.focus()
    return () => cancelReview(profile, review.token)
  }, [profile, review.token])
  return (
    <div
      className="phone-review"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.stopPropagation()
          e.preventDefault()
          if (!busy) cancel()
        }
      }}
    >
      <button className="secondary" ref={back} disabled={busy} onClick={cancel}>
        Back to edit
      </button>
      <Section title={review.heading}>
        {review.items.map((item, i) => (
          <Row key={i}>{item}</Row>
        ))}
      </Section>
      <div className="phone-actions">
        {review.recipient && <strong dir="ltr">{review.recipient}</strong>}
        <button className="secondary" disabled={busy} onClick={cancel}>
          {uiText("Cancel")}
        </button>
        <button className="primary" disabled={busy} onClick={confirm}>
          {review.confirm}
        </button>
      </div>
    </div>
  )
}
export function callTime(call: PhoneCall) {
  return (
    new Date(call.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) +
    (call.duration != null ? ' · ' + call.duration + 's' : '')
  )
}
export function PhoneHistory({ calls, choose }: { calls: PhoneCall[]; choose: (call: PhoneCall) => void }) {
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const digits = /^[+\d ().-]+$/.test(term) && term.replace(/\D/g, '')
  const filtered = calls.filter(
    (c) =>
      !term ||
      [c.name, c.purpose, phoneLabels[c.state]].some((value) => value.toLowerCase().includes(term)) ||
      (digits && c.to.includes(digits)),
  )
  return (
    <Section title={uiText("Call history")}>
      {(calls.length > 1 || query) && (
        <Row>
          <label>
            Find a call
            <input
              className="field"
              type="search"
              value={query}
              placeholder={uiText("Name, number, purpose or outcome")}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        </Row>
      )}
      {filtered.map((c) => (
        <Row
          key={c.id}
          icon={activeCall(c.state) ? Phone : PhoneOff}
          action={() => choose(c)}
          detail={phoneLabels[c.state] + ' · ' + callTime(c) + ' · ' + c.purpose}
        >
          {c.name ? c.name + ' · ' + c.to : c.to}
        </Row>
      ))}
      {!filtered.length && <Row>{calls.length ? 'No matching calls' : 'No calls yet'}</Row>}
    </Section>
  )
}

// Fetch local encrypted history on mount or a deliberate change. Only a pending call needs network polling.
export function usePhoneHistory({ profile, sid }: PhoneScope, enabled: boolean, pause = false) {
  // A cached chat may mount before the main process has its Bot roster.
  const online = useHQ((s) => s.status === 'online')
  const [data, load] = useState<PhoneResponse>()
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const [version, reload] = useState(0)
  const refresh = () => reload((v) => v + 1)
  const paused = useRef(pause)
  paused.current = pause
  useEffect(() => {
    if (!enabled) return
    let alive = true,
      timer: number | undefined
    const poll = async (call: PhoneCall, delay: number) => {
      timer = window.setTimeout(async () => {
        if (!alive) return
        if (paused.current) return void poll(call, 2000)
        try {
          const response = await window.hq.call('phone', { profile, sid, id: call.id, action: 'check' })
          const next = response.call
          if (!alive || !next) return
          fail('')
          notify(response.notice || '')
          load((prev) => ({
            ...prev,
            ...response,
            calls: prev?.calls?.map((c) => (c.id === call.id ? next : c)),
          }))
          if (
            response.connected &&
            ((activeCall(next.state) && next.state !== 'uncertain') ||
              (next.late && Date.now() - next.updated < 60000))
          )
            void poll(next, next.late || response.notice ? 6000 : 2500)
          else if (response.current) timer = window.setTimeout(refresh, 5000)
        } catch (err) {
          if (!alive) return
          fail(errorText(err))
          if (activeCall(call.state)) void poll(call, 7000)
        }
      }, delay)
    }
    window.addEventListener('hq-phone-change', refresh)
    window.hq.call('phone', { profile, sid, action: 'history' }).then(
      (response) => {
        if (!alive) return
        load(response)
        fail('')
        notify(response.notice || '')
        const call = response.calls?.find((c) => activeCall(c.state)) ?? response.calls?.find((c) => c.late)
        if (response.connected && call && call.state !== 'uncertain')
          void poll(call, call.state === 'dialing' ? 1500 : 0)
        else if (response.current && !call) timer = window.setTimeout(refresh, 5000)
      },
      (err) => {
        if (alive) fail(errorText(err))
      },
    )
    return () => {
      alive = false
      window.clearTimeout(timer)
      window.removeEventListener('hq-phone-change', refresh)
    }
  }, [profile, sid, version, enabled, online])
  return { data, error, notice, refresh }
}
