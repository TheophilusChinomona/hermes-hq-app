import { alwaysConfirm } from '../shared/approvalAlways'
import { uiText } from '../shared/localization'
import type { Question } from '../shared/types'
import { Dialog } from './ui'

// Always allow writes a rule for every chat, so say what it covers first. The
// request owns this dialog: when it is settled elsewhere, both go away.
export function AlwaysAllow({
  q,
  name,
  allow,
  close,
}: {
  q: Question
  name: string
  allow: () => void
  close: () => void
}) {
  const { title, message, subject } = alwaysConfirm(q, name)
  return (
    <Dialog
      header
      label={title}
      onClose={close}
      footer={
        <>
          <button className="secondary" data-focus onClick={close}>
            {uiText('Cancel')}
          </button>
          <button className="secondary danger" onClick={allow}>
            {uiText('Always Allow')}
          </button>
        </>
      }
    >
      <div className="dialog-body always-allow">
        <p>{message}</p>
        {subject && (
          <pre tabIndex={0} aria-label={uiText('Request details')}>
            {subject}
          </pre>
        )}
      </div>
    </Dialog>
  )
}
