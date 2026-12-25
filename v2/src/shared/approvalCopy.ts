import { approvalFacts } from './approvalAlways'
import { isSchedule } from './approvalCard'
import type { Question } from './types'

export type ApprovalCopy = { label: 'Copy Command' | 'Copy Host' | 'Copy Path'; text: string }
/** The command as it would run, a network request's host or a file request's path. */
export function approvalCopy(q: Question): ApprovalCopy | undefined {
  if (q.type !== 'approval') return
  const { kind, path, host, command: sent } = approvalFacts(q)
  // Its command is only Hermes's placeholder, and the card shows the job itself.
  if (isSchedule(kind)) return
  const command = sent || q.detail
  const choice = (label: ApprovalCopy['label'], own?: string): ApprovalCopy | undefined => {
    const text = own || command
    return text?.trim() ? { label, text } : undefined
  }
  return kind === 'network'
    ? choice('Copy Host', host)
    : kind === 'access'
      ? choice('Copy Path', path)
      : choice('Copy Command')
}

/** How long an approval still waits, in the iPhone card's words. */
export function expiryLabel(expiresAt: number, now: number): { key: string; value: string } | undefined {
  const left = Math.ceil((expiresAt - now) / 1000)
  if (!(left > 0)) return
  if (left > 99 * 60) return { key: 'Expires within %@ h', value: String(Math.ceil(left / 3600)) }
  if (left > 90) return { key: 'Expires within %@ min', value: String(Math.ceil(left / 60)) }
  return { key: 'Expires within %@', value: Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') }
}
