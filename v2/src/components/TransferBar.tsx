import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { uiText } from '../shared/localization'
import { useHQ } from '../store'
import { arriving, cancelTransfer, useTransfers } from '../transfers'
import { TransferWords } from './TransferWords'
import './sessions.css'

/** A save or a share that is still downloading, with a way to stop it. */
export function TransferBar() {
  const row = useTransfers((s) => s.rows.findLast((item) => item.name && arriving(item)))
  const view = useHQ((s) => s.modal)
  const [host, place] = useState<Element>(document.body)
  useLayoutEffect(() => place(document.querySelector('dialog[open]') || document.body), [view, row?.id])
  if (!row) return null
  return createPortal(
    <div className="toast session-undo" role="status">
      <TransferWords row={row} />
      <button className="secondary" onClick={() => cancelTransfer(row.id)}>
        {uiText('Cancel')}
      </button>
    </div>,
    host,
  )
}
