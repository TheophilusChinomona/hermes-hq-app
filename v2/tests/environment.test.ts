import test from 'node:test'
import assert from 'node:assert/strict'
import { remoteEnvironment, EnvironmentReveal } from '../electron/environment'
import { allowsRead } from '../src/shared/readOnly'
import type { GatewayHttp, HttpRequest } from '../electron/gatewayHttp'
const profile = 'jasper',
  key = 'DEMO_API_KEY'
function fixture() {
  const state = { owner: 'bot', visible: true, approval: true, count: 0, sheets: 0 }
  const calls: HttpRequest[] = []
  const vars: Record<string, Record<string, unknown>> = {
    [key]: { is_set: true, is_password: true, redacted_value: 'private-tail', value: 'never-in-metadata' },
    PATH: { is_set: true },
    CHANNEL_KEY: { is_set: true, channel_managed: true },
  }
  const http: GatewayHttp = async (q) => {
    calls.push(q)
    assert.equal(q.profile, profile)
    if (q.path === '/api/env/reveal') return { key, value: 'native-sheet-only' }
    if (q.path === '/api/env') {
      if (q.method === 'PUT') vars[key].is_set = true
      if (q.method === 'DELETE') vars[key].is_set = false
      return vars
    }
    throw Error('Unexpected destination')
  }
  const owner = () => state.owner
  const list = remoteEnvironment(http, owner)
  let blur = () => {}
  const make = (lifetime = 500) =>
    new EnvironmentReveal(
      http,
      owner,
      list,
      () => ({
        approve: async () => {
          state.count++
          if (!state.approval) throw Error('Declined')
        },
        focused: () => state.visible,
        hideOnBlur: (hide) => {
          blur = hide
          return () => {
            blur = () => {}
          }
        },
        display: async (label, text, signal) => {
          assert.equal(label, 'DEMO_API_KEY · @jasper')
          assert.equal(text, 'native-sheet-only')
          state.sheets++
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
        },
      }),
      lifetime,
    )
  const request = async () =>
    ({
      profile,
      key,
      ticket: 'one-request-per-approval',
      action: 'reveal',
      revision: (await list({ profile })).revision,
    }) as const
  return { calls, list, vars, state, make, request, blur: () => blur() }
}
test('remote environment listing drops previews and raw values and checks before rotating or removing a key', async () => {
  const { list, vars } = fixture()
  const rows = await list({ profile })
  assert.doesNotMatch(JSON.stringify(rows), /private-tail|never-in-metadata/)
  const edit = { action: 'remove', key, confirm: key, revision: rows.revision } as const
  for (const key of ['PATH', 'LD_FOO', 'CHANNEL_KEY', 'bad key'])
    await assert.rejects(list({ profile, edit: { ...edit, key, confirm: key } }))
  vars[key].redacted_value = 'changed'
  await assert.rejects(list({ profile, edit }), /changed/)
  const revision = (await list({ profile })).revision
  const after = await list({ profile, edit: { ...edit, revision } })
  assert.equal(vars[key].is_set, false)
  await list({ profile, edit: { action: 'save', key, revision: after.revision, value: 'new-demo-value' } })
  assert.equal(vars[key].is_set, true)
})
test('device approval required once per value, only while focused and only for a present unmanaged key', async () => {
  const { request, make, state, calls } = fixture()
  const q = await request(),
    reveal = make()
  assert.equal(allowsRead('environmentReveal', q), false)
  state.visible = false
  await assert.rejects(reveal.run(q))
  assert.equal(state.count, 0)
  state.visible = true
  state.approval = false
  await assert.rejects(reveal.run(q), /Declined/)
  state.approval = true
  for (const key of ['CHANNEL_KEY', 'PATH', 'MISSING']) await assert.rejects(reveal.run({ ...q, key }))
  assert.equal(state.count, 4)
  assert.equal(calls.filter((q) => q.path.endsWith('/reveal')).length, 0)
})
test('the native reveal sheet hides on timeout, screen departure, blur and identity change without returning the value', async () => {
  for (const event of ['timeout', 'departure', 'blur', 'switch']) {
    const { make, state, request, blur } = fixture()
    const reveal = make(event === 'timeout' ? 5 : 2000),
      q = await request()
    const work = reveal.run(q)
    await assert.rejects(reveal.run(q), /previous/)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(state.sheets, 1)
    if (event === 'blur') blur()
    if (event === 'switch') state.owner = 'someone else'
    if (event === 'departure') await reveal.run({ action: 'hide', ticket: q.ticket })
    assert.equal(await work, undefined)
    assert.equal(state.count, 1)
  }
})
