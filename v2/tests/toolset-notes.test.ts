import test from 'node:test'
import assert from 'node:assert/strict'
import { setTerminalBackend, terminalBackends } from '../electron/terminalBackends'
import { changeTool, toolOptions } from '../electron/serviceSettings'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { backendSaved, backendWarning, backendWord, localFallback } from '../src/shared/terminalBackends'
import { allowsRead } from '../src/shared/readOnly'

const row = {
  name: 'docker',
  label: 'Docker',
  description: 'A container',
  status: 'needs_setup',
  detail: 'Docker is not running.',
}
function gateway(
  list: object[] = [
    { name: 'local', label: 'Local', description: 'This computer' },
    row,
    { name: '../x' },
    row,
  ],
) {
  const sent: HttpRequest[] = []
  return {
    sent,
    http: async (q: HttpRequest) => {
      sent.push(q)
      return q.method === 'PUT' ? { ok: true } : { active: 'local', backends: list }
    },
  }
}
test('terminal backends keep the gateway’s own words, and only a listed one can be picked', async () => {
  const { http, sent } = gateway()
  const { backends } = await terminalBackends(http, { profile: 'otto' })
  assert.deepEqual(backends, [
    {
      name: 'local',
      label: 'Local',
      description: 'This computer',
      active: true,
      status: 'ready',
      detail: '',
    },
    { ...row, active: false },
  ])
  assert.deepEqual(backends!.map(backendWord), ['Ready', 'Needs setup'])
  assert.equal(
    backendWarning(backends![1]),
    'Docker is not running. Chats that start after this change will have no terminal or file tools until setup is finished.',
  )
  assert.match(backendWarning({ ...backends![1], detail: '' }), /^This backend isn’t set up yet\. Chats/)
  await setTerminalBackend(http, { profile: 'otto', name: 'docker', ready: false })
  assert.deepEqual(
    [sent.at(-1)!.path, sent.at(-1)!.profile, sent.at(-1)!.body],
    ['/api/tools/terminal/backend', 'otto', { backend: 'docker' }],
  )
  const writes = sent.length
  // The window saw it ready, but it no longer is: ask again instead of breaking new chats.
  await assert.rejects(
    setTerminalBackend(http, { profile: 'otto', name: 'docker', ready: true }),
    /needs setup now/,
  )
  await assert.rejects(setTerminalBackend(http, { profile: 'otto', name: 'ssh', ready: true }), /listed/)
  await assert.rejects(setTerminalBackend(http, { profile: 'otto', name: '../x', ready: true }), /listed/)
  assert.ok(sent.slice(writes).every((q) => q.method !== 'PUT'))
  assert.equal(allowsRead('terminalBackends', {}), true)
  assert.equal(allowsRead('setTerminalBackend', {}), false)
})
test('an unready choice offers Local, and an older gateway offers nothing', async () => {
  const { backends } = await terminalBackends(
    gateway([
      { name: 'local', active: false },
      { ...row, active: true },
    ]).http,
    { profile: 'otto' },
  )
  assert.equal(localFallback(backends!)?.name, 'local')
  assert.equal(localFallback(backends!.map((b) => ({ ...b, status: 'ready' }))), undefined)
  assert.equal(backendSaved(backends![0]), 'Terminal commands now run locally. Applies to new chats.')
  assert.equal(backendSaved(backends![1]), 'Terminal commands now run via Docker. Applies to new chats.')
  assert.deepEqual(
    await terminalBackends(
      async () => {
        throw new GatewayHttpError(404)
      },
      { profile: 'otto' },
    ),
    {},
  )
  await assert.rejects(
    terminalBackends(
      async () => {
        throw new GatewayHttpError(503)
      },
      { profile: 'otto' },
    ),
  )
})
test('a saved service that needs the Nous account says so, and a toolset without services still opens', async () => {
  const http = async (q: HttpRequest) =>
    q.method === 'PUT'
      ? { ok: true, name: 'web', needs_nous_auth: true }
      : { name: 'web', has_category: true, providers: [{ name: 'Alpha', is_active: true }] }
  assert.deepEqual(
    await changeTool(http, {
      profile: 'otto',
      name: 'web',
      provider: 'Alpha',
      active: 'Alpha',
      kind: 'provider',
    }),
    { message: 'Saved. Sign in to Nous to use this provider.', needsNous: true },
  )
  assert.equal((await toolOptions(http, { profile: 'otto', name: 'web' })).options, true)
  assert.deepEqual(
    await toolOptions(
      async () => {
        throw new GatewayHttpError(404)
      },
      { profile: 'otto', name: 'terminal' },
    ),
    { providers: [], search: '', extract: '', options: true },
  )
  await assert.rejects(
    toolOptions(
      async () => {
        throw new GatewayHttpError(500)
      },
      { profile: 'otto', name: 'terminal' },
    ),
  )
})
