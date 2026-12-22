import { isDeepStrictEqual } from 'node:util'
import { record } from '../../src/shared/identity'
import type { ClawField } from '../../src/shared/clawTools'
import {
  delivery,
  deliveryFields,
  destination,
  instructions,
  jobID,
  jobList,
  jobOwner,
  jobTitle,
  scheduleFields,
  scheduleText,
  scheduleWords,
  taskFields,
  timing,
  turnedOff,
} from './cron'
import {
  at,
  date,
  label,
  parts,
  rows,
  safe,
  strings,
  text,
  toggle,
  validKey,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'

const title = (job: Data) => parts(jobTitle(job), job.enabled === false ? 'Paused' : 'Enabled')
function timingSummary(j: Data) {
  return parts(
    scheduleWords(j.schedule),
    at(j, 'schedule', 'tz'),
    j.deleteAfterRun === true ? 'Remove after running' : '',
  )
}
const state = (j: Data) => {
  const d = record(j.state)
  const next = date(d.nextRunAtMs),
    last = date(d.lastRunAtMs)
  return parts(
    d.runningAtMs ? 'Running' : '',
    turnedOff(j),
    next ? 'Next ' + next : '',
    last ? 'Last ' + last : '',
    d.lastRunStatus || d.lastStatus,
    d.lastError,
  )
}
const updated = 'This schedule or its owner changed. Refresh and review the latest job.'
async function load(p: Page, id: string, agentId: string) {
  const data = await p.optional('cron.get', { id })
  const raw = data
    ? record(data.job ?? data)
    : (await jobList(p.call.bind(p), id)).find((j) => jobID(j) === id)
  if (!raw || jobID(raw) !== id) throw Error(updated)
  const fallback = jobOwner(raw, '') ? '' : text((await p.call('agents.list')).defaultId) || 'main'
  if (jobOwner(raw, fallback) !== agentId) throw Error(updated)
  return raw
}
async function fresh(p: Page, job: Data, agentId: string) {
  const current = await load(p, jobID(job), agentId)
  const fields = (j: Data) => [
    j.name,
    j.description,
    j.configRevision,
    j.createdAtMs,
    j.enabled,
    j.deleteAfterRun,
    j.schedule,
    j.sessionTarget,
    j.sessionKey,
    j.wakeMode,
    j.payload,
    j.delivery,
    j.failureAlert,
  ]
  if (!isDeepStrictEqual(fields(current), fields(job))) throw Error(updated)
  return current
}
async function channels(p: Page) {
  const d = await p.optional('channels.status', { probe: false }).catch(() => undefined)
  if (!d) return []
  return [
    ...new Set([
      ...strings(d.channelOrder),
      ...Object.keys(record(d.channels)),
      ...Object.keys(record(d.channelAccounts)),
    ]),
  ].filter(validKey)
}
function history(agentId: string, id: string) {
  return screen('Job history', async (p) => {
    p.watch('cron.changed', 'cron')
    const job = await load(p, id, agentId)
    const response = await p.call('cron.runs', { scope: 'job', id, limit: 200 })
    const entries = rows(response.entries ?? response.runs ?? response.items).filter(
      (d) => !d.jobId || d.jobId === id,
    )
    p.group(jobTitle(job), [
      row('Run history', parts('@' + agentId, entries.length + ' recent runs', state(job))),
    ])
    p.group(
      'Runs',
      entries.length
        ? entries.map((entry) => {
            const name = parts(date(entry.runAtMs ?? entry.ts), entry.status) || 'Run'
            const summary = label(entry, 'summary', 'error', 'errorReason')
            return body(
              name,
              [
                summary,
                parts(
                  entry.deliveryStatus,
                  entry.deliveryError,
                  entry.provider,
                  entry.model,
                  typeof entry.durationMs === 'number' ? entry.durationMs + ' ms' : '',
                ),
                parts(entry.runId, entry.sessionKey),
              ]
                .filter(Boolean)
                .join('\n'),
            )
          })
        : [row('No runs yet')],
    )
  })
}
function editable(fields: ClawField[]) {
  return fields.every((field) => !field.initial || field.initial === safe(field.initial, field.limit || 2048))
}
function detail(agentId: string, id: string) {
  return screen('Scheduled job', async (p) => {
    p.watch('cron.changed', 'cron')
    const job = await load(p, id, agentId)
    const payload = record(job.payload),
      d = record(job.delivery)
    const rev = text(job.configRevision)
    const desc = parts(jobTitle(job), '@' + agentId, timingSummary(job), destination(d))
    function update(name: string, fields: ClawField[], build: (v: Values) => Data, reason: string) {
      return (
        editable(fields) &&
        p.edit(
          name,
          'cron.update',
          fields,
          reason + ' ' + desc + '.',
          async (v) => {
            await fresh(p, job, agentId)
            const result = await p.call(
              'cron.update',
              { id, patch: build(v), ...(rev ? { expectedConfigRevision: rev } : {}) },
              'admin',
            )
            if (result.updated === false) throw Error(updated)
            return 'Schedule updated.'
          },
          {
            validate: (v) => {
              build(v)
            },
            sensitive: true,
          },
        )
      )
    }
    const enabled = job.enabled !== false
    const parameters = scheduleFields(job)
    const known =
      ['agentTurn', 'systemEvent'].includes(text(payload.kind)) &&
      ['main', 'isolated'].includes(text(job.sessionTarget))
    const task = taskFields(job)
    const destinations = deliveryFields(job, p.can('cron.update', 'admin') ? await channels(p) : [])
    const safeTime =
      !!scheduleText(job.schedule) &&
      ['at', 'cron', 'every'].includes(text(at(job, 'schedule', 'kind'))) &&
      ['now', 'next-heartbeat'].includes(text(job.wakeMode))
    p.group('Schedule', [
      row(
        title(job),
        parts('@' + agentId, timingSummary(job), state(job)),
        update(
          enabled ? 'Pause job' : 'Resume job',
          [],
          () => ({ enabled: !enabled }),
          enabled ? 'Pause automatic runs of' : 'Resume automatic runs of',
        ),
        p.can('cron.runs') && p.link('Run history', history(agentId, id)),
        safeTime &&
          update('Edit schedule', parameters, (v) => timing(v, job), 'Replace the timing and options for'),
      ),
      !!text(job.description) && body('Description', text(job.description)),
      body(
        parts('Instructions', job.sessionTarget, payload.model, payload.thinking),
        label(payload, 'message', 'text') || 'Managed by the gateway',
        known &&
          update(
            'Edit instructions',
            task,
            (v) => {
              if (v.target === 'main' && d.mode && d.mode !== 'none')
                throw Error('Disable external delivery before switching to the main conversation.')
              return instructions(v, job)
            },
            'Change what runs for',
          ),
      ),
      !known && row('Gateway-managed action', 'Edit this type of action on the gateway.'),
      row(
        'Delivery',
        destination(d),
        job.sessionTarget !== 'main' &&
          known &&
          update(
            'Edit delivery',
            destinations,
            (v) => ({ delivery: delivery(v, d) }),
            'Change where future output is delivered for',
          ),
      ),
      (!safeTime || !editable(parameters) || (known && !editable(task))) &&
        row(
          'Some fields need the gateway editor',
          'Protected values and custom schedules cannot be replaced here.',
        ),
    ])
    p.group('Advanced', [
      scheduleWords(job.schedule) !== scheduleText(job.schedule) &&
        row('Schedule code', parts(scheduleText(job.schedule), at(job, 'schedule', 'tz'))),
      !!text(payload.kind) && row('Action type', text(payload.kind)),
      row('Job ID', id),
    ])
    p.group('Actions', [
      p.can('cron.run', 'admin') &&
        row(
          'Manual run',
          parts(jobTitle(job), destination(d)),
          p.edit(
            'Run now',
            'cron.run',
            [],
            'Run this job once, even when paused. It may send output or incur charges. ' + desc + '.',
            async () => {
              const current = await fresh(p, job, agentId)
              if (at(current, 'state', 'runningAtMs')) throw Error('This job is already running.')
              const result = await p.call('cron.run', { id, mode: 'force' }, 'admin', 60000)
              if (result.ran === false || result.queued === false)
                throw Error('The gateway did not start a new run. Check run history before retrying.')
              return 'Run requested. Check run history for the result.'
            },
            { sensitive: true },
          ),
        ),
      p.can('cron.remove', 'admin') &&
        row(
          'Remove schedule',
          'Stops this job for good.',
          p.edit(
            'Delete job',
            'cron.remove',
            [],
            'Permanently remove this scheduled job. ' + desc + '.',
            async () => {
              await fresh(p, job, agentId)
              const result = await p.call('cron.remove', { id }, 'admin')
              if (result.removed === false) throw Error(updated)
              return { notice: 'Scheduled job removed.', next: 'back' }
            },
            { danger: true },
          ),
        ),
    ])
  })
}
function build(v: Values, agentId: string) {
  const dest = delivery(v)
  if (dest.mode !== 'none' && v.target === 'main')
    throw Error('Choose an isolated conversation for external delivery.')
  return { agentId, ...timing(v), ...instructions(v), delivery: dest, enabled: v.enabled === 'true' }
}
export async function schedules(p: Page, agentId = p.profile) {
  p.watch('cron.changed', 'cron')
  const canAdd = p.can('cron.add', 'admin')
  const [list, agents, names] = await Promise.all([
    jobList(p.call.bind(p)),
    p.optional('agents.list'),
    canAdd ? channels(p) : [],
  ])
  const fallback = text(agents?.defaultId) || 'main'
  const current = list.filter((j) => jobOwner(j, fallback) === agentId)
  p.group('Scheduled jobs', [
    row(
      '@' + agentId,
      parts(current.length + ' jobs', 'Run history stays separate from ordinary chats.'),
      canAdd &&
        p.edit(
          'New job',
          'cron.add',
          [
            ...scheduleFields(),
            ...taskFields(),
            ...deliveryFields({}, names),
            toggle('enabled', 'Enable this job', true),
          ],
          'Create a schedule for @' +
            agentId +
            '. Enabled jobs run automatically and can incur charges or deliver output to the selected destination.',
          async (v) => {
            if (
              p.can('agents.list') &&
              !rows((await p.call('agents.list')).agents).some((a) => a.id === agentId)
            )
              throw Error(updated)
            const result = await p.call('cron.add', build(v, agentId), 'admin')
            if (result.created === false) throw Error('The gateway did not create a scheduled job.')
            return 'Scheduled job created.'
          },
          {
            sensitive: true,
            validate: (v) => {
              build(v, agentId)
            },
          },
        ),
    ),
  ])
  for (const enabled of [true, false]) {
    p.group(
      enabled ? 'Enabled' : 'Paused',
      current
        .filter((j) => (j.enabled !== false) === enabled)
        .map((j) =>
          row(
            jobTitle(j),
            parts(timingSummary(j), state(j)),
            validKey(jobID(j)) && p.link('Open job', detail(agentId, jobID(j))),
          ),
        ),
    )
  }
}
