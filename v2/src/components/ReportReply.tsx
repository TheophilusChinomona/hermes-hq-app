import { Flag } from 'lucide-react'
import { uiText } from '../shared/localization'
import { modal, toast, useHQ } from '../store'
import { copy, Dialog, type Action } from './ui'

const support = 'https://gethermeshq.com/support'

/** The Microsoft Store asks AI apps for a way to tell the people who make them about a harmful reply. */
export const reportReply = (text: string): Action[] =>
  window.hq?.storeApp && text.trim()
    ? [{ label: uiText('Report Reply…'), icon: Flag, action: () => modal('reportReply', text) }]
    : []

export function ReportReply() {
  const text = useHQ((s) => s.target) || ''
  const report = async () => {
    await copy(text)
    await window.hq.call('external', { url: support })
    modal()
  }
  return (
    <Dialog
      header
      label={uiText('Report Reply')}
      footer={
        <>
          <button className="secondary" onClick={() => modal()}>
            {uiText('Cancel')}
          </button>
          <button className="primary" onClick={() => void report().catch(toast)}>
            {uiText('Copy and Open Support')}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <p>{uiText('Tell the people who make HQ about a harmful or inappropriate reply.')}</p>
        <p>
          {uiText(
            'HQ copies the reply and opens the support page, where you can paste it. Remove anything private first. Nothing is sent until you send it there.',
          )}
        </p>
      </div>
    </Dialog>
  )
}
