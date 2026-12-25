import { X } from 'lucide-react'
import { uiText } from '../shared/localization'
import type { Thread } from '../shared/types'
import { continueLockedChat } from '../lockedChats'
import { update, useHQ } from '../store'
import { Button, copy } from './ui'

/** Nothing sent here can reach the Bot, so the one way on is a new chat that takes the words along. */
export function LockedChat({ thread, chatKey }: { thread: Thread; chatKey: string }) {
  const readOnly = useHQ((s) => s.host?.readOnly)
  const title = uiText('This chat can’t take messages')
  const kept = !!(thread.draft || thread.files.length || thread.links?.length)
  const body = [
    uiText('Hermes won’t open this chat any more, so messages sent here can’t reach it.'),
    kept && uiText('Your message is still in the box below.'),
    uiText('Continue in a new chat with the same bot.'),
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <div role="alert" className="locked-chat">
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
        <div className="notice-actions">
          <button className="primary" disabled={readOnly} onClick={() => continueLockedChat(chatKey)}>
            {uiText('Continue in New Chat')}
          </button>
          <button
            className="secondary"
            onClick={() => void copy([title, body, thread.locked].filter(Boolean).join('\n\n'))}
          >
            {uiText('Copy Details')}
          </button>
        </div>
      </div>
      <Button
        label={uiText('Dismiss notice')}
        plain
        icon={X}
        size={14}
        onClick={() => update(chatKey, { locked: undefined })}
      />
    </div>
  )
}
