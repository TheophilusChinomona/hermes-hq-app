import assert from 'node:assert/strict'
import test from 'node:test'
import { agentMachines } from '../electron/agentMachines'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { machineNeedsConfirm, machineProblem, machineTarget, type AgentMachine, type MachineDraft } from '../src/shared/agentMachines'
import { canOpenAgent } from '../src/shared/availability'
import { allowsRead } from '../src/shared/readOnly'

type Row = Record<string, unknown>
const studio: Row = {
  id: 'studio', kind: 'ssh', label: 'Studio', host: 'studio.example.com', user: 'ivy', port: 2222, keyPath: '/Users/me/.ssh/studio',
  remoteHermesPath: '/opt/hermes', remoteProfile: 'wren', agentExec: false, future: { kept: true },
  tokenSet: true, tokenPreview: 'ab…yz', headerNames: ['X-Team'],
}
const shown: AgentMachine = {
  id: 'studio', label: 'Studio', host: 'studio.example.com', user: 'ivy', port: 2222, keyPath: '/Users/me/.ssh/studio', allowed: false,
}
const draft: MachineDraft = { label: 'Lab', host: 'lab.example.com', user: '', keyPath: '', allowed: false }
function fixture(list: Row[] = [studio, { id: 'cloud', kind: 'remote', label: 'Cloud', url: 'https://cloud.example.com' }]) {
  const state = { list: structuredClone(list), owner: 'mac' as string | undefined, fail: undefined as Error | undefined, keeps: true, test: { ok: true, version: '1.1.0' } as Row }
  const calls: HttpRequest[] = []
  const run = agentMachines(async (q) => {
    calls.push(q)
    assert.equal(q.profile, 'default')
    if (state.fail) throw state.fail
    if (!q.method || q.method === 'GET') return { connections: structuredClone(state.list) }
    if (q.path.endsWith('/test')) return state.test
    if (q.method === 'DELETE') {
      if (state.keeps) state.list = state.list.filter((row) => row.id !== decodeURIComponent(q.path.split('/').at(-1)!))
      return { ok: true, registry: { connections: structuredClone(state.list) } }
    }
    const body = q.body as Row
    const id = String(body.id ?? String(body.label).toLowerCase())
    if (state.keeps) state.list = [...state.list.filter((row) => row.id !== id), { ...body, id }]
    return { ok: true, connection: { id }, registry: { connections: structuredClone(state.list) } }
  }, () => state.owner)
  return { run, state, calls, writes: () => calls.filter((q) => q.method && q.method !== 'GET') }
}

test('only a gateway that keeps the list shows it, and only its SSH machines', async () => {
  const f = fixture()
  assert.deepEqual(await f.run({ action: 'list' }), { machines: [shown] })
  for (const status of [404, 405]) {
    f.state.fail = new GatewayHttpError(status)
    assert.equal(await f.run({ action: 'list' }), undefined)
  }
  f.state.fail = new GatewayHttpError(500)
  await assert.rejects(f.run({ action: 'list' }))
  f.state.fail = undefined
  f.state.owner = undefined
  await assert.rejects(f.run({ action: 'list' }), /Reconnect/)
})

test('turning access on needs agreement and keeps every other field', async () => {
  const f = fixture()
  await assert.rejects(f.run({ action: 'allow', id: 'studio', allowed: true, shown }), /Confirm/)
  assert.equal(f.writes().length, 0)
  const on = await f.run({ action: 'allow', id: 'studio', allowed: true, shown, confirmed: true })
  assert.equal(on?.machines?.[0].allowed, true)
  const { tokenSet: _set, tokenPreview: _preview, headerNames: _names, ...kept } = studio
  assert.deepEqual(f.writes()[0].body, { ...kept, agentExec: true })
  // Turning it off never asks.
  assert.equal((await f.run({ action: 'allow', id: 'studio', allowed: false }))?.machines?.[0].allowed, false)
  f.state.keeps = false
  await assert.rejects(f.run({ action: 'allow', id: 'studio', allowed: true, shown, confirmed: true }), /did not confirm/)
  await assert.rejects(f.run({ action: 'allow', id: 'gone', allowed: false }), /changed on the gateway/)
  await assert.rejects(f.run({ action: 'allow', id: 'cloud', allowed: false }), /changed on the gateway/)
})

test('agreement counts only for the machine the person was shown', async () => {
  for (const change of [{ host: 'other.example.com' }, { user: 'root' }, { port: 22 }, { port: undefined }, { keyPath: '/Users/me/.ssh/other' }]) {
    const f = fixture([{ ...studio, ...change }])
    for (const q of [
      { action: 'allow', id: 'studio', allowed: true, shown, confirmed: true },
      { action: 'save', machine: { ...shown, allowed: true }, shown, confirmed: true },
      { action: 'save', machine: { ...shown, label: 'Den' }, shown },
      { action: 'test', id: 'studio', shown },
      { action: 'remove', id: 'studio', shown },
    ] as const) await assert.rejects(f.run(q), /This machine changed on the gateway/, JSON.stringify([change, q]))
    assert.equal(f.writes().length, 0)
    // Turning it off is always fine.
    await f.run({ action: 'allow', id: 'studio', allowed: false })
    assert.equal(f.writes().length, 1)
  }
  // An edit would also undo a rename or an access change made elsewhere.
  for (const change of [{ label: 'Den' }, { agentExec: true }]) {
    const f = fixture([{ ...studio, ...change }])
    await assert.rejects(f.run({ action: 'save', machine: { ...shown, user: 'wren' }, shown }), /changed on the gateway/)
    assert.equal(f.writes().length, 0)
  }
  // A page that names no machine agreed to nothing.
  const f = fixture()
  await assert.rejects(f.run({ action: 'allow', id: 'studio', allowed: true, confirmed: true } as never), /changed on the gateway/)
  await assert.rejects(f.run({ action: 'save', machine: { ...shown, allowed: true }, confirmed: true }), /changed on the gateway/)
  assert.equal(f.writes().length, 0)
})

test('machines are added, edited, tested and removed', async () => {
  const f = fixture()
  await f.run({ action: 'save', machine: draft })
  assert.deepEqual(f.writes()[0].body, { kind: 'ssh', label: 'Lab', host: 'lab.example.com', user: '', port: null, keyPath: '', agentExec: false })
  // Cleared fields are sent empty, because Hermes keeps what a save leaves out.
  await f.run({ action: 'save', machine: { id: 'studio', label: 'Studio', host: 'studio.example.com', user: '', keyPath: '', allowed: false }, shown })
  const edited = f.writes()[1].body as Row
  const cleared = { ...shown, user: '', port: undefined, keyPath: '' }
  assert.deepEqual([edited.user, edited.port, edited.keyPath, edited.remoteProfile], ['', null, '', 'wren'])
  assert.deepEqual(await f.run({ action: 'test', id: 'studio', shown: cleared }), { test: { ok: true, version: '1.1.0' } })
  assert.equal(f.calls.at(-1)?.path, '/api/gateway-connections/studio/test')
  f.state.test = { ok: false, error: 'ssh: secret detail', version: '<b>1</b>' }
  assert.deepEqual(await f.run({ action: 'test', id: 'studio', shown: cleared }), { test: { ok: false } })
  f.state.keeps = false
  await assert.rejects(f.run({ action: 'remove', id: 'studio', shown: cleared }), /did not confirm/)
  f.state.keeps = true
  assert.deepEqual((await f.run({ action: 'remove', id: 'studio', shown: cleared }))?.machines?.map((row) => row.id), ['lab'])
  assert.ok(f.state.list.some((row) => row.id === 'cloud'))
})

test('reserved names, bad addresses and moved targets are caught before a save', async () => {
  for (const label of ['Agent', ' user ', 'USER!']) assert.match(machineProblem({ ...draft, label }) ?? '', /keeps for itself/)
  assert.match(machineProblem({ ...draft, host: 'a b' }) ?? '', /spaces/)
  for (const port of [0, 65536, 1.5]) assert.match(machineProblem({ ...draft, port }) ?? '', /65535/)
  assert.equal(machineProblem({ ...draft, port: 22 }), undefined)
  assert.equal(machineTarget({ host: 'lab.example.com', user: 'ivy', port: 2222 }), 'ivy@lab.example.com:2222')
  const saved = { id: 'lab', ...draft, allowed: true }
  assert.equal(machineNeedsConfirm(saved, saved), false)
  assert.equal(machineNeedsConfirm({ ...saved, label: 'Den' }, saved), false)
  assert.equal(machineNeedsConfirm({ ...saved, host: 'other.example.com' }, saved), true)
  assert.equal(machineNeedsConfirm({ ...saved, keyPath: '/Users/me/.ssh/other' }, saved), true)
  assert.equal(machineNeedsConfirm({ ...saved, port: 22 }, saved), false)
  const f = fixture()
  await assert.rejects(f.run({ action: 'save', machine: { ...draft, label: 'agent' } }), /“agent” is a name/)
  await assert.rejects(f.run({ action: 'save', machine: { ...draft, host: '' } }), /name and an address/)
  await assert.rejects(f.run({ action: 'save', machine: { ...draft, allowed: true } }), /Confirm/)
  assert.equal(f.writes().length, 0)
  // One that already has a reserved id can still be turned off.
  const old = fixture([{ ...studio, id: 'agent', label: 'Agent', agentExec: true }])
  assert.equal((await old.run({ action: 'allow', id: 'agent', allowed: false }))?.machines?.[0].allowed, false)
  await assert.rejects(old.run({ action: 'allow', id: 'agent', allowed: true, shown: { ...shown, id: 'agent', label: 'Agent' }, confirmed: true }), /keeps for itself/)
})

test('a read-only gateway shows the list and refuses every change', () => {
  assert.equal(allowsRead('agentMachines', { action: 'list' }), true)
  for (const q of [{ action: 'allow', id: 'studio', allowed: false }, { action: 'save', machine: draft }, { action: 'test', id: 'studio', shown }, { action: 'remove', id: 'studio', shown }] as const)
    assert.equal(allowsRead('agentMachines', q), false)
  assert.equal(canOpenAgent({ platform: 'darwin', gatewayName: 'Studio' } as Parameters<typeof canOpenAgent>[0], 'system', 'machines'), true)
})
