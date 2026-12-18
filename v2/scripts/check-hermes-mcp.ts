/** Verify command servers against real Hermes, using only the disposable gateway. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { extensionOperations } from '../electron/extensions'
import type { Hermes } from '../electron/gateway'
import type { GatewayHttp } from '../electron/gatewayHttp'
import { mcpPolicies } from '../electron/mcpPolicies'

// No transport outside stdin/stdout. No tool runs. The server answers
// discovery and dies when Hermes closes the pipe or the watchdog expires.
const fixture = String.raw`
const io = require('node:readline').createInterface({input:process.stdin})
const assert = require('node:assert/strict')
assert.equal(process.env.HQ_MCP_FIXTURE, 'proof')
assert.equal(require('node:fs').realpathSync(process.cwd()), require('node:fs').realpathSync(__dirname))
const tools = ['find_proof','make_note'].map((name,i) => ({
  name, description:i ? 'Write a fictional note.' : 'Find a label in the sample index.',
  inputSchema:{type:'object',properties:{}}, annotations:{readOnlyHint:!i,openWorldHint:false},
}))
setTimeout(() => process.exit(1), 45000).unref()
io.on('line', (input) => {
  const {id,method,params} = JSON.parse(input)
  if (id == null) return
  const result = {
    initialize:{protocolVersion:params?.protocolVersion,capabilities:{tools:{},resources:{},prompts:{}},serverInfo:{name:'proof',version:'1'}},
    ping:{},
    'tools/list':{tools},
    'resources/list':{resources:[]},
    'resources/templates/list':{resourceTemplates:[]},
    'prompts/list':{prompts:[]},
  }[method]
  const response = result ? {result} : {error:{code:-32601,message:'Discovery only'}}
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...response})+'\n')
})
`

export async function checkHermesMcp(
  dir: string,
  service: Hermes,
  api: GatewayHttp,
  owner: (profile: string) => string | undefined,
) {
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  const source = join(dir, 'proof-mcp.cjs')
  await writeFile(source, fixture, { mode: 0o600, flag: 'wx' })
  const profile = 'default'
  const connector = { profile, name: 'hq-proof' }
  const { mcpAction } = extensionOperations(service)
  const policy = mcpPolicies(
    api,
    (name, method, params, timeout) => service.client(name).request(method, params, timeout),
    owner,
  )
  const server = {
    ...connector,
    action: 'command' as const,
    command: process.execPath,
    args: [source],
    cwd: dir,
    env: [{ key: 'HQ_MCP_FIXTURE', value: 'proof' }],
    confirm: process.execPath,
  }
  await assert.rejects(mcpAction({ ...server, confirm: 'other' }), /Review/)
  await mcpAction(server)
  try {
    const result = await mcpAction({ ...connector, action: 'test' })
    assert.deepEqual(result.tools?.map((tool) => tool.name).sort(), ['find_proof', 'make_note'])
    assert.match(result.message, /Connected.*2 tools/)
    console.log(
      'Verified command server setup, arguments, working directory, environment and real MCP discovery.',
    )
    const rules = await policy({ ...connector, action: 'discover' })
    const names = rules.tools.map((tool) => tool.name)
    assert.deepEqual([...names].sort(), ['find_proof', 'make_note'])
    const block = {
      ...connector,
      action: 'apply' as const,
      names,
      revision: rules.revision,
      updates: { make_note: 'blocked' as const },
    }
    const blocked = await policy(block)
    assert.equal(blocked.tools.find((row) => row.name === 'make_note')?.level, 'blocked')
    assert.equal(blocked.tools.find((row) => row.name === 'find_proof')?.level, 'always_allow')
    await assert.rejects(policy(block), /changed/)
    const restored = await policy({
      ...block,
      revision: blocked.revision,
      updates: { make_note: 'always_allow' },
    })
    assert.ok(restored.tools.every((row) => row.level === 'always_allow'))
    await assert.rejects(mcpAction({ ...connector, action: 'remove', confirm: 'other' }))
    console.log(
      'Verified a scoped tool block, stale refusal and restoration through the authenticated gateway.',
    )
  } finally {
    await mcpAction({ ...connector, action: 'remove', confirm: connector.name })
  }
  await assert.rejects(mcpAction({ ...connector, action: 'test' }), /Refresh the server list/)
  console.log('Verified server removal without calling any MCP tool.')
}
