import { uiText } from '../shared/localization'
import { useState, useEffect, useRef } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { fill } from '../shared/modelFallback'
import { openAgent, toast, useHQ } from '../store'
import type { Ops } from '../shared/types'
import { anchor, Dialog, Feedback, Menu, Row, Section, Toggle, useResource, type MenuPoint } from './ui'
import { allToolsOn, conflictWords, facetWord, overTheirs, quickChoices, quickDraft, setAllTools, wholeDraft } from '../shared/nousTools'
import { Refresh, useAction } from './agent/Workspace'
import { AgentSearch } from './agent/Config'
import '../agent.css'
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
  // Their version after a save met newer rules. It replaces the list until the next read.
  const [fresh, hold] = useState<Result['view']>()
  const action = useAction(),
    view = fresh ?? data.value,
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
  const [theirs, clash] = useState<{ view: NonNullable<Result['view']>; mine: Record<string, boolean> }>()
  const [retired, reveal] = useState(false)
  const [discard, ask] = useState(false)
  const [quick, offer] = useState<MenuPoint>()
  const editable = !locked && !!policy && !policy.locked && !policy.stale && policy.enabled
  const changes =
    policy?.tools.filter((t) => Object.hasOwn(draft, t.slug) && draft[t.slug] !== t.enabled) ?? []
  const old = policy?.tools.filter((t) => t.deprecated).length ?? 0
  const shown = (policy?.tools ?? []).filter((t) => (retired || !t.deprecated) &&
    (t.name + ' ' + t.slug + ' ' + t.facet + ' ' + t.description).toLowerCase().includes(query.trim().toLowerCase()))
  function reset() {
    edit(undefined)
    clash(undefined)
    if (fresh) {
      hold(undefined)
      update((n) => n + 1)
    }
    choose(undefined)
    type('')
    show(undefined)
    change({})
    find('')
    ask(false)
    action.reset()
  }
  // `mine` is every switch as the person set it.
  function run(request: Command, mine = wholeDraft(policy?.tools ?? [], draft)) {
    inform('')
    void action.run(async () => {
      const result = await call(request)
      if (result.impact) {
        show(result.impact)
        return
      }
      // Every Nous app shares one set of rules, so this can also follow a change to another app.
      if (result.conflict?.policy) {
        clash({ view: result.conflict, mine })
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
  /** Take their version as the starting point, with my switches on top of it or without them. */
  function settle(keep: boolean) {
    if (!theirs?.view.policy) return
    hold(theirs.view)
    change(keep ? overTheirs(theirs.view.policy.tools, theirs.mine) : {})
    clash(undefined)
    edit('tools')
    action.reset()
  }
  function saveOver() {
    if (!theirs?.view.policy) return
    const { view, mine } = theirs
    const tools = view.policy!.tools
    const changes = overTheirs(tools, mine)
    settle(true)
    if (Object.keys(changes).length) run({ action: 'tools', revision: view.revision, changes }, mine)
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
            ) : theirs?.view.policy ? (
              <div role="alertdialog" aria-label={uiText("Someone changed this rule while you were editing.")}>
                <strong>{uiText("Someone changed this rule while you were editing.")}</strong>
                <p>{conflictWords(theirs.view.policy.tools, theirs.mine)}</p>
                <div className="agent-actions left">
                  <button className="secondary" autoFocus onClick={() => settle(true)}>{uiText("Keep editing")}</button>
                  <button className="secondary" onClick={() => settle(false)}>{uiText("Reload Their Version")}</button>
                  <button className="secondary danger" disabled={locked} onClick={saveOver}>{uiText("Save Over Their Version")}</button>
                </div>
              </div>
            ) : (mode === 'tools' || mode === 'review') && policy ? (
              <>
                <p>
                  Tool changes apply to every {name} connection on this Nous account. Organization rules still
                  apply.
                </p>
                {mode === 'tools' && policy.tools.some((t) => t.org) && (
                  <Row
                    detail={uiText("Open the Connectors Admin")}
                    right={<ArrowUpRight className="muted" size={16} />}
                    action={() => void window.hq.call('external', { url: 'https://portal.nousresearch.com/connectors' }).catch(toast)}
                  >
                    {fill(policy.tools.filter((t) => t.org).length === 1 ? 'Your organisation turned %@ tool off.' : 'Your organisation turned %@ tools off.',
                      String(policy.tools.filter((t) => t.org).length))}
                  </Row>
                )}
                {mode === 'tools' && <AgentSearch value={query} change={find} label={uiText("Filter Nous tools")} />}
                {mode === 'tools' && editable && !query && !!policy.tools.length && (
                  <>
                    <Row
                      detail={uiText("Turn every tool on or off")}
                      right={
                        <Toggle
                          label={uiText("All Tools")}
                          on={allToolsOn(policy.tools, draft)}
                          change={(on) => change(setAllTools(policy.tools, draft, on))}
                        />
                      }
                    >
                      {uiText("All Tools")}
                    </Row>
                    <div className="agent-actions left">
                      <button
                        className="secondary"
                        aria-haspopup="menu"
                        aria-expanded={!!quick}
                        onClick={(e) => offer(quick ? undefined : anchor(e))}
                      >
                        {uiText("Quick Choices")}
                      </button>
                    </div>
                    {quick && (
                      <Menu
                        at={quick}
                        close={() => offer(undefined)}
                        items={quickChoices.map(([label, off]) => ({
                          label: uiText(label),
                          action: () => change(quickDraft(policy.tools, draft, off)),
                        }))}
                      />
                    )}
                  </>
                )}
                {(mode === 'review'
                  ? changes
                  : shown
                ).map((t) => (
                  <Row
                    key={t.slug}
                    detail={
                      mode === 'review'
                        ? draft[t.slug]
                          ? uiText("Enable")
                          : uiText("Disable")
                        : [facetWord(t.facet), t.org ? uiText("off by your organisation") : t.locked ? uiText("Managed by policy") : t.deprecated && uiText("deprecated"), t.description]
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
                {mode === 'tools' && !shown.length && (
                  <p>{policy.tools.length ? uiText("No tool matches these filters.") : fill('%@ brings no tools.', name)}</p>
                )}
                {mode === 'tools' && old > 0 && (
                  <button className="link" aria-expanded={retired} onClick={() => reveal(!retired)}>
                    {fill(retired ? 'Hide %@ Deprecated' : 'Show %@ Deprecated', String(old))}
                  </button>
                )}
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
