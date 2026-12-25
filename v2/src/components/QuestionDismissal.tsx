import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Dialog } from './ui'

export function DismissQuestion({ disabled, confirm, onDismiss }: {
  disabled?: boolean
  /** Dismissing drops answers the person already gave to one of several questions. */
  confirm?: boolean
  onDismiss: () => void
}) {
  const [asking, ask] = useState(false)
  return (
    <>
      <button
        type="button"
        className="dismiss-question"
        disabled={disabled}
        title={uiText("Dismiss without answering")}
        onClick={() => (confirm ? ask(true) : onDismiss())}
      >
        {uiText("Dismiss")}
      </button>
      {asking && (
        <Dialog
          header
          label={uiText("Dismiss All Questions?")}
          onClose={() => ask(false)}
          footer={
            <>
              <button type="button" className="secondary" data-focus onClick={() => ask(false)}>{uiText("Cancel")}</button>
              <button type="button" className="danger" disabled={disabled} onClick={() => { ask(false); onDismiss() }}>
                {uiText("Dismiss")}
              </button>
            </>
          }
        >
          <div className="dialog-body">{uiText("Unsent answers will be discarded. Saved answers will stay in place.")}</div>
        </Dialog>
      )}
    </>
  )
}

export function DismissedQuestion({ detail, mid, open }: { detail: string; mid?: string; open?: boolean }) {
  return (
    <details className="chat-update dismissed-question" data-mid={mid} open={open}>
      <summary>
        <ChevronDown size={14} />
        <span>{uiText("Dismissed")}</span>
        <span className="ellipsis">· {detail.split('\n', 1)[0]}</span>
      </summary>
      <div className="markdown">{detail}</div>
    </details>
  )
}
