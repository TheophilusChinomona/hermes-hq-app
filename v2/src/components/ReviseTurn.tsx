import { uiText } from '../shared/localization'
import { useState } from 'react'
import { get, reviseTurn, useHQ } from '../store'
import { errorText } from '../shared/identity'
import { short } from '../shared/messages'
import { turnBlocker, turnBoundary, type TurnAction } from '../shared/sessionTurns'
import { Dialog } from './ui'
import './sessions.css'

const labels = { edit: 'Edit and resend', regenerate: 'Regenerate reply', rewind: 'Rewind chat' }

export function ReviseTurn({
  threadKey,
  mid,
  action,
  close,
}: {
  threadKey: string
  mid: string
  action: TurnAction
  close: () => void
}) {
  const [expected] = useState(() => get().threads[threadKey])
  const thread = useHQ((s) => s.threads[threadKey])
  const boundary = expected && turnBoundary(expected, mid, action)
  const [text, edit] = useState(boundary?.target.text ?? '')
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const blocked =
    !thread ||
    !boundary ||
    thread.sid !== expected.sid ||
    thread.revision !== expected.revision ||
    thread.generation !== expected.generation
      ? 'This conversation changed. Refresh it and review the turn again.'
      : turnBlocker(thread)
  const submit = async () => {
    if (busy || blocked) return
    working(true)
    fail('')
    try {
      await reviseTurn(threadKey, mid, action, text, expected)
      close()
    } catch (e) {
      fail(errorText(e))
      working(false)
    }
  }
  return (
    <Dialog
      label={labels[action]}
      header
      className="turn-editor"
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={close}>
            {uiText("Cancel")}
          </button>
          <button
            className="primary"
            disabled={busy || !!blocked || (action === 'edit' && !text.trim())}
            onClick={() => void submit()}
          >
            {busy ? uiText("Updating…") : labels[action]}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        {boundary && (
          <>
            {action === 'edit' ? (
              <textarea
                className="field"
                aria-label={uiText("Edit message")}
                rows={5}
                data-focus
                value={text}
                disabled={busy}
                onChange={(e) => edit(e.target.value)}
              />
            ) : (
              <p>{short(boundary.target.text || 'Message with attachments', 240)}</p>
            )}
            <p className="hint">
              {uiText("Hermes will permanently remove")}{' '}
              {boundary.count === 1
                ? 'this request'
                : 'this request and everything after it (' + boundary.count + ' messages)'}
              .
              {action === 'edit'
                ? " " + uiText("Your edited message will be sent in its place.")
                : action === 'regenerate'
                  ? " " + uiText("The same request will be sent again.")
                  : ''}{' '}
              {uiText("This won’t undo actions already taken by tools.")}
            </p>
          </>
        )}
        {!busy && (error || blocked) && (
          <p className="error" role="alert">
            {error || blocked}
          </p>
        )}
      </div>
    </Dialog>
  )
}
