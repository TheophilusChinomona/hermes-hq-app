import { cleanPreviewText } from '../hq/bot-preview'
import { chunks } from './chat-steps'
import type { Message } from './types'
import { memoAsText } from './voiceMemo'

// Use the same settled bubbles as the chat. A delivery, a folded exchange or
// an action's boilerplate can be newer than the last reply meant for the person.
export function lastShownMessage(rows: Message[], includeUser = false) {
  const { groups } = chunks(rows, true)
  for (let i = groups.length - 1; i >= 0; i--) {
    const m = groups[i].message
    if (!m || m.pending || m.delivery || m.commentary || m.stopped || (m.author && !m.roomThread)) continue
    if (m.role !== 'assistant' && !(includeUser && m.role === 'user')) continue
    const shown = memoAsText(m)
    if (shown.update || !cleanPreviewText(shown.text)) continue
    return shown
  }
}
