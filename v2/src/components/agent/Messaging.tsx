import { uiText } from '../../shared/localization'
import { validDestination, webhookChoices } from '../../shared/delivery'
import { isRemote } from '../../shared/availability'
import { useHQ } from '../../store'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Copy,
  Plus,
  Settings2,
  ShieldCheck,
  SquareTerminal,
  UserRound,
  Webhook as Hook,
} from 'lucide-react'
import {
  matchWords,
  pretty,
  type PairingIndex,
  type PairingAccess,
  type WebhookList,
  type WebhookEdit,
  type Webhook,
} from '../../shared/agent'
import { Button, copy, Feedback, Row, Section, Select, Spinner, useResource } from '../ui'
import { AgentSearch } from './Config'
import { Refresh, useAction } from './Workspace'
import { GatewayRestart, useGatewayRestart } from './GatewayRestart'
import type { FeatureProps } from './AgentHub'

export function Pairing({ bot, go, invalidate }: FeatureProps) {
  const remote = useHQ((s) => isRemote(s.host))
  const profile = bot.id
  const source = useResource(() => window.hq.call('agentPairing', { profile }), [profile])
  const [saved, receive] = useState<PairingIndex>()
  const [selected, select] = useState<PairingAccess>()
  const [q, type] = useState('')
  const action = useAction()
  const readOnly = useHQ((s) => s.host?.readOnly)
  const result = saved || source.value
  const data = result && readOnly ? { ...result, locked: true } : result
  const rows = data?.items.filter((r) => matchWords(r.platform + ' ' + r.user + ' ' + r.name, q)) || []
  const verb = selected?.pending ? 'Approve' : 'Revoke'
  const apply = () =>
    void action.run(
      async () => {
        if (!selected) return
        const next = await window.hq.call('agentPairing', {
          profile,
          edit: { id: selected.id, confirm: selected.user, action: selected.pending ? 'approve' : 'revoke' },
        })
        receive(next)
        select(undefined)
        invalidate()
      },
      selected?.pending ? 'Pairing approved.' : 'Pairing revoked.',
    )
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('channels')}>
          <ArrowLeft size={14} />
          {uiText("Channels")}
        </button>
        <span className="spacer" />
        {!remote && <button className="secondary" onClick={() => go('console', 'pairing')}>
          <SquareTerminal size={14} />
          Pairing commands
        </button>}
        <Refresh
          label={uiText("pairing")}
          refresh={() => {
            action.reset()
            receive(undefined)
            select(undefined)
            source.reload()
          }}
        />
      </div>
      <h3 className="agent-heading">{uiText("Direct message pairing")}</h3>
      <p className="agent-note">
        Review who can reach <strong>@{profile}</strong> over messaging platforms. Approve only people whose
        account ID you recognize.
      </p>
      <Feedback {...source} />
      {action.feedback}
      {data && (
        <>
          {data.locked && (
            <p className="agent-banner">
              This profile has a shared or managed access list. Make changes from its owner.
            </p>
          )}
          {selected ? (
            <div className="agent-form">
              <h3>
                <ShieldCheck size={15} />
                {verb} {selected.name || selected.user}?
              </h3>
              <p>
                {pretty(selected.platform)} · {selected.user} · @{profile}
              </p>
              <p>
                {selected.pending
                  ? 'This account will be allowed to message this Bot. Hermes can also add the account to a configured allowlist.'
                  : 'This removes the pairing and may update the platform allowlist. Other access rules can still allow this account.'}
              </p>
              <div className="agent-actions">
                <button className="secondary" disabled={action.busy} onClick={() => select(undefined)}>
                  {uiText("Cancel")}
                </button>
                <button className="primary" disabled={action.busy || data.locked} onClick={apply}>
                  {action.busy ? <Spinner /> : 'Confirm ' + (selected.pending ? 'approval' : 'revocation')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <AgentSearch label={uiText("Search messaging accounts")} value={q} change={type} />
              {[true, false].map((pending) => {
                const items = rows.filter((r) => r.pending === pending)
                return (
                  <Section
                    title={(pending ? 'Pending requests' : 'Approved accounts') + ' (' + items.length + ')'}
                    key={String(pending)}
                  >
                    {items.map((row) => (
                      <Row
                        key={row.id}
                        icon={UserRound}
                        detail={[
                          pretty(row.platform),
                          row.user,
                          pending
                            ? (row.age || 0) + ' min ago'
                            : row.at
                              ? new Date(row.at * 1000).toLocaleDateString()
                              : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        right={
                          row.actionable ? (
                            <button
                              className="secondary"
                              disabled={data.locked}
                              onClick={() => {
                                select(row)
                                action.reset()
                              }}
                            >
                              {pending ? uiText("Approve") : 'Revoke'}
                            </button>
                          ) : (
                            <small>{remote ? 'Review on the gateway' : 'Use pairing commands'}</small>
                          )
                        }
                      >
                        {row.name || row.user}
                      </Row>
                    ))}
                    {!items.length && <Row>{pending ? 'No pending requests.' : 'No approved accounts.'}</Row>}
                  </Section>
                )
              })}
            </>
          )}
        </>
      )}
    </>
  )
}

type EditMode = 'create' | 'enable' | 'disable' | 'remove'
export function Webhooks({ bot, go, protect, invalidate }: FeatureProps) {
  const remote = useHQ((s) => isRemote(s.host))
  const profile = bot.id
  const source = useResource(() => window.hq.call('agentWebhooks', { profile }), [profile])
  const [saved, receive] = useState<WebhookList>()
  const restart = useGatewayRestart(profile, () => { receive(undefined); source.reload() })
  const [edit, start] = useState<{ mode: EditMode; row?: Webhook }>()
  const [name, rename] = useState('')
  const [query, type] = useState('')
  const [events, watch] = useState('')
  const [prompt, write] = useState('')
  const [signature, choose] = useState('generic')
  const [description, describe] = useState('')
  const [direct, forward] = useState(false)
  const [delivery, route] = useState('log')
  const [destination, address] = useState('')
  const [skills, assign] = useState('')
  const skillNames = [
    ...new Set(
      skills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ]
  const [generated, generate] = useState('')
  const [receipt, reveal] = useState('')
  const [hasSecret, entered] = useState(false)
  const secret = useRef<HTMLInputElement>(null)
  const [review, confirm] = useState(false)
  const action = useAction()
  const readOnly = useHQ((s) => s.host?.readOnly)
  const result = saved || source.value
  const data = result && readOnly ? { ...result, locked: true } : result
  const rows =
    data?.items.filter((r) =>
      matchWords([r.name, r.description, r.signature, r.deliver, ...r.events].join(' '), query),
    ) || []
  const creating = edit?.mode === 'create'
  const target = edit?.row?.name || name
  const valid =
    /^[a-z0-9][a-z0-9_-]{0,99}$/.test(name) &&
    hasSecret &&
    (!direct || !!prompt.trim()) &&
    validDestination(delivery, destination.trim()) &&
    skillNames.length <= 20 &&
    skillNames.every((s) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(s)) &&
    !data?.items.some((i) => i.name === name)
  const names = events
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  useEffect(() => {
    if (creating && (name || description || prompt || events || hasSecret || skills || delivery !== 'log'))
      protect('webhook edit')
    return () => protect()
  }, [creating, !!name, !!description, !!prompt, !!events, hasSecret, !!skills, delivery, protect])
  function reset() {
    if (secret.current) secret.current.value = ''
    start(undefined)
    generate('')
    rename('')
    watch('')
    write('')
    choose('generic')
    describe('')
    forward(false)
    route('log')
    address('')
    assign('')
    entered(false)
    confirm(false)
  }
  function begin(mode: EditMode, row?: Webhook) {
    reset()
    action.reset()
    reveal('')
    generate(mode === 'create' ? Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('') : '')
    entered(mode === 'create')
    start({ mode, row })
    confirm(mode !== 'create')
    document.querySelector('.agent-scroll')?.scrollTo(0, 0)
  }
  function apply() {
    void action.run(
      async () => {
        if (!data || !edit || !review) return
        const meta = { name: target, confirm: target, revision: data.revision }
        const change: WebhookEdit =
          edit.mode === 'create'
            ? {
                ...meta,
                action: 'create',
                activate: data.immediate,
                events: names,
                description,
                direct,
                deliver: delivery,
                destination: destination.trim(),
                skills: direct ? [] : skillNames,
                prompt,
                signature,
                secret: secret.current?.value || '',
              }
            : { ...meta, action: edit.mode }
        const next = await window.hq.call('agentWebhooks', { profile, edit: change })
        if (creating && generated && secret.current?.value === generated) reveal(generated)
        reset()
        receive(next)
        invalidate()
      },
      creating && data?.immediate
        ? 'Live webhook created.'
        : creating
          ? 'Webhook created. It stays disabled until you enable it.'
          : 'Webhook updated in Hermes.',
    )
  }
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('channels')}>
          <ArrowLeft size={14} />
          {uiText("Channels")}
        </button>
        <span className="spacer" />
        {!remote && <button className="secondary" onClick={() => go('console', 'webhook')}>
          <SquareTerminal size={14} />
          Webhook commands
        </button>}
        {!edit && (
          <Refresh
            label={uiText("webhooks")}
            refresh={() => {
              receive(undefined)
              source.reload()
              action.reset()
            }}
          />
        )}
      </div>
      <h3 className="agent-heading">{uiText("Webhooks")}</h3>
      {receipt && <Section title={'Signing secret · @' + profile}>
        <p>{uiText("Save this secret at the sender. You can’t retrieve it after closing.")}</p>
        <input className="field" aria-label={uiText("One-time signing secret")} readOnly value={receipt} onFocus={e => e.target.select()} />
        <button className="secondary" onClick={() => reveal('')}>{uiText("Done")}</button>
      </Section>}
      <p className="agent-note">
        Incoming events for <strong>@{profile}</strong>.{' '}
        {data?.immediate
          ? 'This gateway activates routes when you create them. It may omit saved destinations from the list.'
          : 'New routes start disabled. Choose where replies go before enabling a route.'}
      </p>
      <Feedback {...source} />
      {action.feedback}
      <GatewayRestart state={restart} />
      {data &&
        (edit ? (
          <div className="agent-form">
            <h3>
              <Hook size={16} />
              {creating ? 'New webhook' : pretty(edit.mode) + ' ' + target + '?'}
            </h3>
            {creating && (
              <fieldset className="agent-fields webhook-new" disabled={review || action.busy}>
                <label>
                  {uiText("Name")}
                  <input
                    aria-label={uiText("Webhook name")}
                    className="field"
                    placeholder="build-finished"
                    value={name}
                    maxLength={100}
                    onChange={(e) => rename(e.target.value.trim().toLowerCase())}
                  />
                </label>
                <small>
                  Use lowercase letters, numbers, hyphens and underscores. Choose a name that is not already
                  in use.
                </small>
                <label>
                  {uiText("Description")}
                  <input
                    className="field"
                    maxLength={300}
                    value={description}
                    onChange={(e) => describe(e.target.value)}
                  />
                </label>
                <label>
                  Signature
                  <Select
                    label={uiText("Signature format")}
                    value={signature}
                    change={choose}
                    options={['generic', 'github', 'gitlab', 'linear']}
                  />
                </label>
                <label>
                  Signing secret
                  <input
                    type="password"
                    ref={secret}
                    defaultValue={generated}
                    className="field"
                    aria-label={uiText("Webhook signing secret")}
                    autoComplete="new-password"
                    spellCheck={false}
                    onChange={(e) => { generate(''); entered(!!e.currentTarget.value.trim()) }}
                  />
                </label>
                <small>{generated ? 'HQ generated a signing secret. Save it after creation or replace it here.' : 'Use the same secret at the sender.'}</small>
                <label>
                  Event names
                  <input
                    className="field"
                    placeholder={uiText("Comma-separated, blank for all")}
                    value={events}
                    maxLength={4096}
                    onChange={(e) => watch(e.target.value)}
                  />
                </label>
                <label>
                  {uiText("Delivery")}
                  <Select
                    label={uiText("Webhook delivery")}
                    value={delivery}
                    options={webhookChoices.filter(([id]) => !data.immediate || id !== 'github_comment')}
                    change={(value) => {
                      route(value)
                      address('')
                      if (value === 'log') forward(false)
                    }}
                  />
                </label>
                {delivery !== 'log' && (
                  <>
                    <label>
                      {delivery === 'github_comment'
                        ? 'Repository and pull request number'
                        : delivery === 'email'
                          ? 'Recipient email'
                          : 'Chat or channel ID'}
                      <input
                        className="field"
                        value={destination}
                        maxLength={160}
                        placeholder={delivery === 'github_comment' ? 'owner/project#42' : undefined}
                        onChange={(e) => address(e.target.value)}
                      />
                    </label>
                    <label>
                      {uiText("Message")}
                      <Select
                        label={uiText("Webhook message")}
                        value={direct ? 'direct' : 'reply'}
                        options={[
                          ['reply', uiText("Bot reply")],
                          ['direct', uiText("Send template directly")],
                        ]}
                        change={(v) => forward(v === 'direct')}
                      />
                    </label>
                  </>
                )}
                {!direct ? (
                  <>
                    <label>
                      Skill names
                      <input
                        className="field"
                        placeholder={uiText("Optional, separated by commas")}
                        value={skills}
                        maxLength={2020}
                        onChange={(e) => assign(e.target.value)}
                      />
                    </label>
                    <small>{uiText("Only add skills you trust with incoming data.")}</small>
                  </>
                ) : (
                  <small>
                    Hermes sends the rendered template without a Bot run. Anyone who controls an event may
                    influence the message.
                  </small>
                )}
                <label>
                  {direct ? 'Message template' : uiText("Bot instructions")}
                  <textarea
                    className="field"
                    rows={3}
                    placeholder={direct ? 'Build {status}' : 'How should the Bot handle these events?'}
                    value={prompt}
                    maxLength={16000}
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
              </fieldset>
            )}
            {review && (
              <p>
                {creating
                  ? (data.immediate ? 'Create and activate the live route ' : 'Create the disabled route ') +
                    name +
                    ' on @' +
                    profile +
                    ' for ' +
                    (names.join(', ') || 'all events') +
                    (direct ? '? Hermes will send the template directly to ' : '? Replies will go to ') +
                    (delivery === 'log' ? 'the gateway log' : delivery + ' · ' + destination.trim()) +
                    (data.immediate ? '. Events can start immediately and may incur charges.' : '.')
                  : edit.mode === 'enable'
                    ? edit.row?.direct
                      ? 'Events will send messages directly to ' +
                        [edit.row.deliver, edit.row.destination].filter(Boolean).join(' · ') +
                        '. Provider charges may apply.'
                      : 'This route may start Bot runs and deliver replies to ' +
                        [edit.row?.deliver, edit.row?.destination].filter(Boolean).join(' · ') +
                        '. Model charges can apply.'
                    : edit.mode === 'remove'
                      ? 'This permanently deletes the route and its signing secret. Senders using this URL will stop working.'
                      : 'Hermes will stop accepting events on this route. Its settings stay in place.'}
              </p>
            )}
            <div className="agent-actions">
              <button
                className="secondary"
                disabled={action.busy}
                onClick={() => {
                  if (review && creating) confirm(false)
                  else reset()
                  action.reset()
                }}
              >
                {review && creating ? uiText("Back") : uiText("Cancel")}
              </button>
              <button
                className="primary"
                disabled={action.busy || (creating && !valid)}
                onClick={() => (review ? apply() : confirm(true))}
              >
                {action.busy ? (
                  <Spinner />
                ) : review ? (
                  creating ? (
                    data.immediate ? (
                      'Create and enable webhook'
                    ) : (
                      'Create disabled webhook'
                    )
                  ) : (
                    'Confirm ' + edit.mode
                  )
                ) : (
                  'Review webhook'
                )}
              </button>
            </div>
          </div>
        ) : (
          <>
            <Section>
              <Row
                icon={Settings2}
                action={() => go('channels', 'WEBHOOK_ENABLED')}
                detail={
                  data.enabled ? 'Configured in this profile' : 'Enable the webhook platform to add a route'
                }
              >
                Webhook platform
              </Row>
              {!data.enabled && !data.locked && <Row detail={data.items.some(r => r.enabled && !r.signed)
                ? 'Review unsigned routes before enabling the receiver.'
                : 'Enable the receiver for @' + profile + '. Enabled routes can trigger Bot runs and deliveries. Hermes may restart the gateway.'}
                right={<button className="primary" disabled={action.busy || data.items.some(r => r.enabled && !r.signed)} onClick={() => void action.run(async () => {
                  const next = await window.hq.call('agentWebhooks', { profile, edit: {
                    name: 'webhooks', confirm: 'webhooks', action: 'receiver', revision: data.revision,
                  } })
                  receive(next)
                  if (next.restart) restart.need({ text: uiText('Webhooks are enabled, but the gateway still needs a restart before the receiver can come online.') })
                  invalidate()
                })}>{uiText("Turn On Webhooks")}</button>}>{uiText("Receive signed events")}</Row>}
            </Section>
            <div className="agent-filters">
              <AgentSearch label={uiText("Search webhooks")} value={query} change={type} />
              <button
                className="secondary"
                onClick={() => begin('create')}
                disabled={!data.enabled || data.locked}
              >
                <Plus size={14} />
                New webhook
              </button>
            </div>
            <Section title={rows.length + ' routes'}>
              {rows.map((row) => (
                <details key={row.name} className="agent-disclosure">
                  <summary>
                    {row.name}
                    <small>{row.enabled ? uiText("Enabled") : uiText("Disabled")}</small>
                  </summary>
                  <p>{row.description}</p>
                  <p>
                    {row.events.join(', ') || 'All events'} · {row.signature || 'Default signature'} ·{' '}
                    {row.signed ? 'Signing secret set' : 'No signing secret'} · Destination{' '}
                    {[row.deliver, row.destination].filter(Boolean).join(' · ')}
                    {row.direct && ' · Direct delivery'}
                    {data.immediate &&
                      row.deliver !== 'log' &&
                      !row.destination &&
                      ' · Destination not reported'}
                    {!!row.skills?.length && ' · Skills ' + row.skills.join(', ')}
                  </p>
                  <p>
                    <code>{row.url}</code>{' '}
                    <Button
                      plain
                      label={uiText("Copy webhook URL")}
                      icon={Copy}
                      size={14}
                      onClick={() => void copy(row.url)}
                    />
                  </p>
                  <div className="agent-actions left">
                    <button
                      className="secondary"
                      disabled={data.locked || (!row.enabled && (!row.signed || !data.enabled))}
                      onClick={() => begin(row.enabled ? 'disable' : 'enable', row)}
                    >
                      {row.enabled ? uiText("Disable") : uiText("Enable")}
                    </button>
                    <button className="secondary" disabled={data.locked} onClick={() => begin('remove', row)}>
                      {uiText("Remove")}
                    </button>
                  </div>
                </details>
              ))}
              {!rows.length && <Row>{uiText("No matching webhooks.")}</Row>}
            </Section>
          </>
        ))}
    </>
  )
}
