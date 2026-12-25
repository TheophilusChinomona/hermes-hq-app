import { useEffect, useRef } from 'react'
import { dragSize } from '../../shared/favoriteBoard'
import { uiText } from '../../shared/localization'
import type { QuickAction } from '../../shared/quickActions'

/** The corner of a card in Arrange: drag it, or use the arrow keys, for another size. */
export function CardCorner({
  a,
  held,
  preview,
  save,
}: {
  a: QuickAction
  /** True while the corner is held, so the card itself is not picked up. */
  held: React.RefObject<boolean>
  preview: (next?: QuickAction) => void
  save: (next: QuickAction) => void
}) {
  const from = useRef<
    | {
        x: number
        y: number
        width: number
        height: number
        next: QuickAction
        cancel: (e: KeyboardEvent) => void
      }
    | undefined
  >(undefined)
  function stop() {
    if (from.current) window.removeEventListener('keydown', from.current.cancel, true)
    from.current = undefined
    held.current = false
    preview(undefined)
  }
  // Leaving Arrange while a corner is held must not leave the listener behind.
  const end = useRef(stop)
  end.current = stop
  useEffect(
    () => () => {
      if (from.current) end.current()
    },
    [],
  )
  return (
    <button
      type="button"
      className="qa-corner"
      aria-label={uiText('Resize %@').replace('%@', () => a.name)}
      title={uiText('Drag to resize')}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
      onPointerDown={(e) => {
        if (e.button || from.current) return
        const { width, height } = e.currentTarget.closest('article')!.getBoundingClientRect()
        const cancel = (key: KeyboardEvent) => {
          if (key.key !== 'Escape') return
          key.preventDefault()
          key.stopPropagation()
          stop()
        }
        from.current = { x: e.clientX, y: e.clientY, width, height, next: a, cancel }
        held.current = true
        window.addEventListener('keydown', cancel, true)
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const start = from.current
        if (!start) return
        start.next = dragSize(a, start, e.clientX - start.x, e.clientY - start.y)
        preview(start.next)
      }}
      onPointerUp={() => {
        const next = from.current?.next
        stop()
        if (next && next !== a) save(next)
      }}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        const [x, y] =
          (
            { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as Record<
              string,
              [number, number]
            >
          )[e.key] ?? []
        if (x === undefined || y === undefined || e.metaKey || e.ctrlKey || e.altKey) return
        e.preventDefault()
        const next = dragSize(a, { width: 1, height: 1 }, x, y)
        if (next !== a) save(next)
      }}
    />
  )
}
