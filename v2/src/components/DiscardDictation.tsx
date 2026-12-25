import { uiText } from '../shared/localization'
import { Dialog } from './ui'

/** The dictation goes on underneath until the person decides. */
export function DiscardDictation({
  length,
  keep,
  discard,
}: {
  length: string
  keep: () => void
  discard: () => void
}) {
  return (
    <Dialog
      header
      label={uiText('Delete This %@ Dictation?').replace('%@', () => length)}
      onClose={keep}
      footer={
        <>
          <button className="secondary" data-focus onClick={keep}>
            {uiText('Keep Dictating')}
          </button>
          <button className="danger" onClick={discard}>
            {uiText('Delete')}
          </button>
        </>
      }
    >
      {null}
    </Dialog>
  )
}
