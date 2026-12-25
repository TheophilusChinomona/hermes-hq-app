import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { undoPin, usePinUndo } from '../pinUndo'
import { uiText } from '../shared/localization'
import './sessions.css'

/** Names the place that was just pinned or unpinned, with Undo. */
export function PinUndo() {
  const undo = usePinUndo((s) => s.undo)
  const [host, place] = useState<Element>(document.body)
  useLayoutEffect(() => {
    const more = document.getElementById('workspace-more')
    // In a narrow window More would cover it, so it sits inside while More is open.
    // A popover of its own would make every shortcut think a menu is open.
    const settle = () =>
      place(
        document.querySelector('dialog[open]') ??
          (more?.matches(':popover-open') && window.innerWidth < 760 ? more : document.body),
      )
    settle()
    if (!undo) return
    more?.addEventListener('toggle', settle)
    return () => more?.removeEventListener('toggle', settle)
  }, [undo])
  return (
    undo &&
    createPortal(
      <div className="toast session-undo pin-undo" role="status">
        <span>
          {uiText(undo.pinned ? '%@ pinned to the sidebar' : '%@ removed from the sidebar').replace(
            '%@',
            () => undo.label,
          )}
        </span>
        <button className="secondary" onClick={undoPin}>
          {uiText('Undo')}
        </button>
      </div>,
      host,
    )
  )
}
