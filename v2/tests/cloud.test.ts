import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CloudPortal, parsePortalReply, validGrant } from '../electron/cloudPortal'
import { PrivateRecord } from '../electron/privateRecord'
import { cloudSchema, cloudForms, agentsFrom, cloudAddress, teamStatus } from '../electron/cloudTools'
import { reviewCloud } from '../electron/cloudReview'
import { CloudManager } from '../electron/cloudManager'
import type { CloudCommand } from '../src/shared/cloud'

const row = {
  id: 'A',
  name: 'Agent',
  env: { SAMPLE: 'do-not-copy' },
  dashboardUrl: 'https://lab.agents.nousresearch.com/',
  status: 'running',
  volumeGb: 20,
  diskOptions: [30, 100],
}
const schema = {
  oneOf: [
    {
      properties: { op: { const: 'resize' }, agent_id: { type: 'string' }, size: { enum: ['small', 'xl'] } },
      required: ['op', 'agent_id', 'size'],
    },
    {
      properties: { op: { const: 'grow_disk' }, agent_id: { type: 'string' }, disk_gb: { type: 'integer' } },
    },
    { properties: { op: { const: 'create' }, name: { type: 'string', maxLength: 24 } }, required: ['name'] },
    {
      properties: {
        op: { const: 'update_env' },
        agent_id: { type: 'string' },
        env: { type: 'object' },
        deleted_keys: { type: 'array' },
      },
    },
    { properties: { op: { const: 'shell' }, agent_id: { type: 'string' } } },
    { properties: { op: { const: 'destroy' }, agent_id: { type: 'string' } } },
  ],
}
test('the Portal adapter handles event streams, safe origins, nested agents and per-action schemas', () => {
  assert.deepEqual(
    parsePortalReply(
      'event: message\ndata: {"jsonrpc":"2.0","id":5,"result":{"a":1}}\n\n: ping\n\n',
      true,
      5,
    ),
    { a: 1 },
  )
  assert.throws(() => parsePortalReply('{"id":4,"result":1}', false, 5))
  assert.equal(cloudAddress(row.dashboardUrl), 'https://lab.agents.nousresearch.com')
  for (const raw of [
    'http://lab.agents.nousresearch.com',
    'https://nousresearch.com.fake',
    'https://u@lab.nousresearch.com',
    'https://lab.nousresearch.com/?secret=x',
  ])
    assert.equal(cloudAddress(raw), undefined)
  assert.deepEqual(
    teamStatus({ team_gateway: { enabled: true, identities: [{ platform: 'Slack', id: 'private' }] } }),
    { team: true, platforms: ['Slack'] },
  )
  const agents = agentsFrom({ data: { agents: [row] } })
  assert.deepEqual(agents[0].env, ['SAMPLE'])
  assert.doesNotMatch(JSON.stringify(agents), /do-not-copy/)
  const forms = cloudForms(cloudSchema(schema))
  assert.deepEqual(
    forms.map((x) => x.action),
    ['resize', 'grow_disk', 'create', 'update_env', 'destroy'],
  )
  const run = (size: string) =>
    reviewCloud({ agent: 'A', action: 'grow_disk', values: { disk_gb: size } }, forms, agents)
  assert.throws(() => run('10'))
  assert.throws(() => run('25'))
  assert.equal(run('30').args.disk_gb, 30)
  const env = reviewCloud(
    { agent: 'A', action: 'update_env', values: { variable: 'SAMPLE', operation: 'Set', value: 'secret' } },
    forms,
    agents,
  )
  assert.deepEqual(env.args, { env: { SAMPLE: 'secret' } })
  assert.doesNotMatch(JSON.stringify(env.review), /secret$|SAMPLE=secret/)
  assert.ok(!env.review.lines.some((line) => line.includes('secret')))
  assert.throws(() => reviewCloud({ agent: 'A', action: 'resize', values: { size: 'huge' } }, forms, agents))
  assert.throws(() =>
    reviewCloud({ agent: 'A', action: 'resize', values: { size: 'small', agent_id: 'B' } }, forms, agents),
  )
})
test('review is one-use and bound to current account, window, balance, target and offered schema', async () => {
  let balance = 12
  const writes: unknown[] = []
  const portal = {
    account: 'first',
    assert(id: string) {
      if (id !== 'first') throw Error('switched')
    },
    async rpc(_id: string, method: string, q: { name: string; arguments: Record<string, unknown> }) {
      if (method === 'tools/list')
        return {
          tools: [
            { name: 'agent', inputSchema: schema },
            { name: 'agents', inputSchema: { properties: { action: { enum: ['list'] } } } },
          ],
        }
      if (q.name === 'agents') return { structuredContent: { agents: [row], balance } }
      writes.push(q.arguments)
      return { structuredContent: { agent: row } }
    },
  }
  const manager = new CloudManager(portal as unknown as CloudPortal)
  const nav = { open: async () => {}, desktop: async () => {}, connect: async () => {}, clear: () => {} }
  const act = (q: CloudCommand, owner = 'desktop') =>
    manager.command(owner, q, new AbortController().signal, nav)
  const review = async () =>
    (
      await act({
        kind: 'review',
        account: 'first',
        draft: { agent: 'A', action: 'resize', values: { size: 'xl' } },
      })
    ).review!.id
  const confirm = (id: string, paid = true, owner?: string) =>
    act({ kind: 'confirm', account: 'first', review: id, paid }, owner)
  const first = await review()
  await assert.rejects(confirm(first, true, 'other'))
  await assert.rejects(confirm(first, false))
  const second = await review()
  balance = 15
  await assert.rejects(confirm(second), /changed/)
  assert.equal(writes.length, 0)
  const last = await review()
  await confirm(last)
  assert.deepEqual(writes, [{ op: 'resize', agent_id: 'A', size: 'xl' }])
  await assert.rejects(confirm(last))
  await assert.rejects(
    act({ kind: 'review', account: 'second', draft: { action: 'destroy', agent: 'A', values: {} } }),
  )
})
test('a token refresh cannot re-create a signed-out Portal account', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-portal-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const path = join(dir, 'test.bin')
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s.split('').reverse().join('')),
    decryptString: (b: Buffer) => b.toString().split('').reverse().join(''),
  }
  const store = new PrivateRecord(path, cipher, validGrant)
  store.write({ client: 'client', access: 'secret', refresh: 'refresh', expires: 1, id: 'id' })
  assert.ok(!readFileSync(path, 'utf8').includes('secret'))
  let resolve!: (r: Response) => void
  const reply = new Promise<Response>((ok) => {
    resolve = ok
  })
  const portal = new CloudPortal(store, async () => reply)
  const result = portal.rpc('id', 'tools/list', {}, new AbortController().signal)
  portal.signOut('id')
  resolve(Response.json({ access_token: 'new-access' }))
  await assert.rejects(result)
  assert.equal(store.read(), undefined)
})

test('cancelling during a token renewal frees the request, and the renewed sign-in is still saved', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-portal-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const cipher = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() }
  const store = new PrivateRecord(join(dir, 'test.bin'), cipher, validGrant)
  store.write({ client: 'client', access: 'old', refresh: 'refresh', expires: 1, id: 'id' })
  let resolve!: (r: Response) => void
  const reply = new Promise<Response>((ok) => {
    resolve = ok
  })
  const portal = new CloudPortal(store, async () => reply)
  const stop = new AbortController()
  const result = portal.rpc('id', 'tools/list', {}, stop.signal)
  stop.abort()
  await assert.rejects(result)
  resolve(Response.json({ access_token: 'new-access' }))
  await new Promise(setImmediate)
  assert.equal((store.read() as { access: string }).access, 'new-access')
})
test('Cloud consent follows the quoted rate and unambiguous action target, not the accrued usage counter', async () => {
  const writes: unknown[] = []
  let monthly = 6, spent = 0
  let target = 'agent_id'
  const agents = [row]
  const portal = {
    account: 'first',
    assert: (id: string) => assert.equal(id, 'first'),
    async rpc(_id: string, method: string, q: { name: string, arguments: Record<string, unknown> }) {
      if (method === 'tools/list')
        return {tools: [
          {name:'agent', inputSchema:{properties: { action:{enum:['resize']}, [target]:{type:'string'}, size:{enum:['small','xl']} }}},
          {name:'agents', inputSchema:{properties:{action:{enum:['list','cost_estimate']}, id:{type:'string'}}}},
        ]}
      if (q.name === 'agents') return {
        structuredContent: q.arguments.action === 'list' ? {agents} : {monthly, spent}
      }
      writes.push(q.arguments)
      return {structuredContent:{accepted:true}}
    },
  }
  const manager = new CloudManager(portal as unknown as CloudPortal)
  const nav = { open: async () => {}, desktop: async () => {}, connect: async () => {}, clear: () => {} }
  const act = (q: CloudCommand) => manager.command('mac',q,new AbortController().signal,nav)
  const review = async () => (await act({
    kind:'review',account:'first',draft:{action:'resize',agent:row.id,values:{size:'xl'}}
  })).review!.id
  const confirm = (id:string) => act({kind:'confirm',account:'first',review:id,paid:true})
  const rate = await review()
  monthly++
  await assert.rejects(confirm(rate),/changed/)
  const id = await review()
  target = 'name'
  await assert.rejects(confirm(id),/changed/)
  const byName = await review()
  agents.push({...row,id:'B'})
  await assert.rejects(confirm(byName), /changed/)
  await assert.rejects(review(), /available action/)
  assert.equal(writes.length,0)
  target = 'agent_id'
  const exact = await review()
  spent++
  await confirm(exact)
  assert.deepEqual(writes,[{action:'resize',agent_id:'A',size:'xl'}])
  agents.push({...row,name:'Renamed'})
  await assert.rejects(review(),/duplicate agent IDs/)
})

test('Cloud rejects a stale stop or restart and a missing or duplicate replacement name', () => {
  const forms = cloudForms(cloudSchema({properties:{
    action:{enum:['stop','restart','rename']},id:{type:'string'},new_name:{type:'string'}
  }}))
  const agents = agentsFrom([{...row,status:'sleeping'},{...row,id:'B',name:'Cove'}])
  for (const action of ['stop','restart'] as const)
    assert.throws(()=>reviewCloud({action,agent:row.id,values:{}}, forms, agents),/stopped/)
  const rename = (next:string) => reviewCloud({action:'rename',agent:row.id,values:{new_name:next}},forms,agents)
  assert.throws(()=>rename('   '), /new agent name/)
  assert.throws(()=>rename(' cove '), /already exists/)
  assert.deepEqual(rename('Oak').args,{new_name:'Oak'})
})

test('a cancelled Cloud poll gives way immediately and cannot release the new request', async () => {
  const reads: ((value: unknown) => void)[] = []
  const portal = {
    account: 'first',
    assert() {},
    async rpc(_id: string, method: string) {
      if (method === 'tools/list')
        return { tools: [{ name: 'agents', inputSchema: { properties: { action: { enum: ['list'] } } } }] }
      return new Promise(resolve => reads.push(resolve))
    },
  }
  const manager = new CloudManager(portal as unknown as CloudPortal)
  const nav = { open: async () => {}, desktop: async () => {}, connect: async () => {}, clear: () => {} }
  const poll = new AbortController()
  const detail = () => manager.command('mac', { kind: 'detail', account: 'first', agent: 'A' }, poll.signal, nav)
  const refresh = () => manager.command('mac', { kind: 'list' }, new AbortController().signal, nav)
  const first = detail()
  await new Promise(setImmediate)
  await assert.rejects(refresh(), /Finish or cancel/)
  poll.abort()
  const next = refresh()
  await new Promise(setImmediate)
  assert.equal(reads.length, 2)
  reads[0]({ structuredContent: { agents: [] } })
  await assert.rejects(first, { name: 'AbortError' })
  await assert.rejects(refresh(), /Finish or cancel/)
  reads[1]({ structuredContent: { agents: [row] } })
  assert.equal((await next).agents[0].id, row.id)
})

test('a cancelled Cloud sign-in stays exclusive until its underlying operation settles', async () => {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const portal = { async signIn() { await wait; throw Error('cancelled') } }
  const manager = new CloudManager(portal as unknown as CloudPortal)
  const nav = { open: async () => {}, desktop: async () => {}, connect: async () => {}, clear: () => {} }
  const login = new AbortController()
  const pending = manager.command('mac', { kind: 'login' }, login.signal, nav)
  login.abort()
  await assert.rejects(manager.command('mac', { kind: 'list' }, new AbortController().signal, nav), /Finish or cancel/)
  release()
  await assert.rejects(pending, /cancelled/)
  assert.deepEqual((await manager.command('mac', { kind: 'list' }, new AbortController().signal, nav)).agents, [])
})

for (const delay of ['headers', 'body']) test(`cancelled Cloud ${delay} cannot replace the active session`, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-portal-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  }
  const store = new PrivateRecord(join(dir, 'test.bin'), cipher, validGrant)
  store.write({ client: 'client', access: 'test', refresh: 'fixture', expires: Date.now() + 3600000, id: 'id' })
  let release!: () => void
  const hold = new Promise<void>(ready => { release = ready })
  const headers = new Map<string, string | null>()
  const portal = new CloudPortal(store, async (_, init) => {
    const { id, method, params } = JSON.parse(String(init?.body))
    if (method === 'notifications/initialized') return new Response()
    const label = params?.label
    headers.set(label || method, new Headers(init?.headers).get('mcp-session-id'))
    // Ignore the signal to model both a delayed fetch and a stalled response body.
    if (label === 'cancelled') {
      if (delay === 'headers') await hold
      else return new Response(new ReadableStream({
        async start(controller) {
          await hold
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ id, result: {} })))
          controller.close()
        },
      }), { headers: { 'mcp-session-id': label } })
    }
    return Response.json({ id, result: {} }, { headers: { 'mcp-session-id': label || 'first' } })
  })
  const call = (label: string, signal = new AbortController().signal) =>
    portal.rpc('id', 'tools/list', { label }, signal)
  await call('initial')
  const stop = new AbortController()
  const late = call('cancelled', stop.signal)
  await new Promise(setImmediate)
  stop.abort()
  await call('replacement')
  release()
  await assert.rejects(late, { name: 'AbortError' })
  await call('last')
  assert.equal(headers.get('replacement'), 'initial')
  assert.equal(headers.get('last'), 'replacement')
})
