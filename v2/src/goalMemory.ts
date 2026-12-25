import { record } from './shared/identity'
import { markTold } from './shared/goalCare'

// Answers about goals that stay on this device, as on the iPhone.
const keys = { notYet: 'hq.goal-not-yet', kept: 'hq.goal-kept', told: 'hq.goal-plan-told' }

function read(key: string) {
  try {
    return record(JSON.parse(localStorage.getItem(key) || '{}'))
  } catch {
    return {}
  }
}
function write(key: string, value: Record<string, unknown>) {
  // Only the newest answers matter. Old goals and milestones never come back under the same id.
  try {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(value).slice(-300))))
  } catch {
    /* Asked again next time. */
  }
}
const only = <T>(value: Record<string, unknown>, type: string) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === type)) as Record<string, T>

/** Not Yet, by offer, with what was under it then. */
export const goalNotYet = () => only<string>(read(keys.notYet), 'string')
export function rememberNotYet({ key, signature }: { key: string; signature: string }) {
  const { [key]: _, ...rest } = goalNotYet()
  write(keys.notYet, { ...rest, [key]: signature })
}
/** When Keep Going was last chosen, by goal. */
export const goalKept = () => only<number>(read(keys.kept), 'number')
export function rememberKept(goal: string, now = Date.now()) {
  const { [goal]: _, ...rest } = goalKept()
  write(keys.kept, { ...rest, [goal]: now })
}
/** The plans whose lead already knows they were taken. */
export const plansTold = () => only<number>(read(keys.told), 'number')
export const rememberTold = (offer: string) => write(keys.told, markTold(plansTold(), offer))
