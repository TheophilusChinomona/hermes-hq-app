import { gatewayScope } from './sessionReads'
import type { HostInfo, Message, Thread } from './shared/types'
import { addMark, findMark, fingerprint, readMarks, type TurnMark } from './shared/turnTime'

// Turn times are measured here and stay on this Mac.
const slot = 'hq.turnMarks'
let marks: TurnMark[] | undefined
function load() {
  if (marks) return marks
  try {
    return (marks = readMarks(localStorage.getItem(slot)))
  } catch {
    return (marks = [])
  }
}
const scopeOf = (
  host: HostInfo | undefined,
  tab: string | undefined,
  thread: Pick<Thread, 'profile' | 'sid' | 'storedId'>,
) => {
  const sid = thread.storedId || thread.sid
  return sid ? JSON.stringify([gatewayScope(host, tab), thread.profile, sid]) : ''
}

/** Records the reply that just ended. An interrupted or failed turn is left without a time. */
export function noteTurn(
  before: Thread,
  after: Thread,
  payload: Record<string, unknown>,
  host?: HostInfo,
  tab?: string,
) {
  const { turn, turnStartedAt } = before
  const since = turn && !turn.joined ? turn.since : turnStartedAt
  if (!since || after.turn || payload.status === 'interrupted' || payload.status === 'error' || payload.error)
    return
  const reply = after.rows.findLast((row) => row.role === 'assistant' && !row.update && !row.pending)
  if (!reply || before.rows.some((row) => row === reply)) return
  const scope = scopeOf(host, tab, after)
  if (!scope) return
  const now = Date.now()
  marks = addMark(load(), {
    scope,
    id: reply.id,
    seconds: (now - since) / 1000,
    at: now,
    words: fingerprint(reply.text),
  })
  try {
    localStorage.setItem(slot, JSON.stringify(marks))
  } catch {
    // The time still shows until this window closes.
  }
}

export function turnSeconds(
  host: HostInfo | undefined,
  tab: string | undefined,
  thread: Thread,
  reply: Message,
) {
  const scope = scopeOf(host, tab, thread)
  const found = scope ? findMark(load(), scope, reply) : undefined
  // Hermes has given the reply its saved id. The time now belongs to that reply alone.
  if (found && found.id !== reply.id && reply.id.startsWith('row:'))
    marks = load().map((mark) => (mark === found ? { ...mark, id: reply.id } : mark))
  return found?.seconds
}
