import { uiText } from '../../shared/localization'
import { useCallback, useState, useEffect } from 'react'
import { Settings2 } from 'lucide-react'
import { modal, openAgent, useHQ } from '../../store'
import type { Endpoint, EndpointDraft } from '../../../electron/serviceSettings'
import type { Ops } from '../../shared/types'
import type { FeatureProps } from './AgentHub'
import { Button, Dialog, Feedback, Row, Section, Select, Toggle, useResource } from '../ui'
import { useAction } from './Workspace'
import { ComputerUseReadiness, InstallTool, KeyPage, ModelChoices } from './ToolSetup'
type Named = { profile: string; name: string }
export function SkillProtection({ profile, name }: Named) {
  const data = useResource(() => window.hq.call('skillInfo', { profile, name }), [profile, name])
  const action = useAction()
  const locked = useHQ((s) => s.host?.readOnly)
  const v = data.value
  return (
    <>
      <Feedback {...data} />
      {v && (
        <Row
          detail={[
            v.source,
            v.usage !== undefined && v.usage + ' uses',
            'Prevents agent edits. You can still edit this skill.',
          ]
            .filter(Boolean)
            .join(' · ')}
          right={
            <Toggle
              label={uiText("Protect skill")}
              disabled={locked || action.busy}
              on={v.locked}
              change={(next) =>
                void action.run(async () => {
                  await window.hq.call('lockSkill', { profile, name, locked: next })
                  data.reload()
                })
              }
            />
          }
        >
          {uiText("Protect skill")}
        </Row>
      )}
      {action.feedback}
    </>
  )
}
export function ServerFilters({ profile, name }: Named) {
  const [open, show] = useState(false)
  return (
    <>
      <button className="secondary" onClick={() => show(true)}>
        {uiText("Tool access")}
      </button>
      {open && <Filters key={profile + ':' + name} profile={profile} name={name} close={() => show(false)} />}
    </>
  )
}
function Filters({ profile, name, close }: Named & { close: () => void }) {
  const locked = useHQ((s) => s.host?.readOnly)
  const data = useResource(() => window.hq.call('serverFilters', { profile, name }), [profile, name])
  const [values, type] = useState<{ include?: string; exclude?: string }>({})
  const action = useAction()
  const [review, confirm] = useState(false)
  const before = data.value
  const [deny, block] = useState<boolean>()
  const denyAll = deny ?? before?.include?.length === 0
  const text = (key: 'include' | 'exclude') => values[key] ?? before?.[key]?.join(', ') ?? ''
  const names = (key: 'include' | 'exclude') =>
    text(key)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  const next = {
    ...(denyAll ? { include: [] } : names('include').length ? { include: names('include') } : {}),
    ...(!denyAll && names('exclude').length ? { exclude: names('exclude') } : {}),
  }
  return (
    <Dialog
      label={uiText("Tool access")}
      header
      onClose={() => {
        if (!action.busy) close()
      }}
    >
      <div className="dialog-body">
        <Section title={name + ' · @' + profile}>
          <Feedback {...data} />
          {before && (
            <>
              <p>
                Enter tool names separated by commas. Allow only takes precedence over Exclude. With both
                fields empty, turn off Block all to remove restrictions. Changes can require a reconnect.
              </p>
              <Row
                right={
                  <Toggle
                    label={uiText("Block all tools")}
                    on={denyAll}
                    disabled={locked || action.busy}
                    change={(value) => {
                      confirm(false)
                      block(value)
                    }}
                  />
                }
              >
                {uiText("Block all tools")}
              </Row>
              {(['include', 'exclude'] as const).map((key) => (
                <label key={key}>
                  {key === 'include' ? uiText("Allow only") : uiText("Exclude")}
                  <textarea
                    className="field"
                    value={text(key)}
                    disabled={locked || action.busy || denyAll}
                    onChange={(e) => {
                      confirm(false)
                      type({ ...values, [key]: e.target.value })
                    }}
                  />
                </label>
              ))}
              {!locked && (
                <>
                  <p>
                    {review
                      ? next.include
                        ? 'Limit access to ' + next.include.length + ' named tools.'
                        : next.exclude
                          ? 'Block ' + next.exclude.length + ' named tools.'
                          : 'Allow all tools offered by this server.'
                      : ''}
                  </p>
                  <button
                    className="primary"
                    disabled={action.busy || (deny === undefined && !Object.keys(values).length)}
                    onClick={() => {
                      if (!review) return confirm(true)
                      void action.run(async () => {
                        await window.hq.call('saveFilters', { profile, name, before, next })
                        close()
                      })
                    }}
                  >
                    {review ? uiText("Save tool access") : uiText("Review tool access")}
                  </button>
                </>
              )}
            </>
          )}
          {action.feedback}
        </Section>
      </div>
    </Dialog>
  )
}
export function ToolOptions({ profile, name, label = name }: Named & { label?: string }) {
  const [open, show] = useState(false)
  return (
    <>
      <Button icon={Settings2} plain label={'Configure ' + label} onClick={() => show(true)} />
      {open && (
        <ToolEditor key={profile + ':' + name} profile={profile} name={name} label={label} close={() => show(false)} />
      )}
    </>
  )
}
const readiness: Record<string, string> = {
  ready: 'Ready',
  needs_keys: 'Needs a key',
  needs_auth: 'Needs sign-in',
  needs_setup: 'Needs setup',
}
export function ToolEditor({ profile, name, label, close }: Named & { label: string; close: () => void }) {
  const data = useResource(() => window.hq.call('toolOptions', { profile, name }), [profile, name])
  const locked = useHQ((s) => s.host?.readOnly)
  const action = useAction()
  const [pick, choose] = useState('')
  const [key, field] = useState('')
  const [secret, type] = useState('')
  const [notice, show] = useState('')
  const [model, select] = useState('')
  const active = data.value?.find((p) => p.active)?.name || ''
  const provider = pick || active || data.value?.[0]?.name || ''
  const item = data.value?.find((p) => p.name === provider)
  const models = useResource(
    async () => (item?.active ? window.hq.call('toolModels', { profile, name, provider }) : undefined),
    [profile, name, provider, item?.active],
  )
  const save = (change: Ops['changeTool'][0]) =>
    void action.run(async () => {
      const result = await window.hq.call('changeTool', change)
      type('')
      field('')
      select('')
      show(result)
      data.reload()
      models.reload()
    })
  const base = { profile, name, provider, active }
  const chosen = model || models.value?.current || ''
  return (
    <Dialog
      label={'Configure ' + label}
      header
      onClose={() => {
        if (!action.busy) close()
      }}
    >
      <div className="dialog-body">
        {name === 'computer_use' && <ComputerUseReadiness profile={profile} locked={!!locked} />}
        <Section title={'Backend for @' + profile}>
          <Feedback {...data} />
          {data.value && !data.value.length && <Row>{uiText("No backend choices on this gateway.")}</Row>}
          {item && (
            <>
              <Row
                detail={[readiness[item.status] ? uiText(readiness[item.status]) : item.status, item.badge, item.about].filter(Boolean).join(' · ')}
                right={
                  <Select
                    label={uiText("Toolset provider")}
                    value={provider}
                    options={data.value!.map((p) => [p.name, p.name + (p.active ? ' · Current' : '')])}
                    change={(v) => {
                      choose(v)
                      type('')
                      field('')
                      show('')
                      select('')
                      action.reset()
                    }}
                  />
                }
              >
                {uiText("Provider")}
              </Row>
              {!locked && !item.active && (
                <button
                  className="primary"
                  disabled={action.busy}
                  onClick={() => save({ ...base, kind: 'provider' })}
                >
                  {uiText("Use")} {provider}
                </button>
              )}
              {item.status === 'needs_auth' && item.nous && (
                item.notInPlan ? <p className="hint">{uiText("Your Nous plan does not include this.")}</p> : (
                  <button className="secondary" onClick={() => { close(); modal(); openAgent('model', 'provider-accounts', profile) }}>
                    {uiText("Sign in to Nous")}
                  </button>
                )
              )}
              {item.setup && item.status === 'needs_setup' && !locked && (
                <InstallTool
                  key={provider}
                  profile={profile}
                  name={name}
                  provider={provider}
                  disabled={action.busy}
                  done={data.reload}
                />
              )}
              <Feedback {...models} />
              {!!models.value?.models.length && item.active && (
                <>
                  <Row detail={models.value.models.find((m) => m.id === chosen)?.name}>{uiText("Model")}</Row>
                  <ModelChoices models={models.value} value={chosen} disabled={!!locked || action.busy} change={select} />
                  {!locked && (
                    <button
                      className="secondary"
                      disabled={!model || model === models.value.current || action.busy}
                      onClick={() => save({ ...base, kind: 'model', model })}
                    >
                      {uiText("Save model")}
                    </button>
                  )}
                </>
              )}
              {item.keys.map((k) => (
                <Row
                  key={k.name}
                  detail={uiText(k.set ? 'Set' : 'Not set')}
                  action={
                    locked || action.busy
                      ? undefined
                      : () => {
                          field(k.name)
                          type('')
                        }
                  }
                >
                  {k.label}
                </Row>
              ))}
              {key && !locked && item.keys.some((k) => k.name === key) && (
                <>
                  {item.keys.some((k) => k.name === key && k.url) && (
                    <KeyPage url={item.keys.find((k) => k.name === key)!.url} />
                  )}
                  <label>
                    {key}
                    <input
                      className="field"
                      type="password"
                      autoComplete="new-password"
                      value={secret}
                      onChange={(e) => type(e.target.value)}
                    />
                  </label>
                  <button
                    className="secondary"
                    disabled={action.busy || !secret.trim()}
                    onClick={() => save({ ...base, kind: 'env', key, value: secret })}
                  >
                    {uiText("Save")} {key} for @{profile}
                  </button>
                </>
              )}
            </>
          )}
          {action.feedback}
          {notice && <p role="status">{notice}</p>}
        </Section>
      </div>
    </Dialog>
  )
}
import type { Discovery } from '../../../electron/customEndpoints'
import { useUsage, useUsageDirection, useUsageProfile } from '../useUsage'
import { poolAllowance } from '../../shared/usageLimits'
import { allowance, usageTitle } from '../../shared/allowance'

const blank: EndpointDraft = {
  context: undefined,
  id: '',
  name: '',
  url: '',
  model: '',
  mode: '',
  discover: true,
}
export function CustomEndpoints({ bot, protect, invalidate }: FeatureProps) {
  const profile = bot.id
  const locked = useHQ((s) => s.host?.readOnly)
  const data = useResource(() => window.hq.call('endpoints', { profile }), [profile])
  const [draft, edit] = useState<EndpointDraft>()
  const [before, original] = useState<Endpoint>()
  const [key, type] = useState('')
  const [removeKey, remove] = useState(false)
  const [discovery, found] = useState<Discovery>()
  const models = discovery?.models
  const routing = discovery?.details.find((row) => row.id === draft?.model.trim())
  const [tokens, setTokens] = useState('')
  const invalid = !!tokens && (!/^\d+$/.test(tokens) || !Number.isSafeInteger(Number(tokens)) || Number(tokens) < 1)
  const [review, confirm] = useState<'save' | 'activate' | 'delete'>()
  const action = useAction()
  const dirty =
    !!draft &&
    (invalid || !!routing || !!key ||
      removeKey ||
      (Object.keys(blank) as (keyof EndpointDraft)[]).some(
        (field) => draft[field] !== (before ?? blank)[field],
      ))
  const changing = dirty || !!review
  useEffect(() => {
    if (changing) protect('setting edit')
    return () => protect()
  }, [changing, protect])
  function start(e?: Endpoint | 'new') {
    type('')
    remove(false)
    found(undefined)
    confirm(undefined)
    setTokens(e && e !== 'new' && e.context ? String(e.context) : '')
    original(e === 'new' ? undefined : e)
    edit(e === 'new' ? blank : e)
    action.reset()
  }
  function patch(change: Partial<EndpointDraft>) {
    confirm(undefined)
    edit({ ...draft!, ...change })
    if (change.url !== undefined) {
      type('')
    }
    if (change.url !== undefined || change.mode !== undefined) found(undefined)
  }
  function submit() {
    if (locked || !draft || !review) return
    void action.run(async () => {
      if (review === 'save') {
        await window.hq.call('editEndpoint', {
          profile,
          endpoint: draft,
          key,
          before,
          removeKey,
          routing,
          test: false,
        })
      } else {
        if (!before || dirty) return
        await window.hq.call('changeEndpoint', { profile, before, action: review })
      }
      start()
      data.reload()
      invalidate()
      return review === 'delete'
        ? 'Provider removed'
        : review === 'activate'
          ? 'Default provider updated'
          : removeKey
            ? 'Saved key removed from this endpoint'
            : 'Endpoint saved'
    })
  }
  return (
    <Section title={'Custom endpoints · @' + profile}>
      <Feedback {...data} />
      {!draft ? (
        <>
          {data.value?.map((e) => (
            <Row
              key={e.id}
              detail={[
                e.url || (e.legacyAddress ? e.legacyAddress + ' · Create an HTTPS replacement with a separate key' : 'Check this address in Hermes'),
                e.model,
                e.isDefault ? 'Default' : e.current && 'Current provider',
                e.source === 'direct-config' && 'Set in the main model configuration',
              ]
                .filter(Boolean)
                .join(' · ')}
              action={
                locked || !['providers', 'custom_providers'].includes(e.source) ? undefined
                  : e.url ? () => start(e) : e.legacyAddress ? () => {
                    start('new')
                    setTokens(e.context ? String(e.context) : '')
                    edit({ ...blank, name: e.name + ' HTTPS', url: e.legacyAddress!.replace(/^http:/, 'https:'),
                      context: e.context, mode: e.mode, model: e.model, discover: e.discover })
                  } : undefined
              }
            >
              {e.name}
            </Row>
          ))}
          {data.value && !locked && <Row action={() => start('new')}>{uiText("Add custom endpoint")}</Row>}
        </>
      ) : (
        <fieldset className="agent-form" disabled={action.busy || locked}>
          <label>
            Endpoint name
            <input className="field" value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
          </label>
          <label>
            Base URL
            <input
              className="field"
              value={draft.url}
              readOnly={!!before}
              placeholder="https://example.org/v1"
              onChange={(e) => patch({ url: e.target.value })}
            />
          </label>
          <label>
            {uiText("API key")}{' '}
            {removeKey
              ? '· Removed when you save'
              : before?.keySet
                ? '· Leave empty to keep existing key'
                : ''}
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              disabled={removeKey}
              value={key}
              onChange={(e) => {
                type(e.target.value)
                found(undefined)
                confirm(undefined)
              }}
            />
          </label>
          {before?.keySet && !key && !before.canClearKey && (
            <p>
              Choose another default before removing this key. This gateway can keep it for the current model.
            </p>
          )}
          {before?.keySet && !key && before.canClearKey && (
            <button
              className={removeKey ? 'secondary' : 'secondary danger'}
              onClick={() => {
                remove(!removeKey)
                found(undefined)
              }}
            >
              {removeKey ? 'Keep saved key' : 'Remove saved key'}
            </button>
          )}
          <p>{uiText("Discovery connects from the gateway to the URL above using only the key you enter here.")}</p>
          <button
            className="secondary"
            disabled={!draft.url || invalid}
            onClick={() =>
              void action.run(async () => {
                const result = await window.hq.call('editEndpoint', { profile, endpoint: draft, key, test: true })
                if (result) {
                  edit({ ...draft, url: result.url, model: draft.model || result.models[0] || '' })
                  found(result)
                }
              })
            }
          >
            Discover models
          </button>
          {models && (
            <Select
              label={uiText("Discovered models")}
              value={draft.model}
              options={[['', uiText("Choose a model")], ...models.map((m) => [m, m] as [string, string])]}
              change={(model) => patch({ model })}
            />
          )}
          <label>
            Context window in tokens · Leave empty for automatic
            <input className="field" inputMode="numeric" value={tokens} aria-invalid={invalid}
              onChange={(e) => {
                setTokens(e.target.value)
                patch({ context: e.target.value ? Number(e.target.value) : undefined })
              }} />
          </label>
          {invalid && <p role="alert">{uiText("Enter a positive whole number of tokens.")}</p>}
          <label>
            {uiText("Model ID")}
            <input className="field" value={draft.model} onChange={(e) => patch({ model: e.target.value })} />
          </label>
          <Row
            right={
              <Select
                label={uiText("API format")}
                value={draft.mode}
                change={(mode) => patch({ mode })}
                options={[
                  ['', uiText("Automatic")],
                  ['chat_completions', 'Chat Completions'],
                  ['codex_responses', 'Responses'],
                  ['anthropic_messages', 'Anthropic Messages'],
                ]}
              />
            }
          >
            {uiText("API format")}
          </Row>
          <Row
            right={
              <Toggle
                label={uiText("Discover models automatically")}
                on={draft.discover}
                change={(discover) => patch({ discover })}
              />
            }
          >
            {uiText("Discover models automatically")}
          </Row>
          <div className="agent-actions">
            <button
              className="secondary"
              onClick={() => {
                if (action.error) data.reload()
                start()
              }}
            >
              {uiText("Cancel")}
            </button>
            <button
              className="primary"
              disabled={invalid || !dirty || !draft.name.trim() || !draft.url.trim() || !draft.model.trim()}
              onClick={() => {
                action.reset()
                confirm('save')
              }}
            >
              Review endpoint
            </button>
          </div>
          {before && !dirty && (
            <div className="agent-actions">
              {!before.isDefault && before.model && (
                <button
                  className="secondary"
                  onClick={() => {
                    action.reset()
                    confirm('activate')
                  }}
                >
                  Make default
                </button>
              )}
              <button
                className="secondary danger"
                onClick={() => {
                  action.reset()
                  confirm('delete')
                }}
              >
                Remove provider
              </button>
            </div>
          )}
        </fieldset>
      )}
      {review && draft ? (
        <Dialog
          label={
            review === 'save'
              ? 'Review endpoint'
              : review === 'activate'
                ? 'Change default provider'
                : 'Remove provider'
          }
          header
          onClose={() => {
            if (!action.busy) confirm(undefined)
          }}
          footer={
            <>
              <button
                className="secondary"
                data-focus
                disabled={action.busy}
                onClick={() => confirm(undefined)}
              >
                {review === 'save' ? 'Back to editing' : uiText("Cancel")}
              </button>
              <button
                className={review === 'delete' ? 'secondary danger' : 'primary'}
                disabled={action.busy || locked || !!action.error}
                onClick={submit}
              >
                {review === 'save'
                  ? 'Save endpoint'
                  : review === 'activate'
                    ? 'Make default'
                    : 'Remove provider'}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            {review === 'activate' ? (
              <p>Use this provider and model by default for @{profile} on the gateway?</p>
            ) : review === 'delete' ? (
              <p>
                Remove this provider{before?.keySet ? ' and its saved key' : ''} from @{profile}?{' '}
                {before?.current && 'This also clears the Bot’s current provider. '}This cannot be undone.
              </p>
            ) : (
              <p>
                Save these settings on the gateway?{' '}
                {removeKey
                  ? before?.current
                    ? 'Remove the saved key from this endpoint and the current model. The key stays valid at the provider.'
                    : 'Remove the saved key from this endpoint. The key stays valid at the provider.'
                  : key
                    ? 'This saves the entered API key.'
                    : before?.keySet && 'Keep the existing key.'}
              </p>
            )}
            <Section title={draft.name + ' · @' + profile}>
              <Row detail={draft.url}>{draft.model}</Row>
              {routing && <Row detail={[routing.canonical_model, routing.reasoning_effort].filter(Boolean).join(' · ')}>{uiText("Model routing")}</Row>}
              <Row detail={draft.context?.toLocaleString() || uiText("Automatic")}>{uiText("Context window")}</Row>
            </Section>
            {action.feedback}
          </div>
        </Dialog>
      ) : (
        action.feedback
      )}
    </Section>
  )
}

import { ProviderLogins, ProviderRotation } from './ProviderLogins'

export function ProviderAccounts({ bot, protect }: FeatureProps) {
  const profile = bot.id
  const locked = useHQ((s) => s.host?.readOnly)
  const { rows } = useUsage(useUsageProfile(profile), { settings: true })
  const direction = useUsageDirection()
  const data = useResource(() => window.hq.call('providerPool', { profile }), [profile])
  const action = useAction()
  const [provider, choose] = useState('')
  const [key, type] = useState('')
  const [label, name] = useState('')
  const [edit, ask] = useState<NonNullable<Ops['providerPool'][0]['edit']>>()
  const [loginPending, pending] = useState(false)
  const [shown, setShown] = useState<Record<string, string[]>>({})
  const listed = useCallback((id: string, ids: string[]) => setShown((all) => ({ ...all, [id]: ids })), [])
  const keyEditing = !!(key || label || provider || edit)
  const editing = keyEditing || loginPending
  useEffect(() => {
    if (editing) protect('setting edit')
    return () => protect()
  }, [editing, protect])
  return (
    <>
      <ProviderLogins
        key={profile}
        profile={profile}
        disabled={!!locked || keyEditing}
        pending={pending}
        refresh={data.reload}
        listed={listed}
        left={(provider, id) => poolAllowance(rows, provider, id)}
      />
      <Section title={'Provider accounts · @' + profile}>
        <Feedback {...data} />
        {data.value?.filter((e) => !shown[e.provider]?.includes(e.id)).map((e) => {
          const left = poolAllowance(rows, e.provider, e.id)
          const usage = left == null ? undefined : allowance(left, 0, direction)
          return <Row
            key={e.provider + ':' + e.index}
            detail={[e.provider, e.status, e.manual ? 'Manual key' : 'Managed by provider']
              .filter(Boolean)
              .join(' · ')}
            right={
              e.manual && !locked && !editing ? (
                <button
                  className="secondary"
                  onClick={() => ask({ kind: 'remove', provider: e.provider, id: e.id, index: e.index })}
                >
                  {uiText("Remove")}
                </button>
              ) : undefined
            }
          >
            {e.label || e.provider + ' #' + e.index}
            {usage && <span> · <meter aria-label={uiText(usageTitle(direction))} min={0} max={100} value={usage.fill} /> {usage.text}</span>}
          </Row>
        })}
        {[...new Set(data.value?.map(e => e.provider))].map(p => (
          <Row key={'pool-' + p} detail={!locked && ['anthropic','nous','openai-codex','xai-oauth','qwen-oauth','minimax-oauth','openrouter'].includes(p)
            ? 'To add a login, run hermes auth add ' + p + ' --type oauth in this Bot’s terminal.' : undefined}>
            {p}{data.value!.filter(e => e.provider === p).length > 1 && ' · Auto-Switch'}
          </Row>
        ))}
        {[...new Set(data.value?.map((e) => e.provider))]
          .filter((p) => data.value!.filter((e) => e.provider === p).length > 1)
          .map((p) => (
            <ProviderRotation key={p} profile={profile} provider={p} locked={!!locked || editing} />
          ))}
        {data.value && !locked && (
          <fieldset className="agent-form" disabled={action.busy || loginPending}>
            {edit ? (
              <>
                <p>
                  {edit.kind === 'add'
                    ? 'Add ' +
                      edit.label +
                      ' to ' +
                      provider +
                      '? This may restore previously disabled sign-ins.'
                    : 'Remove ' +
                      data.value.find((e) => e.provider === edit.provider && e.id === edit.id)?.label +
                      ' from ' +
                      edit.provider +
                      '? This only removes the saved key in Hermes. It remains valid at the provider.'}
                </p>
                <button
                  className="primary"
                  onClick={() =>
                    void action.run(async () => {
                      const result = await window.hq.call('providerPool', { profile, edit })
                      data.reloadWith(result)
                      type('')
                      choose('')
                      name('')
                      ask(undefined)
                    }, 'Account list refreshed.')
                  }
                >
                  {edit.kind === 'add' ? 'Add key' : uiText("Confirm removal")}
                </button>
                <button className="secondary" onClick={() => ask(undefined)}>
                  {uiText("Cancel")}
                </button>
              </>
            ) : (
              <>
                <p>
                  For rotation, add the replacement key first. Check it works before removing the old key.
                </p>
                <label>
                  {uiText("Provider ID")}
                  <input
                    className="field"
                    value={provider}
                    onChange={(e) => choose(e.target.value)}
                    placeholder="openai"
                  />
                </label>
                <label>
                  Account label
                  <input
                    className="field"
                    maxLength={80}
                    value={label}
                    onChange={(e) => name(e.target.value)}
                  />
                </label>
                <label>
                  New API key
                  <input
                    className="field"
                    type="password"
                    autoComplete="new-password"
                    value={key}
                    onChange={(e) => type(e.target.value)}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={!key || !label || !provider}
                  onClick={() => ask({ kind: 'add', provider, label, key })}
                >
                  Review key
                </button>
                {editing && (
                  <button
                    className="secondary"
                    onClick={() => {
                      type('')
                      choose('')
                      name('')
                    }}
                  >
                    {uiText("Clear")}
                  </button>
                )}
              </>
            )}
          </fieldset>
        )}
        {action.feedback}
      </Section>
    </>
  )
}
