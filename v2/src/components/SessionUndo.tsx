import { uiText } from '../shared/localization'
import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast, useHQ } from '../store'
import { useSessionChanges } from '../sessionChanges'
import { changeSession, undoDeletes } from '../sessionActions'
import './sessions.css'

export function SessionUndo() {
  const { pending, restore, busy } = useSessionChanges()
  const view = useHQ((s) => s.modal)
  const [host, place] = useState<Element>(document.body)
  useLayoutEffect(() => {
    place(document.querySelector('dialog[open]') || document.body)
  }, [view, pending, restore])
  if (!pending.length && !restore) return null
  return createPortal(
    <div className="toast session-undo" role="status">
      {pending.length ? (
        <>
          <span>
            {pending.length === 1 ? 'Chat deleted · ' + pending[0].name : pending.length + ' chats deleted'}
          </span>
          <button className="secondary" onClick={undoDeletes}>
            {uiText("Undo")}
          </button>
        </>
      ) : (
        restore && (
          <>
            <span>{uiText("Chat archived")}</span>
            <button
              className="secondary"
              disabled={busy.length > 0}
              onClick={() => void changeSession(restore.profile, restore.row, 'restore').catch(toast)}
            >
              {uiText("Undo")}
            </button>
          </>
        )
      )}
    </div>,
    host,
  )
}
