import { uiText } from '../../shared/localization'
import { useCallback, useState, useEffect } from 'react'
import { Settings2 } from 'lucide-react'
import { modal, openAgent, useHQ } from '../../store'
import { fill } from '../../shared/modelFallback'
import type { Endpoint, EndpointDraft } from '../../../electron/serviceSettings'
import type { Ops } from '../../shared/types'
import type { AgentNavigate } from '../../shared/agent'
import type { FeatureProps } from './AgentHub'
import { Button, Dialog, Feedback, Row, Section, Select, Toggle, useResource } from '../ui'
import { useAction } from './Workspace'
import { NousNotice, TerminalBackends, ToolsetNotes } from './ToolsetNotes'
import { OneTimeInstall, statusWord, ToolKey, WebBackends } from './ToolsetProvider'
import { ComputerUseReadiness, ModelChoices } from './ToolSetup'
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
              label={uiText('Protect skill')}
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
          {uiText('Protect skill')}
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
        {uiText('Tool access')}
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
      label={uiText('Tool access')}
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
                    label={uiText('Block all tools')}
                    on={denyAll}
                    disabled={locked || action.busy}
                    change={(value) => {
                      confirm(false)
                      block(value)
                    }}
                  />
                }
              >
                {uiText('Block all tools')}
              </Row>
              {(['include', 'exclude'] as const).map((key) => (
                <label key={key}>
                  {key === 'include' ? uiText('Allow only') : uiText('Exclude')}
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
                    {review ? uiText('Save tool access') : uiText('Review tool access')}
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
export function ToolOptions({
  profile,
  name,
  label = name,
  go,
}: Named & { label?: string; go?: AgentNavigate }) {
  const [open, show] = useState(false)
  return (
    <>
      <Button icon={Settings2} plain label={'Configure ' + label} onClick={() => show(true)} />
      {open && (
        <ToolEditor
          key={profile + ':' + name}
          profile={profile}
          name={name}
          label={label}
          go={go}
          close={() => show(false)}
        />
      )}
    </>
  )
}
export function ToolEditor({
  profile,
  name,
  label,
  go: open,
  close,
}: Named & {
  label: string
  /** Opens another page of this Bot. Without one, the Bot's settings open. */
  go?: AgentNavigate
  close: () => void
}) {
  const go: AgentNavigate =
    open ??
    ((area, query) => {
      close()
      modal()
      openAgent(area, query, profile)
    })
  // Keep the page while a save re-reads it, so an open key or install doesn't jump.
  const data = useResource(() => window.hq.call('toolOptions', { profile, name }), [profile, name], true)
  const bot = useHQ((s) => s.bots.find((b) => b.id === profile)?.name ?? '@' + profile)
  const locked = useHQ((s) => s.host?.readOnly)
  const action = useAction()
  const [pick, choose] = useState('')
  const [notice, show] = useState('')
  const [nous, signIn] = useState('')
  const [model, select] = useState('')
  const providers = data.value?.providers
  const active = providers?.find((p) => p.active)?.name || ''
  const provider = pick || active || providers?.[0]?.name || ''
  const item = providers?.find((p) => p.name === provider)
  const models = useResource(
    async () => (item?.active ? window.hq.call('toolModels', { profile, name, provider }) : undefined),
    [profile, name, provider, item?.active],
  )
  const save = async (change: Ops['changeTool'][0]) => {
    let saved = false
    await action.run(async () => {
      const result = await window.hq.call('changeTool', change)
      select('')
      show(
        change.kind === 'unset' ? fill('Removed for @%@', profile) : result.needsNous ? '' : result.message,
      )
      if (change.kind === 'provider') signIn(result.needsNous ? change.provider : '')
      saved = true
      data.reload()
      models.reload()
    })
    return saved
  }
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
        {name === 'computer_use' && (
          <ComputerUseReadiness
            profile={profile}
            locked={!!locked}
            otherwise={uiText(
              'Computer Use needs permissions granted on the screen of the computer running Hermes. Set it up in Hermes there.',
            )}
          />
        )}
        <Section title={'Backend for @' + profile}>
          <Feedback {...data} />
          {providers &&
            !providers.length &&
            (data.value!.options ? (
              name !== 'terminal' && <Row>{uiText('No backend choices on this gateway.')}</Row>
            ) : (
              <Row>
                {uiText(
                  'This toolset has no provider options — enable it and it works with your current setup.',
                )}
              </Row>
            ))}
          {nous && <NousNotice provider={nous} go={go} />}
          {item && (
            <>
              <Row
                detail={[item.badge, statusWord(item.status) || item.status, item.tag]
                  .filter(Boolean)
                  .join(' · ')}
                right={
                  <Select
                    label={uiText('Toolset provider')}
                    value={provider}
                    options={providers!.map((p) => [p.name, p.name + (p.active ? ' · Current' : '')])}
                    change={(v) => {
                      choose(v)
                      show('')
                      select('')
                      action.reset()
                    }}
                  />
                }
              >
                {uiText('Provider')}
              </Row>
              {data.value && item.can.length > 0 && (
                <WebBackends
                  provider={item}
                  search={data.value.search}
                  extract={data.value.extract}
                  busy={action.busy}
                  locked={!!locked}
                  choose={(capability) => void save({ ...base, kind: 'provider', capability })}
                />
              )}
              {!locked && !item.active && !item.can.length && (
                <button
                  className="primary"
                  disabled={action.busy}
                  onClick={() => void save({ ...base, kind: 'provider' })}
                >
                  {uiText('Use')} {provider}
                </button>
              )}
              {item.status === 'needs_auth' &&
                item.nous &&
                !nous &&
                (item.notInPlan ? (
                  <p className="hint">{uiText('Your Nous plan does not include this.')}</p>
                ) : (
                  <button className="secondary" onClick={() => go('model', 'provider-accounts')}>
                    {uiText('Sign in to Nous')}
                  </button>
                ))}
              <Feedback {...models} />
              {!!models.value?.models.length && item.active && (
                <>
                  <Row detail={models.value.models.find((m) => m.id === chosen)?.name}>{uiText('Model')}</Row>
                  <ModelChoices
                    models={models.value}
                    value={chosen}
                    disabled={!!locked || action.busy}
                    change={select}
                  />
                  {!locked && (
                    <button
                      className="secondary"
                      disabled={!model || model === models.value.current || action.busy}
                      onClick={() => void save({ ...base, kind: 'model', model })}
                    >
                      {uiText('Save model')}
                    </button>
                  )}
                </>
              )}
              {item.setup && (
                <OneTimeInstall
                  key={provider + item.setup}
                  profile={profile}
                  name={name}
                  provider={item}
                  locked={!!locked}
                  finished={() => {
                    data.reload()
                    models.reload()
                  }}
                />
              )}
              {!item.keys.length && (
                <p className="settings-note tool-note">{uiText('No API key required.')}</p>
              )}
              {item.keys.map((k) => (
                <ToolKey
                  key={provider + k.name}
                  item={k}
                  bot={bot}
                  busy={action.busy}
                  locked={!!locked}
                  save={(value) => save({ ...base, kind: 'env', key: k.name, value })}
                  remove={() => save({ ...base, kind: 'unset', key: k.name })}
                />
              ))}
            </>
          )}
          {action.feedback}
          {notice && (
            <p role="status" className="tool-note">
              {notice}
            </p>
          )}
          <ToolsetNotes profile={profile} name={name} bot={bot} go={go} />
        </Section>
        {name === 'terminal' && <TerminalBackends profile={profile} locked={!!locked} />}
      </div>
    </Dialog>
  )
}
import type { Discovery } from '../../../electron/customEndpoints'
import { useUsage, useUsageDirection, useUsageProfile } from '../useUsage'
import { poolAllowance } from '../../shared/usageLimits'
import { unencryptedEndpoint } from '../../shared/providerPresets'
import { AddProvider } from './AddProvider'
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
export function CustomEndpoints({ bot, protect, invalidate, go }: FeatureProps) {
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
  const invalid =
    !!tokens && (!/^\d+$/.test(tokens) || !Number.isSafeInteger(Number(tokens)) || Number(tokens) < 1)
  const [review, confirm] = useState<'save' | 'activate' | 'delete'>()
  const [adding, add] = useState(false)
  const [cleartext, accept] = useState(false)
  const action = useAction()
  const savedUrl = before && (before.url || before.legacyAddress || '')
  const moved = !!before && draft?.url.trim().replace(/\/+$/, '') !== savedUrl
  // A saved address was accepted when it was added.
  const warned = !!draft && unencryptedEndpoint(draft.url) && (!before || moved)
  const needsKey = moved && !!before?.keySet && !key.trim() && !removeKey
  const dirty =
    !!draft &&
    (invalid ||
      !!routing ||
      !!key ||
      removeKey ||
      (Object.keys(blank) as (keyof EndpointDraft)[]).some(
        (field) => draft[field] !== (field === 'url' && before ? savedUrl : (before ?? blank)[field]),
      ))
  const changing = dirty || !!review
  useEffect(() => {
    if (changing) protect('setting edit')
    return () => protect()
  }, [changing, protect])
  function start(e?: Endpoint | 'new') {
    add(false)
    accept(false)
    type('')
    remove(false)
    found(undefined)
    confirm(undefined)
    setTokens(e && e !== 'new' && e.context ? String(e.context) : '')
    original(e === 'new' ? undefined : e)
    edit(e && e !== 'new' ? { ...e, url: e.url || e.legacyAddress || '' } : e === 'new' ? blank : undefined)
    action.reset()
  }
  function patch(change: Partial<EndpointDraft>) {
    confirm(undefined)
    edit({ ...draft!, ...change })
    if (change.url !== undefined) {
      type('')
      accept(false)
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
          cleartext,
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
  if (adding && data.value)
    return (
      <AddProvider
        profile={profile}
        saved={data.value}
        close={() => add(false)}
        openKey={(name) => go('keys', 'add/' + name)}
        choose={(preset) => {
          start('new')
          if (preset) edit({ ...blank, name: preset.name, url: preset.url })
        }}
      />
    )
  return (
    <Section title={'Custom endpoints · @' + profile}>
      <Feedback {...data} />
      {!draft ? (
        <>
          {data.value?.map((e) => (
            <Row
              key={e.id}
              detail={[
                e.url ||
                  (e.legacyAddress
                    ? e.legacyAddress + ' · ' + uiText('Open it to use an HTTPS address')
                    : 'Check this address in Hermes'),
                e.url && unencryptedEndpoint(e.url) && uiText('Unencrypted'),
                e.model,
                e.isDefault ? 'Default' : e.current && 'Current provider',
                e.source === 'direct-config' && 'Set in the main model configuration',
              ]
                .filter(Boolean)
                .join(' · ')}
              action={
                locked || !['providers', 'custom_providers'].includes(e.source)
                  ? undefined
                  : e.url || e.legacyAddress
                    ? () => start(e)
                    : undefined
              }
            >
              {e.name}
            </Row>
          ))}
          {data.value && !locked && <Row action={() => add(true)}>{uiText('Add Provider…')}</Row>}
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
              placeholder="https://example.org/v1"
              onChange={(e) => patch({ url: e.target.value })}
            />
          </label>
          {needsKey && (
            <p role="status">
              {uiText(
                'The saved key belongs to the old address. Enter the key again for the new one, or remove it.',
              )}
            </p>
          )}
          {warned && (
            <Row
              detail={uiText(
                'This address isn’t encrypted. Anyone on its network could read your key and messages. Only continue on a network you trust.',
              )}
              right={
                <Toggle
                  label={uiText('Connect without encryption')}
                  on={cleartext}
                  change={(on) => {
                    confirm(undefined)
                    accept(on)
                  }}
                />
              }
            >
              {uiText('Connect without encryption')}
            </Row>
          )}
          <label>
            {uiText('API key')}{' '}
            {removeKey
              ? '· Removed when you save'
              : before?.keySet
                ? moved
                  ? '· ' + uiText('Needed for the new address')
                  : '· Leave empty to keep existing key'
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
          <p>
            {uiText(
              'Discovery connects from the gateway to the URL above using only the key you enter here.',
            )}
          </p>
          <button
            className="secondary"
            disabled={!draft.url || invalid || (warned && !cleartext)}
            onClick={() =>
              void action.run(async () => {
                const result = await window.hq.call('editEndpoint', {
                  profile,
                  endpoint: draft,
                  before,
                  key,
                  cleartext,
                  test: true,
                })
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
              label={uiText('Discovered models')}
              value={draft.model}
              options={[['', uiText('Choose a model')], ...models.map((m) => [m, m] as [string, string])]}
              change={(model) => patch({ model })}
            />
          )}
          <label>
            Context window in tokens · Leave empty for automatic
            <input
              className="field"
              inputMode="numeric"
              value={tokens}
              aria-invalid={invalid}
              onChange={(e) => {
                setTokens(e.target.value)
                patch({ context: e.target.value ? Number(e.target.value) : undefined })
              }}
            />
          </label>
          {invalid && <p role="alert">{uiText('Enter a positive whole number of tokens.')}</p>}
          <label>
            {uiText('Model ID')}
            <input className="field" value={draft.model} onChange={(e) => patch({ model: e.target.value })} />
          </label>
          <Row
            right={
              <Select
                label={uiText('API format')}
                value={draft.mode}
                change={(mode) => patch({ mode })}
                options={[
                  ['', uiText('Automatic')],
                  ['chat_completions', 'Chat Completions'],
                  ['codex_responses', 'Responses'],
                  ['anthropic_messages', 'Anthropic Messages'],
                ]}
              />
            }
          >
            {uiText('API format')}
          </Row>
          <Row
            right={
              <Toggle
                label={uiText('Discover models automatically')}
                on={draft.discover}
                change={(discover) => patch({ discover })}
              />
            }
          >
            {uiText('Discover models automatically')}
          </Row>
          <div className="agent-actions">
            <button
              className="secondary"
              onClick={() => {
                if (action.error) data.reload()
                start()
              }}
            >
              {uiText('Cancel')}
            </button>
            <button
              className="primary"
              disabled={
                invalid ||
                !dirty ||
                needsKey ||
                (warned && !cleartext) ||
                !draft.name.trim() ||
                !draft.url.trim() ||
                !draft.model.trim()
              }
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
              {!before.isDefault && before.model && before.url && (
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
                {review === 'save' ? 'Back to editing' : uiText('Cancel')}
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
              {routing && (
                <Row detail={[routing.canonical_model, routing.reasoning_effort].filter(Boolean).join(' · ')}>
                  {uiText('Model routing')}
                </Row>
              )}
              <Row detail={draft.context?.toLocaleString() || uiText('Automatic')}>
                {uiText('Context window')}
              </Row>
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

import { ManagedProviders } from './ManagedProviders'
import { ProviderLogins, ProviderRotation } from './ProviderLogins'
import { AnotherAccount, wantedProvider } from '../AccountOffer'

export function ProviderAccounts({ bot, protect }: FeatureProps) {
  const profile = bot.id
  const locked = useHQ((s) => s.host?.readOnly)
  const { rows } = useUsage(useUsageProfile(profile), { settings: true })
  const direction = useUsageDirection()
  const data = useResource(() => window.hq.call('providerPool', { profile }), [profile])
  const action = useAction()
  const [wanted] = useState(wantedProvider)
  const [provider, choose] = useState('')
  const [key, type] = useState('')
  const [label, name] = useState('')
  const [edit, ask] = useState<NonNullable<Ops['providerPool'][0]['edit']>>()
  const [loginPending, pending] = useState(false)
  const [managing, manage] = useState(false)
  const [tick, changed] = useState(0)
  const [logins, changedLogins] = useState(0)
  const keyEditing = !!(key || label || provider || edit) || managing
  const [shown, setShown] = useState<Record<string, string[]>>({})
  const listed = useCallback((id: string, ids: string[]) => setShown((all) => ({ ...all, [id]: ids })), [])
  const editing = keyEditing || loginPending
  useEffect(() => {
    if (editing) protect('setting edit')
    return () => protect()
  }, [editing, protect])
  return (
    <>
      <ManagedProviders
        key={'managed-' + profile}
        profile={profile}
        name={bot.name}
        tick={tick}
        busy={manage}
        disabled={editing && !managing}
        changed={() => {
          data.reload()
          changedLogins((n) => n + 1)
        }}
      />
      <ProviderLogins
        key={profile + ':' + logins}
        profile={profile}
        disabled={!!locked || keyEditing}
        pending={pending}
        refresh={() => {
          data.reload()
          changed((n) => n + 1)
        }}
        listed={listed}
        left={(provider, id) => poolAllowance(rows, provider, id)}
      />
      {wanted && !locked && (
        <AnotherAccount
          provider={wanted}
          profile={profile}
          addKey={() => {
            choose(wanted)
            document.getElementById('provider-key-label')?.focus()
          }}
        />
      )}
      <Section title={'Provider accounts · @' + profile}>
        <Feedback {...data} />
        {data.value
          ?.filter((e) => !shown[e.provider]?.includes(e.id))
          .map((e) => {
            const left = poolAllowance(rows, e.provider, e.id)
            const usage = left == null ? undefined : allowance(left, 0, direction)
            return (
              <Row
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
                      {uiText('Remove')}
                    </button>
                  ) : undefined
                }
              >
                {e.label || e.provider + ' #' + e.index}
                {usage && (
                  <span>
                    {' '}
                    ·{' '}
                    <meter
                      aria-label={uiText(usageTitle(direction))}
                      aria-valuetext={usage.text}
                      min={0}
                      max={100}
                      value={usage.fill}
                    />{' '}
                    {usage.text}
                  </span>
                )}
              </Row>
            )
          })}
        {[...new Set(data.value?.map((e) => e.provider))].map((p) => (
          <Row
            key={'pool-' + p}
            detail={
              !locked &&
              [
                'anthropic',
                'nous',
                'openai-codex',
                'xai-oauth',
                'qwen-oauth',
                'minimax-oauth',
                'openrouter',
              ].includes(p)
                ? 'To add a login, run hermes auth add ' + p + ' --type oauth in this Bot’s terminal.'
                : undefined
            }
          >
            {p}
            {data.value!.filter((e) => e.provider === p).length > 1 && ' · Auto-Switch'}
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
                      changed((n) => n + 1)
                      type('')
                      choose('')
                      name('')
                      ask(undefined)
                    }, 'Account list refreshed.')
                  }
                >
                  {edit.kind === 'add' ? 'Add key' : uiText('Confirm removal')}
                </button>
                <button className="secondary" onClick={() => ask(undefined)}>
                  {uiText('Cancel')}
                </button>
              </>
            ) : (
              <>
                <p>
                  For rotation, add the replacement key first. Check it works before removing the old key.
                </p>
                <label>
                  {uiText('Provider ID')}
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
                    id="provider-key-label"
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
                    {uiText('Clear')}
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
