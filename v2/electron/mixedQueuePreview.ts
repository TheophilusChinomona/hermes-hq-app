import type { CanonicalListResult, StoredTranscriptRow } from '../vendor/hermes/gateway-contract.generated'
import { displayText } from '../src/shared/displayContent'
import { mixedQueue } from '../src/shared/mixedQueue'
import { storedId } from '../src/shared/identity'
import type { UserContext } from '../src/shared/userText'

const flat = (text:string) => text.replace(/\s+/g,' ').trim()

// List snippets have no input provenance and may end inside the envelope. Read
// only candidate frames, and require the exact snippet in the authoritative row
// before replacing it. Ordinary lists do not gain any transcript reads.
export async function mixedQueuePreviews(list: CanonicalListResult,
  read: (sid:string) => Promise<StoredTranscriptRow[]>, context?: (sid:string) => UserContext,
): Promise<CanonicalListResult> {
  const sessions = list.sessions.slice()
  const candidates = sessions.map((row,index) => ({row,index}))
    .filter(({row}) => /^\[User message\](?:\s|$)/.test(row.preview ?? '') && !!storedId(row))
  await Promise.all(Array.from({length:Math.min(3,candidates.length)}, async () => {
    while (candidates.length) {
      const {row,index} = candidates.shift()!
      const sid = storedId(row)!
      try {
        const history = await read(sid)
        const prefix = flat(row.preview!)
        const match = history.findLast(entry => entry.role === 'user' && flat(displayText(entry)).startsWith(prefix))
        if (!match) continue
        const mixed = mixedQueue(match, displayText(match), context?.(sid))
        if (mixed) sessions[index] = {...row,preview:mixed.words}
      } catch { /* An unverified snippet stays literal, never a partial cut. */ }
    }
  }))
  return {...list,sessions}
}
