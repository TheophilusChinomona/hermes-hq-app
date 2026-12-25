import type { CronJobRow } from '../../vendor/hermes/gateway-contract.generated'
import { hash } from './identity'
import { jobIssue } from './jobs'

/** What the Jobs count needs from a job. Instructions and schedules stay out of it. */
export type JobFacts = Pick<
  CronJobRow,
  | 'job_id'
  | 'enabled'
  | 'state'
  | 'last_run_at'
  | 'last_status'
  | 'last_error'
  | 'last_delivery_error'
  | 'last_fire_error'
  | 'last_delivery_unverified'
  | 'next_run_at'
> & {
  latest_run_status?: unknown
  latest_run_claimed_at?: unknown
  bot_working?: unknown
}
export type JobReason = 'failed' | 'overdue' | 'other'
export type JobRead = { profile: string; jobs?: JobFacts[] }

const facts = [
  'job_id',
  'enabled',
  'state',
  'last_run_at',
  'last_status',
  'last_error',
  'last_delivery_error',
  'last_fire_error',
  'last_delivery_unverified',
  'next_run_at',
  'latest_run_status',
  'latest_run_claimed_at',
  'bot_working',
] as const
export function jobFacts(job: CronJobRow): JobFacts {
  return Object.fromEntries(facts.flatMap((key) => (job[key] == null ? [] : [[key, job[key]]]))) as JobFacts
}

/** When the count on Jobs clears. */
export const jobsBadgeKey = 'hqn.jobsBadgeClear'
export type JobsBadgeClear = 'whenFixed' | 'whenSeen'
export const jobsBadgeClear = (value: unknown): JobsBadgeClear => (value === 'whenSeen' ? value : 'whenFixed')

/** The scheduler's grace before a run is overdue. */
export const overdueGrace = 15 * 60_000
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const dateOf = (value: unknown) => Date.parse(text(value))
const waiting = (state: string) => state === 'scheduled' || state === 'enabled'

function runIsOut(job: JobFacts) {
  if (!['claimed', 'running'].includes(text(job.latest_run_status).toLowerCase())) return false
  const last = dateOf(job.last_run_at),
    claimed = dateOf(job.latest_run_claimed_at)
  return !(last >= claimed)
}
function stateOf(job: JobFacts) {
  if (job.enabled === false) return 'disabled'
  const state = text(job.state) || 'scheduled'
  return waiting(state) && (runIsOut(job) || job.bot_working) ? 'running' : state
}
/** A run is out now, or its result is still being worked on in the Bot's chat. */
export const jobRunning = (job: JobFacts & { running?: unknown }) =>
  runOut(job) || !!job.bot_working || stateOf(job) === 'running'
/** The run itself is out. A paused or finished job can be run by hand too. */
export const runOut = (job: JobFacts & { running?: unknown }) =>
  job.running === true || text(job.state) === 'running' || runIsOut(job)
const failedResult = (job: JobFacts) =>
  /^(error|failed|fail)$/i.test(text(job.last_status)) || !!job.last_error

/** The run that failed. Error text is never saved, only a number made from it. */
function failedRun(job: JobFacts) {
  const last = text(job.last_run_at),
    claim = text(job.latest_run_claimed_at)
  return (
    last ||
    (claim
      ? 'claim ' + claim
      : 'unstamped ' +
        hash([job.next_run_at, job.last_status, job.last_error].map((v) => v ?? '').join('\0')))
  )
}

/** The exact state a person saw when they dismissed an issue. */
export const revisionOf = (job: JobFacts, issue: string) =>
  JSON.stringify([job.last_run_at, job.next_run_at, job.last_status, job.state, hash(issue)])

export const jobKey = (profile: string, id: string) => JSON.stringify([profile, id])

/** One view of a job for the Jobs page and its count. A dismissed failure stays
 * dismissed until another run fails, and a later overdue run still appears. */
export function jobAttention(job: JobFacts, now: number, dismissed?: string) {
  const raw = jobIssue(job, now)
  const revision = revisionOf(job, raw)
  const state = stateOf(job)
  const failure = waiting(state) && failedResult(job) ? failedRun(job) : undefined
  const overdue =
    !['paused', 'completed', 'disabled'].includes(state) && now - dateOf(job.next_run_at) > overdueGrace
  const all = dismissed === 'late|' + revision
  const same = all || dismissed === revision
  const late = raw.startsWith('Overdue')
  const failureDismissed = !!failure && (same || dismissed === failure)
  const lateDismissed = all || (same && late)
  const failed = !!failure && !failureDismissed
  const shownLate = overdue && !lateDismissed
  const issue = late
    ? lateDismissed
      ? ''
      : raw
    : (failure ? failed : !same)
      ? raw
      : shownLate
        ? 'Overdue by more than five minutes.'
        : ''
  const active = !['completed', 'paused', 'disabled', 'running'].includes(state)
  // Why the job belongs under Needs You. `other` is a failed or unconfirmed
  // delivery, which Jobs on the Mac lists and the count leaves out.
  const kind: JobReason | undefined = !active
    ? undefined
    : failed || (state === 'error' && !same)
      ? 'failed'
      : shownLate
        ? 'overdue'
        : issue && (job.last_delivery_error || job.last_fire_error || job.last_delivery_unverified?.length)
          ? 'other'
          : undefined
  return {
    // Something was dismissed here, and would show again if it were brought back.
    dismissed: !issue && !!raw && state !== 'running',
    issue,
    kind,
    needs: kind === 'failed' || kind === 'overdue',
    failed,
    failure,
    dismissal: overdue ? 'late|' + revision : (failure ?? revision),
    // A later failure or overdue run reads differently, so When Seen counts it again.
    reason: [state, failure && 'failed ' + failure, overdue && 'overdue ' + (job.next_run_at ?? '')]
      .filter(Boolean)
      .join('|'),
  }
}

/** Every Bot's jobs that need attention, without issues dismissed on this Mac. */
export function needsJobs(
  lists: { profile: string; jobs: CronJobRow[] }[],
  dismissed: Dismissals,
  now = Date.now(),
) {
  return lists.flatMap(({ profile, jobs }) =>
    jobs.flatMap((job) => {
      const reason = jobAttention(job, now, dismissed[jobKey(profile, job.job_id)]).kind
      return reason ? [{ profile, job, reason }] : []
    }),
  )
}

/** Every Bot's jobs that will run, as the Upcoming Jobs card lists them: running, failed, overdue, then the next due. */
export function upcomingJobs(
  lists: { profile: string; jobs: CronJobRow[] }[],
  dismissed: Dismissals,
  now = Date.now(),
) {
  return lists
    .flatMap(({ profile, jobs }) =>
      jobs.flatMap((job) => {
        const state = stateOf(job)
        if (['paused', 'completed', 'disabled'].includes(state)) return []
        const { kind, failed } = jobAttention(job, now, dismissed[jobKey(profile, job.job_id)])
        const running = state === 'running'
        return [
          {
            profile,
            job,
            running,
            failed: !running && (failed || kind === 'failed'),
            overdue: kind === 'overdue',
            next: dateOf(job.next_run_at) || Infinity,
          },
        ]
      }),
    )
    .sort(
      (a, b) =>
        Number(b.running) - Number(a.running) ||
        Number(b.failed) - Number(a.failed) ||
        Number(b.overdue) - Number(a.overdue) ||
        (a.next === b.next ? 0 : a.next - b.next),
    )
}

export type JobRows = ReadonlyMap<string, { jobs: readonly JobFacts[]; at: number }>
export type Dismissals = Readonly<Record<string, string>>

/** Marks for the jobs that need attention, each as of its own read: an old list never claims that a run is late. */
export function jobMarks(rows: JobRows, dismissed: Dismissals, profiles: Iterable<string> = rows.keys()) {
  const marks: string[] = []
  for (const profile of profiles) {
    const read = rows.get(profile)
    for (const job of read?.jobs ?? []) {
      const key = jobKey(profile, job.job_id)
      const { needs, reason } = jobAttention(job, read!.at, dismissed[key])
      if (needs) marks.push(key + '|' + reason)
    }
  }
  return marks
}
export function jobCount(
  rows: JobRows,
  dismissed: Dismissals,
  seen: readonly string[],
  clear: JobsBadgeClear,
  profiles?: Iterable<string>,
) {
  const marks = jobMarks(rows, dismissed, profiles)
  if (clear === 'whenFixed') return marks.length
  const known = new Set(seen)
  return marks.filter((mark) => !known.has(mark)).length
}

export const jobIsRunning = (job: JobFacts) => stateOf(job) === 'running'
/** Jobs that are running now. */
export const jobsRunning = (rows: JobRows, profiles: Iterable<string> = rows.keys()) =>
  [...profiles].reduce((sum, profile) => sum + (rows.get(profile)?.jobs.filter(jobIsRunning).length ?? 0), 0)

export const seenLimit = 500
export function addSeen(seen: readonly string[], marks: readonly string[]) {
  const known = new Set(seen)
  const fresh = marks.filter((mark) => !known.has(mark))
  return fresh.length ? [...seen, ...fresh].slice(-seenLimit) : seen
}

const second = 1000
/** The next read, and whose jobs it is about: just after a run is due, while a
 * run is out, or once a run that never started counts as overdue. */
export function nextJobRead(rows: JobRows, now: number) {
  const due = [...rows].map(([profile, { jobs, at: read }]) => ({
    profile,
    at: Math.min(
      ...jobs.map((job) => {
        const state = stateOf(job)
        if (state === 'running') return now + 90 * second
        const next = dateOf(job.next_run_at)
        if (!Number.isFinite(next) || !waiting(state)) return Infinity
        if (next + 3 * second > now) return next + 3 * second
        // The scheduler can take a moment to claim a run.
        if (now < next + 120 * second) return now + 40 * second
        const late = next + overdueGrace + second
        return read < late ? Math.max(late, now + 40 * second) : Infinity
      }),
    ),
  }))
  const at = Math.min(Infinity, ...due.map((d) => d.at))
  return Number.isFinite(at)
    ? { at, profiles: due.filter((d) => d.at <= at + 2 * second).map((d) => d.profile) }
    : undefined
}
