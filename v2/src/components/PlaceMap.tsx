import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { LocateFixed, MapPin, Minus, Plus } from 'lucide-react'
import { macOrWindows } from '../shared/computer'
import { uiText } from '../shared/localization'
import { dragged, scaleFor, spotAt, startSpan, zoomed, type Spot } from '../shared/placeMap'
import { useHQ } from '../store'
import { Button, Spinner, useMedia } from './ui'

const height = 190
type Picture = { url?: string; center: Spot; per: number; width: number; failed?: boolean }

/** A hotel on Apple's map, or on OpenStreetMap's on a PC: drag to move, step closer or back, and return to the hotel. */
export function PlaceMap({
  name,
  latitude,
  longitude,
}: {
  name: string
  latitude: number
  longitude: number
}) {
  const maps = useHQ((s) => macOrWindows(s.host?.platform))
  const street = useHQ((s) => s.host?.platform === 'win32')
  const theme = useHQ((s) => s.prefs.theme)
  const system = useMedia('(prefers-color-scheme: dark)')
  const dark = theme === 'system' ? system : theme === 'dark'
  const home = spotAt(latitude, longitude)
  const start = scaleFor(latitude, startSpan, height)
  const [view, move] = useState({ center: home, per: start })
  const [width, measure] = useState(0)
  const [picture, show] = useState<Picture>()
  const [drag, pull] = useState<{ x: number; y: number; dx: number; dy: number }>()
  const [tries, again] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!box.current) return
    // Only a map that is on screen asks for its picture.
    const observer = new ResizeObserver(([entry]) =>
      measure(Math.min(1000, Math.round(entry.contentRect.width))),
    )
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [maps])
  useEffect(() => {
    if (width < 80) return
    let active = true
    const { center, per } = view
    void window.hq
      .call('placePicture', { ...center, per, width, height, dark })
      .catch(() => undefined)
      .then((url) => {
        if (active)
          show((old) =>
            url
              ? { url, center, per, width }
              : old?.url
                ? { ...old, failed: true }
                : { center, per, width, failed: true },
          )
      })
    return () => {
      active = false
    }
  }, [view, width, dark, tries])
  if (!maps) return null
  // Until the next picture is drawn, the last one moves and scales to where it belongs.
  const offset = { x: drag?.dx ?? 0, y: drag?.dy ?? 0 }
  const at = (spot: Spot) => {
    let across = spot.x - view.center.x
    if (across > 0.5) across -= 1
    else if (across < -0.5) across += 1
    return {
      x: width / 2 + across / view.per + offset.x,
      y: height / 2 + (spot.y - view.center.y) / view.per + offset.y,
    }
  }
  const pin = at(home)
  const shown = picture?.url ? { ...at(picture.center), scale: picture.per / view.per } : undefined
  const release = (event: PointerEvent) => {
    if (!drag) return
    pull(undefined)
    if (event.type === 'pointerup' && (drag.dx || drag.dy))
      move({ ...view, center: dragged(view.center, view.per, drag.dx, drag.dy) })
  }
  const stale = !picture || (!picture.failed && (picture.center !== view.center || picture.per !== view.per))
  return (
    <div
      className="place-map"
      ref={box}
      role="group"
      aria-label={uiText('Map of %@').replace('%@', () => name)}
    >
      <div
        className="place-map-face"
        data-dragging={!!drag || undefined}
        onPointerDown={(event) => {
          if (event.button) return
          event.currentTarget.setPointerCapture(event.pointerId)
          pull({ x: event.clientX, y: event.clientY, dx: 0, dy: 0 })
        }}
        onPointerMove={(event) => {
          if (drag) pull({ ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y })
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        {shown && (
          <img
            src={picture!.url}
            alt=""
            draggable={false}
            width={picture!.width}
            height={height}
            style={{
              transform: `translate(${shown.x - picture!.width / 2}px, ${shown.y - height / 2}px) scale(${shown.scale})`,
            }}
          />
        )}
        <MapPin
          className="place-map-pin"
          size={30}
          aria-hidden
          style={{ transform: `translate(${pin.x - 15}px, ${pin.y - 28}px)` }}
        />
        {stale && !shown && <Spinner />}
        {picture?.failed && (
          <p role="status">
            {uiText('Couldn’t load the map.')}{' '}
            <button
              className="link"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                show((old) => old && { ...old, failed: false })
                again(tries + 1)
              }}
            >
              {uiText('Try again')}
            </button>
          </p>
        )}
      </div>
      {street && (
        <button
          className="place-map-source"
          onClick={() => void window.hq.call('external', { url: 'https://www.openstreetmap.org/copyright' })}
        >
          © OpenStreetMap contributors
        </button>
      )}
      <div className="place-map-tools">
        <Button
          plain
          icon={Plus}
          size={15}
          label={uiText('Zoom In')}
          onClick={() => move({ ...view, per: zoomed(latitude, height, view.per, true) })}
        />
        <Button
          plain
          icon={Minus}
          size={15}
          label={uiText('Zoom Out')}
          onClick={() => move({ ...view, per: zoomed(latitude, height, view.per, false) })}
        />
        <Button
          plain
          icon={LocateFixed}
          size={15}
          label={uiText('Recenter')}
          onClick={() => move({ center: home, per: start })}
        />
      </div>
    </div>
  )
}
