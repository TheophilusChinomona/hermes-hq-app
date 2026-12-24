import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hermes } from '../electron/gateway'
import { gatewayHttp } from '../electron/gatewayHttp'
import { Revalidation } from '../electron/revalidation'

const hermes = { client: () => ({}) } as unknown as Hermes
const list = { profile: 'otto', path: '/api/sessions' }

function gateway(tagged = true) {
  const asked: (string | null)[] = []
  const state = { body: { sessions: [{ id: 'one' }] } as object, status: 200 }
  const http = gatewayHttp(hermes, async (_route, init) => {
    const match = new Headers(init?.headers).get('if-none-match')
    asked.push(match)
    if (state.status !== 200) return Response.json({}, { status: state.status })
    const tag = '"' + JSON.stringify(state.body).length + '-gzip"'
    if (tagged && match === tag) return new Response(null, { status: 304, headers: { etag: tag } })
    return Response.json(state.body, tagged ? { headers: { etag: tag } } : undefined)
  })
  return { asked, state, http }
}

test('an unchanged list is kept after a 304 and callers cannot change it', async () => {
  const { asked, state, http } = gateway()
  const first = await http(list)
  ;(first.sessions as object[]).push({ id: 'edited' })
  assert.deepEqual(await http(list), { sessions: [{ id: 'one' }] })
  assert.deepEqual(asked, [null, '"27-gzip"'])
  state.body = { sessions: [{ id: 'one' }, { id: 'two' }] }
  assert.equal(((await http(list)).sessions as object[]).length, 2)
  await http({ ...list, query: { limit: '5' } })
  assert.equal(asked.at(-1), null)
  await http({ profile: 'ivy', path: '/api/sessions' })
  assert.equal(asked.at(-1), null)
  await http({ profile: 'otto', path: '/api/skills' })
  await http({ profile: 'otto', path: '/api/skills' })
  assert.equal(asked.at(-1), null)
})

test('an older gateway, another connection and a rejected sign-in never reuse a list', async () => {
  const old = gateway(false)
  await old.http(list)
  await old.http(list)
  assert.deepEqual(old.asked, [null, null])
  const one = gateway(), two = gateway()
  await one.http(list)
  await two.http(list)
  assert.deepEqual(two.asked, [null])
  one.state.status = 401
  await assert.rejects(one.http(list))
  one.state.status = 200
  await one.http(list)
  assert.deepEqual(one.asked, [null, '"27-gzip"', null])
})

test('the store has a fixed size and ignores malformed tags', () => {
  const store = new Revalidation()
  for (let i = 0; i < 80; i++) store.save('r' + i, '"t"', { i })
  assert.equal(store.kept('r0'), undefined)
  assert.equal(store.kept('r79')?.tag, '"t"')
  store.save('bad', 'no quotes', {})
  store.save('huge', '"t"', 'x'.repeat(4 * 1024 * 1024))
  store.save('bytes', '"t"', Buffer.from('x'))
  for (const route of ['bad', 'huge', 'bytes']) assert.equal(store.kept(route), undefined)
  for (let i = 0; i < 4; i++) store.save('big' + i, '"t"', 'x'.repeat(2 * 1024 * 1024))
  assert.equal(store.kept('big0'), undefined)
  assert.ok(store.kept('big3'))
})
