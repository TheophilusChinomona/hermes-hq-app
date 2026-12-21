import assert from 'node:assert/strict'
import test from 'node:test'
import { connectorLines, maskedConnector } from '../electron/mcpAccounts'
import { poolAllowance } from '../src/shared/usageLimits'
import type { ModelOptionProvider } from '../vendor/hermes/gateway-contract.generated'
import { NousAccounts } from '../electron/nousAccounts'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'

test('connector details mask sensitive configuration, scope logs to the last server and redact secrets', () => {
  const masked = maskedConnector({ url: 'https://example.test/private?token=private', args: ['private'],
    env: { K: 'private' }, headers: { key: 'private' }, unknown: 'private', enabled: true })
  assert.doesNotMatch(masked, /private/)
  assert.match(masked, /example.test/)
  assert.equal(connectorLines(["=== starting MCP server 'mail' ===", 'old', "=== starting MCP server 'mail' ===",
    'connected', 'Authorization: Bearer hidden', "=== starting MCP server 'calendar' ===", 'other'], 'mail', true),
    'connected\n[private header]')
  assert.equal(connectorLines(['mailbox failed','mail connected'], 'mail', false), 'mail connected')
})

test('allowance uses the tightest live account window only for the matching login', () => {
  const rows = [{ slug: 'p', usage: { accounts: [{ id: 'A', state: 'ready', windows: [
    { used_percent: 25 }, { used_percent: 95, scope: 'model' }, { used_percent: 60 },
  ] }] } }] as ModelOptionProvider[]
  assert.equal(poolAllowance(rows, 'p', 'A'), 40)
  assert.equal(poolAllowance(rows, 'p', 'B'), undefined)
})

test('a reusable sign-in ticket stays bound to the original Bot, service, host and account', async () => {
  let identity = 'studio', issued = false
  const service = new NousAccounts(async () => {
    if (issued) throw new JsonRpcGatewayError('held', { data: { reason: 'LINK_STILL_VALID' } })
    issued = true
    return { op_id: 'x', targets: [{ name: 'mail', state: 'pending', connect_url: 'https://login.example.test/?code=private' }] }
  }, () => identity, () => [], async () => {})
  const action = { action: 'begin', profile: 'ivy', slug: 'mail', reconnect: false } as const
  const { flow } = await service.run(action)
  assert.equal(flow?.host, 'login.example.test')
  assert.deepEqual((await service.run(action)).flow, flow)
  await assert.rejects(service.run({ ...action, profile: 'jay' }))
  await assert.rejects(service.run({ ...action, reconnect: true }))
  identity = 'new'
  await assert.rejects(service.run(action))
})

test('a connector conflict retries the reviewed enable switch only with a fresh, unlocked revision', async () => {
  for (const locked of [false, true]) {
    const writes: unknown[] = []
    const service = new NousAccounts(async (_p, method, params) => {
      if (method === 'connectors.accounts') return { accounts: [] }
      if (method === 'connectors.tools') return { connector: 'mail', tools: [] }
      if (method === 'connectors.policy.get') return { layers: [
        { kind: 'member', revision: String(writes.length), body: { mode: 'deny', disabled_connectors: writes.length < 2 ? ['mail'] : [] } },
        { kind: 'org', body: { mode: locked && writes.length ? 'deny-all' : 'unrestricted' } },
      ] }
      assert.equal(method, 'connectors.policy.set')
      writes.push(params.expected_revision)
      if (writes.length === 1) throw new JsonRpcGatewayError('conflict', { data: { reason: 'POLICY_CONFLICT' } })
      return { revision: '2' }
    }, () => 'studio', () => [], async () => {})
    const base = { profile: 'ivy', slug: 'mail' }
    const revision = (await service.run({ ...base, action: 'list' })).view!.revision
    const result = service.run({ ...base, action: 'enable', enabled: true, revision })
    if (locked) await assert.rejects(result, /changed/)
    else assert.match((await result).message!, /verified/)
    assert.deepEqual(writes, locked ? ['0'] : ['0', '1'])
  }
})

import { agentResults } from '../src/shared/agent'
import { canOpenAgent } from '../src/shared/availability'
import type { HostInfo } from '../src/shared/types'

test('Settings search finds the scoped HQ review, provider details and MCP diagnostics on Hermes only', () => {
  for (const [query, route] of [['HQ add-on', 'hq-updates'], ['model routing', 'custom-endpoints'],
    ['masked configuration', 'mcp'], ['live logs', 'mcp'], ['auto-switch', 'provider-accounts']]) {
    const row = agentResults(query).find(match => match[1] === route)
    assert.ok(row, query)
    assert.equal(canOpenAgent({ gatewayName: 'studio' } as HostInfo, row[0], row[1]), true)
    assert.equal(canOpenAgent({ engine: 'openclaw' } as HostInfo, row[0], row[1]), false)
  }
})

test('private sign-in requires a reviewed host, independent of live status notifications', async () => {
  let open = false, wakes = 0
  const service = new NousAccounts(async (_p, method) => {
    if (method === 'connectors.operation.wake') wakes++
    return { op_id: 'x', targets: [{ name: 'mail', state: open ? 'connected' : 'pending', connect_url: 'https://login.example.test/?code=private' }] }
  }, () => 'studio', () => [], async () => assert.fail(), async url => {
    assert.equal(new URL(url).host, 'login.example.test')
    open = true
    return () => { open = false }
  })
  const base = { profile: 'ivy', slug: 'mail' }
  const { flow } = await service.run({ ...base, action: 'begin', reconnect: false })
  const request = { ...base, action: 'open', ...flow!, privateSession: true } as const
  await assert.rejects(service.run({ ...request, host: 'other.example.test' }))
  assert.equal(open, false)
  await service.run(request)
  assert.equal(open, true)
  await service.run({ ...base, ticket: flow!.ticket, action: 'check', passive: true })
  assert.equal(wakes, 0)
  assert.equal(open, false)
  await assert.rejects(service.run(request))
})
