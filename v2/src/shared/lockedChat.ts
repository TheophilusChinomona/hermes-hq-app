// A chat Hermes won't open any more. Its saved record names another Bot folder (`profile_mismatch`), so waiting,
// retrying and reopening cannot help. The same rules as the iPhone (`LiveChatSession.isChatLocked`).
const refusedHandOff = /running a turn in this chat and the gateway refused it/i
const mark = 'Hermes won’t open this chat any more: '

type Refusal = { code?: number; message: string; data?: unknown }
const reasonOf = (data: unknown) =>
  data && typeof data === 'object' ? (data as { reason?: unknown }).reason : undefined

/** Main process: the gateway's refusal in words that still name the lock after the trip to the window. */
export function lockedError(error: unknown) {
  if (!(error instanceof Error)) return
  const { code, message, data } = error as Error & Refusal
  if (code === 4001 && (reasonOf(data) === 'profile_mismatch' || message === 'profile_mismatch'))
    return Error(mark + message)
  // The gateway's own sentence names a hand-off refusal. Only its reason proves that it is one.
  if (code === 4090 && reasonOf(data) === 'SESSION_OWNER_BUSY' && refusedHandOff.test(message)) return error
}
/** The gateway's own words for a locked chat, for Copy. */
export function lockedDetail(message: string) {
  const at = message.indexOf(mark)
  return at < 0 ? undefined : message.slice(at + mark.length)
}

export const lockedAfter = 120_000
/** A refused hand-off can pass. It means a locked chat only when it keeps happening for two minutes. */
export class Refusals {
  private since = new Map<string, number>()
  /** The gateway's words when this failure means the chat is locked. */
  note(key: string, message: string, now = Date.now()) {
    const locked = lockedDetail(message)
    if (locked === undefined && refusedHandOff.test(message)) {
      const first = this.since.get(key) ?? now
      this.since.set(key, first)
      return now - first >= lockedAfter ? message : undefined
    }
    this.since.delete(key)
    return locked
  }
  clear(key: string) {
    this.since.delete(key)
  }
}
