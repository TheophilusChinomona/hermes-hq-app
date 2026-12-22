import { uiText } from '../shared/localization'
import { useEffect } from 'react'
import { flushSync } from 'react-dom'
import { SquarePen } from 'lucide-react'
import { get, modal, newChat, useHQ } from '../store'
import type { Bot, Thread } from '../shared/types'
import { Button, Dialog } from './ui'
import { Face, faceSize } from './Face'
import { OtherSessions } from './OtherSessions'

const drawer = () => document.querySelector<HTMLDialogElement>('dialog.session-drawer')
const openDrawer = () => modal('otherChats')
const edgeWidth = 26

// The Mac shortcut commits a tab change only after the gesture completes.
// Only the standalone drawer follows the pointer while dragging.
function useEdgeSwipe(show: () => void, hide: () => void, inspectorOpen?: boolean) {
  useEffect(() => {
    const inspector = inspectorOpen !== undefined
    const isOpen = () => inspectorOpen ?? !!drawer()
    const inside = (target: Element) => target.closest(inspector ? '.inspector' : '.session-drawer')
    let drag:
      | {
          id: number
          x: number
          y: number
          last: number
          at: number
          speed: number
          open: boolean
          capture?: HTMLElement
        }
      | undefined
    let wheelTotal = 0,
      wheelAt = -Infinity
    const available = () => {
      const { modal, workspace, manage, reply, sidebarOpen, recording } = get()
      return (
        (!modal || modal === 'otherChats') &&
        !workspace &&
        !manage &&
        !reply &&
        !sidebarOpen &&
        !recording &&
        !document.querySelector(':popover-open, .menu, dialog[open]:not(.session-drawer)')
      )
    }
    function down(e: PointerEvent) {
      if (!e.isPrimary) return cancel()
      if (e.button !== 0 || !available() || !(e.target instanceof Element)) return
      const open = isOpen()
      if (open ? !inside(e.target) : innerWidth - e.clientX > edgeWidth) return
      if (e.target.closest('input, textarea, select, [contenteditable], pre, table, .resizer')) return
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, last: e.clientX, at: e.timeStamp, speed: 0, open }
    }
    function move(e: PointerEvent) {
      const start = drag
      if (!start || e.pointerId !== start.id) return
      const dx = start.x - e.clientX
      if (!start.capture) {
        const dy = e.clientY - start.y
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
        if ((start.open ? -dx : dx) <= Math.abs(dy) * 1.15 || !available()) return cancel()
        if (!inspector && !start.open) flushSync(show)
        const target = inspector ? document.querySelector<HTMLElement>('.conversation-panes') : drawer()
        if (!target) return cancel()
        start.capture = target
        target.setPointerCapture(e.pointerId)
        if (!inspector) target.classList.add('dragging')
      }
      if (!inspector) {
        const panel = start.capture
        const offset = Math.min(panel.offsetWidth, Math.max(0, (start.open ? 0 : panel.offsetWidth) - dx))
        panel.style.transform = 'translateX(' + offset + 'px)'
      }
      const dt = e.timeStamp - start.at
      if (dt > 0) start.speed = ((start.last - e.clientX) * 1000) / dt
      start.at = e.timeStamp
      start.last = e.clientX
      e.preventDefault()
    }
    function finish(open: boolean) {
      const panel = drag?.capture
      drag = undefined
      if (!panel?.isConnected) return
      if (inspector) {
        if (open !== inspectorOpen && available()) open ? show() : hide()
        return
      }
      if (!open) return hide()
      panel.style.removeProperty('transform')
      panel.classList.remove('dragging')
    }
    function cancel() {
      finish(!!drag?.open)
    }
    function up(e: PointerEvent) {
      const start = drag
      if (!start || start.id !== e.pointerId) return
      if (!start.capture) return cancel()
      // Scale the projected distance to the destination, never the whole Mac window.
      const velocity = e.timeStamp - start.at > 80 ? 0 : start.speed
      const width = inspector ? get().prefs.infoWidth : start.capture.offsetWidth
      const progress = Number(start.open) + (start.x - e.clientX + velocity * 0.14) / width
      finish(Math.abs(velocity) >= 420 ? velocity > 0 : progress >= (start.open ? 0.58 : 0.38))
    }
    function wheel(e: WheelEvent) {
      if (drag || e.ctrlKey || e.shiftKey || !available() || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.15)
        return
      const open = isOpen()
      if (!(e.target instanceof Element) || e.target.closest('input, textarea, pre, table')) return
      if (open ? e.deltaX >= 0 || !inside(e.target) : e.deltaX <= 0 || innerWidth - e.clientX > edgeWidth)
        return
      if (e.timeStamp - wheelAt > 160 || Math.sign(wheelTotal) !== Math.sign(e.deltaX)) wheelTotal = 0
      wheelAt = e.timeStamp
      wheelTotal += e.deltaX
      if (Math.abs(wheelTotal) < 64) return
      wheelTotal = 0
      if (open) hide()
      else show()
    }
    window.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('wheel', wheel, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('wheel', wheel)
    }
  }, [show, hide, inspectorOpen])
}

export function SessionEdge({
  bot,
  inspectorOpen,
  show = openDrawer,
  hide = modal,
}: {
  bot: Bot
  inspectorOpen?: boolean
  show?: () => void
  hide?: () => void
}) {
  const drawerOpen = useHQ((s) => s.modal === 'otherChats')
  const recording = useHQ((s) => !!s.recording)
  useEdgeSwipe(show, hide, inspectorOpen)
  if (inspectorOpen) return null
  const label = uiText('Other chats with %@').replace('%@', () => bot.name)
  return (
    <button
      className="session-edge"
      title={label}
      aria-label={label}
      aria-haspopup={inspectorOpen === undefined ? 'dialog' : undefined}
      aria-expanded={inspectorOpen ?? drawerOpen}
      disabled={recording}
      onClick={show}
    />
  )
}

export function SessionDrawer({ bot, t }: { bot: Bot; t: Thread }) {
  const open = useHQ((s) => s.modal === 'otherChats')
  return (
    <>
      <SessionEdge bot={bot} />
      {open && (
        <Dialog label={uiText('Other chats with %@').replace('%@', () => bot.name)} className="session-drawer">
          <header>
            <Face bot={bot} size={faceSize.header} />
            <h2 className="ellipsis">Chats with {bot.name}</h2>
            <Button label={uiText("New chat")} icon={SquarePen} plain onClick={newChat} />
          </header>
          <div className="info-scroll">
            <OtherSessions bot={bot} t={t} />
          </div>
        </Dialog>
      )}
    </>
  )
}
