import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { cancelDeleteSection, deleteSection, undoDeleteSection, useSectionDelete } from '../sectionDelete'
import { Dialog } from './ui'
import './sessions.css'

const named = (key: string, name: string) => uiText(key).replace('%@', () => name)

/** Confirms a section's removal, then offers Undo for eight seconds. */
export function SectionDelete() {
  const { ask, undo, failed } = useSectionDelete()
  const [host, place] = useState<Element>(document.body)
  useLayoutEffect(() => {
    place(document.querySelector('dialog[open]') || document.body)
  }, [undo])
  const dismiss = () => useSectionDelete.setState({ failed: undefined })
  return (
    <>
      {ask && (
        <Dialog
          header
          label={named('Delete “%@”?', ask.name)}
          onClose={cancelDeleteSection}
          footer={
            <>
              <button className="secondary" data-focus onClick={cancelDeleteSection}>
                {uiText('Cancel')}
              </button>
              <button className="secondary danger" onClick={() => deleteSection(ask.name)}>
                {uiText('Delete Section')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>{ask.message}</p>
          </div>
        </Dialog>
      )}
      {failed && (
        <Dialog
          header
          label={named('Couldn’t Delete “%@”', failed.name)}
          onClose={dismiss}
          footer={
            <>
              <button className="secondary" onClick={dismiss}>
                {uiText('Cancel')}
              </button>
              <button className="primary" data-focus onClick={() => deleteSection(failed.name)}>
                {uiText('Try Again')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p className="error" role="alert">
              {errorWords(failed.error)}
            </p>
          </div>
        </Dialog>
      )}
      {undo &&
        createPortal(
          <div className="toast session-undo" role="status">
            <span>{named('Deleted “%@”', undo.name)}</span>
            <button className="secondary" onClick={() => void undoDeleteSection()}>
              {uiText('Undo')}
            </button>
          </div>,
          host,
        )}
    </>
  )
}
