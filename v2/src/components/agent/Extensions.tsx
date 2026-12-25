import { computerWords } from '../../computerText'
import { uiText } from '../../shared/localization'
import {ToolPolicies} from './ToolPolicies'
import {ServerOptions} from './ServerOptions'
import {ServerAccountButton} from './Shopping'
import {ServerFilters} from './ServiceSettings'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  KeyRound,
  Plus,
  Power,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  Undo2,
} from 'lucide-react'
import type { McpAction, PluginChange, PluginOption, PluginView } from '../../shared/agent'
import { matchWords, pretty } from '../../shared/agent'
import { isRemote } from '../../shared/availability'
import type { Ops } from '../../shared/types'
import { useHQ } from '../../store'
import { Button, Dialog, Feedback, Row, Section, Select, Spinner, Toggle, useResource } from '../ui'
import type { FeatureProps } from './AgentHub'
import { AgentSearch } from './Config'
import { Refresh, useAction } from './Workspace'

function Option({
  field: f,
  value,
  change,
  keys,
}: {
  field: PluginOption
  value?: boolean | string
  change: (value?: string | boolean) => void
  keys?: () => void
}) {
  const input = value ?? f.value
  const common = {
    'aria-label': f.label,
    className: 'field',
    spellCheck: false,
    value: String(input ?? ''),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(e.target.value),
  }
  return (
    <div
      className={'config-item' + (value !== undefined ? ' edited' : '') + (f.type === 'json' ? ' long' : '')}
    >
      <div className="config-copy">
        <span>
          {f.label}
          {f.required ? ' · Required' : ''}
        </span>
        <small>{f.description}</small>
        <code>{f.env || f.key}</code>
      </div>
      <div className="config-edit">
        {f.hidden || f.type === 'secret' ? (
          keys ? (
            <button className="secondary" onClick={keys}>
              <KeyRound size={14} />
              {f.present ? uiText("Configured") : uiText("Set up")}
            </button>
          ) : (
            <small>{f.present ? uiText("Configured") : uiText("Managed on the gateway")}</small>
          )
        ) : f.type === 'enum' ? (
          <Select
            label={f.label}
            options={[...new Set([String(input ?? ''), ...(f.choices || [])])]}
            value={String(input ?? '')}
            change={change}
          />
        ) : f.type === 'boolean' ? (
          <Toggle label={f.label} on={input === true} change={change} />
        ) : f.type === 'json' ? (
          <textarea {...common} rows={4} />
        ) : (
          <input {...common} type={f.type === 'number' ? 'number' : 'text'} />
        )}
        {value !== undefined && (
          <Button icon={Undo2} label={'Undo ' + f.label} size={14} plain onClick={() => change()} />
        )}
      </div>
    </div>
  )
}
export function PluginDetails({ bot, go, protect, invalidate, query }: FeatureProps) {
  const remote = useHQ((s) => isRemote(s.host))
  const key = query!.slice('plugin/'.length)
  const profile = bot.id
  const read = useResource(() => window.hq.call('pluginAction', { profile, key }), [profile, key])
  const [updated, set] = useState<PluginView>()
  const [values, edit] = useState<Record<string, string | boolean>>({})
  const [pending, review] = useState<PluginChange>()
  const [notice, inform] = useState('')
  const [refused, refuse] = useState<{ reason: string; elsewhere: boolean }>()
  const action = useAction()
  const data = updated || read.value?.plugin
  const count = Object.keys(values).length
  useEffect(() => {
    if (count) protect('plugin edit')
    return () => protect()
  }, [count, protect])
  const apply = () =>
    void action.run(async () => {
      if (!pending) return
      const force = refused?.elsewhere && pending.action === 'toggle' && !pending.enable
      const response = await window.hq.call('pluginAction', {
        profile, key, change: force ? { ...pending, force: true } : pending,
      })
      if (response.refused) return refuse(response.refused)
      refuse(undefined)
      set(response.plugin)
      review(undefined)
      edit({})
      invalidate()
      // More lists the pages of the plugins that are on.
      window.dispatchEvent(new Event('hq-gbrain-changed'))
      inform(response.restart ? 'Saved. Restart Hermes to load all changes.' : 'Plugin updated in Hermes.')
    })
  return (
    <>
      <div className="agent-actions left">
        <button className="secondary" onClick={() => go('extensions')}>
          <ArrowLeft size={14} />
          {uiText("All extensions")}
        </button>
      </div>
      <Feedback {...read} />
      {action.feedback}
      {notice && (
        <p role="status" className="agent-banner">
          {notice}
        </p>
      )}
      {data && (
        <>
          <h3 className="agent-heading">
            {data.name} · {data.version || pretty(data.source)}
          </h3>
          <p className="agent-note">{data.description || key}</p>
          {pending ? (
            <div className="agent-form">
              <h3>
                <ShieldCheck size={16} />
                {pending.action === 'toggle'
                  ? (pending.enable ? 'Enable' : 'Disable') + ' ' + data.name + '?'
                  : 'Save settings for ' + data.name + '?'}
              </h3>
              {pending.action === 'settings' && <p>{uiText("Update")} {Object.keys(pending.values).join(', ')}.</p>}
              <p>
                The change applies to @{profile} and may reload the plugin, its commands, or its servers.
                Enable only plugins you trust.
              </p>
              {refused && <p role="alert" className="error">{refused.reason}</p>}
              <div className="agent-actions">
                <button
                  className="secondary"
                  disabled={action.busy}
                  onClick={() => {
                    review(undefined)
                    refuse(undefined)
                    action.reset()
                  }}
                >
                  {uiText("Cancel")}
                </button>
                {(!refused || refused.elsewhere) && (
                  <button className={refused ? 'secondary danger' : 'primary'} disabled={action.busy} onClick={apply}>
                    {action.busy ? <Spinner /> : refused ? uiText('Turn Off Anyway') : uiText("Confirm plugin change")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <Section>
                <Row
                  icon={Power}
                  detail={data.source + ' · ' + key}
                  right={
                    <button
                      className="secondary"
                      disabled={!data.available || !!count}
                      onClick={() => {
                        inform('')
                        review({ action: 'toggle', enable: !data.enabled, revision: data.revision })
                      }}
                    >
                      {data.enabled ? uiText("Disable plugin") : uiText("Enable plugin")}
                    </button>
                  }
                >
                  {data.enabled ? uiText("Enabled") : uiText("Disabled")}
                </Row>
                {!!data.tools.length && <Row detail={data.tools.join(', ')}>{uiText("Tools")}</Row>}
                {!remote && (
                  <Row icon={SquareTerminal} action={() => go('console', 'plugins')}>
                    {data.updateAvailable ? uiText("Update available") : uiText("Manage installation")}
                  </Row>
                )}
              </Section>
              <Section title={uiText("Plugin settings")}>
                {!data.fields.length && <Row>{uiText("This plugin declares no settings.")}</Row>}
                {data.fields.map((f) => (
                  <Option
                    key={f.key}
                    field={f}
                    value={Object.hasOwn(values, f.key) ? values[f.key] : undefined}
                    keys={remote ? undefined : () => go('keys', f.env || f.key)}
                    change={(v) => {
                      inform('')
                      const next = { ...values }
                      if (v === undefined || String(v) === String(f.value ?? '')) delete next[f.key]
                      else next[f.key] = v
                      edit(next)
                    }}
                  />
                ))}
              </Section>
              {!!count && (
                <div className="agent-actions">
                  <button className="secondary" onClick={() => edit({})}>
                    {uiText("Discard")}
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      review({ action: 'settings', values, revision: data.revision })
                      document.querySelector('.agent-scroll')?.scrollTo(0, 0)
                    }}
                  >
                    {uiText("Review plugin settings")}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}

type ServiceEdit = {
  kind: 'command' | 'tiles' | 'add' | 'url' | 'remove' | 'test' | 'key'
  name: string
  requires?: string[]
}
function ConnectorDiagnostics({ profile, name }: { profile: string; name: string }) {
  const [page, show] = useState<'configuration' | 'logs'>()
  return <>
    <button className="secondary" onClick={() => show('configuration')}>{uiText("Masked configuration")}</button>
    <button className="secondary" onClick={() => show('logs')}>{uiText("Live logs")}</button>
    {page && <Dialog header label={name + ' · @' + profile} onClose={() => show(undefined)}>
      <ConnectorReadout profile={profile} name={name} action={page} />
    </Dialog>}
  </>
}

function ConnectorReadout({ profile, name, action }: { profile: string; name: string; action: 'configuration' | 'logs' }) {
  const data = useResource(async () => (await window.hq.call('mcpAccounts', { profile, name, action })).content,
    [profile, name, action], true)
  const reload = data.reload
  useEffect(() => {
    if (action !== 'logs' || data.loading) return
    const timer = window.setInterval(() => { if (!document.hidden) reload() }, data.error ? 15000 : 4000)
    return () => clearInterval(timer)
  }, [action, data.loading, data.error, reload])
  return <div className="dialog-body">
    <p>{action === 'logs' ? 'Live logs · Private lines hidden' : 'Read-only configuration · Private values hidden'}</p>
    <Feedback {...data} loading={data.loading && !data.value} />
    <pre className="agent-pre" tabIndex={0}>{data.value}</pre>
  </div>
}

export function McpServers({ bot, go, protect, invalidate,query }: FeatureProps) {
  const selected=query?.startsWith('mcp/')?query.slice(4):''
  const profile = bot.id
  const remote = useHQ((s) => isRemote(s.host))
  const list = useResource(() => window.hq.rpc(profile, 'mcp.servers.status', {}), [profile])
  const catalog = useResource(() => window.hq.rpc(profile, 'mcp.catalog', {}), [profile])
  const [q, type] = useState(selected)
  const [issues,onlyIssues]=useState(false)
  const [edit, start] = useState<ServiceEdit>()
  const [url, link] = useState('')
  const [name, title] = useState('')
  const [auth, select] = useState('none')
  const [pairs,fields]=useState<import('../../shared/agent').McpPair[]>([])
  const [cwd,folder]=useState('')
  const [client,identify]=useState('')
  const [scope,setScope]=useState('')
  const [command,setCommand]=useState('')
  const [args,setArgs]=useState('')
  const [mode,setMode]=useState('all')
  const [names,setNames]=useState('')
  const toolNames=names.split(',').map(n=>n.trim()).filter(Boolean)
  const filter=mode==='include'||mode==='exclude'?{mode:mode as 'include'|'exclude',names:toolNames}:undefined
  const [ok, agree] = useState(false)
  const [hasInput, entered] = useState(false)
  const [output, show] = useState<Ops['mcpAction'][1]>()
  const input = useRef<HTMLInputElement>(null)
  const action = useAction()
  const existing =
    list.value?.servers.filter((s) => (!issues||s.status==='failed'||s.needs_auth)&&matchWords(s.name + ' ' + s.transport + ' ' + s.status, q)) || []
  const presets =
    catalog.value?.servers.filter(
      (s) => !s.installed && matchWords([s.name, s.description, ...(s.requires || [])].join(' '), q),
    ) || []
  const refresh = () => {
    list.reload()
    catalog.reload()
  }
  const changed = !!edit && (!!url || hasInput || !!name||!!command||!!args||!!names||!!cwd||!!client||!!scope||!!pairs.length)
  useEffect(() => {
    if (changed) protect('server edit')
    return () => protect()
  }, [changed, protect])
  function change(v?: ServiceEdit) {
    start(v)
    agree(false)
    title('')
    link('')
    select('none')
    fields([]);folder('');identify('');setScope('')
    setCommand('');setArgs('');setMode('all');setNames('')
    show(undefined)
    action.reset()
    entered(false)
    document.querySelector('.agent-scroll')?.scrollTo(0, 0)
  }
  const valid =
    !!edit &&
    ok &&
    (edit.kind!=='command'||command.trim()&&name.trim())&&
    pairs.every(pair=>!!pair.key.trim()||!pair.value)&&
    (!filter||toolNames.length>0)&&
    (edit.kind !== 'url' || (url.trim() && name.trim() && (auth !== 'bearer' || hasInput))) &&
    (edit.kind !== 'remove' || name === edit.name) &&
    (edit.kind !== 'key' || hasInput)
  function submit() {
    if (!edit || !valid || action.busy) return
    const secret = input.current?.value.trim()
    if (input.current) input.current.value = ''
    entered(false)
    agree(false)
    const op: McpAction =
      edit.kind === 'tiles'
        ? { action: 'tiles', name: 'hq-tiles' }
        : edit.kind === 'add'
          ? { action: 'add', name: edit.name, preset: edit.name }
          : edit.kind === 'url'
            ? { action: 'url', name: name.trim(), url: url.trim(), oauth: auth === 'oauth', token: secret,filter,headers:pairs,clientId:client,scope }
            :edit.kind==='command'?{action:'command',name:name.trim(),command:command.trim(),args:args.split('\n').filter(Boolean),confirm:command.trim(),filter,env:pairs,cwd}
            : edit.kind === 'key'
              ? { action: 'key', name: edit.name, value: secret || '' }
              : edit.kind === 'remove'
                ? { action: 'remove', name: edit.name, confirm: name }
                : { action: 'test', name: edit.name }
    void action.run(async () => {
      const result = await window.hq.call('mcpAction', { profile, ...op })
      change()
      show(result)
      refresh()
      if (op.action !== 'test') invalidate()
    })
  }
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('extensions')}>
          <ArrowLeft size={14} />
          {uiText("Extensions")}
        </button>
        <span className="spacer" />
        {!edit && (
          <>
            <Refresh label={uiText("MCP servers")} refresh={refresh} />
            <button className="secondary" onClick={()=>change({kind:'command',name:''})}>{uiText("Add command server")}</button>
            <button className="primary" onClick={() => change({ kind: 'url', name: '' })}>
              <Plus size={14} />
              {uiText("Add server URL")}
            </button>
          </>
        )}
      </div>
      {action.feedback}
      {edit ? (
        <div className="agent-form">
          <h3>
            {edit.kind === 'tiles'
              ? 'Add Tile tools for this Bot?'
              :edit.kind==='command'?uiText("Add a command server")
              : edit.kind === 'url'
                ? uiText("Add a remote MCP server")
                : edit.kind === 'add'
                  ? 'Add ' + edit.name + ' from the catalog?'
                  : edit.kind === 'remove'
                    ? 'Remove ' + edit.name + '?'
                    : edit.kind === 'key'
                      ? 'Set API key for ' + edit.name
                      : 'Test ' + edit.name + '?'}
          </h3>
          {(edit.kind === 'url'||edit.kind==='command') && (
            <>
              <label>
                {uiText("Server name")}
                <input
                  aria-label={uiText("Server name")}
                  autoFocus
                  className="field"
                  value={name}
                  onChange={(e) => {
                    title(e.target.value)
                    agree(false)
                  }}
                  placeholder="my-tools"
                />
              </label>
              {edit.kind==='command'?<>
                <label>Executable on the gateway
                  <input className="field" value={command} onChange={e=>{setCommand(e.target.value);agree(false)}}/>
                </label>
                <label>Arguments, one per line
                  <textarea className="field" rows={4} value={args} onChange={e=>{setArgs(e.target.value);agree(false)}}/>
                </label>
                <p>Hermes may run this program with the gateway user’s access. Check the executable and every argument. Keep credentials out of these fields.</p>
              </>:<>
              <label>
                URL
                <input
                  aria-label={uiText("Server URL")}
                  className="field"
                  value={url}
                  onChange={(e) => {
                    link(e.target.value)
                    agree(false)
                  }}
                  placeholder="https://example.org/mcp"
                />
              </label>
              <p>{uiText("Use HTTPS or local HTTP. Keep credentials out of the URL.")}</p>
              {remote && <p>{uiText("Local addresses refer to the gateway. Open Server account to sign in after saving.")}</p>}
              <div className="agent-actions left">
                <span>{uiText("Authentication")}</span>
                <Select
                  label={uiText("Server authentication")}
                  value={auth}
                  change={(v) => {
                    if(v==='bearer')fields([])
                    if(v!=='oauth'){identify('');setScope('')}
                    select(v)
                    agree(false)
                    entered(false)
                  }}
                  options={[
                    ['none', uiText("None")],
                    ['oauth', 'OAuth'],
                    ['bearer', uiText("Bearer token")],
                  ]}
                />
              </div>
              </>}
            </>
          )}
          {(edit.kind==='command'||edit.kind==='url')&&<>
            <ServerOptions command={edit.kind==='command'} auth={auth} values={pairs} change={p=>{fields(p);agree(false)}}
               cwd={cwd} setCwd={v=>{folder(v);agree(false)}} client={client} identify={v=>{identify(v);agree(false)}}
               scope={scope} setScope={v=>{setScope(v);agree(false)}}/>
            <Row right={<Select label={uiText("Tool registration")} value={mode} options={[[ 'all',uiText("All tools")],['include',uiText("Only named tools")],['exclude',uiText("Except named tools")]]}
               change={value=>{setMode(value);agree(false)}}/>}>{uiText("Tool registration")}</Row>
            {mode!=='all'&&<label>Tool names
              <input className="field" value={names} placeholder={uiText("Separated by commas")} onChange={e=>{setNames(e.target.value);agree(false)}}/>
            </label>}
          </>}
          {(auth === 'bearer' || edit.kind === 'key') && (
            <input
              ref={input}
              className="field"
              type="password"
              autoComplete="new-password"
              aria-label={uiText("Server credential")}
              placeholder={uiText("Enter credential")}
              spellCheck={false}
              onChange={(e) => {
                entered(!!e.target.value.trim())
                agree(false)
              }}
            />
          )}
          {edit.kind === 'remove' && (
            <label>
              {uiText("Type")} <strong>{edit.name}</strong> to confirm
              <input
                aria-label={uiText("Confirm server name")}
                className="field"
                value={name}
                onChange={(e) => title(e.target.value)}
                autoFocus
              />
            </label>
          )}
          {edit.kind === 'tiles' && (
            <p>
              {computerWords('Hermes will run the bundled tools with Node.js on this Mac. This Bot can list, read, create and update its managed Tile files, including files you unpin. You choose what to pin.')}
            </p>
          )}
          {!!edit.requires?.length && <p>{uiText("Requires")} {edit.requires.join(', ')}</p>}
          <p>
            {edit.kind === 'remove'
              ? 'This removes the server configuration and its tools.'
              : edit.kind === 'test'
                ? 'The test connects to the server and may start a process on the Hermes host.'
                : edit.kind === 'key'
                  ? 'Hermes will store the key in the profile environment and use it with this server.'
                  : 'Servers add tools to the Bot. Some presets run local software. Add only services you trust.'}
          </p>
          <label className="agent-ack">
            <input type="checkbox" checked={ok} onChange={(e) => agree(e.target.checked)} />
            Allow this action for @{profile}
          </label>
          <div className="agent-actions">
            <button className="secondary" disabled={action.busy} onClick={() => change()}>
              {uiText("Cancel")}
            </button>
            <button className="primary" onClick={submit} disabled={action.busy || !valid}>
              {action.busy ? (
                <Spinner />
              ) : edit.kind === 'test' ? (
                'Connect and test'
              ) : edit.kind === 'key' ? (
                'Save credential'
              ) : edit.kind === 'remove' ? (
                'Remove server'
              ) : (
                'Add server'
              )}
            </button>
          </div>
        </div>
      ) : (
        <>
          {output && (
            <div className="console-output">
              <p role="status">{output.message}</p>
              {output.tools?.map((tool) => (
                <details key={tool.name} className="agent-disclosure">
                  <summary>{tool.name}</summary>
                  <p>{tool.description}</p>
                  {!!tool.hints?.length&&<small>Reported by the server · {tool.hints.join(' · ')}</small>}
                </details>
              ))}
            </div>
          )}
          <AgentSearch label={uiText("Find an MCP server")} value={q} change={type} />
          <Feedback {...list} />
          <Section title={uiText("Installed")} action={<button className="link" aria-pressed={issues} onClick={()=>onlyIssues(!issues)}>{issues?uiText("Show all"):uiText("Needs attention")}</button>}>
            {!existing.length && list.value && (
              <Row>{issues?uiText("No matching issues."):q ? uiText("No matching servers.") : uiText("No servers installed.")}</Row>
            )}
            {existing.map((s) => (
              <details key={s.name} className="agent-disclosure" open={selected===s.name||undefined}>
                <summary>
                  {s.name}
                  <small>{[pretty(s.status), s.transport, s.tools + ' tools'].join(' · ')}</small>
                </summary>
                <p>
                  {s.plugin
                    ? 'Managed by ' + s.plugin + '.'
                    : s.needs_auth
                      ? remote
                        ? 'Open Server account to sign in.'
                        : 'Sign-in required.'
                      : 'Configured for @' + profile + '.'}
                </p>
                <div className="agent-actions left">
                  <ConnectorDiagnostics profile={profile} name={s.name}/>
                  <ServerFilters profile={profile} name={s.name}/>
                  <ToolPolicies profile={profile} name={s.name}/>
                  <ServerAccountButton profile={profile} name={s.name} changed={refresh}/>
                  <button className="secondary" onClick={() => change({ kind: 'test', name: s.name })}>
                    <Search size={14} />
                    {uiText("Test connection")}
                  </button>
                  {!remote && (
                    <button className="secondary" onClick={() => go('setup', 'mcp-login')}>
                      <KeyRound size={14} />
                      {uiText("Sign in")}
                    </button>
                  )}
                  {s.source === 'config' && (
                    <>
                      <button className="secondary" onClick={() => change({ kind: 'key', name: s.name })}>
                        {uiText("Set API key")}
                      </button>
                      <button className="secondary" onClick={() => change({ kind: 'remove', name: s.name })}>
                        <Trash2 size={14} />
                        {uiText("Remove")}
                      </button>
                    </>
                  )}
                </div>
              </details>
            ))}
            {!remote && (
              <>
                <Row icon={Settings2} action={() => go('setup', 'mcp')}>
                  {uiText("Configure installed servers")}
                </Row>
                <Row icon={SquareTerminal} action={() => go('console', 'mcp')}>
                  {uiText("More MCP commands")}
                </Row>
              </>
            )}
          </Section>
          {!remote &&
            list.value &&
            !list.value.servers.some((s) => s.name === 'hq-tiles') &&
            matchWords('HQ Tile tools dashboards', q) && (
              <Section title="HQ Bot">
                <Row
                  icon={Server}
                  action={() => change({ kind: 'tiles', name: 'hq-tiles' })}
                  detail={uiText("Create and maintain native dashboards on this Mac")}
                  right={<Plus size={15} />}
                >
                  Tile tools
                </Row>
              </Section>
            )}
          <Feedback {...catalog} />
          {!!catalog.value && (
            <Section title={'Catalog · ' + presets.length}>
              {presets.map((s) => (
                <Row
                  key={s.name}
                  icon={Server}
                  detail={s.description}
                  right={<Plus size={15} />}
                  action={() => change({ kind: 'add', name: s.name, requires: s.requires })}
                >
                  {s.name}
                </Row>
              ))}
              {!presets.length && (
                <Row>
                  <Check size={14} /> No additional matches.
                </Row>
              )}
            </Section>
          )}
        </>
      )}
    </>
  )
}
