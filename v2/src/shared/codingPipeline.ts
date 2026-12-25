import type { PullStatus } from './pullStatus'

// The four stages of a coding project, in the order they are listed. Shared with iPhone.
export const stages = ['ready', 'needsYou', 'inFlight', 'shipped'] as const
export type Stage = (typeof stages)[number]
export const stageLabel: Record<Stage, string> = {
  ready: 'Ready',
  needsYou: 'Needs You',
  inFlight: 'Active',
  shipped: 'Done',
}
export const stageTitle: Record<Stage, string> = { ...stageLabel, ready: 'Ready for Review' }

export type StageChat = {
  waiting?: boolean
  unread?: boolean
  busy?: boolean
  archived?: boolean
  pinned?: boolean
  pull?: PullStatus
}

export function failingChecks({ pull, archived }: StageChat) {
  if (!pull || archived || (pull.state !== 'open' && pull.state !== 'draft')) return false
  return pull.checks?.state === 'failed' || (pull.checks?.failed ?? 0) > 0
}

export function stageOf(chat: StageChat, done = false): Stage {
  const { waiting, unread, busy, archived, pull } = chat
  if (waiting || (unread && !busy)) return 'needsYou'
  if (!busy && (done || archived)) return 'shipped'
  if (failingChecks(chat)) return 'needsYou'
  const checks = pull?.checks
  // Only a confirmed pass is ready. Unknown checks stay with the active work.
  if (
    !busy &&
    pull?.state === 'open' &&
    checks?.state === 'passed' &&
    checks.passed > 0 &&
    !checks.failed &&
    !checks.running
  )
    return 'ready'
  if (!busy && (pull?.state === 'merged' || pull?.state === 'closed')) return 'shipped'
  return 'inFlight'
}
export const readyToMerge = (chat: StageChat) => stageOf(chat) === 'ready'

// Inside a stage: pinned, then the most urgent, then the list's own order.
export function stageRank(chat: StageChat, stage: Stage) {
  const pin = chat.pinned ? 0 : 10
  const state = chat.pull?.state
  if (stage === 'needsYou') return pin + (chat.waiting ? 0 : failingChecks(chat) ? 1 : 2)
  if (stage === 'inFlight')
    return (
      pin +
      (chat.busy
        ? 0
        : chat.pull?.checks?.state === 'running'
          ? 1
          : state === 'draft' || state === 'open'
            ? 2
            : 3)
    )
  return pin
}

export type ProjectRepository = { state: 'loaded' | 'unsupported' | 'failed'; linked?: string }
export type CodingHealth = {
  kind: 'unsupported' | 'unavailable' | 'link' | 'unmatched'
  message: string
  name?: string
}

// Shown only while pull request tracking needs setup or failed.
export function codingHealth(
  pulls: (PullStatus | undefined)[],
  repository: ProjectRepository | undefined,
  // The project's own folder could not be linked because it is not a repository.
  linkFailed: boolean,
): CodingHealth | undefined {
  if (pulls.some((pull) => pull?.reason === 'unsupported'))
    return { kind: 'unsupported', message: 'Pull request tracking needs the HQ add-on.' }
  const unavailable = pulls.filter((pull) => pull?.reason === 'unavailable').length
  const unmatched = pulls.filter((pull) => pull?.reason === 'unmatched').length
  const matched = pulls.filter((pull) => pull && pull.state !== 'unknown').length
  const linked = repository?.linked
  if (repository?.state === 'failed' && !linked && (!matched || unmatched > 0 || unavailable > 0))
    return { kind: 'unavailable', message: 'Couldn’t check repository link.' }
  if (repository?.state === 'loaded' && !linked && !matched && (linkFailed || unmatched > 0))
    return { kind: 'link', message: 'Link a git repository to track pull requests.' }
  if (unavailable > 0 && unavailable === pulls.length)
    return { kind: 'unavailable', message: 'Couldn’t reach the gateway for pull request status.' }
  if (!matched && unmatched > 0 && linked)
    return {
      kind: 'unmatched',
      message: 'No chats matched',
      name: linked.replace(/\/+$/, '').split('/').at(-1) || linked,
    }
}
