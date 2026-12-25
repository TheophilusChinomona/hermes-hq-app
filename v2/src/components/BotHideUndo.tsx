import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { undoHide, useBotHide } from '../botHide'
import { uiText } from '../shared/localization'
import './sessions.css'

/** Offers Undo right after a Bot is hidden, and says where to find it later. */
export function BotHideUndo() {
  const undo = useBotHide((s) => s.undo)
  const [host, place] = useState<Element>(document.body)
  useLayoutEffect(() => {
    place(document.querySelector('dialog[open]') || document.body)
  }, [undo])
  return undo
    ? createPortal(
        <div className="toast session-undo bot-undo" role="status">
          <span>
            <b>{uiText('Hid “%@”').replace('%@', () => undo.name)}</b>
            <small>{undo.hint}</small>
          </span>
          <button className="secondary" onClick={() => void undoHide()}>
            {uiText('Undo')}
          </button>
        </div>,
        host,
      )
    : null
}
