import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, Copy, ExternalLink, RotateCw, X } from 'lucide-react'
import type { LiveAction, LiveView } from '../../shared/clawLive'
import type { ShellPhase } from '../../shared/shells'
import { errorText } from '../../shared/identity'
import { toast } from '../../store'
import { Button, Spinner } from '../ui'
import { viewerVisibility } from '../viewerVisibility'
import { command, type SurfaceProps } from './liveCommand'

const shortcuts = [
  'Tab',
  'Shift+Tab',
  'Escape',
  'Enter',
  'Backspace',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]

function remoteKey(e: KeyboardEvent): LiveAction | undefined {
  if (e.nativeEvent.isComposing || (e.key === 'Tab' && e.shiftKey) || e.metaKey) return
  if (!e.ctrlKey && !e.altKey && Array.from(e.key).length === 1) return { action: 'type', value: e.key }
  if (!shortcuts.includes(e.key) && !/^(?:[a-z0-9]|F[1-9]|F1[0-2])$/i.test(e.key)) return
  const mods = [e.ctrlKey ? 'Control' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '']
  return { action: 'press', value: [...mods, e.key].filter(Boolean).join('+') }
}
export function ClawBrowser({
  page,
  profile,
  view,
}: SurfaceProps & { view: Extract<LiveView, { kind: 'browser' }> }) {
  const [phase, setPhase] = useState<ShellPhase>('connecting')
  const [note, status] = useState('Connecting to the browser…')
  const [error, fail] = useState('')
  const [address, setAddress] = useState(view.url)
  const [draft, edit] = useState<string>()
  const [value, type] = useState('')
  const [image, show] = useState<{ src: string; bytes: number; fallback: boolean }>()
  const [loaded, load] = useState(false)
  const stage = useRef<HTMLImageElement>(null)
  const visible = useRef(true)
  const credit = useRef<Extract<LiveAction, {action: 'ack'}> | undefined>(undefined)
  const viewRef = useRef(view)
  viewRef.current = view
  const ready = loaded && phase === 'connected'
  const control = ready && view.control
  const submit = (input: LiveAction) => command({ page, profile, view }, input)
  const send = (input: LiveAction) => {
    fail('')
    void submit(input).catch((e) => fail(errorText(e)))
  }
  const acknowledge = (bytes: number, invalid = false) => {
    const ack = { action: 'ack' as const, bytes, ...(invalid && { invalid }) }
    if (!visible.current) credit.current = ack
    else void submit(ack).catch(() => {})
  }
  useEffect(() => {
    let active = true
    visible.current = true
    setPhase('connecting')
    status('Connecting to the browser…')
    fail('')
    edit(undefined)
    setAddress(viewRef.current.url)
    const observe = viewerVisibility(next => {
      visible.current = next
      // The gateway keeps only its newest pending frame while waiting for
      // credit. The hidden renderer decodes at most one in-flight image.
      if (active && next && credit.current) {
        const ack = credit.current
        credit.current = undefined
        void submit(ack).catch(() => {})
      }
    })
    let last = '',
      previous = ''
    const clear = () => {
      credit.current = undefined
      if (previous) URL.revokeObjectURL(previous)
      if (last) URL.revokeObjectURL(last)
      last = previous = ''
      load(false)
      show(undefined)
    }
    let sawStatus = false
    const off = window.hq.clawLiveListen((packet) => {
      if (!active || packet.page !== page) return
      const d = packet.data
      if (d.kind === 'status') {
        sawStatus = true
        if (d.phase !== 'connected') clear()
        status(d.message)
        setPhase(d.phase)
      }
      if (d.kind === 'frame') {
        if (previous) URL.revokeObjectURL(previous)
        previous = last
        last = URL.createObjectURL(
          new Blob([new Uint8Array(d.data)], { type: d.data[0] === 255 ? 'image/jpeg' : 'image/png' }),
        )
        setAddress(d.url)
        show({ src: last, bytes: d.data.byteLength, fallback: d.fallback })
      }
    })
    void command({ page, profile, view: viewRef.current }, { action: 'start' }).catch((e) => {
      if (!active) return
      const message = errorText(e)
      fail(message)
      if (!sawStatus) {
        status(message || 'Could not connect to the browser.')
        setPhase('stopped')
      }
    })
    return () => {
      active = false
      observe()
      off()
      clear()
    }
  }, [page, profile])
  useEffect(() => {
    const target = stage.current
    if (!control || !target) return
    let active = true
    let x = 0,
      y = 0,
      timer: ReturnType<typeof setTimeout> | undefined
    const scroll = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      e.preventDefault()
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? target.height : 1
      x += e.deltaX * scale
      y += e.deltaY * scale
      timer ??= setTimeout(() => {
        const limit = (n: number) => Math.max(-8192, Math.min(n, 8192))
        if (active) {
          fail('')
          void command(
            { page, profile, view: viewRef.current },
            { action: 'wheel', x: limit(x), y: limit(y) },
          ).catch((e) => {
            if (active) fail(errorText(e))
          })
        }
        x = y = 0
        timer = undefined
      }, 64)
    }
    target.addEventListener('wheel', scroll, { passive: false })
    return () => {
      active = false
      clearTimeout(timer)
      target.removeEventListener('wheel', scroll)
    }
  }, [page, profile, control])
  return (
    <div className="claw-browser">
      {view.control && (
        <form
          className="claw-browser-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!control) return
            const url = draft ?? address
            void submit({ action: 'navigate', value: url })
              .then(() => {
                fail('')
                edit(undefined)
              })
              .catch((e) => fail(errorText(e)))
          }}
        >
          <Button
            plain
            icon={ArrowLeft}
            label={uiText("Go back")}
            size={16}
            disabled={!control}
            onClick={() => send({ action: 'back' })}
          />
          <Button
            plain
            icon={ArrowRight}
            label={uiText("Go forward")}
            size={16}
            disabled={!control}
            onClick={() => send({ action: 'forward' })}
          />
          <Button
            plain
            icon={RotateCw}
            label={uiText("Reload page")}
            size={16}
            disabled={!control}
            onClick={() => send({ action: 'reload' })}
          />
          <Button
            plain
            icon={X}
            label={uiText("Stop loading")}
            size={16}
            disabled={!control}
            onClick={() => send({ action: 'stopLoading' })}
          />
          <input
            aria-label={uiText("Tab address")}
            value={draft ?? address}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={8192}
            onChange={(e) => edit(e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                edit(undefined)
                e.currentTarget.blur()
              }
            }}
          />
          <Button plain label={uiText("Go to address")} icon={ArrowUp} size={16} disabled={!control} type="submit" />
        </form>
      )}
      <div className="claw-browser-row">
        <strong className="ellipsis" title={address}>
          {view.name}
        </strong>
        <Button
          plain
          icon={Copy}
          size={16}
          label={uiText("Copy URL")}
          disabled={!/^https?:/.test(address)}
          onClick={() => {
            fail('')
            void submit({ action: 'copyAddress' })
              .then(() => toast(uiText("Copied to clipboard")))
              .catch((e) => fail(errorText(e)))
          }}
        />
        <Button
          plain
          icon={ExternalLink}
          size={16}
          label={uiText("Open in your browser")}
          disabled={!/^https?:/.test(address)}
          onClick={() => send({ action: 'openAddress' })}
        />
        <span role="status">{note}</span>
        {image?.fallback && (
          <button className="secondary" onClick={() => send({ action: 'snapshot' })}>
            Refresh image
          </button>
        )}
        {(image?.fallback || phase === 'stopped') && (
          <button className="secondary" onClick={() => send({ action: 'retry' })}>
            {uiText("Reconnect")}
          </button>
        )}
      </div>
      {phase === 'connecting' && <Spinner />}
      {image && (
        <div className="claw-browser-stage">
          <img
            ref={stage}
            draggable={false}
            src={image.src}
            alt="Gateway browser tab"
            tabIndex={control ? 0 : undefined}
            aria-label={control ? 'Remote browser. Shift Tab to leave.' : undefined}
            onLoad={(e) => {
              if (e.currentTarget.src === image.src) {
                load(true)
                acknowledge(image.bytes)
              }
            }}
            onError={() => {
              load(false)
              fail('Unable to display this image.')
              acknowledge(image.bytes, true)
            }}
            onClick={(e) => {
              if (!control) return
              e.currentTarget.focus()
              const r = e.currentTarget.getBoundingClientRect()
              if (r.width <= 0 || r.height <= 0) return
              const clamp = (n: number) => Math.max(0, Math.min(1, n))
              send({
                action: 'click',
                x: clamp((e.clientX - r.x) / r.width),
                y: clamp((e.clientY - r.y) / r.height),
              })
            }}
            onKeyDown={(e) => {
              if (!control) return
              const key = remoteKey(e)
              if (!key) return
              e.preventDefault()
              e.stopPropagation()
              send(key)
            }}
          />
        </div>
      )}
      {view.control && (
        <form
          className="claw-browser-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!value || !control) return
            void submit({ action: 'type', value })
              .then(() => {
                fail('')
                type((v) => (v === value ? '' : v))
              })
              .catch((e) => fail(errorText(e)))
          }}
        >
          <input
            aria-label={uiText("Text for browser")}
            placeholder={uiText("Type on page")}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            maxLength={16000}
            disabled={!control}
            onChange={(e) => type(e.target.value)}
          />
          <button className="secondary" disabled={!control || !value}>
            Send text
          </button>
          <select
            aria-label={uiText("Send browser key")}
            value=""
            disabled={!control}
            onChange={(e) => send({ action: 'press', value: e.target.value })}
          >
            <option disabled value="">
              {uiText("Keys")}
            </option>
            {shortcuts.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </form>
      )}
      {error && <span role="alert">{errorWords(error)}</span>}
    </div>
  )
}
