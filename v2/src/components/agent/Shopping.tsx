import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy } from 'lucide-react'
import { paymentsAvailable } from '../../shared/payments'
import { useHQ } from '../../store'
import { copy, Dialog, Feedback, Row, Section, useResource } from '../ui'
import { useAction, Refresh } from './Workspace'
import type { FeatureProps } from './AgentHub'
import type { Ops } from '../../shared/types'

type LinkJob = NonNullable<Ops['linkWallet'][1]['job']>

function useWalletReview<T extends string>() {
  const [review, setReview] = useState<T>()
  const group = useRef<HTMLFieldSetElement>(null)
  const origin = useRef('')
  const ask = (value?: T) => {
    if (value) origin.current = document.activeElement?.textContent || ''
    setReview(value)
  }
  const back = () => {
    setReview(undefined)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        Array.from(group.current?.querySelectorAll('button') || [])
          .find(button => button.textContent === origin.current)?.focus()
    })
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLFieldSetElement>, close?: () => void) => {
    if (event.key !== 'Escape' || (!review && !close) || group.current?.disabled) return
    event.stopPropagation()
    event.preventDefault()
    if (close) close()
    else back()
  }
  return { review, ask, back, group, onKeyDown }
}

function StripeLink() {
  const locked = useHQ((s) => s.host?.readOnly)
  const data = useResource(async () => (await window.hq.call('linkWallet', { action: 'status' })).wallet!, [])
  const { review, ask, back, group, onKeyDown } = useWalletReview<'connect' | 'disconnect'>()
  const [job, track] = useState<LinkJob>()
  const [message, tell] = useState('')
  const active = useRef({ live: true, ticket: '' })
  const action = useAction()
  const wallet = data.value
  const phrase = job?.phrase
  useEffect(() => {
    const current = active.current
    current.live = true
    return () => {
      current.live = false
      if (current.ticket)
        void window.hq.call('linkWallet', { action: 'close', ticket: current.ticket }).catch(() => {})
    }
  }, [])
  const run = (q: Ops['linkWallet'][0]) =>
    action.run(async () => {
      tell('')
      const result = await window.hq.call('linkWallet', q)
      if (!active.current.live) {
        if (result.job)
          void window.hq.call('linkWallet', { action: 'close', ticket: result.job.ticket }).catch(() => {})
        return
      }
      active.current.ticket = result.job?.ticket || ''
      if (result.wallet) data.reloadWith(result.wallet)
      if (result.message) tell(result.message)
      track(result.job)
      ask(undefined)
      if (q.action === 'close') data.reload()
    })
  useEffect(() => {
    if (!job || action.busy || action.error || locked) return
    const timer = setTimeout(() => void run({ action: 'poll', ticket: job.ticket }), 2500)
    return () => clearTimeout(timer)
  }, [job, action.error, action.busy, locked])
  return (
    <Section
      title="Stripe Link"
      action={!job && !review && <Refresh label="Stripe Link" refresh={data.reload} />}
    >
      <Feedback {...data} />
      {message && (
        <p role="status" className="agent-banner">
          {message}
        </p>
      )}
      {action.feedback}
      {wallet && !wallet.supported && (
        <p className="settings-note">{uiText("Link requires the shopping add-on on this gateway.")}</p>
      )}
      {wallet?.supported && (
        <>
          <Row
            detail={
              wallet.authenticated
                ? 'Checkouts require your approval in Link.'
                : 'Connect on the gateway computer.'
            }
          >
            {wallet.authenticated ? uiText("Connected") : 'Not connected'}
          </Row>
          {wallet.cards.map((card, i) => (
            <Row key={i} right={card.primary ? <small>{uiText("Default")}</small> : undefined}>
              {card.brand} ····{card.digits}
            </Row>
          ))}
          {!locked && (
            <fieldset ref={group} className="agent-form" disabled={action.busy}
              onKeyDown={event => onKeyDown(event, job ? () => void run({ action: 'close', ticket: job.ticket }) : undefined)}>
              {job ? (
                <>
                  {job.state === 'authorize' ? (
                    <>
                      <p>{uiText("Confirm this phrase in Link before approving.")}</p>
                      {phrase && (
                        <Row
                          right={
                            <button type="button" className="secondary" onClick={() => void copy(phrase)}>
                              <Copy size={14} /> Copy phrase
                            </button>
                          }
                        >
                          <strong>{phrase}</strong>
                        </Row>
                      )}
                      {job.opened ? (
                        <p role="status">{uiText("Finish setup in Link, then check its status here.")}</p>
                      ) : <button
                        className="primary"
                        onClick={() =>
                          void run({
                            action: 'open',
                            ticket: job.ticket,
                            host: job.host!,
                            phrase: job.phrase!,
                          })
                        }
                      >
                        {uiText("Open")} {job.host}
                      </button>}
                    </>
                  ) : (
                    <p role="status">
                      {job.state === 'installing'
                        ? 'Installing Link on the gateway…'
                        : 'Configuring Link on the gateway…'}
                    </p>
                  )}
                  <button
                    className="secondary"
                    onClick={() => void run({ action: 'poll', ticket: job.ticket })}
                  >
                    Check Link status
                  </button>
                  <p>{uiText("Closing stops updates here. Setup may continue on the gateway.")}</p>
                  <button
                    autoFocus
                    className="secondary"
                    onClick={() => void run({ action: 'close', ticket: job.ticket })}
                  >
                    Close setup
                  </button>
                </>
              ) : review ? (
                <>
                  <p>
                    {review === 'connect'
                      ? 'Set up Link for @default on this gateway? Hermes may install the Link command-line tool and configure its shopping connector for Bots using this wallet.'
                      : 'Sign the gateway out of Link? This affects every Bot using the wallet. Cards stay in your Link account.'}
                  </p>
                  <button
                    className="primary"
                    onClick={() => void run({ action: review, revision: wallet.revision })}
                  >
                    {review === 'connect' ? 'Start Link setup' : 'Confirm disconnect'}
                  </button>
                  <button autoFocus className="secondary" onClick={back}>
                    {uiText("Cancel")}
                  </button>
                </>
              ) : wallet.authenticated ? (
                <>
                  <button
                    className="secondary"
                    onClick={() => void run({ action: 'manage', revision: wallet.revision })}
                  >
                    Manage cards on Link
                  </button>
                  {(!wallet.configured || !wallet.plugin) && (
                    <button className="secondary" onClick={() => ask('connect')}>
                      Repair Link setup
                    </button>
                  )}
                  <button className="secondary" onClick={() => ask('disconnect')}>
                    Disconnect Link
                  </button>
                </>
              ) : wallet.installed || wallet.canInstall ? (
                <button className="secondary" onClick={() => ask('connect')}>
                  Connect Link
                </button>
              ) : (
                <p>{uiText("Install Node.js on the gateway computer to set up Link.")}</p>
              )}
            </fieldset>
          )}
        </>
      )}
    </Section>
  )
}
type Query = Ops['mcpAccounts'][0]
type Login = NonNullable<Ops['mcpAccounts'][1]['login']>
export function ServerAccount({
  profile,
  name,
  changed,
}: {
  profile: string
  name?: string
  changed?: () => void
}) {
  const data = useResource(
    async () => (await window.hq.call('mcpAccounts', { profile, action: 'list' })).index!,
    [profile],
  )
  const locked = useHQ((s) => s.host?.readOnly)
  const { review, ask, back, group, onKeyDown } = useWalletReview<'shop' | 'removeShop' | 'enable' | 'disable'>()
  const [login, show] = useState<Login>()
  const [message, tell] = useState('')
  const action = useAction()
  const active = useRef({ live: true, ticket: '' })
  useEffect(() => {
    const current = active.current
    current.live = true
    return () => {
      current.live = false
      if (current.ticket)
        void window.hq
          .call('mcpAccounts', { profile, action: 'cancel', ticket: current.ticket })
          .catch(() => {})
    }
  }, [profile])
  const run = (q: Query) =>
    action.run(async () => {
      tell('')
      const next = await window.hq.call('mcpAccounts', q).catch(error => {
        if (q.action === 'cancel' && active.current.live) {
          // An expired or disconnected flow has no usable ticket left.
          // Leave the review locally without claiming a provider sign-out.
          active.current.ticket = ''
          show(undefined)
          data.reload()
        }
        throw error
      })
      if (!active.current.live) {
        if (next.login)
          void window.hq
            .call('mcpAccounts', { profile, action: 'cancel', ticket: next.login.ticket })
            .catch(() => {})
        return
      }
      active.current.ticket = next.login?.ticket || ''
      show(next.login)
      ask(undefined)
      if (next.message) tell(next.message)
      if (!next.login) {
        data.reload()
        changed?.()
      }
    })
  useEffect(() => {
    if (!login?.opened || action.busy || action.error || locked) return
    const timer = setTimeout(() => void run({ profile, action: 'poll', ticket: login.ticket }), 2200)
    return () => clearTimeout(timer)
  }, [login, action.busy, action.error, locked])
  const index = data.value
  const ambiguous = !name && (index?.servers.filter(s => s.shop).length ?? 0) > 1
  const server = ambiguous ? undefined : index?.servers.find((s) => (name ? s.name === name : s.shop))
  const collision =
    !name && !server && index?.servers.some((s) => ['shop', 'shop_pay'].includes(s.name.toLowerCase()))
  const change = () => {
    if (!index || !review) return
    const { revision } = index
    if (review === 'shop') void run({ profile, revision, action: 'shop' })
    else if (server) void run({ profile, revision, action: review, name: server.name })
  }
  return (
    <Section
      title={name ? 'Server account' : 'Shop Pay'}
      action={!login && !review && <Refresh label={name || 'Shop Pay'} refresh={data.reload} />}
    >
      <Feedback {...data} />
      {action.feedback}
      {message && (
        <p role="status" className="agent-banner">
          {message}
        </p>
      )}
      {index && (
        <>
          {server ? (
            <Row detail={server.host || 'Managed through the command or plugin'}>
              {!server.enabled
                ? uiText("Disabled")
                : server.unavailable && server.authenticated
                  ? 'Check the connector in MCP servers'
                  : server.authenticated
                  ? 'Signed in'
                  : server.oauth
                    ? 'Ready for sign-in'
                    : uiText("Configured")}
            </Row>
          ) : (
            <p className="settings-note">
              {name
                ? 'The connector is no longer installed.'
                : ambiguous
                  ? 'More than one Shop Pay connector is installed. Review the accounts in MCP servers.'
                : collision
                  ? 'A different connector uses the Shop name. Inspect it in MCP servers.'
                  : 'Connect your Shop account for order tracking, saved addresses and Shop Pay checkout.'}
            </p>
          )}
          {!locked && !collision && !ambiguous && (
            <fieldset ref={group} disabled={action.busy} className="agent-form"
              onKeyDown={event => onKeyDown(event, login ? () => void run({ profile, action: 'cancel', ticket: login.ticket }) : undefined)}>
              {login ? (
                <>
                  <p>
                    Sign in to {login.server} for @{profile}. Only continue if you recognize the website.
                  </p>
                  {server?.shop && (
                    <p>Shop may share your order history, saved addresses and Shop Pay checkout with this connector. Sign-in does not approve a purchase.</p>
                  )}
                  {login.opened ? (
                    <p role="status">{uiText("Finish in your browser, then check sign-in here.")}</p>
                  ) : <button
                    className="primary"
                    onClick={() =>
                      void run({ profile, action: 'open', ticket: login.ticket, host: login.host })
                    }
                  >
                    {uiText("Open")} {login.host}
                  </button>}
                  <button
                    className="secondary"
                    onClick={() => void run({ profile, action: 'poll', ticket: login.ticket })}
                  >
                    Check sign-in
                  </button>
                  <button
                    autoFocus
                    className="secondary"
                    onClick={() => void run({ profile, action: 'cancel', ticket: login.ticket })}
                  >
                    {uiText("Cancel sign-in")}
                  </button>
                </>
              ) : review ? (
                <>
                  <p>
                    {review === 'shop'
                      ? 'Install the Shop Pay connector from mcp.shop.com for @' +
                        profile +
                        '? This enables product search. Connecting your Shop account requires a separate sign-in.'
                      : review === 'removeShop'
                        ? 'Remove ' +
                          server?.name +
                          ' for @' +
                          profile +
                          '? This removes the connector from Hermes. Revoke the provider grant separately in Shop.'
                        : (review === 'enable' ? 'Enable ' : 'Disable ') +
                          server?.name +
                          ' for @' +
                          profile +
                          '?'}
                  </p>
                  <button className="primary" onClick={change}>
                    {review === 'shop'
                      ? 'Install Shop Pay'
                      : review === 'removeShop'
                        ? 'Remove connector'
                        : 'Confirm change'}
                  </button>
                  <button autoFocus className="secondary" onClick={back}>
                    {uiText("Cancel")}
                  </button>
                </>
              ) : server ? (
                <>
                  {server.enabled && server.oauth && (!server.shop || paymentsAvailable()) && (
                    <button
                      className="secondary"
                      onClick={() =>
                        void run({ profile, action: 'start', name: server.name, revision: index.revision })
                      }
                    >
                      {server.authenticated ? uiText("Sign in again") : 'Sign in with browser'}
                    </button>
                  )}
                  {server.configurable && (
                    <button className="secondary" onClick={() => ask(server.enabled ? 'disable' : 'enable')}>
                      {server.enabled ? 'Disable connector' : 'Enable connector'}
                    </button>
                  )}
                  {server.configurable && server.shop && !name && (
                    <button className="secondary" onClick={() => ask('removeShop')}>
                      Disconnect Shop Pay
                    </button>
                  )}
                </>
              ) : (
                !name && (
                  <button className="secondary" onClick={() => ask('shop')}>
                    Set up Shop Pay
                  </button>
                )
              )}
            </fieldset>
          )}
        </>
      )}
    </Section>
  )
}
export function ServerAccountButton({
  profile,
  name,
  changed,
}: {
  profile: string
  name: string
  changed: () => void
}) {
  const [open, show] = useState(false)
  return (
    <>
      <button className="secondary" onClick={() => show(true)}>
        Server account
      </button>
      {open && (
        <Dialog header label={name + ' account'} onClose={() => show(false)}>
          <div className="dialog-body">
            <ServerAccount key={JSON.stringify([profile, name])} profile={profile} name={name} changed={changed} />
          </div>
        </Dialog>
      )}
    </>
  )
}
export function Shopping({ bot, preferences }: FeatureProps) {
  const stored = useResource(() => window.hq.call('vault', { profile: bot.id }), [bot.id])
  const items = stored.value?.items || []
  const cards = items.filter(i => i.kind === 'payment').length
  const addresses = items.filter(i => i.kind === 'address').length
  return (
    <>
      <button className="secondary" onClick={() => preferences('Vault & keys')}>
        <ArrowLeft size={14} />
        {uiText("Vault")}
      </button>
      <p className="agent-note">
        Shopping wallets use this gateway’s default profile. Connecting a wallet does not place an order.
      </p>
      <StripeLink />
      <ServerAccount profile="default" />
      <Section title={'Vault · @' + bot.id}>
        <Feedback {...stored} />
        <Row
          action={() => preferences('Vault & keys')}
          detail={cards + (cards === 1 ? ' payment card · ' : ' payment cards · ') +
            addresses + (addresses === 1 ? ' address' : ' addresses')}
        >
          Saved cards and addresses
        </Row>
      </Section>
    </>
  )
}
