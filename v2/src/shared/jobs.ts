import type { CronJobRow } from '../../vendor/hermes/gateway-contract.generated'

export type JobFields = {
  name: string
  schedule: string
  prompt: string
  deliver: string
  model: string
  provider: string
}
export type JobBlueprint = {
  key: string
  revision?:string
  title: string
  description: string
  fields: {
    name: string
    label: string
    type: string
    default?: string
    options: string[]
    optional: boolean
    strict: boolean
  }[]
}
export type JobRun = {
  id: string
  started: number
  title: string
  preview: string
  state: string
  session: boolean
  output: boolean
  /** Set only when the result may not have reached its destination. */
  delivery?: string
}
export type JobModel = Pick<JobFields,'model'|'provider'>
export type BlueprintReview = {key:string; values:Record<string,string>; revision:string}
export type JobRequest = { profile: string } & (
  | { action: 'catalog' }
  | { action: 'builtins' }
  | { action: 'blueprint'; key: string; values: Record<string, string>; revision?:string }
   | { action: 'instantiate'; review:BlueprintReview }
  | { action: 'choices' }
  | { action: 'working' }
  | { action: 'get' | 'runs'; id: string }
  /** `again` runs a job that has already finished once more. Nothing else can. */
  | { action: 'run'; id: string; expected?: string; again?: true }
  | { action: 'output'; id: string; run: string }
  | { action: 'create'; fields: JobFields; skills?: string[]; review?: BlueprintReview }
  | { action: 'update'; id: string; expected: string; fields: Partial<JobFields>; fallback?:JobModel|null }
)
export type JobResponse = {
  dispatch?: 'queued' | 'claimed'
  choices?: { id: string; name: string; revision: string }[]
  job?: JobFields
  review?:BlueprintReview
  scriptOnly?:boolean
  hasScript?:boolean
  fallbacks?:JobModel[]
  canFallback?:boolean
  timezone?:string
  warning?:string
  revision?: string
  id?: string
  skills?: string[]
  runs?: JobRun[]
  output?: string
  blueprints?: JobBlueprint[]
  targets?: [string, string][]
  /** Places that can't be chosen until they have a home channel. */
  needsHome?: [string, string][]
  /** The places to send results to could not be read. */
  targetsFailed?: true
  /** Jobs whose last output a Bot is still working on. Missing when the add-on can't say. */
  working?: { profile: string; id: string }[]
}

export const deliveryOptions: [string, string][] = [
  ['bot-chat', 'Main chat'],
  ['inbox', 'Inbox'],
  ['local', 'Run History Only'],
]
export const frequencies: [string, string][] = [
  ['custom', 'Custom expression'],
  ['daily', 'Daily'],
  ['weekdays', 'Weekdays'],
  ['weekends', 'Weekends'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['hourly', 'Hourly'],
  ['interval', 'Every few minutes'],
  ['once', 'Once'],
]
export type Timing = { frequency: string; time: string; day: string; date: string; minutes: string }
export const defaultTiming: Timing = { frequency: 'custom', time: '08:00', day: '1', date: '', minutes: '30' }
// Cron days, 0 for Sunday. Both 0 and 7 mean Sunday, and a list names each day once.
export function weekdayList(day: string): number[] {
  const parts = day.split(',')
  if (!parts.every((part) => /^[0-7]$/.test(part))) return []
  return [...new Set(parts.map((part) => Number(part) % 7))].sort()
}
/** Turns one day on or off. The last one stays. */
export function toggleWeekday(day: string, pick: number) {
  const days = weekdayList(day)
  const next = days.includes(pick) ? days.filter((d) => d !== pick) : [...days, pick].sort()
  return (next.length ? next : days).join(',')
}
export function expression(t: Timing) {
  if (t.frequency === 'interval')
    return /^\d+$/.test(t.minutes) && Number(t.minutes) >= 1 && Number(t.minutes) <= 525600
      ? 'every ' + Number(t.minutes) + 'm'
      : ''
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time)) return ''
  const [hour, minute] = t.time.split(':').map(Number)
  switch (t.frequency) {
    case 'daily':
      return minute + ' ' + hour + ' * * *'
    case 'hourly':
      return minute + ' * * * *'
    case 'weekdays':
      return minute + ' ' + hour + ' * * 1-5'
    case 'weekends':
      return minute + ' ' + hour + ' * * 0,6'
    case 'weekly':
      return weekdayList(t.day).length ? minute + ' ' + hour + ' * * ' + weekdayList(t.day).join(',') : ''
    case 'monthly':
      return /^(?:[1-9]|[12]\d|3[01])$/.test(t.day) ? minute + ' ' + hour + ' ' + t.day + ' * *' : ''
    case 'once':
      return /^\d{4}-\d\d-\d\d$/.test(t.date) ? t.date + 'T' + t.time + ':00' : ''
    default:
      return ''
  }
}
export function readTiming(schedule: string): Timing {
  const every = /^every (\d+)m$/.exec(schedule)
  if (every) return { ...defaultTiming, frequency: 'interval', minutes: every[1] }
  const once = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::00)?$/.exec(schedule)
  if (once) return { ...defaultTiming, frequency: 'once', date: once[1], time: once[2] }
  const fields = /^([0-5]?\d) (\*|[01]?\d|2[0-3]) (\*|[1-9]|[12]\d|3[01]) \* (\*|1-5|[0-7](?:,[0-7])*)$/.exec(
    schedule,
  )
  if (!fields) return defaultTiming
  const [, minute, hour, day, weekday] = fields
  if ((day !== '*' && weekday !== '*') || (hour === '*' && (day !== '*' || weekday !== '*')))
    return defaultTiming
  return {
    ...defaultTiming,
    frequency:
      hour === '*'
        ? 'hourly'
        : day !== '*'
          ? 'monthly'
          : weekday === '*'
            ? 'daily'
            : weekday === '1-5'
              ? 'weekdays'
              : weekday === '0,6'
                ? 'weekends'
                : 'weekly',
    day: day !== '*' ? day : weekdayList(weekday).join(',') || '1',
    time: (hour === '*' ? '08' : hour.padStart(2, '0')) + ':' + minute.padStart(2, '0'),
  }
}

export function canUndoJob(job: CronJobRow) {
  return !!job.job_id && job.job_id !== 'unknown' && !job.last_run_at && !job.manual_run_at && !job.running &&
    !job.bot_working && !job.last_status && !['completed','expired','running','claimed'].includes(job.state || '') &&
    !['claimed','running'].includes(String(job.latest_run_status).toLowerCase())
}

export function unchangedJob(before:CronJobRow,current:CronJobRow[]){
  const found=current.filter(j=>j.job_id===before.job_id)
  const describe=(j:CronJobRow)=>JSON.stringify([j.job_id,j.name,j.prompt_preview,j.schedule,j.model,j.provider,j.repeat,
    j.deliver,j.skills,j.script,j.monitor_script,j.enabled,j.state,j.paused_at])
  if(!before.job_id||before.job_id==='unknown'||found.length!==1||describe(before)!==describe(found[0]))
    throw Error('This schedule changed. Refresh and review the job before continuing.')
  return found[0]
}

export function jobIssue(job: CronJobRow, now = Date.now()) {
  const error = job.last_error || job.last_delivery_error || job.last_fire_error
  if(!error&&job.last_delivery_unverified?.length)return 'Delivery unconfirmed for '+job.last_delivery_unverified.join(', ')+'.'
  if (error || job.state === 'error' || /^(error|failed|fail)$/i.test(job.last_status || '')) return error || 'The last run failed.'
  if (
    job.enabled !== false &&
    job.state !== 'paused' &&
    job.state !== 'completed' &&
    job.next_run_at &&
    now - Date.parse(job.next_run_at) > 300000
  )
    return 'Overdue by more than five minutes.'
  return ''
}

export function changes(before: JobFields, after: JobFields): Partial<JobFields> {
  const out: Partial<JobFields> = {}
  for (const key of Object.keys(before) as (keyof JobFields)[])
    if (before[key] !== after[key]) out[key] = after[key]
  return out
}
