import type { Ops, Outgoing } from '../src/shared/types'

export interface Upload {
  signal: AbortSignal
  /** Last synchronous boundary before this attempt can submit its message. */
  commit(): void
}

// Owned by one gateway window. A retry reuses the message ID for gateway
// idempotency, but receives a different, short-lived cancellation token.
export class Uploads {
  private active = new Map<string, { profile: string; attempt: string; controller: AbortController }>()

  cancel({ profile, id, attempt }: Ops['cancelUpload'][0]) {
    const row = this.active.get(id)
    if (!row || row.profile !== profile || row.attempt !== attempt || row.controller.signal.aborted)
      return false
    row.controller.abort(
      Error('Upload cancelled before sending. Files already transferred may remain on the gateway.'),
    )
    return true
  }

  async prepare<T>(q: Outgoing, work: (upload?: Upload) => Promise<T>): Promise<T> {
    const { profile, id, uploadAttempt: attempt } = q
    if (!attempt || !q.files.length) return work()
    if (this.active.has(id)) throw Error('This message is already being prepared.')
    const controller = new AbortController()
    const { signal } = controller
    const row = { profile, attempt, controller }
    this.active.set(id, row)
    const release = () => {
      if (this.active.get(id) === row) this.active.delete(id)
    }
    const commit = () => {
      signal.throwIfAborted()
      release()
    }
    // Gateway RPCs cannot recall bytes already in flight. Release the draft
    // immediately and reject all late preparation work before it can submit.
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    try {
      return await Promise.race([work({ signal, commit }), cancelled])
    } finally {
      release()
    }
  }
}
