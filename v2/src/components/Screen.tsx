import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { ClipboardPaste, Eye, Hand, Monitor, RefreshCw, ZoomIn, ZoomOut, Keyboard } from 'lucide-react'
import type { Bot, ScreenOwner } from '../shared/types'
import { errorText } from '../shared/identity'
import { toast, get, modal } from '../store'
import { ScreenKeyboard } from './ScreenKeyboard'
import './display.css'
import { useLiveTool } from '../liveTools'
import { useKeepAwake } from '../keepAwake'
import { Button, Dialog, Spinner } from './ui'

import { cutText, displayText, sendChord } from '../shared/displayKeys'
import { Gallery } from './DisplayHistory'
import { DisplayChannel } from './DisplayChannel'
import { ScreenNotes, useMacScreen } from './ScreenNotes'
import { CloudScreen, useCloudScreen } from './CloudScreen'
import { openScreenSetup } from '../screenSetup'

export function Screen({ bot }: { bot: Bot }) {
  const viewport = useRef<HTMLDivElement>(null)
  const viewer = useRef<RFB | undefined>(undefined)
  const scroller = useRef<HTMLDivElement>(null)
  const [history, showHistory] = useState(false)
  const [force, confirmForce] = useState(false)
  const [paste, reviewPaste] = useState<string>()
  const lease = useRef<{ mac: boolean; epoch?: number }>({ mac: false })
  const [keys, keyboard] = useState(false)
  const [zoom, scale] = useState(1)
  const channel = useRef<DisplayChannel>(undefined)
  const [attempt, reload] = useState(0)
  const [owner, assign] = useState<ScreenOwner>('bot')
  const [ready, setReady] = useState(false),
    [error, fail] = useState(''),
    [busy, working] = useState(false)
  const [mac, isMac] = useState(false)
  const health = useMacScreen(bot.id, ready && mac)
  const small = useCloudScreen(bot.id, !!error)
  useLiveTool('screen', !error, () => {
    channel.current?.close()
    if (get().modal === 'screen') modal()
  })
  useKeepAwake('screen', ready)
  useEffect(() => {
    const wire = new DisplayChannel()
    channel.current = wire
    let mounted = true,
      rfb: RFB | undefined
    setReady(false)
    keyboard(false)
    scale(1)
    fail('')
    assign('bot')
    confirmForce(false)
    reviewPaste(undefined)
    lease.current = { mac: false }
    isMac(false)
    working(false)
    const root = viewport.current!
    const closed = (message: string) => {
      if (!mounted) return
      setReady(false)
      keyboard(false)
      fail((e) => e || message)
      wire.close()
    }
    const timeout = setTimeout(() => closed('This computer did not respond. Try reconnecting.'), 22000)
    const off = window.hq.screenListen((packet) => {
      if (packet.id !== wire.id || !mounted || !rfb) return
      if (packet.kind === 'owner') {
        if (packet.epoch !== lease.current.epoch) {
          reviewPaste(undefined)
          confirmForce(false)
          lease.current = { mac: !!packet.mac, epoch: packet.epoch }
        }
        isMac(!!packet.mac)
        assign(packet.owner)
        if (packet.owner !== 'you') keyboard(false)
        rfb.viewOnly = packet.owner !== 'you'
        rfb.focusOnClick = !rfb.viewOnly
        if (!rfb.viewOnly) rfb.focus()
      } else wire.receive(packet)
    })
    async function start() {
      const { default: Viewer } = await import('@novnc/novnc')
      if (!mounted || wire.readyState === 3) return
      rfb = viewer.current = new Viewer(root, wire, { shared: true })
      rfb.scaleViewport = true
      rfb.resizeSession = false
      rfb.viewOnly = true
      rfb.focusOnClick = false
      rfb.showDotCursor = true
      rfb.addEventListener('connect', () => {
        if (mounted && wire.readyState === 1) {
          clearTimeout(timeout)
          wire.connected()
          setReady(true)
        }
      })
      rfb.addEventListener('disconnect', () => closed('Screen disconnected.'))
      rfb.addEventListener('credentialsrequired', () =>
        closed('Your Hermes gateway could not authorize the screen.'),
      )
      await window.hq.call('screenOpen', { id: wire.id, profile: bot.id })
    }
    void start().catch((e) => closed(errorText(e)))
    return () => {
      mounted = false
      clearTimeout(timeout)
      off()
      viewer.current = undefined
      rfb?.disconnect()
      wire.close()
      root.replaceChildren()
      channel.current = undefined
    }
  }, [attempt, bot.id])
  function magnify(next: number) {
    const el = scroller.current
    if (!el) return
    const x = ((el.scrollLeft + el.clientWidth / 2) * next) / zoom - el.clientWidth / 2
    const y = ((el.scrollTop + el.clientHeight / 2) * next) / zoom - el.clientHeight / 2
    scale(next)
    requestAnimationFrame(() => el.scrollTo(x, y))
  }
  async function computer(setup = false) {
    if (!window.hq.utility) return setup ? openScreenSetup(bot.id) : modal('computer', bot.id)
    // Setup drafts and their attachments belong to the main window.
    await window.hq.windowAction({ action: 'focusOwner', intent: { type: 'computer', profile: bot.id, setup } })
    modal()
  }
  async function clipboard() {
    const wire = channel.current,
      held = lease.current
    try {
      const text = await window.hq.call('clipboardText', undefined)
      if (
        !wire ||
        wire !== channel.current ||
        wire.readyState !== 1 ||
        held !== lease.current ||
        viewer.current?.viewOnly
      )
        return
      if (!text) return toast('There’s no text to paste.')
      if (!(held.mac && cutText(text)) && text.length > 500)
        return toast('Paste up to 500 characters at a time with this keyboard.')
      reviewPaste(text)
    } catch (e) {
      toast(e)
    }
  }
  function sendPaste(text: string) {
    reviewPaste(undefined)
    const rfb = viewer.current,
      wire = channel.current
    if (!rfb || !wire || wire.readyState !== 1 || rfb.viewOnly || owner !== 'you' || busy) return
    const send = (sym: number, down: boolean) => rfb.sendKey(sym, '', down)
    const bytes = lease.current.mac && cutText(text)
    if (bytes) {
      wire.send(bytes)
      sendChord(send, 0x76, ['Meta'])
    } else if (text.length <= 500) {
      for (const sym of displayText(text)) sendChord(send, sym, [])
    }
    rfb.focus()
  }
  async function control(force = false) {
    const wire = channel.current
    if (!wire || busy) return
    working(true)
    try {
      const changed = await window.hq.call('screenControl', { id: wire.id, take: owner === 'bot', force })
      if (channel.current === wire && changed === 'another') toast('Another viewer has control.')
    } catch (error) {
      toast(error)
    } finally {
      if (channel.current === wire) working(false)
    }
  }
  return (
    <Dialog label={bot.name + '’s computer'} header className="screen-dialog">
      <div className="live-screen">
        <div
          className="display-scroll"
          ref={scroller}
          tabIndex={zoom > 1 ? 0 : undefined}
          aria-label={uiText("Pan screen")}
          role="region"
        >
          <div
            className="screen-viewport"
            style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}
            aria-label={uiText("Live computer screen")}
            role="img"
            ref={viewport}
          />
        </div>
        {!ready && (
          <div className="screen-placeholder" role="status">
            {error && small ? (
              <CloudScreen name={bot.name} />
            ) : error ? (
              <>
                <Monitor size={32} />
                <span>{errorWords(error)}</span>
                <button className="secondary" onClick={() => showHistory(true)}>
                  {uiText("Latest screenshots")}
                </button>
                <button className="secondary" onClick={() => void computer().catch(toast)}>
                  {uiText("Bot’s computer")}
                </button>
                <button className="secondary" onClick={() => reload((v) => v + 1)}>
                  {uiText("Reconnect")}
                </button>
              </>
            ) : (
              <>
                <Spinner size={22} />
                {uiText("Connecting…")}
              </>
            )}
          </div>
        )}
      </div>
      {history && <Gallery profile={bot.id} close={() => showHistory(false)} />}
      {ready && owner === 'another' && force && (
        <Dialog
          label={uiText("Force hand-back?")}
          header
          onClose={() => confirmForce(false)}
          footer={
            <>
              <button className="secondary" onClick={() => confirmForce(false)}>
                {uiText("Cancel")}
              </button>
              <button
                className="primary"
                onClick={() => {
                  confirmForce(false)
                  void control(true)
                }}
              >
                Return control to Bot
              </button>
            </>
          }
        >
          <div className="dialog-body">The other viewer will lose control of {bot.name}’s computer.</div>
        </Dialog>
      )}
      {ready && owner === 'you' && paste !== undefined && (
        <Dialog
          label={uiText("Review paste")}
          header
          onClose={() => reviewPaste(undefined)}
          footer={
            <>
              <button className="secondary" onClick={() => reviewPaste(undefined)}>
                {uiText("Cancel")}
              </button>
              <button className="primary" onClick={() => sendPaste(paste)}>
                Paste on computer
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>
              {lease.current.mac && cutText(paste)
                ? 'Replace the remote clipboard and paste into the active window.'
                : 'Send these keystrokes to the active window. Line breaks press Return.'}
            </p>
            <textarea className="display-paste" readOnly aria-label={uiText("Text to paste")} rows={6} value={paste} />
          </div>
        </Dialog>
      )}
      {ready && mac && <ScreenNotes profile={bot.id} mac={health} setup={() => void computer(true).catch(toast)} />}
      {keys && owner === 'you' && ready && <ScreenKeyboard viewer={viewer} />}
      <div className="screen-controls">
        {owner === 'you' ? <Hand size={16} /> : <Eye size={16} />}
        <span role="status">
          {!ready
            ? 'View only'
            : owner === 'you'
              ? 'You have control'
              : owner === 'another'
                ? 'Another viewer has control'
                : 'Watching · ' + bot.name + ' has control'}
        </span>
        {owner === 'another' && ready && (
          <button className="secondary" disabled={busy} onClick={() => confirmForce(true)}>
            Force hand-back
          </button>
        )}
        {owner === 'you' && ready && (
          <Button
            plain
            label={uiText("Paste")}
            icon={ClipboardPaste}
            disabled={busy}
            onClick={() => void clipboard()}
          />
        )}
        {owner === 'you' && ready && (
          <Button
            plain
            label={uiText("Screen keyboard")}
            icon={Keyboard}
            aria-pressed={keys}
            onClick={() => keyboard(!keys)}
          />
        )}
        <Button
          plain
          icon={ZoomOut}
          label={uiText("Zoom out")}
          size={16}
          disabled={!ready || zoom <= 1}
          onClick={() => magnify(zoom - 0.5)}
        />
        <button
          type="button"
          className="display-zoom"
          aria-label={uiText("Fit screen")}
          disabled={!ready || zoom === 1}
          onClick={() => magnify(1)}
        >
          {zoom === 1 ? uiText("Fit") : zoom * 100 + '%'}
        </button>
        <Button
          plain
          icon={ZoomIn}
          label={uiText("Zoom in")}
          size={16}
          disabled={!ready || zoom >= 4}
          onClick={() => magnify(zoom + 0.5)}
        />
        <Button
          plain
          icon={RefreshCw}
          label={uiText("Reconnect screen")}
          size={15}
          onClick={() => reload((v) => v + 1)}
        />
        <button
          disabled={busy || !ready || owner === 'another' || owner === 'bot' && health?.inputReady === false}
          className={owner === 'you' ? 'primary' : 'secondary'}
          onClick={() => void control()}
        >
          {busy ? <Spinner /> : uiText(owner === 'you' ? 'Give control back' : 'Take control')}
        </button>
      </div>
    </Dialog>
  )
}
