import { uiText } from '../shared/localization'
import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Check,
  Cloud,
  KeyRound,
  Laptop,
  Pencil,
  Plus,
  Server,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { errorText } from '../shared/identity'
import { CloudGateways } from './CloudGateways'
import { SSHSignIn } from './SSHSignIn'
import { OpenClawSignIn } from './OpenClawSignIn'
import { GatewaySignIn } from './GatewaySignIn'
import { LinkedBotsDialog } from './LinkedBots'
import type { RemoteGatewayState } from '../shared/types'
import { openAgent, set, changeReadOnly, guardSettings, selectBot, toast, useHQ, type State } from '../store'
import { Button, Dialog, Feedback, Row, Section, Spinner, useResource, Toggle } from './ui'
import type { GatewayEntry } from '../shared/utilityWindows'
import { GatewayVersionLine, useGatewayVersions } from './GatewayVersion'
import { openGateways, openNative } from '../native'
import '../gateways.css'

type Gateway = RemoteGatewayState['gateways'][number]
type Entry = GatewayEntry | 'reauth' | 'guide' | 'access'
export const localGateway: Gateway = { id: '', name: 'Local Hermes', base: 'On this Mac' }

function useGatewayDirectory(close?: () => void, initialError = '', paused = false) {
  const list = useResource(
    async () => (window.hq?.utility ? undefined : window.hq.call('gatewayList', undefined)),
    [],
    true,
  )
  const [edit, setEdit] = useState<Gateway | GatewayEntry>()
  const [error, setError] = useState(initialError)
  const [opening, setOpening] = useState<string>()
  const pausedRef = useRef(paused || !!edit)
  pausedRef.current = paused || !!edit
  const state = list.value
  const selected = state?.active ? state.gateways.find((g) => g.id === state.active) : localGateway
  const others = state ? [localGateway, ...state.gateways].filter((g) => g.id !== state.active) : []

  // A sign-in can open a new window, and another window can rename or remove a gateway.
  useEffect(() => {
    if (window.hq?.utility) return
    const refresh = () => {
      if (!pausedRef.current) list.reload()
    }
    const stop = useHQ.subscribe((next, previous) => {
      if (!close && previous.gatewayOpen && !next.gatewayOpen) refresh()
    })
    window.addEventListener('focus', refresh)
    return () => {
      stop()
      window.removeEventListener('focus', refresh)
    }
  }, [])

  async function open(gateway: Gateway) {
    if (opening !== undefined) return
    setOpening(gateway.id)
    setError('')
    try {
      await window.hq.call('gatewayUse', { id: gateway.id })
      close?.()
    } catch (e) {
      if (errorText(e).includes('Gateway change cancelled')) return
      if (!gateway.id && !close) return toast(e)
      if (gateway.id) setEdit(gateway)
      setError(errorText(e))
    } finally {
      setOpening(undefined)
    }
  }

  return { list, selected, others, open, opening, edit, setEdit, error, setError }
}

function signInFor(gateway?: Gateway, entry?: Entry) {
  if (entry === 'ssh' || gateway?.transport === 'ssh') return SSHSignIn
  if (entry === 'openclaw' || gateway?.engine === 'openclaw') return OpenClawSignIn
  return GatewaySignIn
}

export function gatewayAddress(gateway: Gateway, platform?: string) {
  const prefix = gateway.engine === 'openclaw' ? 'OpenClaw · ' : gateway.transport === 'ssh' ? 'SSH · ' : ''
  const base =
    !gateway.id && gateway.base === 'On this Mac' && platform !== 'darwin'
      ? 'On this computer'
      : gateway.base
  return prefix + base
}

function GatewayRows({
  directory,
  controls,
  returnTo,
}: {
  directory: ReturnType<typeof useGatewayDirectory>
  controls?: (gateway: Gateway) => ReactNode
  returnTo?: string
}) {
  const { list, selected, others, open, opening } = directory
  const account = useHQ((s) => s.host?.account)
  const platform = useHQ((s) => s.host?.platform)
  const status = useHQ((s) => s.status)
  const writable = useHQ(s => !s.host?.readOnly)
  const update = useResource(async () => {
    if (status !== 'online' || !writable || !selected || selected.engine || window.hq.utility) return
    return window.hq.call('maintenanceCheck', {summary:true})
  }, [selected?.id, status, writable])
  const versions = useGatewayVersions(!window.hq.utility)
  if (!list.value) return <Feedback {...list} />
  const identity =
    account && [account.provider === 'nous' ? 'Nous' : account.provider, account.user].join(' · ')
  return (
    <>
      {selected && (
        <Row
          className="gateway-current"
          icon={selected.id ? Server : Laptop}
          detail={
            <>
              {identity && <span title={identity}>{identity}</span>}
              <span title={gatewayAddress(selected, platform)}>{gatewayAddress(selected, platform)}</span>
            </>
          }
          right={
            <>
              <span className="gateway-status" role="status">
                {status === 'online' ? (
                  <>
                    <Check size={15} /> {uiText("Connected")}
                  </>
                ) : status === 'connecting' ? (
                  <>
                    <Spinner size={14} /> {uiText("Connecting")}
                  </>
                ) : (
                  uiText("Offline")
                )}
              </span>
              {update.value?.available && <button className="link" onClick={() => {
                set({gatewayOpen:undefined})
                guardSettings(() => openAgent('system','maintenance'))
              }}>{uiText("Update Hermes")}</button>}
              {selected.id && controls?.(selected)}
            </>
          }
        >
          <span title={selected.name}>{selected.name}</span>
          <span className="gateway-here">{uiText("This window")}</span>
        </Row>
      )}
      {others.map((gateway) => {
        const Icon = gateway.id ? Server : Laptop
        const address = gatewayAddress(gateway, platform)
        return (
          <div key={gateway.id} className="gateway-choice">
            <button
              type="button"
              className="row"
              data-focus={returnTo === gateway.id || undefined}
              aria-disabled={opening !== undefined}
              aria-busy={opening === gateway.id}
              onClick={() => void open(gateway)}
            >
              <Icon size={17} />
              <span className="row-body">
                <span title={gateway.name}>{gateway.name}</span>
                <small title={address}>{address}</small>
                <GatewayVersionLine row={versions.row(gateway.id)} />
              </span>
              <span className="gateway-switch">{opening === gateway.id ? uiText("Switching…") : 'Switch'}</span>
            </button>
            {gateway.id && writable && versions.row(gateway.id)?.canApply && (
              <button className="link" aria-label={uiText("Update Hermes on %@").replace('%@', gateway.name)}
                onClick={() => void versions.update(gateway.id)}>{uiText("Update")}</button>
            )}
            {gateway.id && controls?.(gateway)}
          </div>
        )
      })}
      {versions.shown && others.some((gateway) => gateway.id && !gateway.engine) && (
        <Row right={<button className="link" disabled={versions.loading} onClick={versions.refresh}>{uiText("Check versions")}</button>}
          detail={versions.error || uiText("Machines that are asleep or signed out are not checked.")}>
          {uiText("Hermes versions")}
        </Row>
      )}
    </>
  )
}

// General and Settings search share the same saved list and sign-in recovery.
const SavedGateways = createContext<ReturnType<typeof useGatewayDirectory> | null>(null)
export function useSavedGateways() {
  const directory = useContext(SavedGateways)
  if (!directory) throw new Error('Missing Settings gateway directory')
  return directory
}

export function SettingsGateways({ children }: { children: ReactNode }) {
  const directory = useGatewayDirectory()
  const { list, edit, setEdit, error, setError } = directory
  const gateway = typeof edit === 'object' ? edit : undefined
  const Login = signInFor(gateway)
  function finish() {
    setEdit(undefined)
    setError('')
    list.reload()
  }
  return (
    <SavedGateways.Provider value={directory}>
      {children}
      {gateway && <Login gateway={gateway} initialError={error} cancel={finish} close={finish} />}
    </SavedGateways.Provider>
  )
}

// Detached Settings delegates sign-in and gateway selection to its owning chat window.
export function GatewayDirectory() {
  const directory = useSavedGateways()
  const { opening } = directory
  const utility = window.hq?.utility
  const mac = useHQ(s=>s.host?.platform==='darwin')
  const [cloud,showCloud]=useState(false)
  const busy = opening !== undefined
  return (
    <Section
      className="gateway-directory"
      title={uiText("Gateways")}
      action={
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => openGateways('add')}
        >
          <Plus size={16} /> {uiText("Add gateway")}
        </button>
      }
    >
      {!utility && <GatewayRows directory={directory} />}
      <Row
        icon={SlidersHorizontal}
        label={uiText("Manage gateways")}
        className="gateway-manage"
        detail={utility ? 'Add or switch gateways in the main HQ window.' : undefined}
        action={() => {
          if (!busy) openNative('gateway')
        }}
      >
        {uiText("Manage gateways")}
      </Row>
      {mac && (cloud && !utility
        ? <CloudGateways inline cancel={()=>showCloud(false)} close={()=>showCloud(false)}/>
        : <Row icon={Cloud} action={()=>utility?openGateways('cloud'):showCloud(true)}
            detail={uiText("Manage hosted agents and desktops.")}>Hermes Cloud</Row>)}
    </Section>
  )
}

export function Gateways({ close, entry: request }: { close: () => void; entry?: Exclude<State['gatewayOpen'], boolean> }) {
  const entry = typeof request === 'string' ? request : undefined
  const failed = typeof request === 'object' ? request : undefined
  const [linking, link] = useState(false)
  const [switched, setSwitched] = useState<string>()
  const directory = useGatewayDirectory(close, failed?.error, Boolean(entry || linking || switched !== undefined))
  const { list, selected, opening, edit, setEdit, error, setError } = directory
  const background = useResource(() => window.hq.call('gatewayBackground', {}), [], true)
  const version = useHQ((s) => s.host?.version)
  const host = useHQ((s) => s.host)
  const status = useHQ((s) => s.status)
  const connectionError = useHQ((s) => s.error)
  const mac = host?.platform === 'darwin'
  const tabs = useHQ((s) => s.gatewayTabs)
  const [all, setAll] = useState(false)
  const [returnTo, restore] = useState<string>()
  const [name, setName] = useState('')
  const [rename, setRename] = useState<Gateway>()
  const [remove, setRemove] = useState<Gateway>()
  const [pending, setPending] = useState<'remove' | 'rename'>()
  const body = useRef<HTMLDivElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const form = useId()
  const state = list.value
  const working = !!pending || opening !== undefined

  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])

  // Returning from a detail replaces its trigger. Restore the same action, even after a rename.
  useLayoutEffect(() => {
    if (!returnTo) return
    const dialog = body.current?.closest('dialog')
    dialog?.querySelector<HTMLButtonElement>('[data-focus], .gateway-return')?.focus()
    restore(undefined)
  }, [returnTo])

  function dismiss() {
    if (working) return
    setError('')
    if (all) {
      restore('browse')
      setAll(false)
    } else if (rename) {
      restore('rename-' + rename.id)
      setRename(undefined)
    } else if (remove) {
      restore('remove-' + remove.id)
      setRemove(undefined)
    } else close()
  }

  function controls(gateway: Gateway) {
    return (
      <>
        <Button
          plain
          size={16}
          icon={Pencil}
          label={'Rename ' + gateway.name}
          data-focus={returnTo === 'rename-' + gateway.id || undefined}
          disabled={working}
          onClick={() => {
            setError('')
            setName(gateway.name)
            setRename(gateway)
          }}
        />
        {gateway.id !== selected?.id && (
          <Button
            plain
            size={16}
            label={'Remove ' + gateway.name}
            data-focus={returnTo === 'remove-' + gateway.id || undefined}
            icon={Trash2}
            disabled={working}
            onClick={() => {
              setError('')
              setRemove(gateway)
            }}
          />
        )}
      </>
    )
  }

  async function saveName() {
    if (!rename || working || !name.trim()) return
    setPending('rename')
    try {
      list.reloadWith(await window.hq.call('gatewayRename', { id: rename.id, name }))
      restore('rename-' + rename.id)
      setRename(undefined)
      setError('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(undefined)
    }
  }

  async function forget() {
    if (working || !remove) return
    setPending('remove')
    setError('')
    try {
      list.reloadWith(await window.hq.call('gatewayRemove', { id: remove.id }))
      restore('add')
      setRemove(undefined)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(undefined)
    }
  }

  if ((entry === 'bots' || linking) && state && selected)
    return <LinkedBotsDialog active={state.active} name={selected.name} close={entry === 'bots' ? close : () => {
      link(false)
      list.reload()
      restore('bots')
    }} />

  if (switched !== undefined)
    return (
      <OpenClawSignIn
        initialAddress={switched}
        initialError=""
        cancel={() => setSwitched(undefined)}
        close={close}
      />
    )

  // A different window may have removed the menu selection before the switch finished.
  const direct =
    entry === 'guide' ||
    entry === 'add' ||
    entry === 'access' ||
    entry === 'openclaw' ||
    entry === 'ssh' ||
    entry === 'cloud'
  const directEdit = typeof edit === 'string'
  const retry = failed && state?.gateways.find((g) => g.id === failed.id)
  if (entry !== 'bots' && (direct || directEdit || (state && (entry || retry || edit)))) {
    if (entry === 'cloud' || edit === 'cloud')
      return (
        <CloudGateways
          close={close}
          cancel={
            entry
              ? close
              : () => {
                  setEdit(undefined)
                  setError('')
                  list.reload()
                  restore('cloud')
                }
          }
        />
      )
    const gateway =
      entry === 'reauth' ? (selected?.id ? selected : undefined) : retry ?? (typeof edit === 'string' ? undefined : edit)
    const method = entry ?? (typeof edit === 'string' ? edit : undefined)
    const Login = signInFor(gateway, method)
    const finishEdit =
      entry || retry
        ? close
        : () => {
            restore(gateway?.id ?? method)
            setError('')
            setEdit(undefined)
            list.reload()
          }
    if (Login === GatewaySignIn)
      return (
        <GatewaySignIn
          gateway={gateway}
          start={entry === 'guide' || entry === 'access' ? entry : undefined}
          prefill={entry === 'add' ? host?.gatewayPrefill : undefined}
          initialError={error}
          onOpenClaw={!gateway ? (address) => setSwitched(address) : undefined}
          cancel={finishEdit}
          close={close}
        />
      )
    return (
      <Login
        gateway={gateway}
        initialError={error}
        cancel={finishEdit}
        close={close}
      />
    )
  }

  return (
    <Dialog
      label={all ? uiText("All Gateways") : rename ? uiText("Rename gateway") : remove ? uiText("Remove gateway?") : uiText("Gateways")}
      header
      className="gateways-dialog"
      onClose={dismiss}
      footer={
        all ? (
          <button className="secondary" onClick={dismiss}>
            Back to Gateways
          </button>
        ) : rename ? (
          <>
            <button className="secondary" onClick={dismiss} disabled={working}>
              {uiText("Cancel")}
            </button>
            <button className="primary" form={form} type="submit" disabled={working || !name.trim()}>
              {uiText("Save name")}
            </button>
          </>
        ) : remove ? (
          <>
            <button key="keep" className="secondary" disabled={working} onClick={dismiss} autoFocus>
              {uiText("Cancel")}
            </button>
            <button className="secondary danger" disabled={working} onClick={() => void forget()}>
              {working ? uiText("Removing…") : 'Remove gateway'}
            </button>
          </>
        ) : state || list.error ? (
          <>
            <button
              className="secondary"
              disabled={working}
              data-focus={returnTo === 'openclaw' || undefined}
              onClick={() => setEdit('openclaw')}
            >
              {uiText("Connect to OpenClaw")}
            </button>
            <button
              className="primary"
              data-focus={returnTo === 'add' || undefined}
              disabled={working}
              onClick={() => setEdit('add')}
            >
              <Plus size={16} /> {uiText("Add gateway")}
            </button>
          </>
        ) : null
      }
    >
      <div className="dialog-body" ref={body}>
        {!state && <Feedback {...list} />}
        {all && state ? (
          <AllGateways active={state.active} close={close} />
        ) : rename ? (
          <form
            id={form}
            onSubmit={(e) => {
              e.preventDefault()
              void saveName()
            }}
          >
            <label className="field-label" htmlFor={form + '-rename'}>
              {mac ? uiText("Gateway name on this Mac") : 'Gateway name on this computer'}
            </label>
            <input
              id={form + '-rename'}
              className="field"
              maxLength={64}
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="hint">{rename.base}</p>
          </form>
        ) : remove ? (
          <p>
            Remove the saved sign-in for <strong>{remove.name}</strong> from this {mac ? 'Mac' : 'computer'}? The gateway and its
            chats will stay intact. This removes the phone key and local call history saved for this gateway.
          </p>
        ) : (
          state && (
            <>
              <Section
                className="gateway-directory"
                title={uiText("Saved gateways")}
                action={version && <small>HQ {version}</small>}
              >
                <GatewayRows directory={directory} controls={controls} returnTo={returnTo} />
              </Section>
              <p className="hint" role="status">
                {opening !== undefined ? 'Opening gateway…' : 'Each gateway opens in its own HQ window.'}
              </p>
              {host?.platform === 'darwin' && (
                <Section title={uiText("More ways to connect")}>
                  <Row
                    icon={Cloud}
                    className={
                      returnTo === 'cloud' ? 'gateway-description gateway-return' : 'gateway-description'
                    }
                    action={() => setEdit('cloud')}
                    detail={uiText("Sign in with Nous to manage hosted agents and desktops.")}
                  >
                    Hermes Cloud
                  </Row>
                  <Row
                    icon={KeyRound}
                    className={
                      returnTo === 'ssh' ? 'gateway-description gateway-return' : 'gateway-description'
                    }
                    action={() => setEdit('ssh')}
                    detail={uiText("Connect to a private Hermes dashboard.")}
                  >
                    {uiText("Connect with SSH")}
                  </Row>
                </Section>
              )}
              {selected && (
                <Section
                  title={uiText("This window")}
                  action={
                    selected.id && (
                      <button
                        className="link"
                        data-focus={returnTo === selected.id || undefined}
                        disabled={working}
                        onClick={() => setEdit(selected)}
                      >
                        {uiText("Sign in again")}
                      </button>
                    )
                  }
                >
                  {status === 'offline' && connectionError && (
                    <Row className="gateway-description" detail={<span role="status">{connectionError}</span>}>
                      {uiText("Offline")}
                    </Row>
                  )}
                  <Row
                    className="gateway-description"
                    detail={
                      host?.deviceReadOnly
                        ? 'OpenClaw gave this device read-only access. Check device permissions in OpenClaw.'
                        : host?.forcedReadOnly
                          ? 'Locked at launch.'
                          : 'Browse without sending messages, decisions or changes to this gateway. Saved drafts stay here.'
                    }
                    right={
                      <Toggle
                        label={uiText("Read-only gateway")}
                        on={!!host?.readOnly}
                        disabled={!host || host.forcedReadOnly || host.deviceReadOnly}
                        change={(v) => void changeReadOnly(v).catch((e) => setError(errorText(e)))}
                      />
                    }
                  >
                    {uiText("Read-only gateway")}
                  </Row>
                  <Row
                    className="gateway-description"
                    detail={
                      mac
                        ? 'After closing this window, check this gateway every minute and count unread Bots in the Dock. Stops when you quit HQ Bot.'
                        : 'After closing this window, check this gateway every minute and count unread Bots in the app icon. Stops when you quit HQ Bot.'
                    }
                    right={
                      <Toggle
                        label={uiText("Check in the background")}
                        on={!!background.value}
                        disabled={background.loading}
                        change={(enabled) =>
                          void window.hq
                            .call('gatewayBackground', { enabled })
                            .then(background.reloadWith)
                            .catch((e) => setError(errorText(e)))
                        }
                      />
                    }
                  >
                    {uiText("Check in the background")}
                  </Row>
                  {background.error && <Feedback {...background} />}
                </Section>
              )}
              <Section title={uiText("All Gateways")}>
                {selected && (
                  <Row
                    className={returnTo === 'bots' ? 'gateway-return' : ''}
                    action={() => link(true)}
                    detail={uiText("Link a Bot’s main chat or a whole OpenClaw gateway.")}
                  >
                    {uiText("Add Bots from gateways")}
                  </Row>
                )}
                {host?.platform === 'darwin' && tabs?.available && (
                  <Row
                    className="gateway-description"
                    detail={uiText("Show Bots and tabs from saved Hermes and OpenClaw gateways. Chats open in their own window.")}
                    right={
                      <Toggle
                        label={uiText("All Gateways Together")}
                        on={tabs.enabled}
                        disabled={working}
                        change={(enabled) =>
                          void window.hq.call('gatewayTabs', { enabled }).catch((e) => setError(errorText(e)))
                        }
                      />
                    }
                  >
                    {uiText("All Gateways Together")}
                  </Row>
                )}
                <Row
                  className={returnTo === 'browse' ? 'gateway-return' : ''}
                  action={() => setAll(true)}
                  detail={uiText("See unread activity and working Bots across saved gateways.")}
                >
                  Browse all Bots
                </Row>
              </Section>
            </>
          )
        )}
        {error && (
          <p ref={alert} className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}

function AllGateways({ close }: { active: string; close: () => void }) {
  const [query, search] = useState('')
  const [error, fail] = useState('')
  const [opening, busy] = useState(false)
  const [sections, setSections] = useState<import('../shared/gateways').BrowseSection[]>()
  const view = useRef('')
  const refresh = () => {
    const token = view.current
    if (!token) return
    void window.hq.call('gatewayBrowse', {action:'refresh', view:token})
      .catch(e => fail(errorText(e)))
  }
  useEffect(() => {
    const stop = () => {
      const token = view.current
      view.current = ''
      if (token) void window.hq.call('gatewayBrowse', {action:'stop', view:token}).catch(() => {})
    }
    const visit = () => {
      if (windowHidden()) { stop(); setSections(undefined); return }
      if (view.current) return
      const token = crypto.randomUUID()
      view.current = token
      void window.hq.call('gatewayBrowse', {action:'start', view:token})
        .catch(e => { if (view.current === token) fail(errorText(e)) })
    }
    const off = window.hq.listen(event => {
      if (event.kind === 'gatewayDirectoryChanged' && event.view === view.current) setSections(event.sections)
    })
    const focused = () => { if (!windowHidden()) view.current ? refresh() : visit() }
    onVisibilityChange(visit)
    window.addEventListener('focus', focused)
    visit()
    return () => { stop(); off(); offVisibilityChange(visit); window.removeEventListener('focus', focused) }
  }, [])
  const q = query.trim().toLocaleLowerCase()
  const result = {value:sections, loading:!sections || sections.some(s => s.state === 'connecting'), reload:refresh}
  async function jump(row: string) {
    if (opening) return
    if (result.value?.find(g => g.row === row)?.sleeping) {
      set({gatewayOpen:'cloud'})
      return
    }
    fail('')
    busy(true)
    try {
      const result = await window.hq.call('gatewayBrowse', {action:'open', view:view.current, row})
      if (result.local) {
        const {profile, sid} = result.local
        close()
        guardSettings(() => void selectBot(profile, sid).catch(toast))
        return
      }
      close()
    } catch (e) {
      if (!errorText(e).includes('Gateway change cancelled')) fail(errorText(e))
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <input
        className="field"
        type="search"
        autoFocus
        value={query}
        onChange={(e) => search(e.target.value)}
        placeholder={uiText("Search Bots and gateways")}
        aria-label={uiText("Search Bots and gateways")}
      />
      <div className="gateway-options">
        <span role="status">{result.loading ? 'Checking gateways…' : 'Showing saved gateways'}</span>
        <button className="link" onClick={result.reload} disabled={result.loading}>
          {uiText("Refresh")}
        </button>
      </div>
      {!result.value && <Feedback {...result} />}
      {result.value?.map((group) => {
        const matching = group.bots.filter((bot) =>
          (group.name + ' ' + bot.name + ' ' + bot.profile).toLocaleLowerCase().includes(q),
        )
        if (q && !matching.length && !group.name.toLocaleLowerCase().includes(q)) return null
        return (
          <Section
            key={group.id}
            title={group.name}
            action={
              <small>
                {group.sleeping ? 'Sleeping' : group.state === 'online'
                  ? group.background
                    ? 'Checking in background'
                    : uiText("Connected")
                  : group.state === 'connecting'
                    ? uiText("Connecting…")
                    : uiText("Offline")}
              </small>
            }
          >
            {matching.map((bot) => (
              <Row
                key={bot.profile}
                action={() => void jump(bot.row)}
                detail={
                  [
                    bot.attention ? 'Needs you' : '',
                    bot.working ? 'Working' : '',
                    bot.unread ? bot.unread + ' unread' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || bot.profile
                }
              >
                {bot.name}
              </Row>
            ))}
            {!matching.length && <Row action={() => void jump(group.row)}>{group.sleeping ? 'Manage in Hermes Cloud' : 'Open gateway'}</Row>}
          </Section>
        )
      })}
      {q &&
        result.value &&
        !result.value.some((g) =>
          [g.name, ...g.bots.map((b) => g.name + ' ' + b.name + ' ' + b.profile)].some((s) =>
            s.toLocaleLowerCase().includes(q),
          ),
        ) && <p className="hint">{uiText("No matching Bots or gateways.")}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
