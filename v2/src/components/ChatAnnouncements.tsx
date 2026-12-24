import { useEffect, useRef, useState } from 'react'
import type { Thread } from '../shared/types'
import { useHQ } from '../store'

const requests = {
  approval: 'Approval requested.',
  clarify: 'A reply needs your input.',
  connection: 'Connection approval requested.',
  secret: 'Protected input requested.',
  sudo: 'Protected input requested.',
  device: 'A Bot asks to use this Mac.',
}

function progress(thread: Thread, offline: boolean, quietConnection?: boolean) {
  // One gateway transition is shared by both panes. Keep per-chat failures
  // and requests independent, including in a docked reply.
  if (offline && quietConnection) return ''
  if (offline || thread.promptDisconnected || thread.cachedAt) return 'Offline. Reconnect to send.'
  if (thread.loading) return ''
  if (thread.error) return 'Could not load this chat.'
  const prompt = thread.prompts[0]
  if (prompt) return requests[prompt.type]
  if (thread.groupActions?.length) return 'A group request needs your input.'
  if (thread.running) return 'Working on a reply.'
  const outcome = thread.faceResult
  if (outcome && outcome.until > Date.now())
    return outcome.state === 'failure' ? 'Reply failed.' : 'Reply ready.'
  const last = thread.rows.at(-1)
  return last?.role === 'note' && last.id.endsWith('-stopped') ? 'Reply stopped.' : ''
}

// Keep the transcript itself quiet. Screen readers get a change of state once,
// never each streaming token, a tool argument or the words in a private prompt.
export function ChatAnnouncements({
  thread,
  quietConnection,
}: {
  thread: Thread
  quietConnection?: boolean
}) {
  const status = useHQ((s) => s.status)
  const state = progress(thread, status === 'offline', quietConnection)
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
