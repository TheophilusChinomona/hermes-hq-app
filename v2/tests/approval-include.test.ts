import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import test, { type TestContext } from 'node:test'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { emptyThread, eventIn } from '../src/shared/messages'
import { promptReview } from '../src/shared/questions'
import type { DesktopEvent, Ops, Question } from '../src/shared/types'

type Params = Record<string, unknown>
const profile = 'default', sid = 'stored'
const jobs = [
  { index: 1, name: 'Morning brief', summary: 'every day at 8am' },
  { index: 2, name: 'Water the plants', summary: 'every Friday' },
]
const card = {
  prompt_id: 'A', kind: 'approval', approval_kind: 'schedule', command: '<cronjob_manage>',
  description: 'Schedule 2 jobs', execution_generation: 7, choices: ['once', 'always', 'deny'], jobs,
}
class Stub extends EventEmitter {
  calls: { method: string; params: Params }[] = []
  constructor(private reply: (method: string) => unknown) { super() }
  start() {}
  drain() {}
  holdAttach() {}
  settleAttach() {}
  kill() {}
  async request(method: string, params: Params) {
    this.calls.push({ method, params })
    return this.reply(method)
  }
}
function fixture(t: TestContext, prompt: Params, respond: () => unknown = () => ({ status: 'resolved', prompt_id: 'A' })) {
  const events: DesktopEvent[] = []
  const client = new Stub(method => method === 'session.resume'
    ? { session_id: sid, subscription_id: 'sub', info: { source: 'gui' }, last_sequence: 0, pending: [], execution_generation: 7, prompts: [prompt] }
    : method === 'approval.respond' ? respond() : { rows: [] })
  const service = new Hermes(new Files(tmpdir()), e => events.push(e), () => client as unknown as GatewayClient)
  service.profiles.rows.set(profile, { name: profile, path: '/profiles/default' })
  t.after(() => service.close())
  const answer = (q: Question, value: string, include?: unknown): Ops['answer'][0] => ({
    profile, sid, id: q.id, generation: q.generation, frame: q.frame, review: promptReview(q), type: q.type, value,
    ...(include === undefined ? {} : { include: include as number[] }),
  })
  const open = async () => (await service.open({ profile, sid })).prompts[0]
  return { service, client, events, answer, open, sent: () => client.calls.filter(c => c.method === 'approval.respond').map(c => c.params) }
}

test('a schedule approval sends exactly the kept jobs', async t => {
  const { service, answer, open, sent } = fixture(t, card)
  await service.answer(answer(await open(), 'once', [2]))
  assert.deepEqual(sent(), [{ session_id: sid, prompt_id: 'A', execution_generation: 7, choice: 'once', include: [2] }])
})
test('Always and Deny carry only what Hermes expects', async t => {
  const always = fixture(t, card)
  await always.service.answer(always.answer(await always.open(), 'always', [1, 2]))
  assert.deepEqual(always.sent()[0].include, [1, 2])
  const deny = fixture(t, card)
  await deny.service.answer(deny.answer(await deny.open(), 'deny'))
  assert.equal('include' in deny.sent()[0], false)
})
test('a missing or wrong choice of jobs is never sent', async t => {
  const { service, answer, open, sent } = fixture(t, card)
  const q = await open()
  for (const include of [undefined, [], [3], [1, 1], [0], ['1'], '1', [1.5]])
    await assert.rejects(service.answer(answer(q, 'once', include)))
  await assert.rejects(service.answer(answer(q, 'deny', [1])))
  await assert.rejects(service.answer(answer(q, 'session', [1])), /available decision/)
  assert.deepEqual(sent(), [])
  await service.answer(answer(q, 'once', [1]))
  assert.equal(sent().length, 1)
})
test('a card without jobs never sends a job list', async t => {
  const { service, answer, open, sent } = fixture(t, { ...card, approval_kind: undefined, command: 'git status', jobs: undefined })
  const q = await open()
  await assert.rejects(service.answer(answer(q, 'once', [1])))
  await service.answer(answer(q, 'once'))
  assert.deepEqual(sent(), [{ session_id: sid, prompt_id: 'A', execution_generation: 7, choice: 'once' }])
})
test('changed jobs need a new review', async t => {
  const prompt = { ...card }
  const { service, answer, open, sent } = fixture(t, prompt)
  const q = await open()
  prompt.jobs = [jobs[0], { ...jobs[1], summary: 'every minute' }]
  await assert.rejects(service.answer(answer(q, 'once', [1, 2])), /changed/)
  assert.deepEqual(sent(), [])
})
test('a refused answer can be corrected but a lost receipt cannot be repeated', async t => {
  const replies: unknown[] = [
    new JsonRpcGatewayError('include is required', { code: 4001, data: { reason: 'invalid_params' } }), Error('timeout'),
  ]
  const { service, answer, open, sent } = fixture(t, card, () => { throw replies.shift() })
  await assert.rejects(service.answer(answer(await open(), 'once', [1])), /did not accept/)
  await assert.rejects(service.answer(answer(await open(), 'once', [1])), /did not confirm/)
  await assert.rejects(service.answer(answer(await open(), 'once', [1])), /already sent/)
  assert.equal(sent().length, 2)
})
test('a card HQ does not know can only be denied', async t => {
  const { service, answer, open, sent } = fixture(t, { ...card, approval_kind: 'purchase', jobs: undefined })
  const q = await open()
  assert.deepEqual(q.choices, ['deny'])
  await assert.rejects(service.answer(answer(q, 'once')), /available decision/)
  assert.deepEqual(sent(), [])
})
test('a request sent straight to HQ keeps the same rules', async t => {
  const { service, client, events, answer } = fixture(t, card)
  service.client(profile)
  const replies: unknown[] = []
  client.emit('request', {
    id: 'frame', method: 'approval', params: { session_id: sid, request_id: 'B', kind: 'schedule', command: '<cronjob_manage>',
      description: 'Schedule 2 jobs', choices: ['once', 'deny'], jobs },
    respond: (result: unknown) => { replies.push(result) },
  })
  const event = events.at(-1)
  if (event?.kind !== 'request') throw Error('Expected a request')
  const q = event.request
  assert.equal(q.approval?.jobs?.length, 2)
  // Hermes reads a missing list as every job on this wire.
  await assert.rejects(service.answer({ ...answer(q, 'once'), rpc: true }))
  assert.deepEqual(replies, [])
  await service.answer({ ...answer(q, 'once', [1]), rpc: true })
  assert.deepEqual(replies, [{ choice: 'once', include: [1] }])
})

const proposal = { kind: 'command_patterns', scope: 'profile', pattern_keys: ['recursive delete'] }
function expiring(t: TestContext, reply: () => unknown, params: Params = {}, reason = 'timeout') {
  const got = fixture(t, card)
  got.service.client(profile)
  const base = got.client.request.bind(got.client)
  got.client.request = async (method, q) => {
    const value = await base(method, q)
    return method === 'approval.save_rule' ? reply() : value
  }
  got.client.emit('request', {
    id: 'frame', method: 'approval', respond: () => {},
    params: { session_id: sid, request_id: 'B', command: 'rm -rf build/', choices: ['once', 'always', 'deny'], rule_proposal: proposal, ...params },
  })
  got.client.emit('event', { type: 'request.cancel', session_id: sid, payload: { id: 'frame', method: 'approval', reason } })
  const save = () => got.service.saveRule({ profile, sid, request: 'B' })
  const saves = () => got.client.calls.filter(c => c.method === 'approval.save_rule')
  return { ...got, save, saves }
}
test('an expired request saves its rule and never runs again', async t => {
  const { save, saves, sent } = expiring(t, () => ({ status: 'saved', pattern_keys: ['recursive delete'] }))
  assert.deepEqual(await save(), { state: 'saved', keys: ['recursive delete'] })
  assert.deepEqual(saves().map(c => c.params), [{ session_id: sid, request_id: 'B' }])
  assert.deepEqual(sent(), [])
})
test('every save result is reported as what it was', async t => {
  for (const [status, state] of [['already_saved', 'saved'], ['already_covered', 'saved'], ['pending', 'pending'],
    ['unknown', 'failed'], ['not_allowed', 'failed'], ['profile_gone', 'failed'], ['not_saved', 'failed'], ['later', 'failed']])
    assert.deepEqual(await expiring(t, () => ({ status })).save(), { state }, status)
  const old = expiring(t, () => { throw new JsonRpcGatewayError('unknown method', { code: -32601 }) })
  assert.deepEqual(await old.save(), { state: 'missing' })
  const lost = expiring(t, () => { throw Error('timeout') })
  await assert.rejects(lost.save(), /did not confirm/)
  assert.equal(lost.saves().length, 1)
})
test('only a request that timed out with a readable rule can save one', async t => {
  for (const got of [
    expiring(t, () => ({ status: 'saved' }), {}, 'resolved'),
    expiring(t, () => ({ status: 'saved' }), { rule_proposal: undefined }),
    expiring(t, () => ({ status: 'saved' }), { rule_proposal: { ...proposal, scope: 'everyone' } }),
    expiring(t, () => ({ status: 'saved' }), { rule_proposal: { ...proposal, pattern_keys: [] } }),
  ]) {
    assert.deepEqual(await got.save(), { state: 'failed' })
    assert.deepEqual(got.saves(), [])
  }
})
test('the expired note offers the rule only for a timed-out direct request', () => {
  const q = { id: 'frame', type: 'approval', rpc: true, generation: 1, approvalId: 'B', title: 'Delete', approval: { rule: ['recursive delete'] } } as unknown as Question
  const note = (reason: string, prompt = q) => eventIn({ ...emptyThread(profile, sid), prompts: [prompt] },
    { kind: 'chat', profile, sid, type: 'request.cancel', payload: { id: 'frame', reason }, seq: 1, epoch: 'e' } as never).rows.at(-1)
  assert.deepEqual(note('timeout')?.expiredRule, { request: 'B', keys: ['recursive delete'] })
  assert.equal(note('timeout')?.text, 'Request expired')
  assert.equal(note('resolved')?.expiredRule, undefined)
  assert.equal(note('timeout', { ...q, rpc: undefined })?.expiredRule, undefined)
})
