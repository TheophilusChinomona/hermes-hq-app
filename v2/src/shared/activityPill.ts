import type { BrowserActivity } from './browserActivity'
import { uiText } from './localization'
import type { GoalSnapshot } from '../../vendor/hermes/gateway-contract.generated'
import type { TeammateWait } from './chatActivity'
import { liveHelper, type Helper } from './helpers'
import type { Message } from './types'
import type { PhoneCall } from './phone'

// The same categories, order and words as the iPhone app's Activity pill (HermesKit/Activity/ActivityPill.swift).
export const activityKinds = [
  'goal',
  'tasks',
  'helpers',
  'cards',
  'background',
  'teammates',
  'previousTasks',
  'browser',
  'phone',
] as const
export type ActivityKind = (typeof activityKinds)[number]
export type ActivityEntry = {
  kind: ActivityKind
  words: string
  /** The overview row: "Tasks" on the left and "2/5" on the right. */
  title: string
  value?: string
  running?: boolean
  attention?: boolean
  /** Finished work. It stays in the overview but never holds the pill open by itself. */
  historical?: boolean
}

function rank(entry: ActivityEntry) {
  if (entry.attention) return 0
  if (entry.kind === 'tasks' || (entry.kind === 'previousTasks' && !entry.historical)) return 1
  if (entry.running) return ['helpers', 'cards', 'background', 'teammates'].includes(entry.kind) ? 2 : 3
  return 4
}
export const orderActivity = (entries: ActivityEntry[]) =>
  [...entries].sort(
    (a, b) => rank(a) - rank(b) || activityKinds.indexOf(a.kind) - activityKinds.indexOf(b.kind),
  )

export const currentActivity = (entries: ActivityEntry[]) =>
  orderActivity(entries).filter((entry) => !entry.historical || entry.attention || entry.running)

export function soleAttention(entries: ActivityEntry[]) {
  const urgent = entries.filter((entry) => entry.attention)
  return urgent.length === 1 ? urgent[0].kind : undefined
}

export function pillWords(entries: ActivityEntry[], max = Infinity) {
  const current = currentActivity(entries)
  const limit = Math.max(1, max)
  const urgent = current.filter((entry) => entry.attention)
  if (urgent.length > Math.min(limit, 2)) {
    const other = current.length - urgent.length
    return urgent.length + ' need attention' + (other ? ' · +' + other + ' more' : '')
  }
  if (!current.length) return orderActivity(entries)[0]?.words ?? 'Activity'
  const shown = current.slice(0, limit)
  const rest = current.length - shown.length
  return [...shown.map((entry) => entry.words), ...(rest ? ['+' + rest + ' more'] : [])].join(' · ')
}

const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')

export function phoneEntry(call: PhoneCall | undefined): ActivityEntry | undefined {
  if (!call) return
  const attention = !!call.question || call.state === 'uncertain'
  const words = call.question
    ? 'Call needs you'
    : call.state === 'uncertain'
      ? 'Check call status'
      : call.state === 'ending'
        ? 'Ending the call'
        : call.state === 'talking'
          ? 'On a call'
          : 'Calling'
  return { kind: 'phone', words, title: words, value: call.name || call.to, attention, running: !attention }
}

export function teammateEntry(rows: TeammateWait[]): ActivityEntry | undefined {
  if (!rows.length) return
  const waiting = rows.filter((row) => row.state === 'waiting_on_you').length
  const failed = rows.filter((row) => row.state === 'failed' && row.attention).length
  const cancelled = rows.filter((row) => row.state === 'failed' && !row.attention).length
  const working = rows.filter((row) => row.state === 'working').length
  const all = cancelled === rows.length
  return {
    kind: 'teammates',
    title: 'Waiting on teammates',
    words: waiting
      ? waiting === 1
        ? 'Teammate needs you'
        : waiting + ' teammates need you'
      : failed
        ? failed === 1
          ? 'Teammate failed'
          : failed + ' teammates failed'
        : all
          ? rows.length === 1
            ? 'Teammate cancelled'
            : rows.length + ' teammates cancelled'
          : plural(rows.length, 'teammate'),
    value: waiting
      ? waiting + (waiting === 1 ? ' needs you' : ' need you')
      : failed
        ? failed + ' failed'
        : all
          ? cancelled + ' cancelled'
          : working
            ? working + ' working'
            : rows.length + ' waiting',
    running: working > 0,
    attention: waiting + failed > 0,
  }
}

export const failedHelper = (h: Helper) => ['failed', 'error', 'timeout'].includes(h.status)

/** Finished helpers leave with the last live one. A failure stays until it has been opened. */
export function helperEntry(rows: Helper[], open = false): ActivityEntry | undefined {
  const live = rows.filter(liveHelper)
  const unread = rows.filter((h) => failedHelper(h) && !h.failureRead)
  if (!live.length && !unread.length && !(open && rows.length)) return
  const queued = live.filter((h) => h.status === 'queued').length
  const running = live.length - queued
  const done = rows.length - live.length
  return {
    kind: 'helpers',
    title: rows.length === 1 ? 'Helper' : 'Helpers',
    words: unread.length
      ? plural(unread.length, 'helper') + ' failed'
      : live.length
        ? plural(live.length, 'helper')
        : 'Helpers finished',
    value: live.length
      ? [running && running + ' running', queued && queued + ' queued', done && done + ' done']
          .filter(Boolean)
          .join(' · ')
      : unread.length
        ? unread.length + ' failed'
        : rows.length + ' finished',
    running: live.length > 0,
    attention: unread.length > 0,
    historical: !live.length,
  }
}

export function taskEntry(
  progress: { done: number; steps: { state: string }[]; active?: unknown } | undefined,
  running: boolean,
): ActivityEntry | undefined {
  if (!progress?.steps.length) return
  const count = progress.done + '/' + progress.steps.length
  return {
    kind: running ? 'tasks' : 'previousTasks',
    title: running ? 'Tasks' : 'Previous tasks',
    words: 'Tasks ' + count,
    value: count,
    running: running && !!progress.active,
    historical: progress.steps.every((step) => ['completed', 'cancelled'].includes(step.state)),
  }
}

const goalDone = /^(?:done|completed?|ended|stopped|cancelled|cleared)$/
export function goalEntry(
  goal: GoalSnapshot | null | undefined,
  running: boolean,
): ActivityEntry | undefined {
  if (!goal) return
  const done = goalDone.test(goal.status)
  const state =
    goal.last_verdict === 'blocked' || goal.status === 'failed'
      ? 'blocked'
      : goal.wait_barrier
        ? 'waiting'
        : goal.status === 'paused'
          ? 'paused'
          : done
            ? 'done'
            : 'active'
  const turn = done
    ? plural(goal.turns_used, 'turn')
    : goal.max_turns > 0
      ? 'Turn ' + goal.turns_used + '/' + goal.max_turns
      : goal.turns_used > 0
        ? 'Turn ' + goal.turns_used
        : ''
  const attention = ['blocked', 'waiting', 'paused'].includes(state)
  return {
    kind: 'goal',
    title: 'Goal',
    words: 'Goal ' + (state === 'paused' ? 'waiting' : state),
    value: [state[0].toUpperCase() + state.slice(1), turn].filter(Boolean).join(' · '),
    running: running && state === 'active',
    attention,
    historical: state === 'done',
  }
}

const browserTool =
  /^browser[._](?:navigate|click|snapshot|type|tabs|scroll|press|open|back|read|vision|console|get|wait|screenshot)/i
/** The Bot has used its browser in the turn that is still running. */
export function browsing(rows: Message[], running: boolean) {
  if (rows.some((row) => row.pending && row.role === 'tool' && browserTool.test(row.name || ''))) return true
  if (!running) return false
  for (let i = rows.length - 1; i >= 0 && rows[i].role !== 'user'; i--)
    if (rows[i].role === 'tool' && browserTool.test(rows[i].name || '')) return true
  return false
}

/** Who has the bot's browser and which site it is on, in the iPhone card's words. */
export function browserEntry(
  row: BrowserActivity | undefined,
  name: string,
  inTurn: boolean,
): ActivityEntry | undefined {
  if (!row)
    return inTurn ? { kind: 'browser', title: 'Browsing', words: 'Browsing', running: true } : undefined
  const attention = row.asking && row.control === 'bot'
  const named = (text: string, value: string) => uiText(text).replace('%@', () => value)
  const words = attention
    ? named('%@ needs you in its browser', name)
    : row.control === 'person'
      ? named('You’re using %@’s browser', name)
      : row.control === 'waiting'
        ? uiText('Handing you the browser…')
        : row.host
          ? named('Browsing %@', row.host)
          : uiText('Using its browser')
  return {
    kind: 'browser',
    title: uiText('Browser'),
    words,
    running: !attention,
    value: attention ? uiText('Needs you') : row.host,
    ...(attention ? { attention } : {}),
  }
}
