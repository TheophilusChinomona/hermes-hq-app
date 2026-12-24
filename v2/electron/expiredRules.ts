import { record } from '../src/shared/identity'
import { saveRuleReply, type SaveRuleReply } from '../src/shared/expiredRule'
import type { Question } from '../src/shared/types'

// Hermes keeps an expired request this long, eight to a session.
const lifetime = 30 * 60_000
const limit = 64

/** Requests that timed out unanswered and named the rule "Always allow" would have saved. */
export class ExpiredRules {
  private requests = new Map<string, number>()
  private saving = new Set<string>()
  constructor(private now = () => Date.now()) {}
  private key(profile: string, sid: string, request: string) { return JSON.stringify([profile, sid, request]) }
  remember(profile: string, sid: string, q: Question | undefined, reason: unknown) {
    if (q?.type !== 'approval' || !q.rpc || !q.approvalId || !q.approval?.rule || reason !== 'timeout') return
    this.requests.set(this.key(profile, sid, q.approvalId), this.now() + lifetime)
    while (this.requests.size > limit) this.requests.delete(this.requests.keys().next().value!)
  }
  /** Saves the rule only. The expired action is never run or asked for again. */
  async save(profile: string, sid: string, request: string, send: () => Promise<unknown>): Promise<SaveRuleReply> {
    const key = this.key(profile, sid, request)
    if ((this.requests.get(key) ?? 0) <= this.now()) return { state: 'failed' }
    if (this.saving.has(key)) throw Error('This rule is already being saved.')
    this.saving.add(key)
    try { return saveRuleReply(await send()) }
    catch (error) {
      if (Number(record(error).code) === -32601) return { state: 'missing' }
      throw Error('Hermes did not confirm the rule. Check the Bot’s allowed commands before trying again.')
    } finally { this.saving.delete(key) }
  }
}
