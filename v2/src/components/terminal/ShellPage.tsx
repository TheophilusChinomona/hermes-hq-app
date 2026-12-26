import { computerWords } from '../../computerText'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ClipboardPaste,
  Copy,
  Download,
  LockKeyhole,
  Plus,
  Server,
  SlidersHorizontal,
  SquareTerminal,
} from 'lucide-react'
import {
  terminalKeys as keys,
  faces,
  maxKeys,
  maxShells,
  pasteText,
  shellAddOn,
  tabForCommand,
  type Face,
  type ShellRequest,
  type ShellTab,
  type ShellView,
} from '../../shared/shells'
import { errorText } from '../../shared/identity'
import { navigate, openAgent, toast, useHQ } from '../../store'
import { anchor, Button, copy, Dialog, Menu, Spinner, Toggle, type MenuPoint } from '../ui'
import { fill } from '../../shared/modelFallback'
import { clearWaitingCommand, waitingCommand } from '../../terminalHandoff'
import { Screen, type Mode, type ScreenActions, type ScreenStatus } from './Screen'
import './terminal.css'

type Prompt = { kind: 'paste' | 'options' | 'end' | 'copy'; key: string; value: string }
const call = (q: ShellRequest) => window.hq.call('shells', q)
export function ShellPage() {
  const [page] = useState(() => crypto.randomUUID())
  const [current, change] = useState<ShellView>()
  const [pending, busy] = useState(false)
  const [failure, error] = useState('')
  const [status, setStatus] = useState<Record<string, ScreenStatus>>({})
  const [active, setActive] = useState<Prompt>()
  const [offer, setOffer] = useState<{ key: string; value: string }>()
  const [mode, setMode] = useState<Mode>()
  const [machineMenu, openMachines] = useState<MenuPoint>()
  const [font, editFont] = useState<{ face: Face; size: number }>({ face: 'SF Mono', size: 14 })
  // A fix command from a chat. It gets its own new shell, and is typed only after the review below.
  const [handoff, hold] = useState<
    { command: string; key?: string; full?: boolean; elsewhere?: boolean } | undefined
  >(() => {
    const command = waitingCommand()
    return command ? { command } : undefined
  })
  const counter = useRef(0)
  const api = useRef(new Map<string, ScreenActions>())
  // Terminal runs in the default profile's add-on, whichever Bot is open.
  const addOnBot = useHQ((s) => s.bots.find((b) => b.id === 'default' && !b.members)?.id)
  const [asked, updateAsked] = useState(false)
  const restricted = useHQ((s) => s.host?.readOnly)
  const deviceUnlock = useHQ((s) => s.host?.platform !== 'linux')
  const tab = current?.tabs.find((t) => t.key === current.selected)
  const key = tab?.key ?? ''
  const phase = status[key]?.phase
  const screen = () => api.current.get(key)
  function message(e: unknown) {
    error(errorText(e) || 'Can’t open Terminal right now.')
  }
  async function run(q: ShellRequest) {
    const revision = ++counter.current
    busy(true)
    error('')
    try {
      const view = await call(q)
      if (revision !== counter.current) return
      if (view) change(view)
      return view
    } catch (e) {
      if (revision === counter.current) message(e)
    } finally {
      if (revision === counter.current) busy(false)
    }
  }
  useLayoutEffect(() => clearWaitingCommand, [])
  async function open() {
    const fresh = handoff && !handoff.key
    const view = await run({ action: 'open', page, ...(fresh ? { fresh: true as const } : {}) })
    if (!fresh || !view?.open || !view.selected) return
    if (view.fresh) return hold({ ...handoff, key: view.selected })
    const target = tabForCommand(view)
    if (target && target.key !== view.selected && !(await run({ action: 'select', page, key: target.key })))
      return
    hold({ ...handoff, key: target?.key ?? view.selected, full: true, elsewhere: !target })
  }
  useLayoutEffect(() => {
    function hide() {
      counter.current++
      change((v) => v && { ...v, open: false, tabs: [], selected: undefined })
      setActive(undefined)
      setOffer(undefined)
      editFont({ face: 'SF Mono', size: 14 })
      setStatus({})
      setMode(undefined)
      openMachines(undefined)
      busy(false)
      error('')
    }
    const stop = window.hq.listen((e) => {
      if (e.kind === 'shells' && e.page === page && e.type === 'lock') {
        hide()
        void run({ action: 'inspect' })
      }
      // Another saved gateway was added, renamed, removed or locked.
      if (e.kind === 'shells' && e.page === page && e.type === 'changed')
        void call({ action: 'inspect' })
          .then((view) => {
            if (view) change((v) => (v?.open ? view : v))
          })
          .catch(() => {})
    })
    const visibility = () => {
      if (document.hidden) {
        hide()
        void call({ action: 'close', page }).catch(() => {})
      }
    }
    document.addEventListener('visibilitychange', visibility)
    void run({ action: 'inspect' })
    return () => {
      counter.current++
      stop()
      document.removeEventListener('visibilitychange', visibility)
      void call({ action: 'close', page }).catch(() => {})
    }
  }, [page])
  useLayoutEffect(() => {
    setMode(undefined)
    setOffer(undefined)
    document
      .querySelector('.shell-tabs [aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [key])
  const resume = () => {
    setActive(undefined)
    screen()?.focus()
  }
  useLayoutEffect(() => {
    if (!current?.open || restricted || active) return
    // Shortcuts can arrive before the saved font comes back from Electron.
    let requestedSize = current.size
    const changeSize = async (event: Event) => {
      const step = (event as CustomEvent<number>).detail
      const size = step === 0 ? 14 : Math.max(8, Math.min(32, requestedSize + step))
      if (size === requestedSize) return
      requestedSize = size
      const saving = run({ action: 'font', page, face: current.face, size })
      const revision = counter.current
      if (!(await saving) && revision === counter.current) requestedSize = current.size
    }
    window.addEventListener('hq.terminal.text', changeSize)
    return () => window.removeEventListener('hq.terminal.text', changeSize)
  }, [page, current, restricted, active])
  function paste(text: string, owner = key) {
    const code = api.current.get(owner)
    if (!code || code !== screen()) return
    const value = pasteText(text)
    if (!value) return
    if (new TextEncoder().encode(value).length > maxKeys - 16)
      return error('Paste less than 64 KB at a time.')
    if (value.includes('\n') || value !== text) setActive({ kind: 'paste', value, key: owner })
    else {
      code.paste(value)
      code.focus()
    }
  }
  async function pasteClipboard() {
    const owner = screen()
    try {
      const text = await window.hq.call('clipboardText', undefined)
      if (api.current.get(key) === owner) paste(text)
    } catch {
      error('Paste with the keyboard instead.')
    }
  }
  async function save() {
    if (!active || active.key !== key || !tab || !current) return
    const name = active.value.trim()
    if (name !== tab.name && !(await run({ action: 'rename', page, key, name }))) return
    if (
      (font.size !== current.size || font.face !== current.face) &&
      !(await run({ action: 'font', page, ...font }))
    )
      return
    resume()
  }
  async function finish(action: 'remove' | 'end') {
    if (await run({ action, page, key })) {
      setActive(undefined)
      setStatus((s) => {
        const next = { ...s }
        delete next[key]
        return next
      })
    }
  }
  const forget = (
    <button
      type="button"
      className="secondary"
      disabled={pending}
      onClick={() => void run({ action: 'forget' })}
    >
      {uiText('Remove access')}
    </button>
  )
  const add = (
    <Button
      data-new-shell
      icon={Plus}
      plain
      label={uiText('New shell')}
      disabled={pending || current?.tabs.length === maxShells}
      onClick={() => void run({ action: 'add', page })}
    />
  )
  const outdated = failure === shellAddOn
  const warning = failure && !outdated && (
    <div className="shell-error" role="alert">
      {errorWords(failure)}
    </div>
  )
  if (outdated && !restricted && current)
    return (
      <section className="shell-entry">
        <Download size={30} />
        <h3>{uiText('Update the Add-on')}</h3>
        <p role="alert">
          {asked
            ? fill(
                'Once the HQ add-on on %@ is updated and Hermes has restarted, try again.',
                current.computer,
              )
            : fill('The Terminal needs version 0.9.25 or later of the HQ add-on on %@.', current.computer)}
        </p>
        <div className="shell-buttons">
          <button className="secondary" type="button" disabled={pending} onClick={() => void open()}>
            {pending ? <Spinner /> : uiText('Try again')}
          </button>
          <button
            className="primary"
            type="button"
            disabled={pending}
            onClick={() => {
              updateAsked(true)
              openAgent('extensions', 'hq-updates', addOnBot)
            }}
          >
            {uiText('Update Add-on')}
          </button>
        </div>
      </section>
    )
  const machines = current?.machines ?? []
  const addOn = machines.length > 0 && (
    <Button
      icon={ChevronDown}
      plain
      label={uiText('New Tab On')}
      aria-haspopup="menu"
      aria-expanded={!!machineMenu}
      disabled={pending || current?.tabs.length === maxShells}
      onClick={(e) => openMachines(machineMenu ? undefined : anchor(e, false, true))}
    />
  )
  const title = (t: ShellTab) => (t.machine ? t.name + ' · ' + t.machine : t.name)
  const place = tab?.machine ?? current?.computer ?? ''
  if (!current?.open || restricted)
    return (
      <section className="shell-entry">
        {current?.allowed ? <LockKeyhole size={30} /> : <SquareTerminal size={30} />}
        <h3>{current?.computer || uiText('Terminal')}</h3>
        {restricted ? (
          <p>{uiText('Terminal is unavailable while this gateway is read-only.')}</p>
        ) : current?.allowed ? (
          <p>
            {uiText(
              'Open a shell on this computer. When you leave, disconnected shells can keep running for up to 15 minutes.',
            )}
          </p>
        ) : current ? (
          <p>
            Terminal can run commands and change files as the user running Hermes. All Bots on this computer
            share the same shells. {computerWords('This Mac will ask you to unlock Terminal when you open it.')}
          </p>
        ) : null}
        {handoff && !restricted && <p>{fill('You can review “%@” before it runs.', handoff.command)}</p>}
        {warning}
        <div className="shell-buttons">
          {current?.allowed ? (
            forget
          ) : (
            <button className="secondary" type="button" onClick={() => navigate('chat')}>
              {uiText('Back to chat')}
            </button>
          )}
          {!restricted && (
            <button
              className="primary"
              type="button"
              disabled={pending}
              onClick={() => {
                if (!current) void run({ action: 'inspect' })
                else if (!current.allowed) void run({ action: 'allow' })
                else void open()
              }}
            >
              {pending ? (
                <Spinner />
              ) : !current ? (
                uiText('Try again')
              ) : !current.allowed ? (
                uiText('Enable Terminal')
              ) : current.requireUnlock ? (
                uiText('Unlock Terminal')
              ) : (
                uiText('Open Terminal')
              )}
            </button>
          )}
        </div>
      </section>
    )
  const connected = phase === 'connected'
  function type(text?: string) {
    hold(undefined)
    if (text) screen()?.send(text)
    screen()?.focus()
  }
  const accepting = connected || phase === 'retrying'
  return (
    <div className="shell-deck">
      <div className="shell-head">
        <div className="shell-tabs" role="group" aria-label={uiText('Shell tabs')}>
          {current.tabs.map((t) => (
            <button
              type="button"
              key={t.key}
              title={title(t)}
              aria-pressed={t.key === key}
              disabled={pending}
              onClick={() =>
                t.key === key ? screen()?.focus() : void run({ action: 'select', page, key: t.key })
              }
            >
              {title(t)}
            </button>
          ))}
        </div>
        {add}
        {addOn}
        {machineMenu && (
          <Menu
            at={machineMenu}
            close={() => openMachines(undefined)}
            items={machines.map(({ id, name }) => ({
              label: name,
              icon: Server,
              action: () => void run({ action: 'addOn', page, machine: id }),
            }))}
          />
        )}
        {tab && (
          <Button
            plain
            label={uiText('Shell settings')}
            icon={SlidersHorizontal}
            onClick={() => {
              setActive({ kind: 'options', key, value: tab.name })
              editFont({ face: current.face, size: current.size })
            }}
          />
        )}
        <Button
          icon={LockKeyhole}
          plain
          label={uiText('Close and hide Terminal')}
          onClick={() => void run({ action: 'close', page })}
        />
      </div>
      {current.tabs.map((t) => (
        <Screen
          key={t.key}
          page={page}
          id={t.key}
          name={title(t)}
          face={current.face}
          size={current.size}
          api={api}
          selected={t.key === key}
          mode={mode}
          reset={() => setMode(undefined)}
          onStatus={(s) => {
            setStatus((old) => ({ ...old, [t.key]: s }))
            if (s.phase !== 'connected') {
              setOffer((old) => (old?.key === t.key ? undefined : old))
              setActive((old) => (old?.key === t.key && old.kind === 'copy' ? undefined : old))
            }
          }}
          onCopyOffer={(value) => {
            if (!active && phase === 'connected') setOffer((old) => old ?? { key: t.key, value })
          }}
          onPaste={(text) => paste(text, t.key)}
          onError={error}
        />
      ))}
      {!current.tabs.length ? (
        <div className="shell-entry">
          <p>{uiText('No open shells.')}</p>
          <button className="primary" disabled={pending} onClick={() => void run({ action: 'add', page })}>
            {uiText('Start a shell')}
          </button>
        </div>
      ) : (
        <>
          <div className="shell-status">
            <span className="ellipsis" title={place}>
              {place}
            </span>
            <span role="status">{uiText(status[key]?.message ?? '').replace('%@', () => place)}</span>
            {offer?.key === key && connected && (
              <button
                className="secondary"
                onClick={() => {
                  setActive({ ...offer, kind: 'copy' })
                  setOffer(undefined)
                }}
              >
                {uiText('Review copy')}
              </button>
            )}
            {phase === 'stopped' && (
              <button className="secondary" onClick={() => screen()?.retry()}>
                {uiText('Reconnect')}
              </button>
            )}
            {(phase === 'stopped' || phase === 'ended') && (
              <button className="secondary" onClick={() => void finish('remove')}>
                {uiText('Close tab')}
              </button>
            )}
          </div>
          <div className="shell-tools">
            <div role="group" aria-label={uiText('Terminal keys')}>
              {(['Ctrl', 'Alt'] as const).map((m) => (
                <button
                  type="button"
                  key={m}
                  disabled={!accepting}
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(mode === m ? undefined : m)
                    screen()?.focus()
                  }}
                >
                  {m}
                </button>
              ))}
              {keys.map(([label, s]) => (
                <button
                  type="button"
                  key={label}
                  disabled={!accepting}
                  onClick={() => {
                    screen()?.send(s)
                    screen()?.focus()
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button
              plain
              label={uiText('Copy selection or screen')}
              icon={Copy}
              onClick={() => {
                const text = screen()?.copy()
                if (text)
                  void navigator.clipboard
                    .writeText(text)
                    .then(() => toast(uiText('Copied')))
                    .catch(() => error('Couldn’t copy this selection.'))
              }}
            />
            <Button
              plain
              label={uiText('Paste')}
              disabled={!accepting}
              icon={ClipboardPaste}
              onClick={() => void pasteClipboard()}
            />
          </div>
        </>
      )}
      {!active && warning}
      {!active && handoff?.key === key && (connected || handoff.elsewhere) && (
        <Dialog
          className="shell-dialog"
          header
          label={
            handoff.full && !handoff.elsewhere
              ? uiText('Run in Current Tab?')
              : uiText('Run Command in Terminal?')
          }
          onClose={() => type()}
          footer={
            <>
              <button type="button" className="secondary" onClick={() => type()}>
                {uiText('Cancel')}
              </button>
              {handoff.full ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    void copy(handoff.command)
                    type()
                  }}
                >
                  {uiText('Copy Command')}
                </button>
              ) : (
                <button type="button" className="secondary" onClick={() => type(handoff.command)}>
                  {uiText('Prefill Only')}
                </button>
              )}
              {!handoff.elsewhere && (
                <button type="button" className="primary" onClick={() => type(handoff.command + '\r')}>
                  {handoff.full ? uiText('Run Here') : uiText('Run Command')}
                </button>
              )}
            </>
          }
        >
          <div className="dialog-body">
            <p>
              {handoff.elsewhere
                ? fill(
                    'Every open tab is on another computer. Copy “%@”, then close a tab and open one on %@.',
                    handoff.command,
                    current?.computer ?? '',
                  )
                : handoff.full
                  ? fill(
                      'All %@ terminal tabs are open. Run “%@” in this tab, or copy it to paste into an idle shell.',
                      String(maxShells),
                      handoff.command,
                    )
                  : uiText('Confirm running this command on the computer running Hermes:')}
            </p>
            {!handoff.full && <code>{handoff.command}</code>}
          </div>
        </Dialog>
      )}
      {active && tab && active.key === key && (
        <Dialog
          label={
            active.kind === 'copy'
              ? uiText('Review copy')
              : active.kind === 'options'
                ? uiText('Shell settings')
                : active.kind === 'paste'
                  ? uiText('Review paste')
                  : uiText('End this shell?')
          }
          header
          className="shell-dialog"
          onClose={resume}
          footer={
            <>
              <button
                type="button"
                className="secondary"
                data-focus={active.kind !== 'options' || undefined}
                onClick={resume}
              >
                {uiText('Cancel')}
              </button>
              {active.kind === 'copy' ? (
                <button
                  className="primary"
                  disabled={!connected}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(active.value)
                      .then(() => toast(uiText('Copied')))
                      .catch(() => toast('Couldn’t copy this text.'))
                    resume()
                  }}
                >
                  {uiText('Copy text')}
                </button>
              ) : active.kind === 'options' ? (
                <button
                  type="button"
                  className="primary"
                  disabled={pending || !active.value.trim()}
                  onClick={() => void save()}
                >
                  {uiText('Done')}
                </button>
              ) : active.kind === 'paste' ? (
                <button
                  type="button"
                  className="primary"
                  disabled={!connected || !active.value}
                  onClick={() => {
                    screen()?.paste(active.value)
                    resume()
                  }}
                >
                  {uiText('Paste into shell')}
                </button>
              ) : (
                <button
                  className="primary"
                  type="button"
                  disabled={pending || !connected}
                  onClick={() => void finish('end')}
                >
                  {uiText('End shell')}
                </button>
              )}
            </>
          }
        >
          <div className="dialog-body">
            {active.kind === 'copy' ? (
              <>
                <p>
                  A program in {tab.name} on {place} wants to replace your clipboard.
                </p>
                <textarea readOnly aria-label={uiText('Text to copy')} rows={7} value={active.value} />
              </>
            ) : active.kind === 'paste' ? (
              <>
                <p>
                  Pasting into {tab.name} on {place} could run commands immediately.
                </p>
                <textarea
                  aria-label={uiText('Text to paste')}
                  value={active.value}
                  rows={7}
                  spellCheck={false}
                  onChange={(e) => setActive({ ...active, value: pasteText(e.target.value) })}
                />
              </>
            ) : active.kind === 'end' ? (
              <p>This stops {tab.name} and any commands still running in it. Other shells stay open.</p>
            ) : (
              <>
                <label>
                  {uiText('Tab name')}
                  <input
                    data-focus
                    maxLength={60}
                    value={active.value}
                    onChange={(e) => setActive({ ...active, value: e.target.value })}
                  />
                </label>
                {current.tabs.length > 1 && (
                  <div className="shell-buttons">
                    <button
                      className="secondary"
                      disabled={pending || current.tabs[0] === tab}
                      onClick={() => void run({ action: 'move', page, key, by: -1 })}
                    >
                      {uiText('Move left')}
                    </button>
                    <button
                      className="secondary"
                      disabled={pending || current.tabs.at(-1) === tab}
                      onClick={() => void run({ action: 'move', page, key, by: 1 })}
                    >
                      {uiText('Move right')}
                    </button>
                  </div>
                )}
                <label>
                  {uiText('Font')}
                  <select
                    aria-label={uiText('Font')}
                    value={font.face}
                    onChange={(e) => editFont({ ...font, face: e.target.value as Face })}
                  >
                    {faces.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {uiText('Text size')}
                  <select
                    aria-label={uiText('Text size')}
                    value={font.size}
                    onChange={(e) => editFont({ ...font, size: Number(e.target.value) })}
                  >
                    {Array.from({ length: 25 }, (_, i) => (
                      <option key={i}>{i + 8}</option>
                    ))}
                  </select>
                </label>
                {deviceUnlock && (
                  <div className="shell-lock">
                    {uiText('Require device unlock')}
                    <Toggle
                      label={uiText('Require device unlock')}
                      disabled={pending}
                      on={current.requireUnlock}
                      change={(enabled) => void run({ action: 'lock', enabled })}
                    />
                  </div>
                )}
                <div className="shell-buttons">
                  <button
                    className="secondary"
                    onClick={() => {
                      screen()?.clear()
                      resume()
                    }}
                  >
                    {uiText('Clear screen')}
                  </button>
                  <button
                    className="secondary"
                    disabled={!connected}
                    onClick={() => setActive({ kind: 'end', key, value: '' })}
                  >
                    {uiText('End shell…')}
                  </button>
                  {forget}
                </div>
              </>
            )}
            {warning}
          </div>
        </Dialog>
      )}
    </div>
  )
}
