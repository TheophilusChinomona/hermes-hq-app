import { record, string } from './identity'

// A chat's pull request as the HQ gateway add-on reports it. The iPhone reads
// the same answer by the same rules: an unknown or malformed fact is left out.
export const pullStates = ['none', 'draft', 'open', 'merged', 'closed', 'unknown'] as const
export type PullState = (typeof pullStates)[number]
export type PullChecks = {
  state: 'passed' | 'failed' | 'running'
  passed: number
  failed: number
  running: number
}
export type PullSize = { files: number; additions: number; deletions: number }
export type PullItem = {
  state: PullState
  branch?: string
  base?: string
  number?: number
  checks?: PullChecks
  size?: PullSize
}
export type PullStatus = PullItem & {
  // Someone marked this chat's work closed in HQ.
  manual: boolean
  // Every pull request and branch of the chat, newest first. Missing on an older add-on.
  items?: PullItem[]
  // Why the state is unknown.
  reason?: 'unavailable' | 'unsupported' | 'unmatched'
}

const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
const stateOf = (value: unknown) => pullStates.find((state) => state === value)

export function checksOf(value: unknown): PullChecks | undefined {
  const raw = record(value)
  const state = (['passed', 'failed', 'running'] as const).find((item) => item === raw.state)
  const passed = count(raw.passed),
    failed = count(raw.failed),
    running = count(raw.running)
  if (!state || passed === undefined || failed === undefined || running === undefined) return undefined
  return passed + failed + running > 0 ? { state, passed, failed, running } : undefined
}
export function sizeOf(value: unknown): PullSize | undefined {
  const raw = record(value)
  const files = count(raw.files),
    additions = count(raw.additions),
    deletions = count(raw.deletions)
  return files === undefined || additions === undefined || deletions === undefined
    ? undefined
    : { files, additions, deletions }
}
function facts(value: Record<string, unknown>, state: PullState): PullItem {
  const branch = string(value.branch).trim().slice(0, 512),
    base = string(value.base).trim().slice(0, 512)
  const number = count(value.number)
  const checks = checksOf(value.checks),
    size = sizeOf(value.size)
  return {
    state,
    ...(branch && { branch }),
    ...(base && { base }),
    ...(number && { number }),
    ...(checks && { checks }),
    ...(size && { size }),
  }
}

export function readPullStatus(value: unknown): PullStatus {
  const raw = record(value)
  const state = stateOf(raw.state) ?? 'unknown'
  const items = Array.isArray(raw.items)
    ? raw.items.slice(0, 12).flatMap((entry) => {
        const item = record(entry),
          known = stateOf(item.state)
        return known ? [facts(item, known)] : []
      })
    : undefined
  return {
    ...facts(raw, state),
    manual: raw.manual === true,
    ...(items && { items }),
    ...(state === 'unknown' && { reason: 'unmatched' as const }),
  }
}

const waitingState = (state: PullState) => state === 'draft' || state === 'open'
export function waitingPulls(pull: PullStatus) {
  return pull.items
    ? pull.items.filter((item) => waitingState(item.state)).length
    : waitingState(pull.state)
      ? 1
      : 0
}

// A row stays plain when its chat has no branch, or none in a linked repository.
export const drawsPullMark = (pull?: PullStatus): pull is PullStatus =>
  !!pull && pull.state !== 'none' && !(pull.state === 'unknown' && pull.reason === 'unmatched')

const rank: Record<PullState, number> = { open: 0, draft: 0, unknown: 1, merged: 2, closed: 3, none: 4 }
// The one the row names: not merged yet first, then unknown, merged and closed. `more` counts the rest.
export function leadPull(pull: PullStatus): { state: PullState; number?: number; more: number } {
  const own = { state: pull.state, number: pull.number, more: 0 }
  if (pull.manual || !pull.items?.length) return own
  const seen = new Set<number>()
  const all = pull.items
    .filter((item) => item.state !== 'none')
    .sort((a, b) => rank[a.state] - rank[b.state])
    .filter((item) => !item.number || (!seen.has(item.number) && !!seen.add(item.number)))
  return all.length ? { state: all[0].state, number: all[0].number, more: all.length - 1 } : own
}
