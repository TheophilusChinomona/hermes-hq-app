import { randomUUID } from 'node:crypto'
import type { AgentOps } from '../src/shared/agent'

type Request = AgentOps['agentDelivery'][0]
type Answer = AgentOps['agentDelivery'][1]

export function reviewedDelivery(run: (q: Request) => Promise<Answer>, now = Date.now) {
  const pending = new Map<string, { key: string; expires: number }>()
  return async (q: Request): Promise<Answer> => {
    const { profile, platform, recipient, revision, ticket } = q
    const fields = [profile, platform, recipient, revision]
    if (fields.some((field) => typeof field !== 'string' || !field || field.length > 160))
      throw Error('Choose a saved channel and enter a recipient ID.')
    const key = JSON.stringify(fields)
    for (const [token, review] of pending) if (review.expires <= now()) pending.delete(token)
    if (!ticket) {
      const { message } = await run({ profile, platform, recipient, revision })
      const next = randomUUID()
      for (const [token, review] of pending) if (review.key === key) pending.delete(token)
      pending.set(next, { key, expires: now() + 120_000 })
      return { message, ticket: next }
    }
    const review = pending.get(ticket)
    pending.delete(ticket)
    if (review?.key !== key) throw Error('Review this channel test again.')
    return run({ profile, platform, recipient, revision, ticket })
  }
}
