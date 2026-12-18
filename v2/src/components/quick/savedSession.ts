import type { CanonicalSessionListRow as Row } from '../../../vendor/hermes/gateway-contract.generated'
import { storedId } from '../../shared/identity'
import { mergeSession, ordinaryChat } from '../../shared/sessionVisibility'
import { cleanPreviewText } from '../../hq/bot-preview'
import { scrubCredentials } from '../../shared/transcript'

// A title or an id alias can share a prefix with a newer conversation. Resolve
// the stored identity after the gateway's search and include the live picker.
export async function savedSession(profile: string, id: string) {
  if (!id.trim() || id === 'draft-new' || id.startsWith('draft-project-')) return
  const [stored, live] = await Promise.allSettled([
    window.hq.call('sessions', { profile, scope: 'stored', query: id }),
    window.hq.call('sessions', { profile, scope: 'live' }),
  ])
  const find = (rows: Row[]) => rows.find((row) => storedId(row) === id)
  let saved = stored.status === 'fulfilled' ? find(stored.value.sessions) : undefined
  const current = live.status === 'fulfilled' ? find(live.value.sessions) : undefined
  // Some older hosts only search titles. Look through their ordinary pages,
  // never falling back to a main chat, a different owner, or a draft.
  if (!saved && !current) {
    const seen = new Set<string>()
    let cursor: string | undefined
    do {
      const result = await window.hq.call('sessions', { profile, scope: 'stored', cursor })
      saved = find(result.sessions)
      cursor = result.next_cursor || undefined
      if (!cursor || saved) break
      if (seen.has(cursor) || seen.size >= 99)
        throw Error('Could not verify this conversation. Refresh Favorites.')
      seen.add(cursor)
    } while (!saved)
  }
  if (!saved && !current && live.status === 'rejected')
    throw Error('Could not verify this conversation. Refresh Favorites.')
  const row = current ? mergeSession(saved, current) : saved
  if (!row || !ordinaryChat(row)) return
  return {
    ...row,
    title: row.title || saved?.title || '',
    git_branch: row.git_branch || saved?.git_branch,
    preview: row.preview || saved?.preview,
    last_reply: row.last_reply || saved?.last_reply,
  }
}

export function safeSummary(text?: string | null) {
  return scrubCredentials(cleanPreviewText(text)).trim()
}
