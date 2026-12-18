import test from 'node:test'
import assert from 'node:assert/strict'
import { mcpOptions } from '../electron/mcpOptions'
import { mcpPolicies } from '../electron/mcpPolicies'
import type { HttpRequest } from '../electron/gatewayHttp'
import { allowsRead } from '../src/shared/readOnly'
const base = { profile: 'jasper', name: 'notebook' }
test('MCP options distinguish bearer, headers, OAuth scopes and command environment', () => {
  const url = {
    ...base,
    action: 'url' as const,
    url: 'https://work.example',
    oauth: true,
    clientId: 'demo',
    scope: 'read edit',
    headers: [{ key: 'X-Notes', value: 'ref' }],
  }
  assert.deepEqual(mcpOptions(url), {
    headers: { 'X-Notes': 'ref' },
    oauth: { client_id: 'demo', scope: 'read edit' },
  })
  for (const key of [
    'Authorization',
    'Content-length',
    'X-Hermes-token',
    'X-headers\r\nabc',
    'x-notes',
    '__proto__',
  ])
    assert.throws(() => mcpOptions({ ...url, headers: [...url.headers, { key, value: 'demo' }] }))
  assert.throws(() => mcpOptions({ ...url, token: 'demo', oauth: false }))
  assert.throws(() => mcpOptions({ ...url, headers: [{ key: 'X-Notes', value: 'demo\r\nunsafe' }] }))
  const command = {
    ...base,
    action: 'command' as const,
    command: 'tool',
    args: [],
    confirm: base.name,
    cwd: '/tmp/fixture',
    env: [{ key: 'NOTES', value: 'one two' }],
  }
  assert.deepEqual(mcpOptions(command), { env: { NOTES: 'one two' }, cwd: command.cwd })
  assert.throws(() => mcpOptions({ ...command, cwd: 'relative' }))
  assert.throws(() => mcpOptions({ ...command, env: [{ key: 'invalid key', value: 'test' }] }))
})
function setup() {
  const state = {
    source: 'config',
    grants: true,
    asks: true,
    id: 'one',
    tools: {
      include: ['read', 'unknown'],
      permissions: { read: 'needs_approval', unknown: 'auto_review' },
    } as Record<string, unknown>,
  }
  const writes: HttpRequest[] = []
  const run = mcpPolicies(
    async (q) => {
      if (q.path.endsWith('/status')) return { toolPermissions: state.grants, toolPermissionsAsk: state.asks }
      assert.equal(q.profile, 'jasper')
      if (q.method === 'PUT') {
        writes.push(q)
        if (q.path === '/api/config') {
          const { tools } = (
            q.body as { config: { mcp_servers: { notebook: { tools: Record<string, unknown> } } } }
          ).config.mcp_servers.notebook
          state.tools = {
            ...state.tools,
            ...tools,
            permissions: { ...(state.tools.permissions as object), ...(tools.permissions as object) },
          }
        } else state.tools = { ...state.tools, ...(q.body as object) }
        return { ok: true, name: base.name }
      }
      return {
        servers: [
          {
            name: base.name,
            source: state.source,
            url: 'https://private.example',
            env: { key: 'private' },
            tools: state.tools,
          },
        ],
      }
    },
    async (profile, method, params) => {
      assert.equal(profile, base.profile)
      assert.equal(method, 'mcp.servers.test')
      assert.equal(params.name, base.name)
      return { ok: true, tools: [{ name: 'read' }, { name: 'write' }] }
    },
    () => state.id,
  )
  return {
    state,
    writes,
    run,
    async discover() {
      const view = await run({ ...base, action: 'discover' })
      assert.doesNotMatch(JSON.stringify(view), /private|unknown/)
      return {
        ...base,
        action: 'apply' as const,
        revision: view.revision,
        names: view.tools.map((t) => t.name),
      }
    },
  }
}
test('approval edits touch only the selected names and retain a blocked tool’s previous grant', async () => {
  const { run, writes, state, discover } = setup()
  const after = await run({ ...(await discover()), updates: { read: 'blocked', write: 'auto_review' } })
  assert.deepEqual(writes[0].body, {
    config: {
      mcp_servers: {
        notebook: { tools: { include: ['unknown', 'write'], permissions: { write: 'auto_review' } } },
      },
    },
  })
  assert.deepEqual(
    after.tools.map((t) => [t.level, t.stored]),
    [
      ['blocked', 'needs_approval'],
      ['auto_review', 'auto_review'],
    ],
  )
  assert.deepEqual(state.tools.permissions, {
    read: 'needs_approval',
    unknown: 'auto_review',
    write: 'auto_review',
  })
  assert.equal(allowsRead('mcpPolicies', {}), false)
})
test('a changed owner, missing enforcement, stale tool set or mismatched discovery cannot authorize a save', async () => {
  const { run, writes, state, discover } = setup()
  const apply = { ...(await discover()), updates: { read: 'auto_review' as const } }
  await assert.rejects(run({ ...apply, names: ['hidden'] }), /changed/)
  await assert.rejects(run({ ...apply, updates: { hidden: 'blocked' } }), /discovered/)
  state.id = 'two'
  await assert.rejects(run(apply), /changed/)
  state.id = 'one'
  state.asks = false
  await assert.rejects(run(apply), /changed/)
  await assert.rejects(run({ ...(await discover()), updates: apply.updates }), /cannot enforce/)
  state.tools = { exclude: ['test*'] }
  await assert.rejects(discover(), /patterns/)
  assert.deepEqual(writes, [])
})
test('plugin tools use only registration filters and an empty allowlist still blocks every tool', async () => {
  const { run, writes, state, discover } = setup()
  state.source = 'plugin'
  state.tools = { include: ['read'] }
  const request = await discover()
  await assert.rejects(run({ ...request, updates: { read: 'needs_approval' } }), /cannot enforce/)
  const after = await run({ ...request, updates: { read: 'blocked' } })
  assert.equal(writes[0].path, '/api/mcp/servers/notebook/tools')
  assert.deepEqual(writes[0].body, { include: [] })
  assert.ok(after.tools.every((t) => t.level === 'blocked'))
})
