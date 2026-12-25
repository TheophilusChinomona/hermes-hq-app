import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { FileKey2, KeyRound, RefreshCw, Search } from 'lucide-react'
import type { VaultItem, VaultSource } from '../../../vendor/hermes/gateway-contract.generated'
import {
  requiredFields,
  vaultFields,
  websiteOrigin,
  type VaultChange,
  type VaultKind,
} from '../../shared/vault'
import { paymentsAvailable } from '../../shared/payments'
import { useHQ } from '../../store'
import { isRemote } from '../../shared/availability'
import { Button, Feedback, Row, Section, Select, useResource } from '../ui'
import type { FeatureProps } from './AgentHub'
import { useAction } from './Workspace'
import { OnePassword } from './OnePassword'
type Edit = { mode: 'item'; item?: VaultItem } | { mode: 'source'; source: VaultSource } | { mode: 'manager' }
type EditorProps = {
  close: () => void
  save: (change: VaultChange) => Promise<void>
  busy: boolean
  profile: string
}
const kinds: [string, string][] = [
  ['login', 'Login'],
  ['address', 'Address'],
  ['payment', 'Payment card'],
]
const ids: [string, string][] = [
  ['email', 'Email'],
  ['username', 'Username'],
  ['phone', 'Phone number'],
]
export function VaultEditor({ item, close, save, busy, profile, loginOrigin }: EditorProps & { item?: VaultItem; loginOrigin?: string }) {
  const [kind, choose] = useState<VaultKind>((item?.kind as VaultKind) || 'login')
  const [label, name] = useState(item?.label || '')
  const [origin, site] = useState(loginOrigin || item?.origin || '')
  const [method, identify] = useState(item?.identifier_type || 'email')
  const [clear, remove] = useState<string[]>([])
  const [confirm, review] = useState<'save' | 'remove'>()
  const form = useRef<HTMLFormElement>(null)
  const [warning, warn] = useState('')
  const [summary, describe] = useState<string[]>([])
  const exact = websiteOrigin(origin.trim())
  const required = requiredFields[kind]
  const changedSite = !!item && item.origin !== exact
  function read() {
    const data = new FormData(form.current!)
    const secret: Record<string, string> = {}
    for (const key of Object.keys(vaultFields[kind])) {
      const value = String(data.get(key) || '')
      if (clear.includes(key)) secret[key] = ''
      else if (value && !(key === 'identifier' && value === item?.identifier)) secret[key] = value
    }
    if (kind === 'login' && item?.identifier_type !== method) secret.identifier_type = method
    return { kind, label: label.trim(), origin: exact || '', secret }
  }
  function prepare() {
    const input = read()
    if (!input.label) return warn('Name this item.')
    if (!exact && (origin.trim() || kind === 'login' || item?.origin))
      return warn('Use the exact HTTPS website, without a path or query.')
    const missing =
      !item || changedSite
        ? required.filter(
            (key) => !input.secret[key] && !(kind === 'login' && item && key.startsWith('identifier')),
          )
        : []
    const fields: Record<string, string> = vaultFields[kind]
    if (missing.length) return warn('Complete ' + missing.map((key) => fields[key]).join(', ') + '.')
    if (item && !changedSite && label.trim() === item.label && !Object.keys(input.secret).length)
      return warn('Change at least one field.')
    describe(Object.keys(input.secret).map((key) => (clear.includes(key) ? 'Clear ' : 'Set ') + fields[key]))
    warn('')
    review('save')
  }
  async function submit() {
    if (confirm === 'remove' && item) await save({ action: 'remove', id: item.id })
    else if (confirm === 'save') {
      const record = read()
      await save(item ? { action: 'update', id: item.id, record } : { action: 'add', record })
    }
  }
  return (
    <Section title={(item ? 'Edit item' : 'New item') + ' · @' + profile}>
      <form
        ref={form}
        onChange={() => warn('')}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !confirm) prepare()
        }}
      >
        <fieldset disabled={busy} className="agent-form">
          <div hidden={!!confirm} className="vault-edit">
            <Row
              right={
                item || loginOrigin ? (
                  kinds.find(([id]) => id === kind)?.[1]
                ) : (
                  <Select
                    label={uiText("Item type")}
                    options={kinds.filter(([id]) => id !== 'payment' || paymentsAvailable())}
                    value={kind}
                    change={(value) => {
                      choose(value as VaultKind)
                      warn('')
                      remove([])
                    }}
                  />
                )
              }
            >
              {uiText("Item type")}
            </Row>
            <label>
              Item name
              <input
                className="field"
                value={label}
                maxLength={120}
                onChange={(e) => name(e.target.value)}
                autoFocus
              />
            </label>
            <label>
              {uiText("Website")}{kind !== 'login' && !item?.origin ? " " + uiText("(optional)") : ''}
              <input
                className="field"
                value={origin}
                readOnly={!!loginOrigin}
                onChange={(e) => site(e.target.value)}
                placeholder="https://example.com"
                spellCheck={false}
              />
            </label>
            <p>
              {exact
                ? 'Only ' + exact + ' will match. Subdomains and other ports are separate sites.'
                : kind === 'login'
                  ? 'Use the exact website where the login is valid.'
                  : 'An item without a website has no site restriction.'}
            </p>
            {item && (
              <p>
                {changedSite
                  ? 'Changing website access requires re-entering the protected fields.'
                  : 'Leave protected fields blank to keep the saved values.'}
              </p>
            )}
            {Object.entries(vaultFields[kind]).map(([key, title]) =>
              key === 'identifier_type' ? (
                <Row
                  key={key}
                  right={<Select label={title} value={method} change={identify} options={ids} />}
                >
                  {title}
                </Row>
              ) : (
                <div key={key}>
                  <label>
                    {title}
                    {!required.includes(key) ? " " + uiText("(optional)") : ''}
                    <input
                      type={key === 'identifier' ? 'text' : 'password'}
                      autoComplete="new-password"
                      spellCheck={false}
                      disabled={clear.includes(key)}
                      className="field"
                      maxLength={8192}
                      name={key}
                      defaultValue={key === 'identifier' ? item?.identifier || '' : ''}
                    />
                  </label>
                  {item && !required.includes(key) && (key !== 'otp_secret' || item.has_otp) && (
                    <label>
                      <input
                        type="checkbox"
                        checked={clear.includes(key)}
                        onChange={(e) =>
                          remove(e.target.checked ? [...clear, key] : clear.filter((k) => k !== key))
                        }
                      />{' '}
                      Clear saved {title.toLowerCase()}
                    </label>
                  )}
                </div>
              ),
            )}
            {warning && (
              <p role="alert" className="danger">
                {warning}
              </p>
            )}
            <div className="agent-actions">
              <button type="button" className="secondary" onClick={close}>
                {uiText("Cancel")}
              </button>
              {item && (
                <button type="button" className="secondary" onClick={() => review('remove')}>
                  Remove item
                </button>
              )}
              <button className="primary" type="submit">
                Review item
              </button>
            </div>
          </div>
          {confirm && (
            <>
              <strong>
                {confirm === 'remove'
                  ? 'Remove ' + item?.label + ' from the Hermes vault?'
                  : (item ? 'Update ' : 'Save ') + label + ' in the Hermes vault?'}
              </strong>
              <p>
                {confirm === 'remove'
                  ? 'This permanently removes this record. It does not change your account with the website.'
                  : (changedSite ? 'Previous scope was ' + (item?.origin || 'unrestricted') + '. ' : '') +
                    (exact ? 'The exact website is ' + exact + '.' : 'There is no website restriction.')}
              </p>
              {confirm === 'save' && summary.length > 0 && <p>{summary.join(' · ')}</p>}
              <div className="agent-actions">
                <button type="button" className="secondary" onClick={() => review(undefined)}>
                  Back to item
                </button>
                <button type="button" className="primary" onClick={() => void submit()}>
                  {confirm === 'remove' ? uiText("Confirm removal") : 'Save item'}
                </button>
              </div>
            </>
          )}
        </fieldset>
      </form>
    </Section>
  )
}
function ManagerSource({ source: s, save, close, busy, profile }: EditorProps & { source: VaultSource }) {
  const [change, ask] = useState<'lock' | 'enable' | 'disable' | 'unlock'>()
  const input = useRef<HTMLInputElement>(null)
  const name = s.name
  const actions = { lock: 'Lock', unlock: 'Unlock for this session', enable: 'Enable', disable: 'Disable' }
  return (
    <Section title={s.display_name + ' · @' + profile}>
      <fieldset className="agent-form" disabled={busy}>
        {change ? (
          <>
            <p>
              {actions[change]} {s.display_name} for @{profile}?{' '}
              {change === 'unlock'
                ? 'The password goes once to the password manager on the Hermes host.'
                : change === 'enable'
                  ? 'The Bot can request matching logins while this manager is unlocked.'
                  : 'Matching logins will no longer appear for this Bot.'}
            </p>
            {change === 'unlock' && (
              <label>
                Manager password
                <input type="password" className="field" autoComplete="off" ref={input} />
              </label>
            )}
            <button
              className="primary"
              onClick={() => {
                if (change === 'unlock' && input.current) {
                  const password = input.current.value
                  input.current.value = ''
                  void save({ action: 'unlock', name, password })
                } else if (change !== 'unlock') void save({ action: change, name })
              }}
            >
              {uiText("Confirm")} {actions[change].toLowerCase()}
            </button>
            <button className="secondary" onClick={() => ask(undefined)}>
              {uiText("Back")}
            </button>
          </>
        ) : (
          <>
            {s.installed && s.enabled && s.needs_unlock && (
              <button className="secondary" onClick={() => ask(s.unlocked ? 'lock' : 'unlock')}>
                {s.unlocked ? actions.lock : actions.unlock}
              </button>
            )}
            <button className="secondary" onClick={() => ask(s.enabled ? 'disable' : 'enable')}>
              {s.enabled ? actions.disable : actions.enable} source
            </button>
            <button className="secondary" onClick={close}>
              {uiText("Cancel")}
            </button>
          </>
        )}
      </fieldset>
    </Section>
  )
}
export function Vault({ bot, go, protect }: FeatureProps) {
  const profile = bot.id
  const host = useHQ((s) => s.host)
  const remote = isRemote(host)
  const locked = !!host?.readOnly
  const environment = useResource(
    async () => !remote || !!(await window.hq.call('agentKeys', { profile })).fields.length,
    [remote, profile],
  )
  const vault = useResource(() => window.hq.call('vault', { profile }), [profile])
  const [query, type] = useState('')
  const [edit, open] = useState<Edit>()
  const action = useAction()
  const data = vault.value
  const manager = data?.sources.some(
    (source) => source.name === 'onepassword' && source.installed && source.enabled,
  )
  const access = useResource(
    async () =>
      manager ? (await window.hq.call('onePassword', { profile, action: 'status' })).status : undefined,
    [profile, manager, data?.revision],
  )
  const close = () => {
    open(undefined)
    action.reset()
  }
  const refresh = () => {
    vault.reload()
    access.reload()
  }
  useEffect(() => {
    if (edit) protect('key edit')
    return () => protect()
  }, [edit, protect])
  useEffect(
    () =>
      window.hq.listen((e) => {
        if (
          e.kind === 'vaultChanged' &&
          (!e.profile || e.profile === profile) &&
          !action.busy &&
          edit?.mode !== 'manager'
        ) {
          close()
          refresh()
        }
      }),
    [profile, edit, action.busy],
  )
  useEffect(() => {
    if (locked) close()
  }, [locked])
  const save = (change: VaultChange) =>
    action.run(async () => {
      if (!data) return
      const next = await window.hq.call('vault', { profile, edit: { ...change, revision: data.revision } })
      open(undefined)
      vault.reloadWith(next)
      access.reload()
    }, 'Vault updated.')
  const props = { profile, close, save, busy: action.busy }
  if (edit)
    return (
      <>
        {action.feedback}
        {edit.mode === 'item' ? (
          <VaultEditor {...props} item={edit.item} />
        ) : edit.mode === 'source' ? (
          <ManagerSource {...props} source={edit.source} />
        ) : access.value ? (
          <OnePassword
            profile={profile}
            status={access.value}
            close={() => {
              close()
              refresh()
            }}
          />
        ) : (
          <button className="secondary" onClick={close}>
            Back to Vault
          </button>
        )}
      </>
    )

  const matches = data?.items.filter((i) =>
    [i.label, i.identifier, i.kind, i.backend, i.origin, ...(i.allowed_origins || [])]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase()),
  )
  return (
    <>
      <p className="settings-note">
        Manage saved items for {bot.name}. Hermes shows their names and website access. Protected values stay
        in the vault.
      </p>
      {paymentsAvailable() && (
        <Section>
          <Row
            action={() => go('extensions', 'shopping')}
            detail={uiText("Stripe Link, Shop Pay, saved cards and addresses")}
          >
            {uiText("Shopping & payments")}
          </Row>
        </Section>
      )}
      <div className="agent-vault-links">
        {!locked && data && (
          <button className="secondary" onClick={() => open({ mode: 'item' })}>
            New vault item
          </button>
        )}
        {!remote && !locked && (
          <button className="secondary" onClick={() => go('setup', 'vault')}>
            Vault setup
          </button>
        )}
        {(!remote || environment.value) && (
          <button className="secondary" onClick={() => go('keys')}>
            {uiText("Keys & environment")}
          </button>
        )}
      </div>
      <label className="search-field">
        <Search size={15} />
        <input
          type="search"
          placeholder={uiText("Search vault")}
          aria-label={uiText("Search vault")}
          value={query}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      {action.feedback}
      <Feedback {...vault} />
      {data && (
        <Section
          title={uiText("Sources")}
          action={<Button icon={RefreshCw} label={uiText("Refresh vault")} plain size={15} onClick={refresh} />}
        >
          {data.sources.map((s) => {
            const persistent = s.name === 'onepassword' && access.value?.connected
            const detail = !s.installed
              ? 'Not installed'
              : !s.enabled
                ? 'Disabled'
                : persistent
                  ? 'Authorized'
                  : s.needs_unlock && !s.unlocked
                    ? 'Locked'
                    : 'Available'
            return (
              <Row
                key={s.name}
                icon={KeyRound}
                detail={detail}
                action={
                  locked || s.name === 'local' || (!s.installed && !s.enabled)
                    ? undefined
                    : () => open({ mode: 'source', source: s })
                }
              >
                {s.display_name}
              </Row>
            )
          })}
          {access.value?.supported && (
            <Row
              detail={
                access.value.connected
                  ? (access.value.vaults.join(', ') || 'Connected') + ' · ' + access.value.bots + ' Bots'
                  : 'Choose vaults on the gateway computer.'
              }
              action={locked ? undefined : () => open({ mode: 'manager' })}
            >
              1Password access
            </Row>
          )}
        </Section>
      )}
      {matches && (
        <Section title={'Items · ' + matches.length}>
          {matches.map((i) => (
            <Row
              key={i.backend + ':' + i.id}
              icon={FileKey2}
              detail={[
                i.backend,
                i.identifier,
                i.allowed_origins?.length ? i.allowed_origins.join(', ') : i.origin,
              ]
                .filter(Boolean)
                .join(' · ')}
              action={
                !locked && i.backend === 'local' && Object.hasOwn(vaultFields, i.kind)
                  ? () => open({ mode: 'item', item: i })
                  : undefined
              }
              right={<small>{i.kind}</small>}
            >
              {i.label}
            </Row>
          ))}
          {!matches.length && (
            <Row>{query ? uiText("No matching items") : 'No vault items reported for this Bot.'}</Row>
          )}
        </Section>
      )}
    </>
  )
}
