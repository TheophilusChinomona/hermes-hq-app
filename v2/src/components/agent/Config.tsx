import { uiText } from '../../shared/localization'
import {BrowserWarnings} from '../BrowserPolicy'
import {browserAccess,browserFixes} from '../../shared/browserPolicy'
import { EffortControl } from '../ModelControls'
import {ContextWindow} from './ContextWindow'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  ArrowLeft,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Columns3,
  Cpu,
  Database,
  Globe,
  Layers,
  LockKeyhole,
  MessageSquare,
  Monitor,
  Network,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  activeTerminalSetting,
  agentResults,
  categories,
  categoryOf,
  displayValue,
  fieldLabel,
  matchField,
  matchWords,
  pages,
  settingsPageLabels,
  offlinePages,
  parseSetting,
  pretty,
  type AgentConfig,
  type AgentField,
  type AgentNavigate,
  type Category,
  type SettingDraft,
  type SettingValue,
} from '../../shared/agent'
import { Button, Feedback, Row, Section, Select, Spinner, Toggle } from '../ui'
import { errorText } from '../../shared/identity'
import { settingChoice, settingHelp } from '../../shared/hermesSettings'

const symbols: Record<Category, LucideIcon> = {
  models: Cpu,
  behavior: Bot,
  memory: Brain,
  delegation: Network,
  auxiliary: Layers,
  workspace: Terminal,
  safety: ShieldCheck,
  browser: Globe,
  voice: AudioLines,
  tools: Puzzle,
  channels: MessageSquare,
  routines: Clock3,
  sessions: Database,
  appearance: Monitor,
  system: Settings2,
  other: SlidersHorizontal,
}
const explanations: Record<string, string> = {
  'kanban.dispatch_profiles':
    'Choose which profiles can claim tasks. Automatic allows all existing profiles. An empty list allows none.',
  'proxy.upstream_deny_cidrs':
    'Networks that the proxy cannot reach. Automatic uses the built-in restrictions. An empty list disables these restrictions.',
  'local_runtime.detect_ports': 'Local ports Hermes checks for an installed model server.',
  'monitoring.gateway_health_export.resource_attributes.service.name':
    'Service name included in OpenTelemetry gateway reports.',
  'monitoring.gateway_health_export.resource_attributes.deployment.environment.name':
    'Environment label included in gateway reports.',
  'voice.input_device': 'Input device name or index. Leave blank for the system default.',
  'voice.output_device': 'Output device name or index. Leave blank for the system default.',
  'wake_word.input_device': 'Microphone for wake words. Leave blank for the system default.',
  'agent.disabled_toolsets': 'Toolsets this profile excludes from normal availability.',
  'browser.use_real_profile':'Use a snapshot of the host’s default Chromium profile, including existing sign-ins.',
  'browser.auto_local_for_private_urls':'Open private and local addresses on the gateway computer when using a cloud browser.',
  'browser.allow_private_urls':'Allow private destinations in supported remote browsers.',
  'terminal.backend': 'Where the Bot runs tools. Changing this can affect file and network access.',
  'terminal.docker_volumes':
    'Folders mounted into the container. Check sharing and write permissions before saving.',
  'terminal.docker_forward_env': 'Environment variable names to make available in the container.',
  'terminal.env_passthrough': 'Environment variable names forwarded to command sessions.',
  'terminal.shell_init_files': 'Shell startup files to read when the terminal starts.',
  'skills.external_dirs': 'Additional locations for skills. Only add directories you trust.',
  'skills.auto_load': 'Skills to make available automatically in a new session.',
  'gateway.profile_routes': 'Send incoming messages to a Bot based on platform, channel or sender.',
  'gateway.media_delivery_allow_dirs': 'Folders from which Bots can send files to messaging platforms.',
  command_allowlist: 'Commands on this list may run without a separate approval.',
  'agent.max_turns': 'Maximum steps per request. Leave blank to use the Hermes limit.',
  'memory.memory_enabled': 'Include the Bot’s saved notes in new conversations.',
  'memory.user_profile_enabled': 'Include what this Bot knows about you in new conversations.',
  'memory.write_approval': 'Ask before letting the agent change a saved note.',
  'memory.memory_char_limit': 'Total space available for Bot notes, in characters.',
  'memory.user_char_limit': 'Total space available for your profile, in characters.',
  'compression.threshold': 'Start compressing when this fraction of the context is used.',
  'compression.target_ratio': 'Fraction of the context to keep after compression.',
  'sessions.auto_archive': 'Archive inactive chats automatically. Pinned chats stay available. Nothing is deleted.',
  'sessions.auto_archive_days': 'Days without activity before Hermes archives a chat. Use at least one day.',
  'terminal.cwd': 'Default working directory for tools and new sessions.',
  'agent.image_input_mode': 'Automatic follows model support. Native sends images directly to the model. Text uses a description.',
  'desktop.repo_scan_enabled': 'Let Hermes discover projects in the folders you choose.',
  'desktop.repo_scan_roots': 'Search these folders on the gateway computer for projects.',
  'desktop.repo_scan_exclude_paths': 'Skip these folders during project discovery.',
  'terminal.persistent_shell': 'Keep shell state between commands in a session.',
  'code_execution.mode': 'Choose how Hermes limits code execution to the current project.',
  'checkpoints.enabled': 'Let Hermes keep snapshots for recovery.',
  'checkpoints.retention_days': 'Number of days before old snapshots are eligible for cleanup.',
  'security.allow_private_urls': 'Allow supported tools to reach private addresses on the gateway’s network.',
  'security.redact_secrets': 'Hide recognized secrets in supported output.',
  'approvals.mcp_reload_confirm': 'Ask before reloading MCP tools.',
  'agent.clarify_timeout': 'Seconds Hermes waits for a response to a clarification.',
  'display.show_reasoning': 'Show reasoning where the selected model and client support it.',
  'display.prompt_suggestions': 'Show a likely next message in an empty draft. Each suggestion uses one extra model request.',
  'approvals.mode': 'Manual asks for approval. Smart uses the configured reviewer. Off skips prompts.',
  'approvals.timeout': 'Seconds to wait for approval.',
  'approvals.shared_chat_always': 'Let approvers in a group save an approval for later. Off keeps it to the chat.',
  'cron.proactive': 'Bots may offer to schedule something they notice would help. You still approve each job.',
  'privacy.private_account_usage': 'Hide plan, spend and reset times when someone asks for them in a group.',
  model_context_length: 'Enter a token limit, or 0 to let Hermes detect the model’s context window.',
  'agent.service_tier': 'Preferred service tier. Some providers charge more for faster responses.',
  'agent.reasoning_effort': 'Choose how much effort supported models spend on a request.',
  ...settingHelp,
}
const blocked = {
  protected: 'The saved value stays hidden. Use the dedicated setup to replace it.',
  reference: 'This value is protected or uses an environment reference. Edit it at its source.',
  managed: 'Managed by your administrator.',
  special: 'Use the dedicated editor to keep the rest of this configuration intact.',
  unknown: 'Hermes stores this setting as a structured record. Use its dedicated controls.',
}
export type Drafts = Record<string, SettingDraft>
const has = (map: Drafts, key: string) => Object.hasOwn(map, key)
export const equalValues = (a: SettingValue | undefined, b: SettingValue | undefined) =>
  JSON.stringify(a) === JSON.stringify(b)

export function useConfig(profile: string, active: boolean) {
  const [data, success] = useState<AgentConfig>()
  const [error, fail] = useState('')
  const [loading, wait] = useState(false)
  const [rev, reload] = useState(0)
  const [drafts, setDrafts] = useState<Drafts>({})
  const [saving, busy] = useState(false)
  const [notice, inform] = useState('')
  const [conflicts, warn] = useState<string[]>([])
  useEffect(() => {
    if (!active || data || error) return
    let live = true
    wait(true)
    window.hq
      .call('agentConfig', { profile })
      .then((result) => {
        if (live) success(result)
      })
      .catch((e) => {
        if (live) fail(errorText(e))
      })
      .finally(() => {
        if (live) wait(false)
      })
    return () => {
      live = false
    }
  }, [profile, active, rev, data, error])
  const changed = (data?.fields || []).filter((f) => has(drafts, f.key))
  function stage(f: AgentField, draft?: SettingDraft) {
    inform('')
    warn((old) => old.filter((k) => k !== f.key))
    setDrafts((old) => {
      const next = { ...old }
      if (!draft || (!draft.error && equalValues(f.value, draft.value))) delete next[f.key]
      else next[f.key] = draft
      return next
    })
  }
  function discard() {
    setDrafts({})
    warn([])
    inform('')
  }
  function refresh() {
    if (!changed.length) {
      fail('')
      success(undefined)
      inform('')
      reload((i) => i + 1)
      return
    }
    busy(true)
    window.hq
      .call('agentConfig', { profile })
      .then((result) => {
        const next = { ...drafts }
        const clash: string[] = []
        for (const f of changed) {
          const now = result.fields.find((i) => i.key === f.key)
          if (!now || now.disabled) {
            delete next[f.key]
            continue
          }
          if (equalValues(now.value, next[f.key].value) && !next[f.key].error) delete next[f.key]
          else if (!equalValues(now.value, f.value) || conflicts.includes(f.key)) clash.push(f.key)
        }
        success(result)
        setDrafts(next)
        warn(clash)
        fail('')
        inform(
          clash.length
            ? 'Another client changed a setting. Choose which value to keep.'
            : 'Reloaded the latest settings. Review any remaining edits.',
        )
      })
      .catch((e) => fail(errorText(e)))
      .finally(() => busy(false))
  }
  async function save() {
    if (!data || saving || !changed.length || conflicts.length || changed.some((f) => drafts[f.key].error))
      return false
    busy(true)
    fail('')
    inform('')
    try {
      const response = await window.hq.call('agentUpdate', {
        profile,
        revision: data.revision,
        changes: Object.fromEntries(changed.map((f) => [f.key, drafts[f.key].value])),
      })
      success(response)
      discard()
      inform('Saved in Hermes. Some changes take effect in a new session or after a gateway restart.')
      return true
    } catch (e) {
      fail(errorText(e))
      return false
    } finally {
      busy(false)
    }
  }
  return {
    profile,
    data,
    loading,
    saving,
    error,
    refresh,
    stage,
    drafts,
    changed,
    discard,
    save,
    notice,
    conflicts,
    clearNotice: () => inform(''),
  }
}
type ConfigState = ReturnType<typeof useConfig>
export function AgentSearch({
  value,
  change,
  label,
  focus = false,
}: {
  value: string
  change: (s: string) => void
  label: string
  focus?: boolean
}) {
  return (
    <label className="search-field">
      <Search size={16} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        autoComplete="off"
        autoFocus={focus}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            change('')
          }
        }}
      />
      {value && <Button plain label={uiText("Clear search")} size={14} icon={X} onClick={() => change('')} />}
    </label>
  )
}
function ListItems({
  field,
  value,
  draft,
  update,
}: {
  field: AgentField
  value: SettingValue | undefined
  draft?: SettingDraft
  update: (change: SettingDraft) => void
}) {
  const ports = field.key === 'local_runtime.detect_ports'
  const original = Array.isArray(field.value) ? field.value : []
  const bulkOnly =
    original.length > 100 ||
    original.some((v) => (ports ? typeof v !== 'number' : typeof v !== 'string' || v.includes('\n')))
  const [mode, choose] = useState<'items' | 'json'>(bulkOnly || draft?.raw !== undefined ? 'json' : 'items')
  const list = useRef<HTMLDivElement>(null)
  const label = fieldLabel(field.key)
  const items = Array.isArray(value) ? value : []
  const type = (rows: (string | number | boolean)[]) => {
    let error: string | undefined
    if (ports && rows.some((row) => !/^\d+$/.test(String(row)) || Number(row) < 1 || Number(row) > 65535))
      error = 'Use port numbers from 1 to 65535.'
    else if (rows.some((row) => !String(row).trim())) error = 'Fill in or remove the empty item.'
    update({ value: ports && !error ? rows.map(Number) : rows, error })
  }
  function add() {
    flushSync(() => type([...items, '']))
    list.current?.querySelectorAll('input')[items.length]?.focus()
  }
  const raw = draft?.raw ?? (value == null ? '' : JSON.stringify(items, null, 2))
  const json = bulkOnly || mode === 'json'
  return (
    <div className="setting-list" ref={list}>
      {json ? (
        <textarea
          className="field"
          aria-label={label + ' JSON'}
          spellCheck={false}
          value={raw}
          rows={4}
          placeholder={field.original === null ? uiText("Automatic") : '[]'}
          onChange={(e) => {
            const text = e.target.value
            update(
              !text.trim() && field.original === null
                ? { value: null, raw: text }
                : parseSetting(field, text),
            )
          }}
        />
      ) : (
        <>
          {items.map((item, i) => (
            <div className="setting-list-row" key={i}>
              <input
                type="text"
                className="field"
                aria-label={label + ' item ' + (i + 1)}
                inputMode={ports ? 'numeric' : 'text'}
                value={String(item)}
                spellCheck={false}
                placeholder={ports ? 'Port number' : uiText("Enter a value")}
                onChange={(e) => {
                  const rows = [...items]
                  rows[i] = e.currentTarget.value
                  type(rows)
                }}
              />
              <Button
                plain
                label={'Remove ' + label + ' item ' + (i + 1)}
                icon={X}
                size={14}
                onClick={() => type(items.filter((_, n) => n !== i))}
              />
            </div>
          ))}
          {!items.length && <small>{value === null ? uiText("Automatic") : 'Empty list'}</small>}
        </>
      )}
      <div className="agent-actions left">
        {!json && (
          <button className="secondary" aria-label={'Add item to ' + label} onClick={add}>
            <Plus size={14} />
            Add item
          </button>
        )}
        {!bulkOnly && (
          <button
            className="secondary"
            disabled={!!draft?.error}
            onClick={() => choose(json ? 'items' : 'json')}
          >
            {json ? 'Edit items' : 'Edit JSON'}
          </button>
        )}
        {value === null && (
          <button className="secondary" onClick={() => type([])}>
            Use empty list
          </button>
        )}
      </div>
    </div>
  )
}

function Entry({ f, config, go }: { f: AgentField; config: ConfigState; go: AgentNavigate }) {
  const key = f.key
  const label = uiText(fieldLabel(key))
  const draft = config.drafts[key]
  const value = draft ? draft.value : f.value
  const update = (v: SettingDraft) => config.stage(f, v)
  const reset = f.original !== undefined && !equalValues(f.original, value)
  const detail =
    uiText(explanations[key] ?? '') ||
    (!f.description.includes('→') && f.description.toLowerCase() !== label.toLowerCase() ? f.description : '')
  const text = draft?.raw ?? (Array.isArray(value) ? JSON.stringify(value, null, 2) : String(value ?? ''))
  const scale = key === 'agent.reasoning_effort' && f.kind === 'select' && !f.disabled && !!f.options?.length
  const multiline =
    key==='model_context_length'||scale ||
    f.kind === 'list' ||
    (f.kind === 'string' &&
      (String(f.value ?? '').length > 62 ||
        String(f.value ?? '').includes('\n') ||
        key.endsWith('instructions')))
  const props = {
    'aria-label': label,
    className: 'field',
    value: text,
    placeholder: f.original === null ? 'Automatic' : 'Default',
    spellCheck: false,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update(parseSetting(f, e.target.value)),
  }
  const options = f.options || []
  const choice = String(value ?? '')
  function manage() {
    if (key === 'toolsets') return go('setup', 'tools')
    if (key.startsWith('dashboard.basic_auth.')) return go('setup', 'dashboard')
    if (key === 'plugins.host.launcher') return go('extensions', 'field/' + key)
    if (key === 'gateway.profile_routes') return go('channels', 'field/' + key)
    if (key.includes('fallback_providers') || key === 'moa.presets.default.reference_models')
      return go('model', 'field/' + key)
    if (
      f.disabled === 'protected' &&
      (key.endsWith('.api_key') || key === 'terminal.docker_shared_container_key')
    )
      return go('keys', 'field/' + key)
    if (f.disabled === 'protected' || f.disabled === 'reference') return go('keys')
    go('setup', 'help/config')
  }
  return (
    <div
      className={'config-item' + (draft ? ' edited' : '') + (multiline && !f.disabled ? ' long' : '')}
      tabIndex={-1}
      data-key={key}
    >
      <div className="config-copy">
        <span>
          {!scale && label}
          {draft && <span className="edit-mark" aria-label={uiText("Modified")} />}
        </span>
        {detail && <small>{detail}</small>}
        {f.disabled && <small>{blocked[f.disabled]}</small>}
        <code title={key}>{key}</code>
        {draft?.error && (
          <small className="danger" role="alert">
            {draft.error}
          </small>
        )}
      </div>
      <div className="config-edit">
        {f.disabled ? (
          f.disabled === 'managed' ? (
            <LockKeyhole size={15} aria-label={uiText("Managed")} />
          ) : key === 'model' ? (
            <button className="secondary" onClick={() => go('model')}>
              {value || uiText("Choose model")} <ArrowUpRight size={14} />
            </button>
          ) : (
            <button className="secondary" onClick={manage}>
              <LockKeyhole size={13} />
              {f.disabled === 'protected' ? 'Setup' : uiText("Manage")}
            </button>
          )
        ) : (
          <>
            {key==='model_context_length'?<ContextWindow profile={config.profile} text={draft?text:text||'0'} label={label} update={update}
              compression={()=>go('settings','compression')}/>:scale ? (
              <EffortControl
                value={choice}
                profileOptions={options.includes(choice) ? options : [choice, ...options]}
                disabled=""
                change={(v) => update({ value: !v && f.original === null ? null : v })}
              />
            ) : f.kind === 'boolean' && value != null ? (
              <Toggle label={label} on={value === true} change={(v) => update({ value: v })} />
            ) : f.kind === 'boolean' ? (
              <Select
                label={label}
                value=""
                options={[
                  ['', uiText("Automatic")],
                  ['on', uiText("On")],
                  ['off', uiText("Off")],
                ]}
                change={(v) => update({ value: v === 'on' })}
              />
            ) : f.kind === 'select' ? (
              <Select
                label={label}
                value={choice}
                change={(v) => update({ value: !v && f.original === null ? null : v })}
                options={[...new Set([...(options.includes(choice) ? [] : [choice]), ...options])].map(
                  (v) => [v, uiText(settingChoice(f, v) ?? '') || (key === 'agent.image_input_mode'
                    ? ({ auto: 'Automatic', native: 'Native images', text: 'Text descriptions' } as Record<string, string>)[v] || v
                    : key === 'code_execution.mode' && (v === 'project' || v === 'strict') ? pretty(v) : v || 'Default')],
                )}
              />
            ) : f.kind === 'list' ? (
              <ListItems field={f} value={value} draft={draft} update={update} />
            ) : multiline ? (
              <textarea {...props} rows={3} />
            ) : (
              <input
                {...props}
                inputMode={f.kind === 'number' ? 'decimal' : 'text'}
                className={'field ' + f.kind}
              />
            )}
            {draft ? (
              <Button plain icon={Undo2} size={15} label={'Undo ' + label} onClick={() => config.stage(f)} />
            ) : reset ? (
              <Button
                plain
                icon={RotateCcw}
                size={14}
                label={'Reset ' + label}
                title={'Reset to ' + displayValue(f.original)}
                onClick={() => update({ value: f.original! })}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

function BrowserReview({config}:{config:ConfigState}){
  const fields=new Map(config.data?.fields.map(field=>[field.key,field]))
  const meta=config.data?.browser
  const policy=browserAccess(key=>config.drafts[key]?.value??fields.get(key)?.value??
    (key==='browser.cdp_url'&&meta?.address?'custom':key==='browser.cloud_provider'&&meta?.provider?'custom':undefined),meta?.blocker)
  if(meta?.environment)policy.address='environment'
  return <BrowserWarnings policy={policy} apply={fix=>{
    const {key,value}=browserFixes[fix]
    const field=fields.get(key)
    if(!field||field.disabled||config.saving||field.options&&typeof value==='string'&&!field.options.includes(value))return
    return ()=>config.stage(field,{value})
  }}/>
}

export function ConfigView({
  config,
  go,
  initial,
  local,
}: {
  config: ConfigState
  go: AgentNavigate
  initial?: string
  local?: boolean
}) {
  const [q, type] = useState(initial && !initial.startsWith('#') ? initial : '')
  const group = initial?.startsWith('#') ? (initial.slice(1) as Category) : undefined
  const [custom, filter] = useState(false)
  const [limit, more] = useState(45)
  const { data, error, loading } = config
  const groupName = categories.find(([id]) => id === group)?.[1]
  const available = data?.fields || []
  const backend = config.drafts['terminal.backend']?.value ?? available.find(f => f.key === 'terminal.backend')?.value
  // Staged changes stay reachable even if the backend changes before review.
  const fields = available.filter(f => has(config.drafts, f.key) || activeTerminalSetting(f.key, backend))
  const total = fields.filter((f) => f.custom).length
  const query = q.trim()
  const prerequisite = available.some(f => f.key === query && !fields.includes(f)) ? 'terminal.backend' : ''
  const shown = fields.filter(
    (f) =>
      (!group || categoryOf(f.key) === group) && (!custom || f.custom) && (!query || f.key === prerequisite || matchField(f, query)),
  )
  if (query) shown.sort((a, b) => Number(b.key === (prerequisite || query)) - Number(a.key === (prerequisite || query)))
  // Keep the everyday defaults together, ahead of provider-specific fields.
  const defaults = [
    'agent.reasoning_effort',
    'agent.service_tier',
    'model_context_length',
    'fallback_providers',
  ]
  const rank = (key: string) => (defaults.includes(key) ? defaults.indexOf(key) : defaults.length)
  if (group === 'models') shown.sort((a, b) => rank(a.key) - rank(b.key))
  const indexed = new Map<string, AgentField[]>()
  for (const f of shown.slice(0, limit)) {
    const name =
      group === 'models' && defaults.includes(f.key)
        ? 'Profile defaults'
        : f.key.split('.').slice(0, -1).map(pretty).join(' › ') || 'General'
    if (!indexed.has(name)) indexed.set(name, [])
    indexed.get(name)!.push(f)
  }
  const features =
    !group && query
      ? pages.filter(
          ([id, label, detail]) =>
            id !== 'settings' &&
            (!local || offlinePages.has(id)) &&
            matchWords([label, local ? '' : settingsPageLabels[id], detail].join(' '), query),
        )
      : []
  const destinations = !group ? agentResults(query, local) : []
  const groups = !query && !group && !custom
  function show(id?: Category) {
    if (id || initial) go('settings', id ? '#' + id : undefined)
    else {
      type('')
      filter(false)
      more(45)
    }
  }
  return (
    <>
      <div className="agent-filters">
        {group && (
          <button className="secondary" onClick={() => show()}>
            <ArrowLeft size={14} />
            All settings
          </button>
        )}
        <AgentSearch
          label={group ? 'Search ' + groupName : 'Search all Hermes settings'}
          value={q}
          change={(v) => {
            type(v)
            more(45)
          }}
        />
        <Button
          plain
          icon={RefreshCw}
          size={16}
          disabled={loading || config.saving}
          label={uiText("Reload settings")}
          onClick={config.refresh}
        />
      </div>
      {!data && <Feedback loading={loading} error={error} reload={config.refresh} />}
      {data && (
        <>
          <div className="scope-summary">
            <small>
              {groups ? fields.length + (fields.length===1?' setting':' settings') : shown.length + (shown.length===1?' match':' matches')}
              {group ? ' · ' + groupName : ''}
            </small>
            <button
              aria-pressed={custom}
              onClick={() => {
                filter(!custom)
                more(45)
              }}
            >
              {custom && <Check size={13} />}Customized ({total})
            </button>
          </div>
          {prerequisite && <p className="agent-copy" data-prerequisite={query}>
            This image depends on the selected terminal backend.
          </p>}
          {groups && data.issues.length > 0 && (
            <details className="config-issues">
              <summary>
                <CircleAlert size={14} />
                {data.issues.length} configuration {data.issues.length === 1 ? 'notice' : 'notices'}
              </summary>
              {data.issues.map((item, i) => (
                <p key={i}>
                  {item.message} {item.hint}
                </p>
              ))}
            </details>
          )}
          {(features.length > 0 || destinations.length > 0) && (
            <Section title={uiText("Features")}>
              {destinations.map(([id, route, name, detail]) => (
                <Row key={id + '/' + route} detail={detail} action={() => go(id, route)}>
                  {name}
                </Row>
              ))}
              {features.map(([id, title]) => (
                <Row key={id} action={() => go(id)}>
                  {local ? title : (settingsPageLabels[id] ?? title)}
                </Row>
              ))}
            </Section>
          )}
          {(group==='browser'||!!query&&shown.some(f=>f.key.startsWith('browser.')||f.key==='security.allow_private_urls'))&&<BrowserReview config={config}/>}
          {groups ? (
            <div className="config-directory">
              {categories.map(([id, title, description]) => {
                const count = fields.filter((f) => categoryOf(f.key) === id).length
                const Icon = symbols[id]
                return (
                  count > 0 && (
                    <button key={id} onClick={() => show(id)}>
                      <Icon size={18} />
                      <span>
                        {title}
                        <small>{description}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  )
                )
              })}
            </div>
          ) : (
            <>
              {[...indexed].map(([title, items]) => (
                <Section title={title} key={title}>
                  {items.map((f) => (
                    <Entry f={f} config={config} go={go} key={f.key} />
                  ))}
                </Section>
              ))}
              {group === 'safety' && !query && !custom && !local && (
                <Section title={uiText('Tool rules')}>
                  <Row icon={ShieldCheck} detail={uiText('Allow, ask or deny tools, and choose what group chats can search')}
                    action={() => go('system', 'safety')}>{uiText('Tool rules')}</Row>
                </Section>
              )}
              {shown.length > limit && (
                <button className="secondary agent-load" onClick={() => more(limit + 60)}>
                  Show more settings
                </button>
              )}
              {!shown.length && !features.length && !destinations.length && (
                <div className="agent-empty">
                  <Columns3 size={22} />
                  No matching settings.<button onClick={() => show()}>{uiText("Show all settings")}</button>
                </div>
              )}
            </>
          )}
        </>
      )}
      <p className="agent-copy">
        <BookOpen size={14} /> Changes to this profile apply across Hermes clients. Review them before saving.
      </p>
    </>
  )
}

export function Review({ config }: { config: ConfigState }) {
  return (
    <>
    {config.changed.some(f=>f.key.startsWith('browser.')||f.key==='security.allow_private_urls')&&<BrowserReview config={config}/>}
    <Section title={uiText("Changes to this Hermes profile")}>
      {config.changed.map((f) => {
        const item = config.drafts[f.key]
        return (
          <div className="review-line" key={f.key}>
            <div>
              <span>{fieldLabel(f.key)}</span>
              <code>{f.key}</code>
            </div>
            <span>
              <s>{displayValue(f.value)}</s> → {item.error || displayValue(item.value)}
            </span>
            {config.conflicts.includes(f.key) && (
              <button className="secondary" onClick={() => config.stage(f, item)}>
                Keep my edit
              </button>
            )}
            <Button
              icon={Undo2}
              plain
              size={16}
              label={'Undo ' + fieldLabel(f.key)}
              onClick={() => config.stage(f)}
            />
          </div>
        )
      })}
    </Section>
    </>
  )
}
export function SaveBar({
  config,
  review,
  show,
}: {
  config: ConfigState
  review: boolean
  show: (review: boolean) => void
}) {
  const count = config.changed.length
  const invalid = config.changed.some((f) => config.drafts[f.key].error)
  return (
    <div className="agent-save">
      <small>
        {invalid
          ? 'Check the highlighted values.'
          : config.conflicts.length
            ? 'Resolve conflicting values.'
            : count + ' unsaved ' + (count === 1 ? 'change' : 'changes')}
      </small>
      <button
        className="secondary"
        disabled={config.saving}
        onClick={() => {
          if (review) show(false)
          else config.discard()
        }}
      >
        {review ? uiText("Back") : uiText("Discard")}
      </button>
      <button
        className="primary"
        disabled={config.saving || invalid || !count || (review && !!config.conflicts.length)}
        onClick={() => {
          if (review)
            void config.save().then((ok) => {
              if (ok) show(false)
            })
          else show(true)
        }}
      >
        {config.saving ? <Spinner /> : review ? 'Save to Hermes' : uiText("Review changes")}
      </button>
    </div>
  )
}
