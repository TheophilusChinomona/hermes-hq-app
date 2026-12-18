import { useEffect, useRef, useState } from 'react'
import type { Thread } from '../shared/types'
import { useHQ } from '../store'

const requests = {
  approval: 'Approval requested.',
  clarify: 'A reply needs your input.',
  connection: 'Connection approval requested.',
  secret: 'Protected input requested.',
  sudo: 'Protected input requested.',
}

// Keep the transcript itself quiet. Screen readers get a change of state once,
// never each streaming token, a tool argument or the words in a private prompt.
export function ChatAnnouncements({ thread }: { thread: Thread }) {
  const status = useHQ((s) => s.status)
  const prompt = thread.prompts[0]
  const outcome = thread.faceResult
  const state =
    status === 'offline' || thread.promptDisconnected || thread.cachedAt
      ? 'Offline. Reconnect to send.'
      : thread.loading
        ? ''
        : thread.error
          ? 'Could not load this chat.'
          : prompt
            ? requests[prompt.type]
            : thread.groupActions?.length
              ? 'A group request needs your input.'
              : thread.running
                ? 'Working on a reply.'
                : outcome && outcome.until > Date.now()
                  ? outcome.state === 'failure'
                    ? 'Reply failed.'
                    : 'Reply ready.'
                  : ''
  const previous = useRef({ state, status })
  const [announcement, announce] = useState('')
  useEffect(() => {
    const before = previous.current
    previous.current = { state, status }
    if (state === before.state && status === before.status) return
    if (state) announce(state)
    else if (status === 'online' && before.state.startsWith('Offline.')) announce('Reconnected.')
    else announce('')
  }, [state, status])
  const urgent = announcement === 'Reply failed.' || announcement === 'Could not load this chat.'
  return (
    <>
      <span className="sr-only chat-announcement" aria-live="polite" aria-atomic="true">
        {urgent ? '' : announcement}
      </span>
      <span className="sr-only chat-announcement" aria-live="assertive" aria-atomic="true">
        {urgent ? announcement : ''}
      </span>
    </>
  )
}
