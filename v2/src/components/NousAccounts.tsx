import { uiText } from '../shared/localization'
import { useState, useEffect, useRef } from 'react'
import { openAgent, useHQ } from '../store'
import type { Ops } from '../shared/types'
import { Dialog, Feedback, Row, Section, Toggle, useResource } from './ui'
import { Refresh, useAction } from './agent/Workspace'
import { AgentSearch } from './agent/Config'
import '../agent.css'
const fill = (text: string, ...values: string[]) => values.reduce((out, value) => out.replace('%@', () => value), uiText(text))
/** Opens the editor on one task, so a page can offer it directly. */
export type AccountTask = { mode: 'add' | 'tools' } | { mode: 'remove'; id: string }
type Props = { profile: string; slug: string; name: string; changed: () => void }
type Result = Ops['nous'][1]
type Account = NonNullable<Result['view']>['accounts'][number]
type Scoped<Q> = Q extends unknown ? Omit<Q, 'profile' | 'slug'> : never
type Command = Scoped<Ops['nous'][0]>
export function NousAccounts({ profile, slug, name, changed, close, task }: Props & { close: () => void; task?: AccountTask }) {
  const locked = useHQ((s) => s.host?.readOnly)
  const call = (q: Command) => window.hq.call('nous', { profile, slug, ...q })
  const [tick, update] = useState(0)
  const data = useResource(
    async () => (await call({ action: 'list', refresh: tick > 0 })).view,
    [slug, profile, tick],
  )
  const action = useAction(),
    view = data.value,
    policy = view?.policy,
    revision = view?.revision ?? ''
  const [mode, edit] = useState<'add' | 'rename' | 'remove' | 'tools' | 'toggle' | 'review'>()
  const [selected, choose] = useState<Account>()
  const [flow, track] = useState<Result['flow']>()
  const [impact, show] = useState<Result['impact']>()
  const [alias, type] = useState('')
  const [draft, change] = useState<Record<string, boolean>>({})
  const [query, find] = useState('')
  const [notice, inform] = useState('')
  const [discard, ask] = useState(false)
  const changes =
    policy?.tools.filter((t) => Object.hasOwn(draft, t.slug) && draft[t.slug] !== t.enabled) ?? []
  function reset() {
    edit(undefined)
    choose(undefined)
    type('')
    show(undefined)
    change({})
    find('')
    ask(false)
    action.reset()
  }
  function run(request: Command) {
    inform('')
    void action.run(async () => {
      const result = await call(request)
      if (result.impact) {
        show(result.impact)
        return
      }
      track(result.flow)
      inform(result.message ?? '')
      if (!result.flow) {
        reset()
        update((n) => n + 1)
        changed()
      }
    })
  }
  function start(next: typeof mode, row?: Account) {
    reset()
    inform('')
    edit(next)
    choose(row)
    type(next === 'rename' ? (row?.alias ?? '') : '')
    if (next === 'remove' && row) run({ action: 'impact', revision, id: row.id })
  }
  const asked = useRef(task)
  useEffect(() => {
    const next = asked.current
    if (!view || !next) return
    asked.current = undefined
    if (next.mode !== 'remove') return start(next.mode)
    const row = view.accounts.find((a) => a.id === next.id)
    if (row) start('remove', row)
  }, [view])
  useEffect(() => window.hq.listen(event => {
    if (event.kind !== 'serviceChanged' || event.service !== 'connection.update' || event.profile !== profile) return
    if (flow && !action.busy) run({ action: 'check', passive: true, ticket: flow.ticket })
    else if (!mode && !action.busy) data.reload()
  }), [profile, slug, flow, mode, action.busy, data.reload])
  const back = (
    <button className="secondary" onClick={reset}>
      {uiText("Cancel")}
    </button>
  )
  const dirty = changes.length || (alias && alias !== selected?.alias)
  const leave = () => {
    if (!action.busy) {
      if (dirty && !flow) ask(true)
      else close()
    }
  }
  const who = (account: Account) => account.alias || account.label || 'Unnamed account'
  return (
    <Dialog header label={name + ' · Nous accounts'} onClose={leave}>
      <div className="dialog-body">
        <Feedback {...data} />
        {data.error && (
          <Row action={() => openAgent('model', 'provider-accounts', profile)}>{uiText("Provider accounts")}</Row>
        )}
        {action.feedback}
        {notice && <p role="status">{notice}</p>}
        {view && (
          <fieldset className="agent-form" disabled={action.busy}>
            {discard ? (
              <>
                <p>{uiText("Discard these account changes?")}</p>
                <button className="secondary" onClick={() => ask(false)}>
                  {uiText("Keep editing")}
                </button>
                <button className="primary" onClick={close}>
                  {uiText("Discard")}
                </button>
              </>
            ) : flow ? (
              <>
                <p>
                  Finish signing in to {name} for @{profile} in your browser.
                </p>
                <button className="primary" onClick={() => run({ action: 'open', ...flow })}>
                  {uiText("Open")} {flow.host}
                </button>
                <button className="secondary" onClick={() => run({ action: 'open', ...flow, privateSession: true })}>
                  Use another account in a private window
                </button>
                <button className="secondary" onClick={() => run({ action: 'check', ticket: flow.ticket })}>
                  Check sign-in
                </button>
                <button className="secondary" onClick={() => run({ action: 'stop', ticket: flow.ticket })}>
                  Stop waiting
                </button>
              </>
            ) : mode === 'rename' || mode === 'add' ? (
              <>
                <label>
                  {mode === 'add' ? 'Add another account' : 'Rename ' + who(selected!)}
                  <input
                    aria-label={uiText("Account name")}
                    className="field"
                    value={alias}
                    maxLength={32}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="work"
                    onChange={(e) => type(e.target.value.toLowerCase())}
                  />
                </label>
                <p>
                  Use lowercase letters, numbers and dashes. Names are shared by Bots using this Nous account.
                </p>
                <button
                  className="primary"
                  disabled={!!locked || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(alias) || alias === selected?.alias}
                  onClick={() =>
                    run(
                      mode === 'rename'
                        ? { action: 'rename', id: selected!.id, alias, revision }
                        : { action: 'connect', alias, revision },
                    )
                  }
                >
                  {mode === 'add' ? 'Start sign-in' : 'Save account name'}
                </button>
                {back}
              </>
            ) : mode === 'remove' ? (
              <>
                {impact && (
                  <>
                    <strong>
                      {uiText("Disconnect")} {who(selected!)} from {name}?
                    </strong>
                    <p>
                      This affects {impact.bots.map((p) => '@' + p).join(', ')} on this gateway.
                    </p>
                    {!!impact.unavailable.length && (
                      <p role="alert">Couldn’t check {impact.unavailable.map((p) => '@' + p).join(', ')}.</p>
                    )}
                    <p>{uiText("This also disconnects clients on other gateways using the same Nous account.")}</p>
                    <button
                      className="secondary danger"
                      disabled={locked}
                      onClick={() =>
                        run({ action: 'remove', revision, id: selected!.id, impact: impact.revision })
                      }
                    >
                      Disconnect shared account
                    </button>
                  </>
                )}
                {back}
              </>
            ) : mode === 'toggle' && policy ? (
              <>
                <p>
                  {fill(
                    !policy.perBot
                      ? policy.enabled
                        ? 'Turn %@ off for every Bot and connection on this Nous account?'
                        : 'Turn %@ on for every Bot and connection on this Nous account?'
                      : policy.enabled
                        ? 'Turn %@ off for @%@? Your other Bots keep their own setting.'
                        : policy.accountOff
                          ? 'Turn %@ on for @%@? It is off for your whole Nous account, so this also allows it for your other Bots unless you turned it off for them.'
                          : 'Turn %@ on for @%@? Your other Bots keep their own setting.',
                    name,
                    profile,
                  )}
                </p>
                <button
                  className="primary"
                  disabled={locked}
                  onClick={() => run({ action: 'enable', revision, enabled: !policy.enabled })}
                >
                  {policy.enabled ? uiText('Turn Off') : uiText('Turn On')}
                </button>
                {back}
              </>
            ) : (mode === 'tools' || mode === 'review') && policy ? (
              <>
                <p>
                  Tool changes apply to every {name} connection on this Nous account. Organization rules still
                  apply.
                </p>
                {mode === 'tools' && <AgentSearch value={query} change={find} label={uiText("Filter Nous tools")} />}
                {(mode === 'review'
                  ? changes
                  : policy.tools.filter((t) =>
                      (t.name + ' ' + t.facet + ' ' + t.description)
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                    )
                ).map((t) => (
                  <Row
                    key={t.slug}
                    detail={
                      mode === 'review'
                        ? draft[t.slug]
                          ? uiText("Enable")
                          : uiText("Disable")
                        : [t.locked && 'Managed by policy', t.facet, t.description]
                            .filter(Boolean)
                            .join(' · ')
                    }
                    right={
                      mode === 'tools' ? (
                        <Toggle
                          label={'Allow ' + t.name}
                          on={draft[t.slug] ?? t.enabled}
                          disabled={!!locked || t.locked || policy.stale || !policy.enabled}
                          change={(on) => change({ ...draft, [t.slug]: on })}
                        />
                      ) : undefined
                    }
                  >
                    {t.name}
                  </Row>
                ))}
                {policy.stale && <p>{uiText("Refresh the tool list before changing access.")}</p>}
                {mode === 'review' ? (
                  <>
                    <button
                      className="primary"
                      disabled={locked}
                      onClick={() =>
                        run({
                          action: 'tools',
                          revision,
                          changes: Object.fromEntries(changes.map((t) => [t.slug, draft[t.slug]])),
                        })
                      }
                    >
                      Save shared permissions
                    </button>
                    <button className="secondary" onClick={() => edit('tools')}>
                      {uiText("Keep editing")}
                    </button>
                  </>
                ) : (
                  <button
                    className="primary"
                    disabled={!!locked || !changes.length}
                    onClick={() => edit('review')}
                  >
                    Review changes ({changes.length})
                  </button>
                )}
                {back}
              </>
            ) : (
              <>
                <Section
                  title={'Connected through @' + profile}
                  action={<Refresh label={uiText("Nous accounts")} refresh={() => update((n) => n + 1)} />}
                >
                  {view.accounts.map((a) => (
                    <div key={a.id}>
                      <Row
                        detail={[
                          a.alias && a.label,
                          a.retired ? 'Retired' : a.status,
                          a.active && !a.retired && 'Current',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      >
                        {who(a)}
                      </Row>
                      {!locked && !a.retired && (
                        <div className="agent-actions left">
                          {view.named && (
                            <button className="secondary" onClick={() => start('rename', a)}>
                              {uiText("Rename")} {who(a)}
                            </button>
                          )}
                          <button
                            className="secondary"
                            onClick={() => run({ action: 'connect', revision, id: a.id })}
                          >
                            {uiText("Reconnect")} {who(a)}
                          </button>
                          <button className="secondary" onClick={() => start('remove', a)}>
                            {uiText("Disconnect")} {who(a)}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {!view.accounts.length && <Row>{uiText("No accounts connected.")}</Row>}
                  {view.named && !locked && <Row action={() => start('add')}>{uiText("Add named account")}</Row>}
                  {!view.named && <p>{uiText("Update Hermes to name accounts or connect another one.")}</p>}
                </Section>
                <Section title={uiText("Shared Nous access")}>
                  <p>
                    {policy?.perBot
                      ? fill('Turning %@ on or off changes only @%@. Tool permissions apply to every Bot on the same Nous account.', name, profile)
                      : fill('These permissions apply to all %@ logins and Bots on the same Nous account.', name)}
                  </p>
                  {!policy ? (
                    <Row action={() => openAgent('model', 'provider-accounts', profile)}>
                      Check Nous sign-in
                    </Row>
                  ) : (
                    <>
                      <Row
                        action={locked || policy.locked ? undefined : () => start('toggle')}
                        detail={policy.locked ? 'Managed by policy' : policy.enabled ? uiText("Enabled") : policy.perBot && policy.accountOff ? uiText('Off for your whole Nous account') : uiText("Disabled")}
                      >
                        {policy.enabled ? uiText("Disable") : uiText("Enable")} {name}
                      </Row>
                      {policy.available ? (
                        <Row
                          action={() => start('tools')}
                          detail={
                            policy.tools.filter((t) => t.enabled).length +
                            ' of ' +
                            policy.tools.length +
                            ' tools allowed'
                          }
                        >
                          Manage tool permissions
                        </Row>
                      ) : (
                        <p>{uiText("Tool details unavailable. Refresh to try again.")}</p>
                      )}
                    </>
                  )}
                </Section>
              </>
            )}
            {action.error && (
              <button
                className="secondary"
                onClick={() => {
                  reset()
                  track(undefined)
                  update((n) => n + 1)
                }}
              >
                Reload accounts
              </button>
            )}
          </fieldset>
        )}
      </div>
    </Dialog>
  )
}
