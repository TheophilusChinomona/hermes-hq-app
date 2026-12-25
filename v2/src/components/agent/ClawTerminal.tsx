import { useEffect, useRef, useState } from 'react'
import { ClipboardPaste, Copy, Paperclip, Plus, RefreshCw, X } from 'lucide-react'
import type { LiveAction, LiveView, ShellTab } from '../../shared/clawLive'
import { fillWords } from '../../shared/clawWords'
import { errorText } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import { maxKeys, pasteText, terminalKeys } from '../../shared/shells'
import {
  Screen,
  type Mode,
  type ScreenActions,
  type ScreenStatus,
  type ShellTransport,
} from '../terminal/Screen'
import { Button, Dialog, copy } from '../ui'
import '../terminal/terminal.css'
import { command, type SurfaceProps } from './liveCommand'

type Ask = { kind: 'take' | 'end'; tab: ShellTab }
const starting: ScreenStatus = { phase: 'connecting', message: 'Connecting…' }
// The same shell taken over again starts with a fresh screen.
const slot = (tab: ShellTab) => tab.id + '\n' + tab.run

export function ClawTerminal(props: SurfaceProps & { view: Extract<LiveView, { kind: 'terminal' }> }) {
  const { view, page } = props
  const api = useRef(new Map<string, ScreenActions>())
  const strip = useRef<HTMLDivElement>(null)
  const [tabs, list] = useState<ShellTab[]>([
    {
      id: view.shell,
      title: view.name,
      detail: view.detail,
      agent: false,
      attached: true,
      open: true,
      live: true,
      run: 0,
    },
  ])
  const [front, bring] = useState<string | undefined>(view.shell)
  const [statuses, update] = useState<Record<string, ScreenStatus>>({})
  const [error, fail] = useState('')
  const [unlisted, note] = useState('')
  const [mode, setMode] = useState<Mode>()
  const [uploading, wait] = useState<string>()
  const [changing, change] = useState(false)
  const [ask, question] = useState<Ask>()
  const [paste, review] = useState<{ shell: string; text: string }>()
  const mounted = tabs.filter((t) => t.run >= 0)
  // Closing the one in front brings the last one opened forward.
  const current =
    mounted.find((t) => t.id === front) ??
    mounted.reduce<ShellTab | undefined>((a, b) => (a && a.run > b.run ? a : b), undefined)
  const status = (current && statuses[slot(current)]) || starting
  const ready = !!current && status.phase === 'connected'
  const terminal = () => (current ? api.current.get(slot(current)) : undefined)
  const showPaste = (shell: string, raw: string) => {
    const text = pasteText(raw)
    if (new TextEncoder().encode(text).byteLength > maxKeys) return fail('Paste up to 64 KB at once.')
    if (!text) return
    bring(shell)
    review({ shell, text })
  }
  const receivePaste = useRef(showPaste)
  receivePaste.current = showPaste
  const submit = (input: LiveAction, shell?: string) => command(props, input, shell)
  useEffect(() => {
    const off = window.hq.clawLiveListen(({ page: target, data: d, shell }) => {
      if (target !== page) return
      if (d.kind === 'paths' && shell) receivePaste.current(shell, d.value)
      if (d.kind !== 'shells') return
      list(d.tabs)
      note(d.error ?? '')
      if (d.front) bring(d.front)
    })
    void submit({ action: 'tabs' }).catch((e) => note(errorText(e)))
    return off
  }, [page])
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current?.id, tabs.length])
  const transport = (shell: string, key: string): ShellTransport => ({
    async call(q) {
      switch (q.action) {
        case 'attach':
          await submit({ action: 'resize', size: q.size }, shell)
          return submit({ action: 'start' }, shell)
        case 'keys':
          return submit({ action: 'keys', value: new TextDecoder().decode(q.bytes) }, shell)
        case 'resize':
          return submit({ action: 'resize', size: q.size }, shell)
        case 'consumed':
          return submit({ action: 'ack', bytes: q.bytes }, shell)
      }
    },
    listen: (receive) =>
      window.hq.clawLiveListen(({ page: target, data: d, shell: from }) => {
        if (target !== page || (from !== undefined ? from !== shell : d.kind !== 'status')) return
        if (d.kind === 'output') receive({ kind: 'shells', type: 'output', key, page, data: d.data })
        if (d.kind === 'status')
          receive({
            kind: 'shells',
            type: 'status',
            key,
            page,
            phase: d.phase,
            message: d.message,
            reset: d.reset,
          })
      }),
  })
  const run = (input: LiveAction) => {
    fail('')
    question(undefined)
    change(true)
    void submit(input)
      .catch((e) => fail(errorText(e)))
      .finally(() => change(false))
  }
  const choose = (tab: ShellTab) => {
    fail('')
    if (tab.run >= 0 && (tab.open || !tab.live)) {
      if (tab.id === current?.id) terminal()?.focus()
      bring(tab.id)
    } else question({ kind: 'take', tab })
  }
  const resume = () => {
    review(undefined)
    terminal()?.focus()
  }
  const target = paste && mounted.find((t) => t.id === paste.shell)
  const start = (
    <button
      type="button"
      className="secondary"
      disabled={changing}
      onClick={() => run({ action: 'newShell' })}
    >
      {uiText('New terminal session')}
    </button>
  )
  return (
    <div className="claw-live-terminal">
      <div className="shell-head">
        <div className="shell-tabs" role="group" aria-label={uiText('Terminal sessions')} ref={strip}>
          {tabs.map((t) => {
            const phase = statuses[slot(t)]?.phase
            return (
              <span
                key={t.id}
                className="claw-shell-tab"
                data-ended={phase === 'ended' || !t.live || undefined}
              >
                <button
                  type="button"
                  title={[t.title, t.detail].filter(Boolean).join(' · ')}
                  aria-pressed={t.id === current?.id}
                  disabled={changing}
                  onClick={() => choose(t)}
                >
                  {t.title}
                  {t.agent && <small>{uiText('Agent')}</small>}
                </button>
                <Button
                  plain
                  size={14}
                  icon={X}
                  disabled={changing}
                  label={uiText('Close terminal session') + ': ' + t.title}
                  onClick={() =>
                    t.live ? question({ kind: 'end', tab: t }) : run({ action: 'hideShell', value: t.id })
                  }
                />
              </span>
            )
          })}
        </div>
        <Button
          plain
          size={16}
          icon={Plus}
          label={uiText('New terminal session')}
          disabled={changing}
          onClick={() => run({ action: 'newShell' })}
        />
        <Button
          plain
          size={16}
          icon={RefreshCw}
          label={uiText('Refresh terminals')}
          disabled={changing}
          onClick={() => run({ action: 'tabs' })}
        />
      </div>
      {current ? (
        <div className="shell-status">
          <strong className="ellipsis" title={current.detail}>
            {current.title}
          </strong>
          <span role="status">{status.message}</span>
          {status.phase === 'stopped' && (
            <button
              className="secondary"
              onClick={() => {
                fail('')
                terminal()?.retry()
              }}
            >
              {uiText('Reconnect')}
            </button>
          )}
          {status.phase === 'ended' && current.live && !current.open && (
            <button className="secondary" onClick={() => question({ kind: 'take', tab: current })}>
              {uiText('Take over')}
            </button>
          )}
        </div>
      ) : (
        <div className="shell-entry">
          <h3>{uiText(tabs.length ? 'No terminal open here' : 'No live terminal sessions')}</h3>
          <p>
            {uiText(
              tabs.length ? 'Pick a session above, or start a new one.' : 'Start a shell on the gateway.',
            )}
          </p>
          {start}
        </div>
      )}
      {mounted.map((t) => {
        const key = slot(t)
        return (
          <Screen
            key={key}
            api={api}
            page={page}
            id={key}
            name={t.title}
            transport={transport(t.id, key)}
            face="SF Mono"
            size={13}
            selected={t.id === current?.id}
            mode={mode}
            reset={() => setMode(undefined)}
            onStatus={(s) => update((old) => ({ ...old, [key]: s }))}
            onError={fail}
            onPaste={(raw) => showPaste(t.id, raw)}
          />
        )
      })}
      {current && (
        <div className="shell-tools">
          <div role="group" aria-label={uiText('Terminal keys')}>
            {(['Ctrl', 'Alt'] as const).map((m) => (
              <button
                type="button"
                key={m}
                disabled={!ready}
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m === mode ? undefined : m)
                  terminal()?.focus()
                }}
              >
                {m}
              </button>
            ))}
            {terminalKeys.map(([key, value]) => (
              <button
                type="button"
                key={key}
                disabled={!ready}
                onClick={() => {
                  terminal()?.send(value)
                  terminal()?.focus()
                }}
              >
                {key}
              </button>
            ))}
          </div>
          <Button
            plain
            label={uiText('Copy selection or screen')}
            icon={Copy}
            onClick={() => {
              const value = terminal()?.copy()
              if (value) void copy(value)
            }}
          />
          <Button
            plain
            label={uiText('Paste')}
            icon={ClipboardPaste}
            disabled={!ready}
            onClick={() =>
              void window.hq
                .call('clipboardText', undefined)
                .then((raw) => showPaste(current.id, raw))
                .catch(() => fail('Couldn’t read the clipboard.'))
            }
          />
          {view.upload && (
            <Button
              plain
              label={uiText('Upload files')}
              icon={Paperclip}
              disabled={!ready || !!uploading}
              onClick={() => {
                fail('')
                wait(current.id)
                void submit({ action: 'upload' }, current.id)
                  .catch((e) => fail(errorText(e)))
                  .finally(() => wait(undefined))
              }}
            />
          )}
        </div>
      )}
      {(error || unlisted) && (
        <div role="alert" className="shell-error">
          {error || uiText(unlisted)}
        </div>
      )}
      {ask && (
        <Dialog
          label={fillWords(
            uiText(ask.kind === 'take' ? 'Take over terminal “%@”?' : 'Close terminal “%@”?'),
            [ask.tab.title],
          )}
          header
          className="shell-dialog"
          onClose={() => question(undefined)}
          footer={
            <>
              <button type="button" data-focus className="secondary" onClick={() => question(undefined)}>
                {uiText('Cancel')}
              </button>
              <button
                type="button"
                className={ask.kind === 'take' ? 'primary' : 'secondary danger'}
                onClick={() =>
                  run({ action: ask.kind === 'take' ? 'takeShell' : 'endShell', value: ask.tab.id })
                }
              >
                {uiText(ask.kind === 'take' ? 'Attach & Take Over' : 'Close Terminal')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            {ask.tab.detail && <p>{ask.tab.detail}</p>}
            {ask.kind === 'take' && ask.tab.agent && <p>{uiText('This terminal belongs to an agent.')}</p>}
            <p>
              {uiText(
                ask.kind === 'end'
                  ? 'This stops the shell and any running commands. Unsaved changes may be lost.'
                  : ask.tab.attached
                    ? 'Attaching to an operator-owned terminal detaches any other open Control UI viewer currently attached to it.'
                    : 'Commands run on the gateway.',
              )}
            </p>
          </div>
        </Dialog>
      )}
      {paste && target && (
        <Dialog
          label={uiText('Review paste')}
          header
          className="shell-dialog"
          onClose={resume}
          footer={
            <>
              <button type="button" data-focus className="secondary" onClick={resume}>
                {uiText('Cancel')}
              </button>
              <button
                type="button"
                className="primary"
                disabled={!ready || current?.id !== paste.shell}
                onClick={() => {
                  terminal()?.paste(paste.text)
                  resume()
                }}
              >
                {uiText('Paste into shell')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>Pasting into {target.title} on the gateway could run commands immediately.</p>
            <textarea
              rows={6}
              spellCheck={false}
              readOnly
              aria-label={uiText('Text to paste')}
              value={paste.text}
            />
          </div>
        </Dialog>
      )}
    </div>
  )
}
