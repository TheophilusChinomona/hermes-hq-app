import assert from 'node:assert/strict'
import test from 'node:test'
import { receiptWaits, steerQueued, steerReceipt, withdrawSend } from '../electron/queuedInput'

const target = { profile: 'ivy', sid: 'studio', admission: 'adm-1' }
const send = { profile: 'ivy', sid: 'studio', id: 'input-1' }
const refusal = (code: number, reason: string, detail = '') =>
  Object.assign(Error(reason), { code, data: { reason, detail } })
function host(answer: (n: number, method: string) => unknown) {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const client = { request: async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params })
    const result = answer(calls.length, method)
    if (result instanceof Error) throw result
    return result
  } }
  return { calls, hermes: { client: () => client, hasChat: (_: string, sid: string) => sid === 'studio' } as never }
}
const receipt = (status: string, outcome: string | null = null, extra = {}) =>
  ({ admission_id: 'adm-1', ref: { session_id: 'studio' }, status, outcome, execution_generation: null, ...extra })

test('a message Hermes has not admitted, or only queued, is withdrawn by its input ID', async () => {
  for (const answer of [receipt('terminal', 'cancelled', { admission_id: '' }), receipt('terminal', 'cancelled')]) {
    const { hermes, calls } = host(() => answer)
    assert.equal(await withdrawSend(hermes, send), 'withdrawn')
    assert.deepEqual(calls, [{ method: 'prompt.cancel', params: { session_id: 'studio', input_id: 'input-1' } }])
  }
})
test('a message the Bot already has is never reported as withdrawn', async () => {
  for (const [answer, expected] of [
    [receipt('started', null, { execution_generation: 4 }), 'stopped'],
    [receipt('terminal', 'interrupted', { execution_generation: 4 }), 'stopped'],
    [receipt('terminal', 'cancelled', { execution_generation: 4 }), 'stopped'],
    [receipt('terminal', 'completed', { execution_generation: 4 }), 'received'],
    [receipt('queued'), 'unconfirmed'],
    [receipt('unknown'), 'unconfirmed'],
  ] as const) assert.equal(await withdrawSend(host(() => answer).hermes, send), expected)
})
test('an older gateway that needs an admission ID is recognised, and other failures are not hidden', async () => {
  for (const code of [4000, -32602, 4001])
    assert.equal(await withdrawSend(host(() => refusal(code, 'invalid_params')).hermes, send), 'unsupported')
  await assert.rejects(withdrawSend(host(() => Error('request timed out')).hermes, send), /timed out/)
  await assert.rejects(withdrawSend(host(() => receipt('terminal', 'cancelled', { ref: { session_id: 'other' } })).hermes, send))
  const closed = host(() => receipt('queued'))
  await assert.rejects(withdrawSend(closed.hermes, { ...send, sid: 'other' }), /Open this conversation/)
  assert.equal(closed.calls.length, 0)
})

test('only an ambiguous correction failure is followed up', async () => {
  assert.deepEqual(await steerQueued(host(() => ({})).hermes, target), { sent: true })
  for (const reason of ['steer_unavailable', 'session_idle', 'not_found', 'runtime_draining'])
    await assert.rejects(steerQueued(host(() => refusal(4009, reason)).hermes, target), { message: reason })
  await assert.rejects(steerQueued(host(() => Error('Something else')).hermes, target))
  for (const error of [Error('request timed out'), Error('gateway connection closed'), refusal(4009, 'admission_started')])
    assert.deepEqual(await steerQueued(host(() => error).hermes, target), { sent: false, error: error.message, outcome: undefined })
})
test('evidence in the refusal itself is used without another read', async () => {
  const { hermes } = host(() => refusal(4009, 'admission_started', 'steer_evidence=needs_confirmation: the turn ended'))
  const result = await steerQueued(hermes, target)
  assert.equal(!result.sent && result.outcome, 'needs_confirmation')
})
test('each kind of evidence is read back, and nothing is ever sent again', async () => {
  const wait = async () => {}
  for (const state of ['consumed', 'needs_confirmation', 'unknown'] as const) {
    const { hermes, calls } = host(n => n === 1 ? receipt('queued') : n === 2 ? Error('connection closed')
      : receipt('terminal', 'interrupted', { steer_evidence: state }))
    assert.equal(await steerReceipt(hermes, target, wait), state)
    assert.deepEqual(calls.map(c => c.method), Array(3).fill('prompt.receipt'))
  }
  assert.equal(await steerReceipt(host(() => receipt('terminal', 'steered')).hermes, target, wait), 'delivered')
  assert.equal(await steerReceipt(host(() => receipt('terminal', 'cancelled')).hermes, target, wait), 'cancelled')
  assert.equal(await steerReceipt(host(() => receipt('terminal', 'steered', { admission_id: 'adm-2' })).hermes, target, wait), 'unknown')
})
test('a gateway without the field or the method keeps the original error', async () => {
  const wait = async () => {}
  assert.equal(await steerReceipt(host(() => receipt('terminal', 'interrupted')).hermes, target, wait), 'unsupported')
  const { hermes, calls } = host(() => refusal(-32601, 'method_not_found'))
  assert.equal(await steerReceipt(hermes, target, wait), 'unsupported')
  assert.equal(calls.length, 1)
})
test('reading stops after eight tries within five minutes', async () => {
  let waited = 0
  const { hermes, calls } = host(() => receipt('started'))
  assert.equal(await steerReceipt(hermes, target, async ms => { waited += ms }), 'unknown')
  assert.equal(calls.length, 8)
  assert.equal(receiptWaits.length, 8)
  assert.ok(waited < 300_000)
})
