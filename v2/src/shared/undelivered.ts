import { keyFor } from './identity'
import type { RecoveryItem, Thread } from './types'

/** The oldest message of each chat that may never have arrived, from this Mac's recovery journal. */
export function undeliveredByChat(items: readonly RecoveryItem[]) {
  const found = new Map<string, RecoveryItem>()
  for (const item of items) {
    if (!item.sid || item.cardSource || item.profile.startsWith('room:')) continue
    const key = keyFor(item.profile, item.sid)
    const first = found.get(key)
    if (!first || item.time < first.time) found.set(key, item)
  }
  return found
}
type Lost = Pick<Thread, 'sid' | 'rows' | 'loading' | 'cachedAt' | 'error'>
/** The words of a chat's undelivered message. An open chat knows best. The journal answers for the others. */
export function undeliveredWords(thread: Lost | undefined, saved?: Pick<RecoveryItem, 'text' | 'files'>) {
  const row = thread?.rows.find((m) => m.delivery === 'failed' || m.delivery === 'unknown')
  if (row) return row.text || row.files?.map((file) => file.name).join(', ') || ''
  if (thread?.sid && !thread.loading && !thread.cachedAt && !thread.error) return
  return saved && (saved.text || saved.files.join(', '))
}
