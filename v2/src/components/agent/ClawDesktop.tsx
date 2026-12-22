import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { Eye, Hand, Keyboard, ZoomIn, ZoomOut } from 'lucide-react'
import type { LiveView } from '../../shared/clawLive'
import { errorText } from '../../shared/identity'
import { DisplayChannel } from '../DisplayChannel'
import { ScreenKeyboard } from '../ScreenKeyboard'
import { Button, Spinner } from '../ui'
import '../display.css'
import { command, type SurfaceProps } from './liveCommand'

export function ClawDesktop(props: SurfaceProps & { view: Extract<LiveView, { kind: 'desktop' }> }) {
  const { page, profile, view } = props
  const [ready, connected] = useState(false)
  const [error, fail] = useState('')
  const [keys, keyboard] = useState(false)
  const [zoom, scale] = useState(1)
  const viewport = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const viewer = useRef<RFB>(undefined)
  useEffect(() => {
    const root = viewport.current!
    let active = true
    connected(false)
    fail('')
    keyboard(false)
    scale(1)
    const end = (message: string) => {
      if (!active) return
      connected(false)
      keyboard(false)
      fail((e) => e || message)
      wire.close()
    }
    const wire = new DisplayChannel({
      send: (bytes) => {
        void command(props, { action: 'screen', bytes }).catch((e) => end(errorText(e)))
      },
      close: () => {
        void command(props, { action: 'disconnect' }).catch(() => {})
      },
    })
    const timeout = setTimeout(
      () => end('This desktop did not respond. Return to Desktop to reconnect.'),
      25000,
    )
    const off = window.hq.clawLiveListen(({ page: id, data: d }) => {
      if (!active || id !== page) return
      if (d.kind === 'display') {
        if (d.type === 'close') end('Disconnected. Return to Desktop to reconnect.')
        else wire.receive({ id: wire.id, kind: 'open' })
      }
      if (d.kind === 'pixels') {
        wire.receive({ id: wire.id, kind: 'data', data: d.data })
        void command(props, { action: 'ack', bytes: d.data.byteLength }).catch((e) => end(errorText(e)))
      }
      if (d.kind === 'status' && d.phase === 'ended') end(d.message)
    })
    async function start() {
      const { default: Viewer } = await import('@novnc/novnc')
      if (!active || wire.readyState === 3) return
      const rfb = (viewer.current = new Viewer(root, wire, { shared: true }))
      rfb.scaleViewport = true
      rfb.resizeSession = false
      rfb.viewOnly = !view.control
      rfb.focusOnClick = view.control
      rfb.showDotCursor = true
      rfb.addEventListener('connect', () => {
        if (!active || wire.readyState !== 1) return
        clearTimeout(timeout)
        wire.connected()
        connected(true)
      })
      rfb.addEventListener('disconnect', () => end('Disconnected. Return to Desktop to reconnect.'))
      rfb.addEventListener('credentialsrequired', () =>
        end('Return to Desktop and check the sign-in details for this computer.'),
      )
      await command(props, { action: 'start' })
    }
    void start().catch((e) => end(errorText(e)))
    return () => {
      active = false
      clearTimeout(timeout)
      off()
      viewer.current?.disconnect()
      viewer.current = undefined
      wire.close()
      root.replaceChildren()
    }
  }, [page, profile, view.control])
  function magnify(value: number) {
    const el = scroll.current
    if (!el) return
    const x = ((el.scrollLeft + el.clientWidth / 2) * value) / zoom - el.clientWidth / 2
    const y = ((el.scrollTop + el.clientHeight / 2) * value) / zoom - el.clientHeight / 2
    scale(value)
    requestAnimationFrame(() => el.scrollTo(x, y))
  }
  return (
    <div className="claw-desktop">
      <div className="live-screen">
        <div
          className="display-scroll"
          ref={scroll}
          tabIndex={zoom > 1 ? 0 : undefined}
          aria-label={uiText("Pan screen")}
          role="region"
        >
          <div
            className="screen-viewport"
            style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}
            aria-label={uiText("Live desktop")}
            role="img"
            ref={viewport}
          />
        </div>
        {!ready && (
          <div className="screen-placeholder" role="status">
            {error || (
              <>
                <Spinner /> {uiText("Connecting…")}
              </>
            )}
          </div>
        )}
      </div>
      <div className="screen-controls">
        {ready && view.control ? <Hand size={16} /> : <Eye size={16} />}
        <span role="status" title={view.name}>
          {ready ? (view.control ? 'You have control' : 'View only') + ' · ' + view.name : view.name}
        </span>
        {ready && view.control && (
          <Button
            plain
            icon={Keyboard}
            label={uiText("Desktop keyboard")}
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
      </div>
      {keys && ready && view.control && <ScreenKeyboard viewer={viewer} />}
    </div>
  )
}
