import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { Feedback, Row, Section, Select, useResource } from '../ui'
import { useAction } from './Workspace'
import { CliAccounts } from './CliAccounts'
import { authExpired, authUnchecked } from '../../shared/providerAuth'
import { refreshProviderAuth, useProviderAuth } from '../../providerAuth'
import type { Ops } from '../../shared/types'
type Query = Ops['providerSignIn'][0]
type Response = Ops['providerSignIn'][1]
type Card = NonNullable<Response['cards']>[number]
type Login = NonNullable<Response['login']>
type Review = { card: Card; action: 'start' | 'disconnect' | 'sign_out' }
export function ProviderLogins({
  profile,
  disabled,
  pending,
  refresh,
  listed,
  left,
}: {
  profile: string
  disabled: boolean
  pending: (dirty: boolean) => void
  refresh: () => void
  listed: (provider: string, ids: string[]) => void
  left: (provider: string, id: string) => number | undefined
}) {
  const health = useProviderAuth(profile)
  const accounts = useResource(() => window.hq.call('providerSignIn', { profile, action: 'list' }), [profile])
  const [login, show] = useState<Login>()
  const [review, ask] = useState<Review>()
  const [code, type] = useState('')
  const [notice, tell] = useState('')
  const [failed, fail] = useState(false)
  const [tick, pulse] = useState(0)
  const action = useAction()
  const current = useRef<{ live: boolean; ticket?: string }>({ live: true })
  useEffect(() => {
    const state = current.current
    state.live = true
    return () => {
      state.live = false
      if (state.ticket)
        void window.hq
          .call('providerSignIn', { profile, action: 'cancel', ticket: state.ticket })
          .catch(() => {})
    }
  }, [profile])
  const dirty = !!(login || review)
  useEffect(() => {
    pending(dirty)
  }, [pending, dirty])
  const run = (q: Query) =>
    action.run(async () => {
      tell('')
      try {
        const result = await window.hq.call('providerSignIn', q)
        if (!current.current.live) {
          if (q.action === 'start' && result.login)
            void window.hq
              .call('providerSignIn', { profile, action: 'cancel', ticket: result.login.ticket })
              .catch(() => {})
          return
        }
        fail(false)
        if (q.action === 'manage') return
        current.current.ticket = result.login?.ticket
        show(result.login)
        ask(undefined)
        if (q.action === 'submit' || !result.login) type('')
        if (result.message) tell(result.message)
        if (!result.login) {
          accounts.reload()
          refresh()
        }
      } catch (e) {
        if ('ticket' in q) {
          if (q.action === 'submit') type('')
          fail(true)
          if (q.action === 'cancel' || (login && Date.now() >= login.expires)) {
            current.current.ticket = undefined
            show(undefined)
            type('')
            accounts.reload()
          }
        }
        throw e
      } finally {
        pulse((n) => n + 1)
      }
    })
  useEffect(() => {
    if (!login || failed || disabled || action.busy) return
    const timer = setTimeout(() => void run({ profile, action: 'poll', ticket: login.ticket }), login.host ? 3500 : 1000)
    return () => clearTimeout(timer)
  }, [profile, login, tick, failed, disabled, action.busy])
  return (
    <Section title={uiText("Provider sign-ins")}>
      <Feedback {...accounts} />
      {notice && (
        <p role="status" className="agent-banner">
          {notice}
        </p>
      )}
      {action.feedback}
      {accounts.value?.cards?.length === 0 && (
        <p className="agent-empty">{uiText("This gateway has no sign-in providers.")}</p>
      )}
      {accounts.value?.cards
        ?.filter((c) => !dirty || c.id === (login?.provider ?? review?.card.id))
        .map((card) => (
          <details key={card.id} className="agent-disclosure" open={dirty || undefined}>
            <summary>
              {card.name}
              <small className={authExpired(health[card.id]) ? 'danger' : undefined}>
                {authExpired(health[card.id])
                  ? uiText('Sign-in expired')
                  : card.inherited
                  ? 'Inherited from default'
                  : card.connected
                    ? 'Signed in'
                    : card.flow === 'external'
                      ? 'External sign-in'
                      : 'Signed out'}
              </small>
            </summary>
            <fieldset className="agent-form" disabled={action.busy || disabled}>
              {card.detail && <p>{card.detail}</p>}
              {card.hint && <p>{card.hint}</p>}
              {authExpired(health[card.id]) && !dirty && (
                <p>{uiText('Hermes cannot use this sign-in any more. Sign in again to keep using it.')}</p>
              )}
              {authUnchecked(health[card.id]) && !dirty && <p>{uiText('Could not check this sign-in.')}</p>}
              {card.missing && !dirty && <p>{card.missing}</p>}
              {login ? (
                <>
                  <p>
                    {login.host
                      ? 'Finish signing in with ' + card.name + '.'
                      : 'Waiting for the sign-in page…'}{' '}
                    This request expires at {new Date(login.expires).toLocaleTimeString()}.
                  </p>
                  {login.message && <p role="status">{login.message}</p>}
                  {login.code && (
                    <Row detail={uiText("Enter this code on the provider’s website.")}>
                      <code>{login.code}</code>
                    </Row>
                  )}
                  {login.host && (
                    <button
                      className="primary"
                      onClick={() =>
                        void run({ profile, action: 'open', ticket: login.ticket, host: login.host! })
                      }
                    >
                      {uiText("Open")} {login.host}
                    </button>
                  )}
                  {login.canPaste && (
                    <>
                      <label>
                        Authorization code or callback URL
                        <input
                          type="password"
                          autoComplete="off"
                          className="field"
                          value={code}
                          maxLength={8192}
                          onChange={(e) => type(e.target.value)}
                        />
                      </label>
                      <button
                        className="secondary"
                        disabled={!code.trim()}
                        onClick={() => void run({ profile, action: 'submit', ticket: login.ticket, code })}
                      >
                        Submit code
                      </button>
                    </>
                  )}
                  <button
                    className="secondary"
                    onClick={() => void run({ profile, action: 'poll', ticket: login.ticket })}
                  >
                    Check sign-in
                  </button>
                  <button
                    className="secondary"
                    onClick={() => void run({ profile, action: 'cancel', ticket: login.ticket })}
                  >
                    {uiText("Cancel sign-in")}
                  </button>
                </>
              ) : review ? (
                <>
                  <p>
                    {review.action === 'start'
                      ? 'A new sign-in may replace this Bot’s current account.'
                      : review.action === 'disconnect'
                        ? 'Remove this sign-in from Hermes and revoke the provider grant? Other Bots using the grant may lose access.'
                        : 'Remove this sign-in from Hermes? The provider grant may remain active.'}{' '}
                    This affects {card.name} for @{profile}.
                  </p>
                  <button
                    className="primary"
                    onClick={() =>
                      void run({ action: review.action, provider: card.id, profile, version: card.version })
                    }
                  >
                    {review.action === 'start'
                      ? 'Continue sign-in'
                      : review.action === 'disconnect'
                        ? 'Revoke access'
                        : 'Confirm sign out'}
                  </button>
                  <button
                    className="secondary"
                    onClick={() => {
                      ask(undefined)
                      action.reset()
                    }}
                  >
                    {uiText("Cancel")}
                  </button>
                </>
              ) : (
                <>
                  {(authExpired(health[card.id]) || authUnchecked(health[card.id])) && (
                    <button
                      className="secondary"
                      onClick={() =>
                        void action.run(async () => {
                          await refreshProviderAuth(profile, card.id)
                          accounts.reload()
                        })
                      }
                    >
                      {uiText("Check again")}
                    </button>
                  )}
                  {card.accounts && !card.missing && (
                    <CliAccounts
                      profile={profile}
                      provider={card.id}
                      disabled={action.busy || disabled}
                      listed={listed}
                      left={left}
                      changed={refresh}
                      signIn={(account) =>
                        void run({ profile, action: 'start', provider: card.id, version: card.version, account })
                      }
                    />
                  )}
                  {card.command && (
                    <p>
                      Run on the Hermes host <code>{card.command}</code>
                    </p>
                  )}
                  {card.flow !== 'external' && !card.missing && (
                    <button
                      className="secondary"
                      onClick={() =>
                        card.connected
                          ? ask({ card, action: 'start' })
                          : void run({ profile, action: 'start', provider: card.id, version: card.version })
                      }
                    >
                      {card.connected ? uiText("Sign in again") : uiText("Sign in")}
                    </button>
                  )}
                  {card.canDisconnect && (
                    <button className="secondary" onClick={() => ask({ card, action: 'sign_out' })}>
                      {uiText("Sign out")}
                    </button>
                  )}
                  {card.canDisconnect && card.split && (
                    <button className="secondary" onClick={() => ask({ card, action: 'disconnect' })}>
                      {uiText("Disconnect")}
                    </button>
                  )}
                  {card.management && (
                    <button
                      className="secondary"
                      onClick={() =>
                        void run({ profile, action: 'manage', provider: card.id, version: card.version })
                      }
                    >
                      Visit {card.management}
                    </button>
                  )}
                </>
              )}
            </fieldset>
          </details>
        ))}
    </Section>
  )
}
const options: [string, string][] = [
  ['fill_first', 'Use one until exhausted'],
  ['round_robin', 'Alternate evenly'],
  ['least_used', 'Least used first'],
  ['random', 'Random'],
]
export function ProviderRotation({
  profile,
  provider,
  locked,
}: {
  profile: string
  provider: string
  locked: boolean
}) {
  const data = useResource(
    () => window.hq.call('providerRotation', { profile, provider }),
    [provider, profile],
  )
  const action = useAction()
  const before = data.value
  return (
    <>
      <Feedback {...data} />
      {before && (
        <Row
          detail={provider}
          right={
            locked || action.busy ? (
              options.find((o) => o[0] === before)?.[1] || before
            ) : (
              <Select
                label={'Account rotation for ' + provider}
                options={options}
                value={before}
                change={(strategy) =>
                  void action.run(
                    async () =>
                      data.reloadWith(
                        await window.hq.call('providerRotation', {
                          profile,
                          provider,
                          edit: { before, strategy },
                        }),
                      ),
                    'Account rotation saved.',
                  )
                }
              />
            )
          }
        >
          Account rotation
        </Row>
      )}
      {action.feedback}
    </>
  )
}
