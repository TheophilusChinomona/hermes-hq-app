import { record, string } from './identity'
import type { JobFields } from './jobs'
import type { Message } from './types'

export type JobExtrasRequest = { profile: string } & (
  /** `draft` is the id a paused save would use. Asking about it saves nothing. */
  | { action: 'support'; draft: string; id?: string }
  | { action: 'createPaused'; draft: string; fields: JobFields; skills?: string[] }
  | { action: 'exists'; id: string }
  | { action: 'undo'; id: string; session: string }
)
export type JobExtrasReply = { paused?: boolean; delay?: number; exists?: boolean; id?: string }

const outcomes: Record<string, string> = {
  failed: 'Not delivered',
  unknown: 'May have arrived',
  unverified: 'Delivery not confirmed',
  queued: 'Delivery pending',
}
/** What to say when a run’s result may not have reached its destination. */
export const deliveryLabel = (outcome: unknown) =>
  typeof outcome === 'string' && Object.hasOwn(outcomes, outcome) ? outcomes[outcome] : ''

/** Undo is offered unless the gateway says the job is gone. No answer is not an answer. */
export const offersUndo = (reply?: JobExtrasReply) => reply?.exists !== false

export type SavedJob = { id: string; name: string }
/** The job a reply saved without asking. Read only from Hermes’s own tool result, never from what a Bot wrote. */
export function savedJob(row: Pick<Message, 'role' | 'name' | 'result' | 'pending'>): SavedJob | undefined {
  if (row.role !== 'tool' || row.pending || (row.name !== 'cronjob' && row.name !== 'cronjob_manage')) return
  let value: unknown = row.result
  if (typeof value === 'string') {
    if (value.length > 200_000) return
    try { value = JSON.parse(value) } catch { return }
  }
  const result = record(value)
  const id = record(result.saved_without_card ?? result.undo).job_id
  if (result.success !== true || typeof id !== 'string' || !/^[0-9a-f]{6,32}$/.test(id)) return
  return { id, name: string(result.name).replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim().slice(0, 150) }
}
