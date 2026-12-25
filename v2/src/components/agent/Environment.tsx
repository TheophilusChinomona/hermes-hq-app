import { macOrWindows } from '../../shared/computer'
import { uiText } from '../../shared/localization'
import {fill} from '../../shared/modelFallback'
import { openOutside, useHQ } from '../../store'
import {GatewayRestart,useGatewayRestart} from './GatewayRestart'
import {ChannelSetup} from './ChannelSetup'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  LockKeyhole,
  Plus,
  Radio,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import type { Channel, ChannelCatalog, EnvironmentField, EnvironmentIndex, EnvEdit } from '../../shared/agent'
import { matchWords, pretty } from '../../shared/agent'
import { Button, copy, Dialog, Feedback, Row, Section, Select, Spinner, useResource } from '../ui'
import { AgentSearch } from './Config'
import type { FeatureProps } from './AgentHub'
import { Refresh, useAction } from './Workspace'

export function Environment({ bot, query, go, protect, invalidate }: FeatureProps) {
  const host = useHQ(s=>s.host)
  const profile = bot.id
  const reveal=useRef<string|undefined>(undefined)
  useEffect(()=>()=>{
    if(reveal.current) void window.hq.call('environmentReveal',{action:'hide',ticket:reveal.current}).catch(()=>{})
  },[profile])
  const data = useResource(() => window.hq.call('agentKeys', { profile }), [profile])
  const [latest, receive] = useState<EnvironmentIndex>()
  // Add Provider names one key to open. Any other query is a search.
  const target = query?.startsWith('add/') ? query.slice(4) : undefined
  const [q, type] = useState(target ? '' : query || '')
  const [category, filter] = useState('')
  const [configured, only] = useState(false)
  const [limit, more] = useState(45)
  const [edit, start] = useState<EnvironmentField | 'add'>()
  const [name, key] = useState('')
  const [mode, change] = useState<'save' | 'remove'>('save')
  const [approval, approve] = useState(false)
  const [hasInput, entered] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const action = useAction()
  const snapshot = latest || data.value
  const fields = snapshot?.fields || []
  const categories = Array.from(new Set(fields.map((f) => f.category))).sort()
  const visible = fields
    .filter(
      (f) =>
        (!configured || f.present) &&
        (!category || category === f.category) &&
        matchWords([f.key, f.label, f.description, f.category].join(' '), q),
    )
    .sort((a, b) => Number(b.present) - Number(a.present) || a.key.localeCompare(b.key))
  const selected = typeof edit === 'object' ? edit : undefined
  const existing = fields.find((f) => f.key === name)
  const valid = /^[a-zA-Z_][a-zA-Z_0-9]{0,159}$/.test(name) && (!existing || selected === existing)
  function reset() {
    start(undefined)
    key('')
    approve(false)
    entered(false)
    change('save')
    if (input.current) input.current.value = ''
  }
  useEffect(() => {
    if (edit && hasInput) protect('key edit')
    return () => protect()
  }, [edit, hasInput, protect])
  function open(f: EnvironmentField | 'add') {
    if (f !== 'add' && f.channel) {
      go('channels', f.key)
      return
    }
    reset()
    action.reset()
    start(f)
    if (f !== 'add') key(f.key)
    document.querySelector('.agent-scroll')?.scrollTo(0, 0)
  }
  const opened = useRef(false)
  useEffect(() => {
    if (!target || opened.current || !snapshot) return
    opened.current = true
    const field = snapshot.fields.find((f) => f.key === target)
    if (field) open(field)
    else type(target)
  }, [target, snapshot])
  const apply = () =>
    void action.run(
      async () => {
        if (!snapshot || !valid || !approval) return
        const payload: EnvEdit =
          mode === 'remove'
            ? { key: name, action: 'remove', confirm: name, revision: snapshot.revision }
            : { key: name, action: 'save', value: input.current?.value || '', revision: snapshot.revision }
        if (input.current) input.current.value = ''
        entered(false)
        approve(false)
        const next = await window.hq.call('agentKeys', { profile, edit: payload })
        receive(next)
        reset()
        invalidate()
      },
      name + (mode === 'remove' ? ' removed.' : ' saved in Hermes.'),
    )
  return (
    <>
      <p className="agent-note">
        Values stay in the Hermes profile for <strong>@{profile}</strong>. HQ Bot shows whether each variable
        is set. Reveal a saved value for 20 seconds after device approval. Leaving this window hides it.
      </p>
      <Feedback {...data} />
      {action.feedback}
      {snapshot?.shared && (
        <p className="agent-banner">
          This profile links to a shared environment. Edit variables from its original profile.
        </p>
      )}
      {snapshot &&
        (edit ? (
          <div className="agent-form">
            <div className="agent-actions left">
              <button
                className="secondary"
                disabled={action.busy}
                onClick={() => {
                  reset()
                  action.reset()
                }}
              >
                <ArrowLeft size={14} />
                All variables
              </button>
            </div>
            <h3>
              <KeyRound size={16} />
              {selected?.key || 'New variable'}
            </h3>
            {selected ? (
              <p>{selected.description || selected.label || pretty(selected.category)}</p>
            ) : (
              <>
                <label>
                  {uiText("Variable name")}
                  <input
                    className="field"
                    aria-label={uiText("Variable name")}
                    value={name}
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    onChange={(e) => {
                      key(e.target.value.trim())
                      approve(false)
                    }}
                    placeholder="MY_TOOL_API_KEY"
                    autoFocus
                  />
                </label>
                {existing ? (
                  <button className="secondary" onClick={() => open(existing)}>
                    Open existing variable
                  </button>
                ) : (
                  name &&
                  !valid && (
                    <p className="danger">
                      Use letters, digits, and underscores. Start with a letter or underscore.
                    </p>
                  )
                )}
              </>
            )}
            {selected?.present && !selected.managed && !snapshot.shared && !host?.readOnly && macOrWindows(host?.platform) && (
              <button className="secondary" disabled={action.busy||hasInput}
                onClick={()=>void action.run(async()=>{
                  const ticket=crypto.randomUUID()
                  reveal.current=ticket
                  try{await window.hq.call('environmentReveal',{action:'reveal',profile,key:selected.key,revision:snapshot.revision,ticket})}
                  finally{reveal.current=undefined}
                })}>
                <LockKeyhole size={14}/>Reveal with device approval
              </button>
            )}
            {host?.readOnly ? <p>{uiText("Read-only gateway.")}</p> : selected?.managed ? (
              <p>
                <LockKeyhole size={13} /> This value is managed by Hermes or the system.
              </p>
            ) : (
              <>
                {selected?.present && (
                  <div className="agent-pills">
                    {(['save', 'remove'] as const).map((k) => (
                      <button
                        key={k}
                        aria-pressed={mode === k}
                        type="button"
                        disabled={action.busy}
                        onClick={() => {
                          change(k)
                          approve(false)
                          entered(false)
                          if (input.current) input.current.value = ''
                        }}
                      >
                        {k === 'save' ? 'Replace' : uiText("Remove")}
                      </button>
                    ))}
                  </div>
                )}
                {mode === 'save' && (
                  <label>
                    New value
                    <input
                      type="password"
                      className="field"
                      aria-label={uiText("New variable value")}
                      autoComplete="new-password"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder={uiText("Enter a value")}
                      autoFocus={!!selected}
                      disabled={action.busy}
                      ref={input}
                      onChange={(e) => {
                        entered(!!e.target.value.trim())
                        approve(false)
                      }}
                    />
                  </label>
                )}
                {mode === 'save' && selected?.url && (
                  <button type="button" className="secondary" onClick={() => openOutside(selected.url!)}>
                    <ExternalLink size={14} />{uiText('Get a Key')}
                  </button>
                )}
                <p>
                  {mode === 'remove'
                    ? 'Hermes also removes matching cached credentials. Services using this variable may stop working.'
                    : 'Hermes may also update linked credentials. A running service may need to restart.'}
                </p>
                <label className="agent-ack">
                  <input
                    type="checkbox"
                    aria-label={uiText("Confirm environment change")}
                    checked={approval}
                    disabled={action.busy || !valid || (mode === 'save' && !hasInput)}
                    onChange={(e) => approve(e.target.checked)}
                  />
                  <span>
                    {mode === 'remove' ? uiText("Remove") : uiText("Save")} {name || 'this variable'} for @{profile}
                  </span>
                </label>
                <div className="agent-actions">
                  <button
                    className="secondary"
                    disabled={action.busy}
                    onClick={() => {
                      reset()
                      action.reset()
                    }}
                  >
                    {uiText("Cancel")}
                  </button>
                  <button
                    className="primary"
                    disabled={!valid || !approval || action.busy || (mode === 'save' && !hasInput)}
                    onClick={apply}
                  >
                    {action.busy ? <Spinner /> : mode === 'remove' ? 'Remove variable' : 'Save variable'}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="agent-filters">
              <AgentSearch
                label={uiText("Search keys and environment")}
                value={q}
                change={(v) => {
                  type(v)
                  more(45)
                }}
              />
              <Select
                label={uiText("Variable category")}
                value={category}
                change={(v) => {
                  filter(v)
                  more(45)
                }}
                options={[
                  ['', uiText("All categories")],
                  ...categories.map((c) => [c, pretty(c)] as [string, string]),
                ]}
              />
              <Refresh
                label={uiText("environment")}
                refresh={() => {
                  receive(undefined)
                  data.reload()
                  action.reset()
                }}
              />
            </div>
            <div className="scope-summary">
              <small>{visible.length} variables</small>
              <button
                aria-pressed={configured}
                onClick={() => {
                  only(!configured)
                  more(45)
                }}
              >
                {configured && <Check size={12} />}Configured ({fields.filter((f) => f.present).length})
              </button>
              <button disabled={snapshot.shared||host?.readOnly} onClick={() => open('add')}>
                <Plus size={13} />
                Add variable
              </button>
            </div>
            <Section className="key-list">
              {visible.slice(0, limit).map((f) => (
                <Row
                  key={f.key}
                  icon={f.channel ? Radio : f.managed ? LockKeyhole : f.password ? KeyRound : Settings2}
                  detail={f.description || f.label || pretty(f.category)}
                  right={
                    <small className={f.present ? 'key-present' : ''}>
                      {f.present ? 'Set' : 'Unset'}
                      <ChevronRight size={14} />
                    </small>
                  }
                  action={() => open(f)}
                >
                  <code>{f.key}</code>
                </Row>
              ))}
            </Section>
            {visible.length > limit && (
              <button className="secondary agent-load" onClick={() => more((n) => n + 75)}>
                Show more variables
              </button>
            )}
            {!visible.length && <p className="agent-empty">{uiText("No matching variables.")}</p>}
            <p className="agent-copy">
              <ShieldCheck size={14} />
              Messaging platform credentials have dedicated controls in Channels.
            </p>
          </>
        ))}
    </>
  )
}

type EditorProps = FeatureProps & {
  catalog: ChannelCatalog
  channel: Channel
  back: () => void
  save: (data: ChannelCatalog) => void
  needsRestart: () => void
}
function EditChannel({ bot, catalog, channel: c, back, save, needsRestart, protect, go, invalidate, query }: EditorProps) {
  const [enabled, enable] = useState(c.enabled)
  const [clear, remove] = useState<string[]>([])
  const [keys, mark] = useState<string[]>([])
  const [review, confirm] = useState(false)
  const [all, advanced] = useState(!!c.fields.find((f) => f.key === query && f.advanced))
  const form = useRef<HTMLDivElement>(null)
  const action = useAction()
  const ready = c.fields.every(
    (f) => !f.required || (!clear.includes(f.key) && f.present) || keys.includes(f.key),
  )
  const changed = enabled !== c.enabled || !!clear.length || !!keys.length
  const readOnly = useHQ(s=>s.host?.readOnly)
  const locked = readOnly || c.shared || c.managed
  useEffect(() => {
    if (changed) protect('channel edit')
    return () => protect()
  }, [changed, protect])
  const submit = () =>
    void action.run(async () => {
      const changes: Record<string, string> = {}
      for (const input of form.current!.querySelectorAll<HTMLInputElement>('input[data-channel]')) {
        if (keys.includes(input.name) && input.value.trim()) changes[input.name] = input.value
      }
      const data = await window.hq.call('agentChannels', {
        profile: bot.id,
        edit: {
          id: c.id,
          changes,
          remove: clear,
          confirm: c.id,
          revision: catalog.revision,
          enabled: c.enabled === enabled ? undefined : enabled,
        },
      })
      invalidate()
      save(data)
    })
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" disabled={action.busy} onClick={back}>
          <ArrowLeft size={14} />
          All channels
        </button>
        <span className="spacer" />
        <small>{pretty(c.state)}</small>
      </div>
      <h3 className="agent-heading">{c.name}</h3>
      <p className="agent-note">{c.description}</p>
      {c.guide && (
        <Section>
          <Row right={<ArrowUpRight size={15} className="muted" />}
            action={() => openOutside(c.guide!)}>{uiText('Setup Guide')}</Row>
        </Section>
      )}
      {!locked&&<ChannelSetup key={bot.id+':'+c.id} profile={bot.id} platform={c.id} revision={!catalog.remote && c.enabled && c.configured ? catalog.revision : undefined} disabled={action.busy||changed} done={restart=>{invalidate();back();if(restart)needsRestart()}}/>}
      {locked && (
        <p className="agent-banner">{uiText("This channel is managed through a shared gateway or administrator.")}</p>
      )}
      {!catalog.remote && !c.fields.length && (
        <Section>
          <Row action={() => go('setup', 'gateway')}>{uiText("Open interactive gateway setup")}</Row>
        </Section>
      )}
      <div className="agent-form" hidden={review} ref={form}>
        <label className="agent-ack">
          <input
            type="checkbox"
            checked={enabled}
            disabled={locked || action.busy}
            onChange={(e) => enable(e.target.checked)}
          />
          {uiText("Enable")} {c.name}
        </label>
        {c.fields.length > 0 && (
          <small>{uiText("Leave any field blank to keep its current value. Existing values are hidden.")}</small>
        )}
        {c.fields.map((f) => (
          <div
            className="agent-secret"
            key={f.key}
            hidden={!all && f.advanced && !f.required && !keys.includes(f.key) && !clear.includes(f.key)}
          >
            <label htmlFor={'field-' + f.key}>
              {f.label || f.key}
              {f.required && ' · Required'}
            </label>
            <small>{f.description}</small>
            <code>{f.key}</code>
            <div>
              <input
                id={'field-' + f.key}
                ref={(node) => {
                  if (clear.includes(f.key) && node) node.value = ''
                }}
                autoFocus={query === f.key}
                data-channel="1"
                className="field"
                autoComplete="new-password"
                type={f.password ? 'password' : 'text'}
                autoCorrect="off"
                spellCheck={false}
                name={f.key}
                placeholder={
                  clear.includes(f.key)
                    ? 'Will be removed'
                    : f.present
                      ? 'Configured · Leave blank to keep'
                      : 'Not set'
                }
                disabled={action.busy || locked || f.locked || clear.includes(f.key)}
                onChange={(e) => {
                  const present = !!e.target.value.trim()
                  mark((prev) => [...prev.filter((k) => k !== f.key), ...(present ? [f.key] : [])])
                }}
              />
              {f.present && !locked && !f.locked && (
                <button
                  type="button"
                  className="secondary"
                  aria-label={(clear.includes(f.key) ? 'Keep ' : 'Clear ') + f.key}
                  onClick={() => {
                    mark((prev) => prev.filter((k) => k !== f.key))
                    remove((prev) =>
                      prev.includes(f.key) ? prev.filter((k) => k !== f.key) : [...prev, f.key],
                    )
                  }}
                >
                  {clear.includes(f.key) ? uiText("Keep") : <Trash2 size={14} />}
                </button>
              )}
            </div>
          </div>
        ))}
        {c.fields.some((f) => f.advanced) && (
          <button className="secondary" onClick={() => advanced(!all)}>
            {all ? uiText("Hide") : uiText("Show")} advanced fields
          </button>
        )}
        {!ready && enabled && <p>{uiText("Fill the required fields to enable this channel.")}</p>}
        <div className="agent-actions">
          <button className="secondary" disabled={action.busy} onClick={back}>
            {changed ? 'Discard edits' : uiText("Back")}
          </button>
          <button
            className="primary"
            disabled={!changed || locked || action.busy || (!ready && enabled)}
            onClick={() => {
              confirm(true)
              document.querySelector('.agent-scroll')?.scrollTo(0, 0)
            }}
          >
            Review channel changes
          </button>
        </div>
      </div>
      {review && (
        <div className="agent-form">
          <h3>
            {uiText("Apply to")} {c.name} for @{bot.id}?
          </h3>
          {c.enabled !== enabled && <p>{enabled ? uiText("Enable") : uiText("Disable")} this channel.</p>}
          {!!keys.length && <p>Set {keys.join(', ')}</p>}
          {!!clear.length && <p>{uiText("Remove")} {clear.join(', ')}</p>}
          <p>
            Hermes may immediately reconnect the channel, start accepting messages, or disconnect a running
            integration. Check who has access before applying.
          </p>
          {action.feedback}
          <div className="agent-actions">
            <button className="secondary" disabled={action.busy} onClick={() => confirm(false)}>
              Back to fields
            </button>
            <button className="primary" disabled={action.busy} onClick={submit}>
              {action.busy ? <Spinner /> : 'Apply channel changes'}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

export function PlatformSettings(props: FeatureProps) {
  const { bot, query, go } = props
  const list = useResource(() => window.hq.call('agentChannels', { profile: bot.id }), [bot.id])
  const [updated, setData] = useState<ChannelCatalog>()
  const [id, select] = useState<string>()
  const [q, type] = useState('')
  const data = updated || list.value
  const current = data?.items.find((c) =>
    id === undefined ? query && c.fields.some((f) => f.key === query) : c.id === id,
  )
  const matches =
    data?.items.filter((c) =>
      matchWords([c.name, c.id, c.description, ...c.fields.map((f) => f.key)].join(' '), q),
    ) || []
  const [review, inspect] = useState<{ name: string; revision: string }>()
  const locked = useHQ(s => s.host?.readOnly || s.status !== 'online')
  const install = useAction()
  const reload = list.reload
  const refreshPending = useRef(false)
  // Saved channels the running gateway doesn't serve yet.
  const waiting = useRef(new Map<string, string | undefined>())
  const restart = useGatewayRestart(bot.id, () => { waiting.current.clear(); setData(undefined); reload() })
  const waits = (id: string, restarts: boolean, detail?: string) => {
    if (restarts) waiting.current.set(id, detail)
    else waiting.current.delete(id)
    restart.need(waiting.current.size ? { detail: [...waiting.current.values()].find(Boolean) } : undefined)
  }
  const [blocked, explain] = useState('')
  useEffect(() => {
    function refresh() {
      if (current || review || install.busy || !refreshPending.current) return
      refreshPending.current = false
      setData(undefined)
      reload()
    }
    refresh()
    return window.hq.listen(event => {
      if (event.kind === 'serviceChanged' && event.service === 'platforms.changed' && event.profile === bot.id) {
        refreshPending.current = true
        refresh()
      }
    })
  }, [bot.id, current, review, install.busy, reload])
  const optional = data?.optional.filter((p) => matchWords([p.title, p.name, p.summary].join(' '), q)) || []
  if (current && data)
    return (
      <EditChannel
        {...props}
        key={current.id}
        catalog={data}
        channel={current}
        back={() => select('')}
        save={(result) => {
          refreshPending.current = false
          setData(result)
          select('')
          // Without its keys a restart would not start it either.
          waits(current.id, !result.needsCredentials && !result.applied, result.restartDetail)
        }}
        needsRestart={() => waits(current.id, true)}
      />
    )
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('channels')}>
          <ArrowLeft size={14} />
          {uiText("Gateway")}
        </button>
        <span className="spacer" />
        <Refresh
          label={uiText("channel catalog")}
          refresh={() => {
            setData(undefined)
            list.reload()
          }}
        />
      </div>
      <Feedback {...list} />
      {updated && (updated.needsCredentials || updated.applied) && (
        <p className="agent-banner" role="status">
          {uiText(updated.needsCredentials ? 'Add the required credentials to finish setup.' : 'Saved and applied by Hermes.')}
        </p>
      )}
      <GatewayRestart state={restart} />
      {data && (
        <>
          <AgentSearch label={uiText("Search channels and variables")} value={q} change={type} />
          <Section title={matches.length + ' messaging platforms'}>
            {matches.map((c) => (
              <Row
                key={c.id}
                icon={Radio}
                detail={c.description}
                action={() => {
                  select(c.id)
                  document.querySelector('.agent-scroll')?.scrollTo(0, 0)
                }}
                right={<small>{c.state === 'not_configured' ? 'Needs credentials' : pretty(c.state)}</small>}
              >
                {c.name}
              </Row>
            ))}
          </Section>
          {install.feedback}
          {!!optional.length && (
            <Section title={uiText("Available as plugins")}>
              {optional.map((p) => review?.name === p.name ? (
                <div key={p.name} className="agent-form">
                  <p>{uiText("Install and enable")} {p.title || p.name} ({p.name}) for @{bot.id}? Only install code you trust.</p>
                  <p>{p.summary}</p>
                  {p.disclosure && <p>{p.disclosure}</p>}
                  <button className="secondary" disabled={install.busy} onClick={() => inspect(undefined)}>{uiText("Cancel")}</button>
                  <button className="primary" disabled={locked || install.busy || p.blocked || review.revision !== data.revision}
                    onClick={() => void install.run(async () => {
                      const next = await window.hq.call('agentChannels', { profile: bot.id, edit: {
                        install: true, id: p.name, revision: review.revision, confirm: p.name, changes: {}, remove: [],
                      } })
                      inspect(undefined)
                      list.reloadWith(next)
                      setData(undefined)
                      return 'Channel plugin installed. Open the channel to finish setup.'
                    })}>{uiText("Install and enable")}</button>
                </div>
              ) : (
                <Row
                  icon={Plus}
                  key={p.name}
                  detail={[p.summary, p.blocked && p.reason].filter(Boolean).join(' · ')}
                  right={p.blocked ? <button className="secondary" aria-label={fill('Details for %@', p.title || p.name)}
                    onClick={() => explain(p.name)}>{uiText('Details')}</button> : undefined}
                  action={
                    p.blocked || locked || install.busy
                      ? undefined
                      : data.remote ? () => inspect({ name: p.name, revision: data.revision })
                      : () =>
                          go('console', /^[\w.-]+$/.test(p.name) ? '>plugins install ' + p.name : 'plugins')
                  }
                >
                  {p.title || p.name}
                </Row>
              ))}
            </Section>
          )}
          {optional.filter((p) => p.blocked && p.name === blocked).map((p) => (
            <Dialog key={p.name} header label={fill('Can’t Install %@ Here', p.title || p.name)} onClose={() => explain('')}
              footer={<button className="primary" data-focus onClick={() => explain('')}>{uiText('Done')}</button>}>
              <div className="dialog-body channel-blocked">
                <p>{p.reason || uiText('Install is blocked by gateway policy.')}</p>
                {p.command && <><p>{uiText('Run in a terminal:')}</p>
                  <Row right={<Button plain icon={Copy} size={15} label={uiText('Copy Command')} onClick={() => void copy(p.command!)} />}>
                    <code>{p.command}</code>
                  </Row></>}
              </div>
            </Dialog>
          ))}
          {!matches.length && !optional.length && <p className="agent-empty">{uiText("No matching channels.")}</p>}
        </>
      )}
    </>
  )
}
