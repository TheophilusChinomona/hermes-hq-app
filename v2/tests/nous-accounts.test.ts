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
  await assert.rejects(svc.run(q), /changed/)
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
