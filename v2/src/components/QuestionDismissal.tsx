import { uiText } from '../shared/localization'
import { ChevronDown } from 'lucide-react'

export function DismissQuestion({ disabled, onDismiss }: { disabled?: boolean; onDismiss: () => void }) {
  return (
    <button
      type="button"
      className="dismiss-question"
      disabled={disabled}
      title={uiText("Dismiss without answering")}
      onClick={onDismiss}
    >
      {uiText("Dismiss")}
    </button>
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
