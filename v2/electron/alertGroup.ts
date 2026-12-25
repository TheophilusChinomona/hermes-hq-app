import { createHash } from 'node:crypto'
import type { Notice } from '../src/shared/notifications'

/** One stack per chat in Notification Center. The id says nothing about the chat. */
export function alertGroup(n: Notice, scope = '') {
  const chat = n.chat || n.sid
  const place = n.task ? 'task:' + n.task : chat ? 'chat:' + chat : (n.category ?? '')
  return (
    'hq.chat.' +
    createHash('sha256')
      .update(JSON.stringify([scope, n.profile, place]))
      .digest('hex')
      .slice(0, 32)
  )
}
