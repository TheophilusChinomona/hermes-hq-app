import { validDay } from '../../src/shared/clawAnalytics'
import { record } from '../../src/shared/identity'
import { cronWords, everyWords } from '../../src/shared/schedule'
import {
  at,
  date,
  integer,
  label,
  longField,
  numberField,
  parts,
  pick,
  rows,
  text,
  textField,
  toggle,
  validKey,
  type Values,
  type Data,
} from './fields'

export const jobID = (j: Data) => label(j, 'id', 'jobId')
export const jobTitle = (j: Data) => label(j, 'name', 'displayName', 'id', 'jobId')
export const jobOwner = (j: Data, fallback: string) =>
  label(j, 'effectiveAgentId', 'agentId') ||
  text(at(j, 'owner', 'agentId')) ||
  /^agent:([^:]+):/.exec(text(j.sessionKey))?.[1] ||
  fallback

type Read = (method: string, params: Data) => Promise<Data>
export async function jobList(read: Read, through?: string) {
  const result = new Map<string, Data>()
  let offset = 0
  for (let page = 0; page < 100; page++) {
    const list = await read('cron.list', { includeDisabled: true, limit: 200, ...(offset ? { offset } : {}) })
    const items = list.jobs ?? list.items
    if (!Array.isArray(items)) throw Error('The gateway did not return a job list.')
    const n = result.size
    for (const j of rows(items)) {
      const id = jobID(j)
      if (!id && jobTitle(j)) {
        // Older compact lists may omit IDs. Keep the summary visible, but
        // never guess a mutation target from the name.
        result.set('\0' + JSON.stringify([jobOwner(j, ''), jobTitle(j), j.schedule]), j)
        continue
      }
      if (!validKey(id) || result.has(id)) continue
      result.set(id, j)
      if (id === through) return [...result.values()]
    }
    const next = typeof list.nextOffset === 'number' ? list.nextOffset : offset + items.length
    const more =
      list.hasMore ??
      (typeof list.total === 'number' ? next < list.total : typeof list.nextOffset === 'number')
    if (!more) return [...result.values()]
    if (!Number.isSafeInteger(next) || next <= offset || n === result.size) break
    offset = next
  }
  throw Error('Could not read the next page of scheduled jobs. Refresh to try again.')
}
// After repeated failures the gateway turns a job off by itself and records why.
export function turnedOff(j: Data) {
  const off = record(at(j, 'state', 'autoDisabled') ?? j.autoDisabled)
  if (j.enabled !== false || !off.reason) return ''
  const when = date(off.atMs),
    count = text(off.consecutiveErrors),
    cause = { 'consecutive-failures': 'failed run', 'schedule-errors': 'schedule error' }[text(off.reason)]
  return (
    'Turned off by the gateway' +
    (when ? ' on ' + when : '') +
    (cause && count ? ' after ' + count + ' ' + cause + (count === '1' ? '' : 's') : '')
  )
}
export function scheduleText(source: unknown) {
  const s = record(source)
  if (s.kind === 'at') return text(s.at)
  if (s.kind === 'every' && typeof s.everyMs === 'number') {
    const ms = s.everyMs
    for (const [unit, size] of [
      ['d', 86400000],
      ['h', 3600000],
      ['m', 60000],
      ['s', 1000],
    ] as const) {
      if (ms % size === 0 || size === 1000) return 'every ' + ms / size + unit
    }
  }
  return text(s.expr)
}
export function scheduleWords(source: unknown) {
  const s = record(source)
  if (s.kind === 'at') return date(s.at) || text(s.at)
  if (s.kind === 'every' && typeof s.everyMs === 'number') return everyWords(s.everyMs) ?? scheduleText(s)
  return cronWords(text(s.expr)) ?? scheduleText(s)
}
export function schedule(v: Values, previous?: unknown): Data {
  // Match the examples in the phone editor. These use the gateway's clock.
  let raw = v.schedule.trim()
  if (/^every\s+hour$/i.test(raw)) raw = '0 * * * *'
  const weekday = /^weekdays\s+at\s+(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)$/i.exec(raw)
  if (weekday) {
    const hour = Number(weekday[1]) % 12 + (weekday[3].toLowerCase() === 'pm' ? 12 : 0)
    raw = [Number(weekday[2] ?? 0), hour, '*', '*', '1-5'].join(' ')
  }
  const repeat = /^every\s+(\d+(?:\.\d+)?)\s*(w(?:eeks?|ks?)?|d(?:ays?)?|h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)$/i.exec(raw)
  if (repeat) {
    if (v.tz || v.stagger) throw Error('Time zone and stagger apply only to cron expressions.')
    const unit = repeat[2][0].toLowerCase()
    const ms = Math.round(Number(repeat[1]) * ({ w: 604800000, d: 86400000, h: 3600000, m: 60000, s: 1000 }[unit] ?? 0))
    if (!Number.isSafeInteger(ms) || ms < 1000) throw Error('Choose an interval of at least one second.')
    return {
      kind: 'every',
      everyMs: ms,
      ...(v.anchor ? { anchorMs: integer(v.anchor, 0, 8640000000000000) } : {}),
    }
  }
  if (/^\d{4}-\d\d-\d\dT/.test(raw)) {
    if (v.tz || v.stagger || v.anchor) throw Error('Remove recurring options for a one-time job.')
    const match = /^(\d{4}-\d\d-\d\d)T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/i.exec(raw)
    if (!match || !validDay(match[1]) || !Number.isFinite(Date.parse(raw)))
      throw Error('Include a time and zone, such as 2028-06-04T09:00:00Z.')
    return { kind: 'at', at: raw }
  }
  if (v.anchor) throw Error('An anchor applies only to intervals.')
  if (!/^[\w?,\/*# -]+$/.test(raw) || ![5, 6].includes(raw.split(/\s+/).length) || /^[a-z]/i.test(raw))
    throw Error('Enter a cron expression, an interval such as every 15m, or an ISO date and time.')
  if (v.tz)
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: v.tz })
    } catch {
      throw Error('Enter a valid time zone.')
    }
  return {
    kind: 'cron',
    expr: raw,
    ...(v.tz ? { tz: v.tz } : record(previous).tz != null ? { tz: null } : {}),
    // cron.update keeps a saved stagger that is left out and refuses null. 0 runs exactly on schedule.
    ...(v.stagger
      ? { staggerMs: integer(v.stagger, 0, 86400000) }
      : record(previous).staggerMs != null
        ? { staggerMs: 0 }
        : {}),
  }
}
export function scheduleFields(job: Data = {}) {
  const rule = record(job.schedule)
  return [
    textField('name', 'Job name', job.name),
    longField('description', 'Description', job.description, true),
    textField(
      'schedule',
      'Schedule',
      scheduleText(rule) || '0 9 * * *',
      false,
      'Use a cron expression, every 2h, or a date with a zone such as 2028-06-04T09:00:00Z.',
    ),
    textField(
      'tz',
      'Cron time zone',
      rule.tz,
      true,
      'For example, America/Chicago. Leave empty to use the gateway time zone.',
    ),
    numberField('stagger', 'Cron stagger in milliseconds', rule.staggerMs, true),
    numberField('anchor', 'Interval anchor in Unix milliseconds', rule.anchorMs, true),
    pick(
      'wake',
      'Wake mode',
      [
        ['now', 'Right away'],
        ['next-heartbeat', 'Next heartbeat'],
      ],
      text(job.wakeMode),
    ),
    toggle('remove', 'Delete after a successful run', job.deleteAfterRun === true),
  ]
}
export function taskFields(job: Data = {}) {
  const payload = record(job.payload)
  return [
    pick(
      'target',
      'Session',
      [
        ['isolated', 'Isolated conversation'],
        ['main', 'Main conversation event'],
      ],
      text(job.sessionTarget),
    ),
    longField('prompt', 'Instructions', label(payload, 'message', 'text')),
    textField('model', 'Model override', payload.model, true, 'For isolated jobs only. Use provider/model.'),
    textField('thinking', 'Thinking level', payload.thinking, true),
    numberField('timeout', 'Timeout in seconds', payload.timeoutSeconds, true),
  ]
}
export function instructions(v: Values, previous?: Data) {
  const main = v.target === 'main'
  const patch = !!previous && previous.sessionTarget === v.target
  if (main && (v.model || v.thinking || v.timeout))
    throw Error('Remove model, thinking and timeout overrides for a main conversation event.')
  const payload: Data = main
    ? { kind: 'systemEvent', text: v.prompt }
    : { kind: 'agentTurn', message: v.prompt }
  if (!main) {
    if (v.model || patch) payload.model = v.model || null
    if (v.thinking || patch) payload.thinking = v.thinking || null
    if (v.timeout || patch) payload.timeoutSeconds = v.timeout ? integer(v.timeout, 1, 2147483647) : null
  }
  return { sessionTarget: v.target, payload }
}
export function timing(v: Values, previous?: Data) {
  return {
    name: v.name,
    // cron.update accepts a string, including an empty one to clear a prior description.
    ...(v.description || previous ? { description: v.description || '' } : {}),
    schedule: schedule(v, previous?.schedule),
    wakeMode: v.wake,
    deleteAfterRun: v.remove === 'true',
  }
}
export function deliveryFields(job: Data = {}, channels: string[] = []) {
  const d = record(job.delivery)
  const names = [...new Set([text(d.channel), ...channels].filter(Boolean))]
  return [
    pick(
      'mode',
      'Delivery',
      [
        ['none', 'Keep on gateway'],
        ['announce', 'Send to a channel'],
        ['webhook', 'Send to a webhook'],
      ],
      text(d.mode),
    ),
    textField(
      'channel',
      'Channel',
      d.channel,
      true,
      names.length
        ? 'Available channels include ' + names.join(', ') + '.'
        : 'For channel delivery, enter the channel and recipient.',
    ),
    textField(
      'to',
      'Recipient or HTTPS webhook',
      d.mode === 'webhook' ? '' : d.to,
      true,
      d.mode === 'webhook' ? 'Enter the webhook again to replace the existing destination.' : '',
    ),
    textField('account', 'Channel account', d.accountId, true),
    textField('thread', 'Thread', d.threadId, true),
    toggle('best', 'Continue on delivery failure', d.bestEffort === true),
  ]
}
export function delivery(v: Values, previous?: unknown) {
  const mode = v.mode
  // cron.update keeps whatever is left out, so a cleared value is sent as null. cron.add refuses null.
  const saved = record(previous)
  const cleared = (...keys: string[]) =>
    Object.fromEntries(keys.filter((key) => saved[key] != null).map((key) => [key, null]))
  if (mode === 'none') {
    if (v.to || v.channel || v.account || v.thread)
      throw Error('Clear the recipient, channel, account and thread to disable delivery.')
    return { mode, ...cleared('channel', 'to', 'accountId', 'threadId') }
  }
  if (!v.to) throw Error('Choose the exact recipient or webhook.')
  const result: Data = { mode, to: v.to, bestEffort: v.best === 'true' }
  if (mode === 'webhook') {
    if (v.channel || v.thread || v.account)
      throw Error('Remove the channel, account and thread for webhook delivery.')
    const url = URL.parse(v.to)
    if (url?.protocol !== 'https:' || url.username || url.password || url.hash)
      throw Error('Use an HTTPS webhook without credentials or a fragment.')
  } else {
    if (!v.channel) throw Error('Choose a channel.')
    Object.assign(result, cleared('accountId', 'threadId'), { channel: v.channel })
    if (v.account) result.accountId = v.account
    if (v.thread) result.threadId = v.thread
  }
  return result
}
export const destination = (d: Data) =>
  d.mode === 'webhook'
    ? parts('Webhook', URL.parse(text(d.to))?.origin)
    : d.mode === 'announce'
      ? parts('Announce', d.channel, d.accountId, d.to, d.threadId)
      : d.mode === 'none'
        ? 'Keep on gateway'
        : 'Gateway default'
