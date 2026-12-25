import type { CanonicalSessionListRow } from '../../vendor/hermes/gateway-contract.generated'
import type { ReviewStamp } from './sessionReview'
import type { ClawGroupName } from './clawSessionList'

// What a Sessions row can do on an OpenClaw gateway, beyond pin, read, rename and archive.
export type ClawSessionCan = Record<
  'snooze' | 'move' | 'fork' | 'compact' | 'reset' | 'delete' | 'create',
  boolean
>
// `partial`: the groups could not be read this time.
export type ClawSessionInfo = { groups: ClawGroupName[]; can: ClawSessionCan; partial?: boolean }
type Row = { profile: string; sid: string }
export type ClawSessionRequest =
  | { action: 'info'; profile: string }
  | { action: 'create'; profile: string; group: string }
  | (Row & { action: 'room' })
  | (Row & { action: 'snooze'; until: number | null })
  | (Row & { action: 'group'; group: string | null })
  | (Row & { action: 'fork' })
  | (Row & { action: 'compact' | 'reset' | 'delete'; listed?: ReviewStamp })
// How much of the model's memory a chat fills. `about`: the gateway has not counted since the last reply.
export type ClawRoom = { used: number; limit: number; about: boolean; row: CanonicalSessionListRow }
export type ClawSessionResult = { room?: ClawRoom; info?: ClawSessionInfo; sid?: string; notice?: string }
export type ClawSessionOps = { clawSession: [ClawSessionRequest, ClawSessionResult] }

export type SnoozeChoice = { label: string; until: number }
// The iPhone and iPad times. This evening needs over an hour to go. On a Sunday, tomorrow is already Monday.
export function snoozeTimes(now = new Date()): SnoozeChoice[] {
  const hour = 3600000
  const at = (days: number, hours: number) => {
    const day = new Date(now)
    day.setDate(day.getDate() + days)
    day.setHours(hours, 0, 0, 0)
    return day.getTime()
  }
  const evening = at(0, 18)
  return [
    { label: 'In 1 hour', until: now.getTime() + hour },
    { label: 'In 3 hours', until: now.getTime() + 3 * hour },
    ...(evening > now.getTime() + hour ? [{ label: 'This evening', until: evening }] : []),
    { label: 'Tomorrow', until: at(1, 9) },
    ...(now.getDay() !== 0 ? [{ label: 'Next week', until: at(8 - now.getDay(), 9) }] : []),
  ]
}
