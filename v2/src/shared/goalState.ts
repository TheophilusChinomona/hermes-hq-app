import type { GoalSnapshot, SessionControlArgs } from '../../vendor/hermes/gateway-contract.generated'

export const goalStaleAfter = 6 * 60 * 60 * 1000
const finished = /^(?:complete|completed|done|failed|ended|cancelled|cleared)$/
export const goalFinished = (goal: GoalSnapshot) => finished.test(goal.status)

/** Paused only because it used every turn. Resuming starts another round. */
export const goalOutOfTurns = (goal: GoalSnapshot) =>
  goal.status === 'paused' && !goal.wait_barrier && !!goal.paused_reason?.startsWith('turn budget exhausted')

/** Nothing will move this goal again, so clearing it loses no running work. */
export function goalStale(goal: GoalSnapshot, busy: boolean, now = Date.now()) {
  if (busy || goal.wait_barrier) return false
  const last = goal.updated_at ?? goal.created_at
  return goalFinished(goal) || (!!last && now - last * 1000 >= goalStaleAfter)
}
export const sameGoal = (a: GoalSnapshot | null | undefined, b: GoalSnapshot) =>
  !!a && a.title === b.title && (a.created_at ?? 0) === (b.created_at ?? 0)

/** The newest guard first. v1.0.8 refuses the creation time before it changes anything. */
export function goalEditArgs(text: string, goal: Pick<GoalSnapshot, 'title' | 'created_at'>): SessionControlArgs[] {
  const plain = { text, expected_title: goal.title }
  return goal.created_at ? [{ ...plain, expected_created_at: goal.created_at }, plain] : [plain]
}
