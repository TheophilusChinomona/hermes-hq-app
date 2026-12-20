import { useRef, type MouseEvent, type PointerEvent, type WheelEvent } from 'react'
import { get } from '../store'

// Use the same horizontal intent and trackpad threshold as the Sessions edge
// gesture. Start on the Bot button only, leaving its menu and child chats alone.
export function useBotSwipe(openHistory: () => void) {
  const wheel = useRef({ at: 0, distance: 0 })
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const suppressClick = useRef(false)
  function open() {
    const { modal: dialog, recording, gatewayOpen } = get()
    if (!dialog && !recording && !gatewayOpen && !document.querySelector(':popover-open, .menu, dialog[open]'))
      openHistory()
  }
  return {
    'data-chat-swipe': true,
    onWheel(e: WheelEvent) {
      const swipe = wheel.current
      if (e.ctrlKey || e.shiftKey || e.deltaX <= Math.abs(e.deltaY) * 1.15) {
        swipe.distance = 0
        return
      }
      if (e.timeStamp - swipe.at > 160) swipe.distance = 0
      swipe.at = e.timeStamp
      swipe.distance += e.deltaX
      if (swipe.distance >= 64) {
        swipe.distance = 0
        open()
      }
    },
    onPointerDown(e: PointerEvent) {
      // Direct touch captures the pointer implicitly. Mouse drag still reorders Bots.
      suppressClick.current = false
      drag.current = e.isPrimary && e.pointerType !== 'mouse' && e.button === 0
        ? { id: e.pointerId, x: e.clientX, y: e.clientY }
        : null
    },
    onPointerCancel() {
      drag.current = null
    },
    onPointerUp(e: PointerEvent) {
      const start = drag.current
      drag.current = null
      if (!start || start.id !== e.pointerId) return
      const dx = start.x - e.clientX
      if (dx >= 64 && dx > Math.abs(start.y - e.clientY) * 1.15) {
        suppressClick.current = true
        open()
      }
    },
    onClickCapture(e: MouseEvent) {
      if (suppressClick.current && e.detail) e.stopPropagation()
      suppressClick.current = false
    },
  }
}
