import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import {modelCatalog} from '../../shared/providerMenus'
import {
  ArrowDown,
  ArrowUp,
  Check,
  KeyRound,
  LockKeyhole,
  Network,
  PenLine,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import {
  type AdvancedData,
  type AdvancedEdit,
  type AdvancedEntry,
  type SeriesKey,
  pretty,
} from '../../shared/agent'
import { useHQ } from '../../store'
import { Button, Feedback, Row, Section, Select, Spinner, Toggle, useResource } from '../ui'
import type { FeatureProps } from './AgentHub'
import { useAction } from './Workspace'

type EditorProps = FeatureProps & {
  path: string
  data: AdvancedData
  busy: boolean
  apply: (edit: AdvancedEdit) => void
}
const info: Record<SeriesKey, [string, string]> = {
  fallback_providers: [
    'Fallback providers',
    'Hermes tries these models in order when the primary model fails.',
  ],
  'delegation.fallback_providers': [
    'Delegation fallbacks',
    'Choose whether delegated tasks use the parent policy or their own ordered list. An empty custom list turns off fallbacks.',
  ],
  'moa.presets.default.reference_models': [
    'Mixture of agents',
    'Reference models in the default preset each contribute a response. Each call may incur charges.',
  ],
  'gateway.profile_routes': [
    'Messaging routes',
    'Choose which Bot receives a channel message. More specific routes take precedence. A route without filters matches the whole platform.',
  ],
}
export function Advanced(props: FeatureProps) {
  const path = props.query!.slice('field/'.length)
  const profile = props.bot.id
  const source = useResource(() => window.hq.call('agentAdvanced', { profile, key: path }), [profile, path])
  const [saved, receive] = useState<AdvancedData>()
  const action = useAction()
  const data = saved || source.value
  const apply = (edit: AdvancedEdit) =>
    void action.run(async () => {
      const next = await window.hq.call('agentAdvanced', { profile, key: path, edit })
      receive(next)
      props.invalidate()
      document.querySelector('.agent-scroll')?.scrollTo(0, 0)
    }, 'Saved in Hermes. Start a new session or restart the affected service to pick up changes.')
  return (
    <>
      <p className="agent-note">
        <strong>@{profile}</strong> · <code>{path}</code>
      </p>
      <Feedback {...source} />
      {action.feedback}
      {data &&
        (data.managed ? (
          <p className="agent-banner">
            <LockKeyhole size={14} />{' '}
            {data.legacy
              ? 'A legacy fallback is also configured. Use Hermes fallback setup to reconcile it.'
              : data.shared
                ? 'This Bot uses a shared environment. Edit credentials in its original profile.'
                : 'Hermes manages this setting. Open it from its original profile or contact the administrator.'}
          </p>
        ) : data.entries ? (
          <Sequence {...props} key={data.revision} path={path} data={data} busy={action.busy} apply={apply} />
        ) : (
          <Masked {...props} key={data.revision} path={path} data={data} busy={action.busy} apply={apply} />
        ))}
      {data?.variable && (
        <Section>
          <Row icon={KeyRound} action={() => props.go('keys', data.variable)}>
            {uiText("Manage")} {data.variable}
          </Row>
        </Section>
      )}
      {path === 'fallback_providers' && (
        <Section>
          <Row
            icon={Network}
            detail={uiText("Include custom endpoints or reconcile legacy entries")}
            action={() => props.go('setup', 'fallback')}
          >
            Add a fallback in Hermes
          </Row>
        </Section>
      )}
      {path === 'moa.presets.default.reference_models' && (
        <Section>
          <Row icon={Network} action={() => props.go('setup', 'moa')}>
            Configure the full mixture in Hermes
          </Row>
        </Section>
      )}
      {action.error && (
        <div className="agent-actions left">
          <button
            className="secondary"
            onClick={() => {
              action.reset()
              receive(undefined)
              source.reload()
            }}
          >
            Discard and reload
          </button>
        </div>
      )}
    </>
  )
}

function Masked({ bot, path, data, apply, busy, protect }: EditorProps) {
  const launcher = path === 'plugins.host.launcher'
  const [review, show] = useState(false)
  const [filled, entered] = useState(false)
  const [reset, clear] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const label = launcher ? 'Launcher arguments' : data.variable ? 'New API key' : 'New container key'
  const title = launcher
    ? 'Plugin host launcher'
    : data.variable
      ? pretty(path.split('.').at(-2)!) + ' API key'
      : 'Shared Docker container key'
  useEffect(() => {
    if (filled || reset) protect('key edit')
    return () => protect()
  }, [filled, reset, protect])
  function submit() {
    if (!review || busy) return
    const req = { confirm: path, revision: data.revision }
    if (reset) apply({ ...req, action: 'reset' })
    else apply({ ...req, action: 'replace', value: input.current?.value || '' })
    if (input.current) input.current.value = ''
    show(false)
    entered(false)
    clear(false)
  }
  return (
    <div className="agent-form">
      <h3>
        <ShieldCheck size={16} />
        {title}
      </h3>
      <p>
        {data.present
          ? 'This Bot has an override. Its current value stays hidden.'
          : 'No override is stored for this Bot.'}
      </p>
      <p>
        {launcher
          ? 'The launcher runs every time Hermes starts a plugin host. Only use a trusted sandbox runner. Enter the executable and arguments as a JSON string array.'
          : data.variable
            ? 'Hermes stores the new key as ' +
              data.variable +
              ' in this profile’s environment. This replaces that variable for every service that uses it. The setting stores a reference.'
            : 'Bots that use the same key can share a running Docker container, including its files. Hermes saves this identifier in the profile configuration.'}
      </p>
      {data.present && (
        <div className="agent-pills">
          {[false, true].map((flag) => (
            <button
              key={String(flag)}
              disabled={busy || review}
              aria-pressed={reset === flag}
              onClick={() => {
                if (input.current) input.current.value = ''
                clear(flag)
                entered(false)
              }}
            >
              {flag ? 'Clear override' : 'Replace'}
            </button>
          ))}
        </div>
      )}
      {reset ? (
        <p>
          Clearing the override restores Hermes defaults.
          {data.variable
            ? ' The environment variable stays in place. Remove it separately in Keys & environment if you no longer need it.'
            : ''}
        </p>
      ) : (
        <label>
          {label}
          <input
            type={launcher ? 'text' : 'password'}
            className="field"
            aria-label={label}
            autoComplete="new-password"
            autoCorrect="off"
            spellCheck={false}
            ref={input}
            disabled={busy || review}
            placeholder={launcher ? '["/path/to/sandbox-runner", "--flag"]' : 'Enter a new value'}
            onChange={(e) => entered(!!e.currentTarget.value.trim())}
          />
        </label>
      )}
      {review && (
        <p>
          {uiText("Confirm")} {reset ? 'clearing' : 'changing'} <strong>{title}</strong> for <strong>@{bot.id}</strong>.
          Other clients using this profile will see the change.
        </p>
      )}
      <div className="agent-actions">
        {review && (
          <button className="secondary" disabled={busy} onClick={() => show(false)}>
            {uiText("Back")}
          </button>
        )}
        <button
          className="primary"
          disabled={busy || (!filled && !reset)}
          onClick={() => (review ? submit() : show(true))}
        >
          {busy ? <Spinner /> : review ? 'Confirm setting' : 'Review setting'}
        </button>
      </div>
    </div>
  )
}

type DraftEntry = { id?: number; values: AdvancedEntry; extended?: boolean }
function Sequence({ bot, path, data, busy, protect, apply, local }: EditorProps) {
  const [title, detail] = info[path as SeriesKey]
  const routing = path === 'gateway.profile_routes'
  const delegation = path === 'delegation.fallback_providers'
  const [inherit, policy] = useState(!!data.inherited)
  const original = data.entries!.map((row, id) => ({ ...row, id }))
  const [rows, update] = useState<DraftEntry[]>(original)
  const [editing, edit] = useState<number>()
  const [review, show] = useState(false)
  const [fields, type] = useState<AdvancedEntry>({})
  const dirty = JSON.stringify(rows) !== JSON.stringify(original) || inherit !== !!data.inherited
  const bots = useHQ((s) => (local ? s.localBots : s.bots))
  const providers = useResource(
    () =>
      !local && !routing && editing !== undefined
        ? window.hq.rpc(bot.id, 'model.options', { include_unconfigured: true, picker_usage: false })
        : Promise.resolve(undefined),
    [bot.id, routing, editing !== undefined],
  )
  const menus=useHQ(s=>s.prefs.providerPrefs)
  const choices = modelCatalog(menus,providers.value?.providers??[],String(fields.provider||''),String(fields.model||''))
  const modelList = choices.find((item) => item.slug === fields.provider)?.models || []
  const valid = routing
    ? !!(String(fields.platform || '').trim() && fields.profile)
    : !!(String(fields.provider || '').trim() && String(fields.model || '').trim())
  const added = rows.filter((r) => r.id === undefined).length
  const removed = original.filter((r) => !rows.some((current) => current.id === r.id))
  const set = (k: string, v: string | boolean) => type((old) => ({ ...old, [k]: v }))
  useEffect(() => {
    if (dirty || editing !== undefined) protect('setting edit')
    return () => protect()
  }, [dirty, editing, protect])
  function begin(i: number) {
    type(rows[i]?.values ?? (routing ? { enabled: true, profile: bot.id } : {}))
    edit(i)
  }
  function move(index: number, to: number) {
    const copy = [...rows]
    copy.splice(to, 0, ...copy.splice(index, 1))
    update(copy)
  }
  function done() {
    if (editing === undefined || !valid) return
    const copy = [...rows]
    const values = Object.fromEntries(
      Object.entries(fields)
        .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])
        .filter(([, v]) => v !== ''),
    )
    copy[editing] = { values }
    update(copy)
    edit(undefined)
  }
  function input(k: string, label: string, list?: string) {
    return (
      <label key={k}>
        {label}
        <input
          className="field"
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          list={list}
          value={String(fields[k] ?? '')}
          onChange={(e) => set(k, e.currentTarget.value)}
          maxLength={512}
        />
      </label>
    )
  }
  function save() {
    if (!dirty || !review || busy) return
    apply({
      action: 'list',
      confirm: path,
      revision: data.revision,
      inherit: delegation && inherit,
      entries: rows.map((r) => r.id ?? r.values),
    })
  }
  const entryLabel = (v: AdvancedEntry) =>
    routing
      ? String(v.name || v.platform || 'Route') + ' → @' + (v.profile || 'Bot')
      : String(v.model || 'Custom model')
  return (
    <>
      <p className="agent-note">{detail}</p>
      {delegation && (
        <div className="agent-pills">
          {[true, false].map((v) => (
            <button
              key={String(v)}
              disabled={busy || review || editing !== undefined}
              aria-pressed={v === inherit}
              onClick={() => {
                policy(v)
                update(v ? [] : original)
              }}
            >
              {v ? 'Use parent policy' : 'Custom list'}
            </button>
          ))}
        </div>
      )}
      <Section title={title}>
        {rows.map((entry, i) => {
          const v = entry.values
          const summary = routing
            ? [
                v.platform,
                ...['guild_id', 'chat_id', 'thread_id', 'user_id', 'bot_profile']
                  .filter((k) => v[k])
                  .map((k) => pretty(k) + ' ' + v[k]),
                v.enabled === false ? 'Off' : 'On',
              ]
            : [v.provider]
          if (entry.extended) summary.push('Additional settings preserved')
          return (
            <Row
              key={i}
              detail={summary.filter(Boolean).join(' · ')}
              right={
                !review && editing === undefined ? (
                  <div className="sequence-buttons">
                    <Button
                      plain
                      label={'Move up ' + (i + 1)}
                      disabled={!i}
                      size={14}
                      icon={ArrowUp}
                      onClick={() => move(i, i - 1)}
                    />
                    <Button
                      plain
                      label={'Move down ' + (i + 1)}
                      disabled={i === rows.length - 1}
                      size={14}
                      icon={ArrowDown}
                      onClick={() => move(i, i + 1)}
                    />
                    {!entry.extended && (
                      <Button
                        plain
                        label={'Edit entry ' + (i + 1)}
                        size={14}
                        icon={PenLine}
                        onClick={() => begin(i)}
                      />
                    )}
                    <Button
                      plain
                      label={'Remove entry ' + (i + 1)}
                      size={14}
                      icon={Trash2}
                      onClick={() => update(rows.filter((_, n) => n !== i))}
                    />
                  </div>
                ) : undefined
              }
            >
              {i + 1}. {entryLabel(v)}
            </Row>
          )
        })}
        {!rows.length && (
          <Row>
            {delegation && inherit
              ? 'Using parent fallbacks.'
              : routing
                ? 'No routes.'
                : 'No models selected.'}
          </Row>
        )}
      </Section>
      {editing !== undefined ? (
        <div className="agent-form">
          <h3>{routing ? 'Messaging route' : 'Model route'}</h3>
          {routing ? (
            <>
              <div className="sequence-fields">
                {input('name', 'Name (optional)')}
                {input('platform', 'Platform ID', 'platform-ids')}
                <datalist id="platform-ids">
                  {['telegram', 'discord', 'slack', 'whatsapp', 'signal', 'matrix'].map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
                <label>
                  {uiText("Destination Bot")}
                  <Select
                    label={uiText("Destination Bot")}
                    value={String(fields.profile)}
                    change={(v) => set('profile', v)}
                    options={bots.filter((b) => !b.members).map((b) => [b.id, b.name + ' · @' + b.id])}
                  />
                </label>
                <div className="agent-actions left">
                  {uiText("Enabled")}
                  <Toggle
                    label={uiText("Route enabled")}
                    on={fields.enabled !== false}
                    change={(v) => set('enabled', v)}
                  />
                </div>
                {['guild_id', 'chat_id', 'thread_id', 'user_id', 'bot_profile'].map((k) =>
                  input(k, pretty(k) + ' (optional)'),
                )}
              </div>
              <p>{uiText("Blank filters apply to all messages on this platform. Choose the destination carefully.")}</p>
            </>
          ) : (
            <>
              <div className="sequence-fields">
                {input('provider', 'Provider ID', 'provider-ids')}
                {input('model', 'Model ID', 'model-ids')}
              </div>
              <datalist id="provider-ids">
                {choices.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name}
                  </option>
                ))}
              </datalist>
              <datalist id="model-ids">
                {modelList.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
              <small>
                Use the provider and model IDs from Hermes. Saving does not check credentials or call a model.
              </small>
            </>
          )}
          <div className="agent-actions">
            <button className="secondary" onClick={() => edit(undefined)}>
              {uiText("Cancel")}
            </button>
            <button className="primary" disabled={!valid} onClick={done}>
              <Check size={13} />
              Keep entry
            </button>
          </div>
        </div>
      ) : (
        <>
          {review && (
            <div className="agent-form">
              <h3>Review changes for @{bot.id}</h3>
              <p>
                {added} added or replaced · {removed.length} removed or replaced. Hermes will use the order
                above.
              </p>
              {!!removed.length && (
                <p>
                  Removed entries{'\n'}
                  {removed
                    .map((e) => entryLabel(e.values) + (e.extended ? ' (including additional settings)' : ''))
                    .join('\n')}
                </p>
              )}
              {routing && (
                <p>
                  This can redirect incoming messages and files to another Bot. Check the platform and filters
                  before saving.
                </p>
              )}
            </div>
          )}
          <div className="agent-actions">
            {!review && !(delegation && inherit) && (
              <button className="secondary" onClick={() => begin(rows.length)}>
                <Plus size={14} />
                {routing ? 'Add route' : 'Add model'}
              </button>
            )}
            {dirty && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  if (review) show(false)
                  else {
                    update(original)
                    policy(!!data.inherited)
                  }
                }}
              >
                {review ? uiText("Back") : uiText("Discard")}
              </button>
            )}
            {dirty && (
              <button
                className="primary"
                disabled={busy || (path.startsWith('moa.') && !rows.length)}
                onClick={() => (review ? save() : show(true))}
              >
                {busy ? <Spinner /> : review ? 'Save list to Hermes' : 'Review list'}
              </button>
            )}
          </div>
        </>
      )}
    </>
  )
}
