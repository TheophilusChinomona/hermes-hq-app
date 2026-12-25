export type ReplyRequest = { key: string; id: string; run?: string }
const same = (a: ReplyRequest, b: ReplyRequest) => a.key === b.key && (a.run || a.id) === (b.run || b.id)

/** Read Replies Aloud, one reply at a time. While something else is read or recorded, only the newest reply waits. */
export class ReplyTurns {
  private heard: ReplyRequest[] = []
  private next?: ReplyRequest
  /** A reply finished on screen. Returns it when it can be read now. */
  offer(request: ReplyRequest, busy: boolean): ReplyRequest | undefined {
    if (this.heard.some((old) => same(old, request))) return
    this.heard = [...this.heard.slice(-127), request]
    this.next = busy ? request : undefined
    return busy ? undefined : request
  }
  /** What was being read or recorded ended. */
  ended(): ReplyRequest | undefined {
    const request = this.next
    this.next = undefined
    return request
  }
  /** The person sent a message, left the chat, started a call or turned the setting off. */
  clear() {
    this.next = undefined
  }
  waiting(key?: string) {
    return !!this.next && (!key || this.next.key === key)
  }
}
