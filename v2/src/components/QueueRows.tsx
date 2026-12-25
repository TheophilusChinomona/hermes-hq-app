import { useState, type ReactNode } from 'react'
import { queueWords } from '../shared/outbox'
import { uiText } from '../shared/localization'

export const shownQueueRows = 3
/** One card of waiting messages: what they wait for, how many there are, and the first three. The rest open in place. */
export function QueueRows({
  paused,
  running,
  resume,
  busy,
  editing,
  children,
}: {
  paused: boolean
  running: boolean
  resume?: () => void
  busy?: boolean
  /** A row holds unsaved words, so none may leave the card. */
  editing?: boolean
  children: ReactNode[]
}) {
  const [open, unfold] = useState(false)
  const count = children.length
  // A queue that fits again starts folded the next time it grows.
  if (open && count <= shownQueueRows) unfold(false)
  const { text, count: total } = queueWords(count, paused, running)
  return (
    <>
      <header>
        <span role="status">{uiText(text).replace('%@', () => String(total))}</span>
        {resume && (
          <button disabled={busy} onClick={resume}>
            {uiText('Resume')}
          </button>
        )}
      </header>
      {open ? children : children.slice(0, shownQueueRows)}
      {count > shownQueueRows && (
        <button
          className="link"
          aria-expanded={open}
          disabled={open && editing}
          onClick={() => unfold(!open)}
        >
          {open
            ? uiText('Show Less')
            : uiText('Show %@ More').replace('%@', () => String(count - shownQueueRows))}
        </button>
      )}
    </>
  )
}
