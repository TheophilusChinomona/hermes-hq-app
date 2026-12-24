import assert from 'node:assert/strict'
import test from 'node:test'
import { jobExtras } from '../electron/jobExtras'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { remoteJob } from '../electron/remoteJobs'
import { chunks } from '../src/shared/chat-steps'
import { deliveryLabel, offersUndo, savedJob } from '../src/shared/jobExtras'
import type { Message } from '../src/shared/types'

const profile = 'ivy', id = 'a1b2c3d4e5f6'
const draft = '11111111-2222-4333-8444-555555555555'
const fields = { name: 'Water the plants', prompt: 'Remind me.', schedule: '0 9 * * *', deliver: 'inbox', model: '', provider: '' }
type Reply = Record<string, unknown> | Error
function fixture(reply: (q: HttpRequest) => Reply, owner = () => 'mac' as string | undefined) {
  const calls: HttpRequest[] = []
  const run = jobExtras(async (q) => {
    calls.push(q)
    const value = reply(q)
    if (value instanceof Error) throw value
    return value
  }, owner)
  return { calls, run, lines: () => calls.map(q => (q.method ?? 'GET') + ' ' + q.path) }
}
const row = { id, profile, name: fields.name }
const paused = (q: HttpRequest): Reply => q.method === 'POST'
  ? { ...row, enabled: false, state: 'paused' } : { install_id: 'machine', profile: 'ivy-real' }

test('a paused save checks its target, then creates the job once on that target', async () => {
  const { run, calls, lines } = fixture(paused)
  assert.deepEqual(await run({ profile, action: 'createPaused', draft, fields, skills: ['garden'] }), { id })
  assert.deepEqual(lines(), ['GET /api/cron/jobs/paused/' + draft, 'POST /api/cron/jobs/paused/' + draft])
  assert.deepEqual(calls[1].query, { expected_profile: 'ivy-real', expected_install: 'machine' })
  assert.deepEqual(calls[1].body, { ...fields, skills: ['garden'], paused: true })
  assert(calls.every(q => q.profile === profile && q.includeDefaultProfile))
})
test('an older gateway offers no paused save and is never sent an ordinary create', async () => {
  for (const status of [404, 405, 0]) {
    const { run, calls } = fixture(() => new GatewayHttpError(status))
    assert.deepEqual(await run({ profile, action: 'support', draft }), { paused: false, delay: 0 })
    await assert.rejects(run({ profile, action: 'createPaused', draft, fields }))
    assert(calls.every(q => !q.method && q.path.includes('/paused/')))
  }
})
test('a retry keeps the same id, and a job that is not paused is reported', async () => {
  let lost = true
  const { run, calls } = fixture(q => q.method && lost ? (lost = false, new GatewayHttpError(0)) : paused(q))
  await assert.rejects(run({ profile, action: 'createPaused', draft, fields }))
  await run({ profile, action: 'createPaused', draft, fields })
  assert.deepEqual([...new Set(calls.map(q => q.path))], ['/api/cron/jobs/paused/' + draft])
  const armed = fixture(q => q.method ? { ...row, enabled: true, state: 'scheduled' } : paused(q))
  await assert.rejects(armed.run({ profile, action: 'createPaused', draft, fields }), /confirm the job is paused/)
  const spent = fixture(q => q.method ? new GatewayHttpError(409) : paused(q))
  await assert.rejects(spent.run({ profile, action: 'createPaused', draft, fields }), /already saved/)
})
test('the current delay is read from this Bot’s own job', async () => {
  const { run } = fixture(q => q.path.includes('/paused/') ? paused(q)
    : { items: [{ ...row, profile: 'wren', jitter_seconds: 60 }, { ...row, jitter_seconds: 900 }] })
  assert.deepEqual(await run({ profile, action: 'support', draft, id }), { paused: true, delay: 900 })
})
test('Undo removes only the exact job and names the chat that saved it', async () => {
  const { run, calls } = fixture(q => q.method ? { ok: true } : { items: [{ ...row, id: 'ffffff', name: id }, row] })
  assert.deepEqual(await run({ profile, action: 'exists', id }), { exists: true })
  assert.deepEqual(await run({ profile, action: 'undo', id, session: 'chat-1' }), { exists: false })
  const last = calls.at(-1)!
  assert.deepEqual([last.method, last.path, last.query], ['DELETE', '/api/cron/jobs/' + id, { undo_session: 'chat-1' }])
})
test('a job that is already gone is not deleted again, and a failed removal is reported', async () => {
  const other = fixture(() => ({ items: [{ ...row, profile: 'wren' }] }))
  assert.deepEqual(await other.run({ profile, action: 'undo', id, session: 'chat-1' }), { exists: false })
  assert.equal(other.calls.length, 1)
  const raced = fixture(q => q.method ? new GatewayHttpError(404) : { items: [row] })
  assert.deepEqual(await raced.run({ profile, action: 'undo', id, session: 'chat-1' }), { exists: false })
  for (const answer of [new GatewayHttpError(500), { ok: false }]) {
    const failed = fixture(q => q.method ? answer : { items: [row] })
    await assert.rejects(failed.run({ profile, action: 'undo', id, session: 'chat-1' }))
  }
  await assert.rejects(fixture(() => ({})).run({ profile, action: 'exists', id }), /could not list/)
  await assert.rejects(other.run({ profile, action: 'undo', id: '../jobs', session: 'chat-1' }))
  await assert.rejects(other.run({ profile, action: 'undo', id, session: 'a b' }))
  await assert.rejects(fixture(() => ({ items: [row] }), () => undefined).run({ profile, action: 'exists', id }))
})

const tool = (extra: Partial<Message> = {}): Message => ({ id: 't', role: 'tool', time: 2, text: 'Schedule', name: 'cronjob_manage', run: 'r',
  result: JSON.stringify({ success: true, name: fields.name, saved_without_card: { job_id: id } }), ...extra } as Message)
test('only the cron tool’s own successful result can offer Undo', () => {
  assert.deepEqual(savedJob(tool()), { id, name: fields.name })
  assert.deepEqual(savedJob(tool({ name: 'cronjob', result: JSON.stringify({ success: true, name: 'Old', undo: { job_id: id } }) })), { id, name: 'Old' })
  const result = tool().result!
  for (const bad of [
    tool({ role: 'assistant' }), tool({ name: 'web_fetch' }), tool({ name: 'tool_call' }), tool({ pending: true }), tool({ result: 'Saved ' + result }),
    ...['A1B2C3', 'abc', '../../etc', '', 12].map(job_id => tool({ result: JSON.stringify({ success: true, saved_without_card: { job_id } }) })),
    tool({ result: JSON.stringify({ success: false, saved_without_card: { job_id: id } }) }), tool({ result: JSON.stringify({ success: true }) }),
  ]) assert.equal(savedJob(bad), undefined)
})
test('the Undo line stays under the reply when steps are hidden', () => {
  const rows = [
    { id: 'u', role: 'user', time: 1, text: 'Remind me to water the plants' }, tool(),
    { id: 'a', role: 'assistant', time: 3, text: 'Done.', run: 'r' }, { id: 'u2', role: 'user', time: 4, text: 'Thanks' },
  ] as Message[]
  for (const steps of [true, false]) {
    const { groups } = chunks(rows, steps)
    assert.deepEqual(groups.filter(g => g.saved).map(g => [g.id, g.saved]), [['a', [{ id, name: fields.name }]]])
  }
  assert.equal(chunks(rows.slice(0, 2), false, 'r', { busy: true }).groups.some(g => g.saved), false)
})
test('run history keeps an uncertain delivery apart from a delivered one', async () => {
  assert.deepEqual(['failed', 'unknown', 'unverified', 'queued'].map(deliveryLabel),
    ['Not delivered', 'May have arrived', 'Delivery not confirmed', 'Delivery pending'])
  for (const quiet of ['delivered', 'not_configured', 'suppressed', 'suppressed_acked', 'constructor', undefined, 4]) assert.equal(deliveryLabel(quiet), '')
  const runs = [
    { id: 's1', execution_outcome: { status: 'completed', delivery_outcome: 'failed' } },
    { id: 's2', execution_outcome: { status: 'completed', delivery_outcome: 'delivered' } },
    { id: 's3', execution_outcome: { status: 'failed', delivery_outcome: 'unverified' } }, { id: 's4' },
  ]
  const reply = await remoteJob({ profile, action: 'runs', id }, async q => q.path.endsWith('/runs') ? { runs } : { items: [row] })
  assert.deepEqual(reply.runs?.map(r => [r.delivery, r.state]), [['failed', ''], [undefined, ''], ['unverified', 'Failed'], [undefined, '']])
})
test('a random delay changed elsewhere makes an open edit stale', async () => {
  let job: Record<string, unknown> = { ...row, ...fields }
  const http = async (q: HttpRequest) => q.method ? job : { items: [job] }
  const { revision } = await remoteJob({ profile, action: 'get', id }, http)
  job = { ...job, jitter_seconds: 60 }
  await assert.rejects(remoteJob({ profile, action: 'update', id, expected: revision!, fields: { name: 'Other' } }, http), /changed elsewhere/)
})

test('a saved job keeps Undo until the gateway confirms the job is gone', () => {
  assert.deepEqual([offersUndo(), offersUndo({}), offersUndo({ exists: true }), offersUndo({ exists: false })], [true, true, true, false])
})
