import { uiText } from '../../shared/localization'
import { useRef, useState } from 'react'
import { ClipboardPaste, Copy, Paperclip } from 'lucide-react'
import type { LiveAction, LiveView } from '../../shared/clawLive'
import { errorText } from '../../shared/identity'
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
import './clawLive.css'

import { command, type SurfaceProps } from './liveCommand'
import { ClawDesktop } from './ClawDesktop'
import { ClawBrowser } from './ClawBrowser'

function Terminal(props: SurfaceProps & { view: Extract<LiveView, { kind: 'terminal' }> }) {
  const { view, page } = props
  const api = useRef(new Map<string, ScreenActions>())
  const [status, update] = useState<ScreenStatus>({ phase: 'connecting', message: 'Connecting…' })
  const [error, fail] = useState('')
  const [mode, setMode] = useState<Mode>()
  const [uploading, wait] = useState(false)
  const [paste, review] = useState('')
  const ready = status.phase === 'connected'
  const submit = (input: LiveAction) => command(props, input)
  const showPaste = (raw: string) => {
    const value = pasteText(raw)
    if (new TextEncoder().encode(value).byteLength > maxKeys) return fail('Paste up to 64 KB at once.')
    if (value) review(value)
  }
  const transport: ShellTransport = {
    async call(q) {
      switch (q.action) {
        case 'attach':
          await submit({ action: 'resize', size: q.size })
          return submit({ action: 'start' })
        case 'keys':
          return submit({ action: 'keys', value: new TextDecoder().decode(q.bytes) })
        case 'resize':
          return submit({ action: 'resize', size: q.size })
        case 'consumed':
          return submit({ action: 'ack', bytes: q.bytes })
      }
    },
    listen: (receive) =>
      window.hq.clawLiveListen((packet) => {
        if (packet.page !== page) return
        const d = packet.data
        if (d.kind === 'paths') showPaste(d.value)
        if (d.kind === 'output') receive({ kind: 'shells', type: 'output', key: page, page, data: d.data })
        if (d.kind === 'status')
          receive({
            kind: 'shells',
            type: 'status',
            key: page,
            page,
            phase: d.phase,
            message: d.message,
            reset: d.reset,
          })
      }),
  }
  const terminal = () => api.current.get(page)
  const resume = () => {
    review('')
    terminal()?.focus()
  }
  return (
    <div className="claw-live-terminal">
      <div className="shell-status">
        <strong className="ellipsis" title={view.detail}>
          {view.name}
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
            {uiText("Reconnect")}
          </button>
        )}
      </div>
      <Screen
        api={api}
        page={page}
        id={page}
        name={view.name}
        transport={transport}
        face="SF Mono"
        size={13}
        selected
        mode={mode}
        reset={() => setMode(undefined)}
        onStatus={update}
        onError={fail}
        onPaste={showPaste}
      />
      <div className="shell-tools">
        <div role="group" aria-label={uiText("Terminal keys")}>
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
          label={uiText("Copy selection or screen")}
          icon={Copy}
          onClick={() => {
            const value = terminal()?.copy()
            if (value) void copy(value)
          }}
        />
        <Button
          plain
          label={uiText("Paste")}
          icon={ClipboardPaste}
          disabled={!ready}
          onClick={() =>
            void window.hq
              .call('clipboardText', undefined)
              .then(showPaste)
              .catch(() => fail('Couldn’t read the clipboard.'))
          }
        />
        {view.upload && (
          <Button
            plain
            label={uiText("Upload files")}
            icon={Paperclip}
            disabled={!ready || uploading}
            onClick={() => {
              fail('')
              wait(true)
              void submit({ action: 'upload' })
                .catch((e) => fail(errorText(e)))
                .finally(() => wait(false))
            }}
          />
        )}
      </div>
      {error && (
        <div role="alert" className="shell-error">
          {error}
        </div>
      )}
      {!!paste && (
        <Dialog
          label={uiText("Review paste")}
          header
          className="shell-dialog"
          onClose={resume}
          footer={
            <>
              <button type="button" data-focus className="secondary" onClick={resume}>
                {uiText("Cancel")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={!ready || !paste}
                onClick={() => {
                  terminal()?.paste(paste)
                  resume()
                }}
              >
                {uiText("Paste into shell")}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>Pasting into {view.name} on the gateway could run commands immediately.</p>
            <textarea rows={6} spellCheck={false} readOnly aria-label={uiText("Text to paste")} value={paste} />
          </div>
        </Dialog>
      )}
    </div>
  )
}
export default function LivePanel(props: SurfaceProps) {
  const { view } = props
  if (view.kind === 'desktop') return <ClawDesktop {...props} view={view} />
  if (view.kind === 'browser') return <ClawBrowser {...props} view={view} />
  if (view.kind === 'terminal') return <Terminal {...props} view={view} />
  return null
}
