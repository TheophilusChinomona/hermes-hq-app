import type { Chat, Message, Thread } from './types'

// Acceptance is not evidence that a display page has reached the admission.
// After this deadline the UI calls the retained text a recovery copy, never
// silently removes it and never offers an automatic resend.
export const sentHistoryLimit = 5 * 60_000
export const sentHistoryWarning = 'Sent · History not confirmed. Copy this message before leaving.'
export function sentHistory(chat: Pick<Thread, 'sid' | 'storedId' | 'generation' | 'groupSource'>, owner: string, now = Date.now()): NonNullable<Message['sent']> {
  return { owner, sid: chat.sid!, storedId: chat.storedId || chat.sid, groupSource: chat.groupSource,
    generation: chat.generation, until: now + sentHistoryLimit }
}

/** Retain only local accepted user rows still present in this exact thread.
 * There is intentionally no second send cache: rewind, edit, queue cancellation
 * and removal revoke retention by removing the row itself. Server order wins.
 * Match identity only; two identical short requests are separate admissions. */
export function mergeSentHistory(previous: Thread, page: Chat, owner: string, rows = page.rows): Message[] {
  const same = previous.sid === page.sid && (previous.cachedAt || previous.generation === page.generation) &&
    (!previous.storedId || !page.storedId || previous.storedId === page.storedId) &&
    (!previous.groupSource || !page.groupSource || previous.groupSource === page.groupSource)
  const valid = (row: Message) => same && row.sent?.owner === owner && row.sent.sid === page.sid &&
    row.sent.generation === page.generation &&
    (!row.sent.storedId || !page.storedId || row.sent.storedId === page.storedId) &&
    (!row.sent.groupSource || !page.groupSource || row.sent.groupSource === page.groupSource)
  const candidates = previous.rows.filter(row => row.role === 'user' && row.sent && !row.delivery && valid(row))
  // Prefix/reuse windows can themselves contain local rows. They are not an
  // authoritative echo and must not certify their own persistence.
  const stored = page.rows.filter(row => row.role === 'user' && !row.sent)
  const matches = new Map<string, string>()
  for (const local of candidates) {
    const found = stored.find(row => row.id === local.id || (!!local.run && row.run === local.run))
    if (found) matches.set(local.id, found.id)
  }
  let result = rows.some(row => row.sent)
    ? rows.filter(row => !row.sent || (valid(row) && !matches.has(row.id))) : rows
  const present = (id: string) => result.findIndex(row => row.id === (matches.get(id) ?? id))
  for (const local of candidates) {
    if (matches.has(local.id) || present(local.id) >= 0) continue
    const at = previous.rows.indexOf(local)
    // Prefer the admission's reply/tool over clocks (gateway and Mac clocks
    // need not agree), then the next/previous surviving transcript anchor.
    let index = local.run ? result.findIndex(row => row.role !== 'user' && row.run === local.run) : -1
    if (index < 0) {
      const next = previous.rows.slice(at + 1).find(row => present(row.id) >= 0)
      if (next) index = present(next.id)
      else {
        const prior = previous.rows.slice(0, at).findLast(row => present(row.id) >= 0)
        index = prior ? present(prior.id) + 1 : result.length
      }
    }
    result = [...result.slice(0, index), local, ...result.slice(index)]
  }
  return result
}
