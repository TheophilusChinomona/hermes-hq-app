import test from 'node:test'
import assert from 'node:assert/strict'
import { NousAccounts } from '../electron/nousAccounts'
import { allowsRead } from '../src/shared/readOnly'
const owner = { profile: 'ivy', slug: 'gmail' }
function service() {
  const row = {
    connector: 'gmail',
    connection_id: 'hidden-example-id',
    alias: 'work',
    active: true,
    status: 'active',
  }
  const state = { revision: 'one', disabled: ['kept'], shared: true, login: false, id: 'original' }
  const writes: Record<string, unknown>[] = []
  const account = new NousAccounts(
    async (p, m, q) => {
      assert.equal(q.profile, p)
      if (m === 'connectors.accounts') return { accounts: p === 'ivy' || state.shared ? [row] : [] }
      if (m === 'connectors.tools')
        return {
          connector: 'gmail',
          tools: [
            { slug: 'read', name: 'Read' },
            { slug: 'remove', name: 'Remove', hints: ['danger'] },
          ],
        }
      if (m === 'connectors.policy.get')
        return {
          layers: [
            {
              kind: 'member',
              revision: state.revision,
              body: { mode: 'deny', tools: { gmail: state.disabled } },
            },
            {
              kind: 'org',
              revision: 'policy',
              body: { mode: 'allow', connectors: ['gmail'], tags: { disable: ['danger'] } },
            },
          ],
        }
      assert.equal(p, 'ivy')
      if (m === 'connectors.list') throw Error('No such operation')
      writes.push(q)
      if (m === 'connectors.policy.set') {
        state.disabled = (q.change as { disabled_tools: string[] }).disabled_tools
        state.revision = 'three'
        return { revision: 'three' }
      }
      if (m === 'connectors.accounts.remove') return { ...row, status: 'removed' }
      if (m === 'connectors.connect' || m === 'connectors.operation.status')
        return {
          op_id: 'hidden-operation',
          settled: state.login,
          targets: [
            {
              name: 'gmail',
              alias: 'personal',
              connect_url: 'https://sign.example.test/authorize?code=private-link',
              state: state.login ? 'connected' : 'pending',
            },
          ],
        }
      if (m === 'connectors.operation.wake') return {}
      throw Error('No such operation')
    },
    (p) => p + state.id,
    () => ['ivy', 'jay'],
    async (url) => {
      assert.match(url, /private-link/)
      state.login = true
    },
  )
  const read = async () => {
    const v = (await account.run({ ...owner, action: 'list' })).view!
    assert.doesNotMatch(JSON.stringify(v), /hidden-example-id/)
    return v
  }
  return { account, writes, state, read }
}
test('Nous changes preserve undiscovered rules, respect admin tags and verify member revisions', async () => {
  const { account: svc, writes, state, read } = service()
  const view = await read()
  assert.equal(view.policy?.tools[1].locked, true)
  const q = { ...owner, action: 'tools' as const, revision: view.revision, changes: { read: false } }
  await assert.rejects(svc.run({ ...q, changes: { remove: true } }), /organization/)
  state.revision = 'two'
  // A newer version comes back for the person to choose. Nothing is written over it.
  assert.equal((await svc.run(q)).conflict?.revision, (await read()).revision)
  assert.deepEqual(writes, [])
  await svc.run({ ...q, revision: (await read()).revision })
  assert.deepEqual(writes, [
    {
      profile: 'ivy',
      expected_revision: 'two',
      change: { type: 'tools', connector: 'gmail', disabled_tools: ['kept', 'read'] },
    },
  ])
  assert.equal(allowsRead('nous', q), false)
})
test('a shared disconnect requires a review still matching the same accounts, profiles and ownership', async () => {
  const { account: svc, state, writes, read } = service()
  const view = await read()
  const q = { ...owner, id: view.accounts[0].id, revision: view.revision }
  const impact = (await svc.run({ ...q, action: 'impact' })).impact!
  assert.deepEqual(impact.bots, ['ivy', 'jay'])
  state.shared = false
  await assert.rejects(svc.run({ ...q, action: 'remove', impact: impact.revision }), /changed/)
  assert.deepEqual(writes, [])
  const next = (await svc.run({ ...q, action: 'impact' })).impact!
  await svc.run({ ...q, action: 'remove', impact: next.revision })
  assert.deepEqual(writes, [{ profile: 'ivy', connection_id: 'hidden-example-id' }])
})
test('named connector handoffs stay in main and are scoped to the alias, Bot and reviewed hostname', async () => {
  const { account: svc, writes, read } = service()
  const request = { ...owner, action: 'connect' as const, revision: (await read()).revision }
  await assert.rejects(svc.run({ ...request, alias: 'work' }), /already/)
  await assert.rejects(svc.run({ ...request, alias: 'space bar' }), /unique/)
  const { flow } = await svc.run({ ...request, alias: 'Personal' })
  assert.equal(flow?.host, 'sign.example.test')
  assert.doesNotMatch(JSON.stringify(flow), /private-link|hidden-operation/)
  assert.deepEqual(writes[0], {
    profile: 'ivy',
    owner: { type: 'account' },
    connectors: ['gmail'],
    reconnect: false,
    alias: 'personal',
  })
  await assert.rejects(svc.run({ ...owner, action: 'open', ...flow!, host: 'evil.test' }))
  await assert.rejects(svc.run({ ...owner, action: 'open', ...flow!, profile: 'jay' }))
  await svc.run({ ...owner, action: 'open', ...flow! })
  assert.match((await svc.run({ ...owner, action: 'check', ticket: flow!.ticket })).message!, /connected/)
  await assert.rejects(svc.run({ ...owner, action: 'open', ...flow! }))
})

test('account labels name one usable account per app and never expose references', async () => {
  const accounts = [
    { connector: 'gmail', connection_id: 'hidden-1', alias: 'first' },
    { connector: 'gmail', connection_id: 'hidden-2', alias: 'work', active: true },
    { connector: 'gmail', connection_id: 'hidden-3', alias: 'later' },
    { connector: 'slack', connection_id: 'hidden-4', label: 'Example Team', alias: 'team' },
    { connector: 'notion', connection_id: 'hidden-5', alias: 'off', disabled: true },
    { connector: 'Bad Name', connection_id: 'hidden-6', alias: 'x' },
    { connector: 'linear', connection_id: 'hidden-7' },
  ]
  let fail = false
  const svc = new NousAccounts(async (_p, method) => {
    assert.equal(method, 'connectors.accounts')
    if (fail) throw Error('unavailable')
    return { accounts }
  }, (p) => p, () => ['ivy'], async () => {})
  const result = await svc.run({ profile: 'ivy', slug: 'gmail', action: 'labels' })
  assert.deepEqual(result, { labels: { gmail: 'work', slack: 'Example Team' } })
  fail = true
  assert.deepEqual(await svc.run({ profile: 'ivy', slug: 'gmail', action: 'labels' }), { labels: {} })
})

function switchService({ own, legacy = false }: { own?: boolean; legacy?: boolean }) {
  const state = { own, off: [] as string[], revision: 'one', ignore: false }
  const writes: unknown[] = []
  const svc = new NousAccounts(async (profile, method, q) => {
    if (method === 'connectors.accounts') return { accounts: [] }
    if (method === 'connectors.tools') return { connector: 'gmail', tools: [] }
    if (method === 'connectors.list') {
      assert.deepEqual(q, { profile, owner: { type: 'account' } })
      return { connectors: [{ connector: 'slack', enabled: false }, { connector: 'gmail', ...(state.own === undefined ? {} : { enabled: state.own && !state.off.length }) }] }
    }
    if (method === 'connectors.policy.get')
      return { layers: [{ kind: 'member', revision: state.revision, body: { mode: 'deny', disabled_connectors: state.off } }] }
    assert.equal(method, 'connectors.policy.set')
    writes.push(q.change)
    const { enabled } = q.change as { enabled: boolean }
    if (state.ignore) return { revision: state.revision }
    if (legacy || (enabled && state.off.length)) {
      state.off = enabled ? [] : ['gmail']
      state.revision += '+'
    }
    if (state.own !== undefined) state.own = legacy || enabled
    return { revision: state.revision }
  }, (p) => p, () => ['ivy'], async () => {})
  const read = async () => (await svc.run({ ...owner, action: 'list' })).view!
  const turn = async (enabled: boolean) =>
    (await svc.run({ ...owner, action: 'enable', enabled, revision: (await read()).revision })).message
  return { state, writes, read, turn }
}
test('an app switch changes one Bot while the shared rules keep their revision', async () => {
  const { state, read, turn } = switchService({ own: true })
  const before = await read()
  assert.deepEqual([before.policy?.enabled, before.policy?.perBot], [true, true])
  assert.equal(await turn(false), 'Turned off for @ivy.')
  const after = await read()
  assert.deepEqual([after.policy?.enabled, after.policy?.accountOff, state.revision], [false, false, 'one'])
  assert.notEqual(after.revision, before.revision)
  assert.equal(await turn(true), 'Turned on for @ivy.')
  assert.equal((await read()).policy?.enabled, true)
  state.ignore = true
  await assert.rejects(turn(false), /could not be verified/)
})
test('turning an app on lifts an earlier account-wide off', async () => {
  const { state, read, turn } = switchService({ own: true })
  state.off = ['gmail']
  assert.equal((await read()).policy?.accountOff, true)
  assert.equal(await turn(true), 'Turned on for @ivy.')
  assert.deepEqual([(await read()).policy?.enabled, state.revision], [true, 'one+'])
})
test('older gateways keep the account-wide switch and say so', async () => {
  const plain = switchService({ legacy: true })
  assert.equal((await plain.read()).policy?.perBot, false)
  assert.equal(await plain.turn(false), 'Nous access updated and verified.')
  assert.equal((await plain.read()).policy?.enabled, false)
  const listed = switchService({ own: true, legacy: true })
  assert.equal(await listed.turn(false), 'Turned off for every Bot on this Nous account.')
})
