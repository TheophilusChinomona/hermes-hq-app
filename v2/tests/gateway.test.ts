import assert from 'node:assert/strict'
import { promptReview } from '../src/shared/questions'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import test from 'node:test'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { Files } from '../electron/files'
import { extensionOperations } from '../electron/extensions'
import { Hermes } from '../electron/gateway'
import { displayUrl, leaseOwner } from '../electron/screen'
import type { DesktopEvent, RpcName } from '../src/shared/types'

type Params = Record<string, unknown>
const newSession = {
  session_id: 'stored',
  subscription_id: 'sub',
  info: { source: 'gui' },
  last_sequence: 0,
  prompts: [],
  pending: [],
}
const prompt = (id: string) => ({ id, profile: 'default', text: 'Hello', files: [] })
class Stub extends EventEmitter {
  closed = false
  calls: { method: string; params: Params }[] = []
  constructor(
    readonly profile: string,
    readonly startRequested: boolean,
    private handler: (name: string, params: Params) => unknown,
  ) {
    super()
  }
  start() {}
  drain() {}
  holdAttach() {}
  settleAttach() {}
  kill() {
    this.closed = true
  }
  async request(method: string, params: Params) {
    this.calls.push({ method, params })
    return this.handler(method, params)
  }
}
function fixture(handler: (method: string, p: Params) => unknown) {
  const clients: Stub[] = [],
    events: DesktopEvent[] = []
  const service = new Hermes(
    new Files(tmpdir()),
    (event) => events.push(event),
    (profile = 'default', start = false) => {
      const stub = new Stub(profile, start, handler)
      clients.push(stub)
      return stub as unknown as GatewayClient
    },
  )
  for (const name of ['default', 'other'])
    service.profiles.rows.set(name, { name, path: '/profiles/' + name })
  return { service, clients, events }
}
test('the Bot preview reads across a page boundary before showing a reply to another Bot', async () => {
  const { service } = fixture((method, params) => {
    if (method === 'session.list') return { sessions: [{ title: 'Bot Chat', id: 'main', message_count: 4 }] }
    if (method !== 'session.transcript') throw Error('Unexpected ' + method)
    if (!params.cursor) return {
      next_cursor: 'earlier',
      rows: [{ role: 'assistant', row_id: 4, timestamp: 40, text: 'Reply intended for Ivy' }],
    }
    return { rows: [
      { role: 'user', row_id: 1, timestamp: 10, text: 'Question' },
      { role: 'assistant', row_id: 2, timestamp: 20, text: 'Visible reply' },
      { role: 'user', row_id: 3, timestamp: 30, text: "Message from agent 'ivy': Internal request" },
    ] }
  })
  try {
    assert.deepEqual(await service.preview('default'), { session: 'main', preview: 'Visible reply', lastActive: 40000 })
  } finally {
    service.close()
  }
})
test('the session picker separates live and paged history requests on the selected profile', async () => {
  const { service, clients } = fixture(() => ({ sessions: [] }))
  await service.sessions({ profile: 'other', scope: 'live', cursor: 'invalid', query: 'notes' })
  await service.sessions({ profile: 'other', cursor: 'page2', query: 'notes' })
  assert.deepEqual(
    clients.map((client) => client.profile),
    ['other'],
  )
  assert.deepEqual(clients[0].calls, [
    { method: 'session.list', params: { scope: 'live', picker: true, limit: 200 } },
    {
      method: 'session.list',
      params: { scope: 'stored', picker: true, limit: 50, query: 'notes', cursor: 'page2' },
    },
  ])
  service.close()
})
test('an unavailable or ambiguous title lookup never creates a second primary conversation', async () => {
  for (const reply of [undefined, { sessions: [{ title: 'Different chat' }] }, { sessions: [] }]) {
    const { service, clients } = fixture((method) => {
      if (method !== 'session.list') throw Error('Unexpected ' + method)
      if (!reply) throw Error('Gateway unavailable')
      return reply
    })
    if (reply && !reply.sessions.length)
      service.profiles.rows.get('default')!.canonical_session = { id: 'known', resolved_id: 'known' }
    await assert.rejects(service.send(prompt('a')), /Gateway unavailable|could not confirm/)
    assert.deepEqual(
      clients[0].calls.map((c) => c.method),
      ['session.list'],
    )
    service.close()
  }
})
test('opening an empty bot is read-only and its concurrent first sends share one creation', async () => {
  const { service, clients } = fixture((method, p) => {
    if (method === 'session.list') return { sessions: [] }
    if (method === 'session.create') return newSession
    if (method === 'prompt.submit')
      return { status: 'started', ref: { session_id: 'stored' }, admission_id: p.input_id }
    throw Error('Unexpected ' + method)
  })
  const empty = await service.open({ profile: 'default' })
  assert.equal(empty.sid, undefined)
  assert.equal(clients[0].calls.length, 1)
  const receipts = await Promise.all([service.send(prompt('a')), service.send(prompt('b'))])
  assert.deepEqual(
    receipts.map((r) => r.run),
    ['a', 'b'],
  )
  const creation = clients[0].calls.filter((c) => c.method === 'session.create')
  assert.equal(creation.length, 1)
  assert.deepEqual(creation[0].params, { title: 'Bot Chat', follow_profile_config: true })
  service.close()
})
test('fresh chats use the gateway folder unless a project is explicit', async () => {
  const {service,clients}=fixture((method,p)=>{
    if(method==='projects.list')return {projects:[{id:'p',name:'Paper'}]}
    if(method==='session.create')return newSession
    if(method==='prompt.submit')return {status:'started',ref:{session_id:'stored'},admission_id:p.input_id}
    throw Error('Unexpected '+method)
  })
  service.defaultFolder=async()=>'/example'
  await service.send({...prompt('first'),fresh:true})
  await service.send({...prompt('second'),fresh:true,project:{id:'p',name:'Paper'}})
  assert.deepEqual(clients[0].calls.filter(c=>c.method==='session.create').map(c=>c.params),[
    {request_id:'first',cwd:'/example',cwd_explicit:true},{request_id:'second',project_id:'p'}
  ])
  service.close()
})
test('a named project chat is created by request ID and renamed before the first prompt', async () => {
  const draft = { ...prompt('draft'), fresh: true, draftTitle: '  New proof  ', project: { id: 'doc', name: 'Book' } }
  const { service, clients } = fixture((method, p) => {
    if (method === 'projects.list') return { projects: [draft.project] }
    if (method === 'session.create') return { ...newSession, message_count: 0, revision: 7, execution_generation: 2 }
    if (method === 'session.mutate') return { session_id: 'stored', operation: 'rename', title: 'New proof', revision: 8 }
    if (method === 'prompt.submit') return { status: 'started', ref: { session_id: 'stored' }, admission_id: p.input_id }
    throw Error('Unexpected ' + method)
  })
  try {
    await service.send(draft)
    const calls = clients[0].calls
    assert.deepEqual(calls.map(c => c.method), ['projects.list', 'session.create', 'session.mutate', 'prompt.submit'])
    assert.deepEqual(calls[1].params, { request_id: draft.id, project_id: 'doc' })
    assert.deepEqual(calls[2].params, {
      session_id: 'stored', operation: 'rename', request_id: calls[2].params.request_id,
      expected_revision: 7, expected_generation: 2, payload: { title: 'New proof' },
    })
    assert.equal(calls[3].params.session_id, 'stored')
  } finally { service.close() }
})

test('first send stops on an unsafe or rejected name and reuses a confirmed name on retry', async () => {
  for (const mode of ['reserved', 'populated', 'rejected', 'wrong receipt', 'named']) {
    const { service, clients } = fixture((method, p) => {
      if (method === 'session.create') return {
        ...newSession, message_count: mode === 'populated' ? 2 : 0, revision: 1, execution_generation: 0,
        info: { title: mode === 'named' ? 'Review' : null },
      }
      if (method === 'session.mutate') {
        if (mode === 'rejected') throw Error('Title in use')
        return { session_id: 'elsewhere', operation: 'rename', revision: 2 }
      }
      if (method === 'prompt.submit') return { status: 'started', ref: { session_id: 'stored' }, admission_id: p.input_id }
      throw Error('Unexpected ' + method)
    })
    try {
      const send = service.send({ ...prompt('draft'), fresh: true, draftTitle: mode === 'reserved' ? ' BOT CHAT ' : 'Review' })
      if (mode === 'named') await send
      else await assert.rejects(send, /choose another|already has messages|title in use|confirm the new chat title/i)
      const calls = clients.flatMap(c => c.calls.map(call => call.method))
      assert.equal(calls.includes('session.create'), mode !== 'reserved')
      assert.equal(calls.includes('session.mutate'), mode === 'rejected' || mode === 'wrong receipt')
      assert.equal(calls.includes('prompt.submit'), mode === 'named')
    } finally { service.close() }
  }
})

test('a race with another HQ client adopts the winning main session', async () => {
  let created = false
  const { service, clients } = fixture((method, p) => {
    if (method === 'session.list')
      return { sessions: created ? [{ title: 'Bot Chat', session_id: 'old', resolved_id: 'stored' }] : [] }
    if (method === 'session.create') {
      created = true
      throw Error('Already created')
    }
    if (method === 'session.resume') {
      assert.equal(p.session_id, 'stored')
      return newSession
    }
    if (method === 'prompt.submit')
      return { status: 'started', ref: { session_id: p.session_id }, admission_id: 'run' }
    throw Error('Unexpected ' + method)
  })
  const receipt = await service.send(prompt('local'))
  assert.equal(receipt.sid, 'stored')
  assert.equal(clients[0].calls.filter((c) => c.method === 'prompt.submit').length, 1)
  service.close()
})
test('automatic local model previews never reach chat or replace a suggested page', () => {
  const { service, clients, events } = fixture(() => ({}))
  service.client('default')
  const page = 'http://localhost:5173/ui'
  const base = 'http://127.0.0.1:8094/v1'
  for (const url of [page, base, base + '/models']) {
    clients[0].emit('event', { session_id: 'x', type: 'preview.open', payload: { url } })
  }
  assert.deepEqual(events.filter(event => event.kind === 'preview').map(event => event.url), [page])
  service.close()
})
test('starting a sleeping profile keeps the other profile connected and rejects stale frames', async () => {
  const { service, clients, events } = fixture(() => ({ sessions: [] }))
  service.client('default')
  service.client('other')
  await service.open({ profile: 'other', connect: 'start' })
  assert(!clients[0].closed && clients[1].closed && clients[2].startRequested)
  assert.equal(clients[2].profile, 'other')
  assert.equal(service.client('default'), clients[0])
  const n = events.length
  clients[1].emit('event', { session_id: 'x', type: 'message.complete', payload: { text: 'old' } })
  assert.equal(events.length, n)
  service.close()
})
test('an initial transcript reset still recovers compact rows and a cursor reset still invalidates paging', async () => {
  const target = { profile: 'default', sid: 'stored' }
  const rows = [
    { role: 'tool', name: 'tasks_add', tool_call_id: 'saved' },
    { role: 'assistant', row_id: 4, text: 'Done' },
  ]
  const history = [
    {
      role: 'user',
      row_id: 1,
      display_kind: 'model_switch',
      content:
        '[System: The active model for this chat has changed to mock-model via provider fixture. From this point on use the new model.]',
    },
    { role: 'assistant', row_id: 2, content: '' },
    {
      role: 'tool',
      row_id: 3,
      tool_name: 'tasks_add',
      tool_call_id: 'saved',
      content: JSON.stringify({ id: 't1', rev: 3, title: 'Review colors', internal: 'DO_NOT_RENDER' }),
    },
    rows[1],
  ]
  const snapshot = {
    ...newSession,
    stored_session_id: 'stored',
    authority_epoch: 9,
    execution_generation: 1,
    revision: 20,
    replay_epoch: 'test',
    message_count: history.length,
  }
  let change = {},
    older = false
  const { service, clients } = fixture((method, params) => {
    if (method === 'session.transcript') return { rows, reset: true, next_cursor: older ? 'next' : null }
    if (method === 'session.resume')
      return params.omit_messages
        ? { ...snapshot, messages: [] }
        : { ...snapshot, stored_messages: history, messages: rows, ...change }
    throw Error(method)
  })
  try {
    const chat = await service.open(target)
    assert(!chat.reset)
    assert.equal(chat.rows[0].text, 'Model changed to mock-model · fixture')
    assert.match(chat.rows[1].result || '', /Review colors/)
    assert.doesNotMatch(JSON.stringify(chat.rows), /DO_NOT_RENDER/)
    assert.equal((await service.page('default', 'stored', 'stale')).reset, true)
    for (change of [
      { authority_epoch: 10 },
      { revision: 21 },
      { last_sequence: 1 },
      { subscription_id: 'other' },
      { execution_generation: 2 },
      { replay_epoch: 'new' },
      { stored_session_id: 'other' },
      { session_id: 'other' },
      { info: { profile_name: 'other' } },
    ]) {
      const stale = await service.open(target)
      assert.doesNotMatch(JSON.stringify(stale.rows), /Review colors|mock-model/)
    }
    older = true
    const calls = clients[0].calls.length
    assert.equal((await service.open(target)).next, 'next')
    assert.equal(clients[0].calls.slice(calls).filter((c) => c.method === 'session.resume').length, 1)
  } finally {
    service.close()
  }
})
test('equal session and request ids in different profiles remain independent', async () => {
  const { service, clients } = fixture((method) => (method === 'session.resume' ? newSession : { rows: [] }))
  const answers: string[] = []
  for (const profile of ['default', 'other']) {
    service.client(profile)
    clients.at(-1)!.emit('request', {
      id: 'same',
      method: 'approval',
      params: { session_id: 'stored', description: profile, choices: ['once', 'deny'] },
      respond: () => {
        answers.push(profile)
      },
    })
  }
  const chat = await service.open({ profile: 'other', sid: 'stored' })
  assert.deepEqual(
    chat.prompts.map((p) => p.title),
    ['other'],
  )
  const approval = {
    profile: 'other',
    sid: 'stored',
    id: 'same',
    review: promptReview(chat.prompts[0]),
    frame: chat.prompts[0].frame,
    generation: 0,
    rpc: true,
    value: 'once',
    type: 'approval' as const,
  }
  await service.answer(approval)
  await assert.rejects(service.answer(approval), /no longer pending/)
  assert.deepEqual(answers, ['other'])
  service.close()
})
test('the host restricts profile selection, service methods and display privileges', async () => {
  const { service, clients } = fixture(() => ({}))
  assert.throws(() => service.client('../outside'), /Unknown/)
  assert.throws(() => service.client('not-in-roster'), /Unknown/)
  await assert.rejects(service.rpc('default', 'unknown' as RpcName, {}), /unavailable/)
  await assert.rejects(service.rpc('default', 'profiles.describe', { name: 'other' }), /mismatch/)
  await assert.rejects(
    service.rpc('default', 'skills.manage' as RpcName, { action: 'remove' }),
    /unavailable/,
  )
  await assert.rejects(service.rpc('default', 'cron.manage', { action: 'run' }), /Unsupported/)
  await assert.rejects(service.rpc('default', 'display.status', { profile: 'other' }), /match/)
  await service.rpc('other', 'display.stop', { force: true })
  assert.deepEqual(clients[0].calls[0].params, { profile: 'other' })
  service.close()
})
test('the display socket uses only a loopback origin and the one-use display ticket', () => {
  const url = displayUrl('ws://127.0.0.1:3333/api/ws?unused=1', '/api/display/ws', 'hello + &')
  assert.equal(url.href, 'ws://127.0.0.1:3333/api/display/ws?display_ticket=hello+%2B+%26')
  assert.throws(() => displayUrl('wss://example.org', '/api/display/ws', 'ticket'))
  assert.throws(() => displayUrl('ws://127.0.0.1', '/different', 'ticket'))
  assert.equal(
    leaseOwner({ holder: 'human', viewer_hash: 'unrelated', epoch: 2, since: 1 }, 'mine'),
    'another',
  )
  assert.equal(leaseOwner(undefined, 'mine'), 'another')
})

test('agent reports and controls require an open matching conversation and reject outdated changes', async () => {
  const { service, clients } = fixture((method) => {
    if (method === 'session.resume') return { ...newSession, revision: 6, execution_generation: 3 }
    if (method === 'session.control.read') return { control: { revision: 'current', goal: { subgoals: [] } } }
    return { rows: [] }
  })
  const target = { profile: 'default', sid: 'stored' }
  await assert.rejects(service.chatReport({ ...target, name: 'context' }), /Open this/)
  await assert.rejects(
    service.sessionControl({ ...target, action: 'loop.stop', revision: 'current' }),
    /open chat/,
  )
  await assert.rejects(
    service.rpc('default', 'subagent.interrupt', { session_id: 'stored' }),
    /matching conversation/,
  )
  assert.equal(clients.length, 0)
  await service.open(target)
  await assert.rejects(service.chatReport({ ...target, profile: 'other', name: 'help' }), /Open this/)
  await assert.rejects(
    service.sessionControl({ ...target, action: 'goal.pause', revision: 'outdated' }),
    /Activity changed/,
  )
  await assert.rejects(
    service.sessionControl({ ...target, action: 'subgoal.remove', revision: 'current', args: { index: 1 } }),
    /Choose a subgoal/,
  )
  await assert.rejects(
    service.sessionChange({
      ...target,
      action: 'compress',
      focus: '',
      preview: false,
      revision: 5,
      generation: 3,
    }),
    /Preview compression again/,
  )
  assert.ok(
    !clients[0].calls.some((c) => ['session.mutate', 'session.control', 'slash.exec'].includes(c.method)),
  )
  service.close()
})

test('extension settings hide nested credentials, reject obsolete edits and limit server URLs', async () => {
  const schema = [
    { key: 'apiKey', type: 'string', value: 'hidden-value-from-test', has_value: true },
    { key: 'connection', type: 'json', value: { data: [{ accessToken: 'hidden-nested-value' }] } },
    { key: 'metadata', type: 'json', value: { type: 'test' } },
    { key: 'mode', type: 'enum', value: 'compact', choices: ['compact', 'wide'] },
  ]
  const { service, clients } = fixture((method, params) => {
    if (method === 'plugins.manage' && params.action === 'list')
      return { plugins: [{ key: 'item', name: 'test', status: 'enabled', settings_schema: schema }] }
    throw Error('Unexpected write or server connection')
  })
  const { pluginAction, mcpAction } = extensionOperations(service)
  const profile = 'default',
    key = 'item'
  const { plugin } = await pluginAction({ profile, key })
  assert.ok(!JSON.stringify(plugin).includes('hidden-value-from-test'))
  assert.ok(!JSON.stringify(plugin).includes('hidden-nested-value'))
  const change = { action: 'settings' as const, revision: plugin.revision, values: { mode: 'wide' } }
  await assert.rejects(pluginAction({ profile, key, change: { ...change, revision: 'old' } }), /changed/)
  for (const [name, value] of [
    ['apiKey', 'no'],
    ['connection', '{}'],
    ['metadata', '{"accessToken":"dummy"}'],
    ['mode', 'bogus'],
    ['other', 'bogus'],
  ]) {
    await assert.rejects(
      pluginAction({ profile, key, change: { ...change, values: { [name]: value } } }),
      /credentials|Invalid value|declared/,
    )
  }
  for (const url of [
    'http://external.example',
    'javascript:void(0)',
    'https://name:pass@example.org',
    'https://example.org/path?code=abc',
  ]) {
    await assert.rejects(
      mcpAction({ profile, name: 'demo', action: 'url', url, oauth: false }),
      /HTTPS or local HTTP/,
    )
  }
  assert.ok(clients[0].calls.every((c) => c.method === 'plugins.manage' && c.params.action === 'list'))
  service.close()
})

test('session changes reject a hidden, foreign, busy, stale or protected conversation before writing', async () => {
  const profile = 'default',
    sid = 'side'
  const row = { session_id: sid, id: sid, title: 'Studio' }
  const available = {
    revision: 7,
    execution_generation: 4,
    session_id: sid,
    info: { profile_name: profile, source: 'gui' },
  }
  for (const change of [
    { session_id: 'other' },
    { info: { profile_name: 'other' } },
    { info: { source: 'task_chat' } },
    { info: { title: 'Bot Chat' } },
    { info: { archived: true } },
    { pending: [{ status: 'queued' }] },
    { open_requests: [{ id: 1 }] },
    { running: true },
    { revision: 8 },
    { execution_generation: 5 },
    { hidden: true },
    { primary: true },
  ]) {
    const { service, clients } = fixture((method, p) => {
      if (method === 'session.list')
        return {
          sessions: p.title
            ? 'primary' in change
              ? [{ ...row, title: 'Bot Chat' }]
              : []
            : 'hidden' in change
              ? []
              : [row],
        }
      if (method === 'session.resume') return { ...available, ...change }
      throw Error('Unexpected write')
    })
    await assert.rejects(
      service.sessionAction({ profile, sid, action: 'delete', revision: 7, generation: 4 }),
      /protected|changed|hidden|Restore|Finish/,
    )
    assert.equal(
      clients[0].calls.some((c) => c.method === 'session.mutate'),
      false,
    )
    service.close()
  }
})

test('archive restore requires an archived snapshot and rewind requires the matching open chat', async () => {
  const profile = 'other',
    sid = 'side'
  let archived = false
  const { service, clients } = fixture((method, p) => {
    if (method === 'session.list') return { sessions: [] }
    if (method === 'session.resume')
      return {
        ...newSession,
        session_id: sid,
        revision: 17,
        execution_generation: 9,
        info: { source: 'gui', profile_name: profile, archived },
      }
    if (method === 'session.mutate')
      return { operation: p.operation, session_id: sid, revision: 18, execution_generation: 10 }
    throw Error('Unexpected ' + method)
  })
  const rewind = { profile, sid, action: 'rewind' as const, row: 8, revision: 17, generation: 9 }
  await assert.rejects(service.sessionAction(rewind), /Open the matching/)
  await assert.rejects(service.sessionAction({ profile, sid, action: 'restore' }), /no longer archived/)
  archived = true
  await service.sessionAction({ profile, sid, action: 'restore' })
  await assert.rejects(service.sessionAction(rewind), /active conversation/)
  archived = false
  await assert.rejects(service.sessionAction({ ...rewind, row: 0 }), /saved turn/)
  await assert.rejects(service.sessionAction({ ...rewind, profile: 'default' }), /Open the matching/)
  const result = await service.sessionAction(rewind)
  assert.deepEqual(result, { revision: 18, generation: 10 })
  const writes = clients[0].calls.filter((c) => c.method === 'session.mutate').map((c) => c.params)
  assert.equal(clients[0].profile, profile)
  assert.deepEqual(
    writes.map((p) => [p.operation, p.payload]),
    [
      ['archive', { archived: false }],
      ['rewind', { target_message_id: 8 }],
    ],
  )
  assert.ok(
    writes.every(
      (p) =>
        p.expected_revision === 17 && p.expected_generation === 9 && p.session_id === sid && p.request_id,
    ),
  )
  service.close()
})

test('only access or network denials accept a reason and replayed frames invalidate stale decisions', async () => {
  const { service, clients, events } = fixture(() => ({}))
  const profile = 'default',
    sid = 'stored'
  service.client(profile)
  const replies: unknown[] = []
  function ask(kind: string, deadline_at?: number) {
    clients[0].emit('request', {
      id: 'card',
      method: 'approval',
      params: {
        kind,
        session_id: sid,
        request_id: 'access-1',
        path: 'notes.txt',
        choices: ['once', 'deny'],
        deadline_at,
      },
      respond: (result: unknown) => {
        replies.push(result)
      },
    })
    const event = events.at(-1)
    if (event?.kind !== 'request') throw Error('Expected a request')
    const q = event.request
    return {
      profile,
      sid,
      id: q.id,
      generation: q.generation,
      frame: q.frame,
      review: promptReview(q),
      type: q.type,
      rpc: true,
      value: 'deny',
      reason: 'Use the public sample instead.',
    }
  }
  const old = ask('access')
  const latest = ask('access')
  await assert.rejects(service.answer(old), /changed/)
  await assert.rejects(service.answer({ ...latest, value: 'once' }), /reason/)
  await service.answer(latest)
  await assert.rejects(service.answer(ask('command')), /reason/)
  await assert.rejects(service.answer(ask('network', Date.now() - 500)), /expired/)
  assert.deepEqual(replies, [{ choice: 'deny', reason: 'Use the public sample instead.' }])
  service.close()
})

test('dismissal respects the reviewed request and cannot carry an answer or decide an approval', async t => {
  const { service, clients, events } = fixture(() => ({}))
  t.after(() => service.close())
  const profile = 'default', sid = 'stored'
  service.client(profile)
  const replies: unknown[] = []
  function ask(method: 'approval' | 'clarify') {
    clients[0].emit('request', {
      id: 'one', method, params: { session_id: sid, questions: [{ qid: 'time', question: 'What time?' }] },
      respond: (result: unknown) => { replies.push(result) },
    })
    const event = events.at(-1)
    if (event?.kind !== 'request') throw Error('Expected a request')
    const q = event.request
    return { profile, sid, id: q.id, frame: q.frame, type: q.type, review: promptReview(q),
      generation: q.generation, rpc: true, dismiss: true, value: '' }
  }
  await assert.rejects(service.answer(ask('approval')), /Only an unanswered question/)
  const earlier = ask('clarify')
  const active = ask('clarify')
  await assert.rejects(service.answer(earlier), /changed/)
  await assert.rejects(service.answer({ ...active, answers: { time: 'Noon' } }), /Only an unanswered question/)
  await assert.rejects(service.answer({ ...active, value: 'Noon' }), /Only an unanswered question/)
  assert.deepEqual(replies, [])
  await service.answer(active)
  await assert.rejects(service.answer(active), /no longer pending/)
  assert.deepEqual(replies, [{}])
})

test('only a capable Hermes owner receives the batch opt-in for chat turns', async t => {
  const { service, clients } = fixture((method, p) => {
    if (method === 'session.list') return { sessions: [] }
    if (method === 'session.create') return newSession
    if (method === 'prompt.submit') return { status:'started', ref:{session_id:'stored'}, admission_id:p.input_id }
    throw Error(method)
  })
  t.after(() => service.close())
  const client = service.client('default')
  await service.send(prompt('legacy'))
  Object.defineProperty(client, 'clarifyBatch', {value:true})
  await service.send({...prompt('chat'), sid:'stored'})
  await service.send({...prompt('voice'), sid:'stored', voice:true})
  const sent = clients[0].calls.filter(c => c.method === 'prompt.submit')
  assert.deepEqual(sent.map(c => c.params.clarify_batch), [undefined,true,undefined])
})

test('plain queued text keeps Hermes edit controls when the gateway supports batch questions', async t => {
  const { service, clients } = fixture((method, p) => {
    if (method === 'session.list') return { sessions: [] }
    if (method === 'session.create') return newSession
    if (method === 'prompt.submit')
      return { status:p.queued ? 'queued' : 'started', ref:{session_id:'stored'}, admission_id:p.input_id }
    throw Error(method)
  })
  t.after(() => service.close())
  Object.defineProperty(service.client('default'), 'clarifyBatch', {value:true})
  await service.send({...prompt('first'), mode:'queue'})
  await service.send({...prompt('waiting'), sid:'stored', queued:true, mode:'queue'})
  await service.send({...prompt('next'), sid:'stored', queued:true})
  await service.send({...prompt('scoped'), sid:'stored', queued:true, mode:'queue', model:{model:'test-model'}})
  const [first, waiting, next, scoped] = clients[0].calls.filter(c => c.method === 'prompt.submit').map(c => c.params)
  assert.equal(first.clarify_batch, true)
  assert.match(String(first.api_text), /use clarify/)
  for (const row of [waiting, next]) {
    assert.equal(row.queued, true)
    assert.equal(row.text, 'Hello')
    assert.equal(row.api_text, undefined)
    assert.equal(row.clarify_batch, undefined)
  }
  assert.deepEqual(scoped.model_override, {model:'test-model'})
  assert.equal(scoped.clarify_batch, true)
})

test('a batch opens only with an explanation for every decision and keeps the original wire text', t => {
  const { service, clients, events } = fixture(() => ({}))
  t.after(() => service.close())
  service.client('default')
  const ask = (second: string) => {
    clients[0].emit('request', {id:'batch', method:'clarify', params:{ session_id:'stored', questions:[
      {qid:'a',question:'The samples cost $10 each.\n\nHow many?'},
      {qid:'b',question:second},
    ]}})
    const event = events.at(-1)
    if (event?.kind !== 'request') throw Error('Expected a live question')
    return event.request
  }
  assert.equal(ask('Which day?').minimized, true)
  const text = 'The courier charges extra on weekends.\r\n\r\nWhich day?'
  const batch = ask(text)
  assert.ok(!batch.minimized)
  assert.equal(batch.questions?.[1].question, text)
})

test('native responses require the unchanged pending vault frame and a single unambiguous DNS host', async t => {
  const { service, clients, events } = fixture(() => ({}))
  t.after(() => service.close())
  const profile = 'default', sid = 'stored'
  service.client(profile)
  const replies: unknown[] = []
  const ask = (site:string, origin?:string, method = 'vault.code', deadline_at?:number) => {
    clients[0].emit('request', {
      id:'vault', method, params:{site, origin, session_id:sid, deadline_at},
      respond:(value:unknown)=>{replies.push(value)},
    })
    const event = events.at(-1)
    if (event?.kind !== 'request') throw Error('Missing test request')
    const q = event.request
    return { profile, sid, id:q.id, generation:q.generation, frame:q.frame, review:promptReview(q), type:q.type, rpc:true, value:'' }
  }
  for (const site of ['elsewhere.test@studio.example','https://studio.example/code','http://studio.example','studio.example\nOther','studio.example?foo','studio.example\u202e.example','-bad.example',''])
    assert.throws(()=>service.protectedPrompt(ask(site)), /current vault/)
  assert.throws(()=>service.protectedPrompt(ask('studio.example','https://different.example')), /current vault/)
  assert.throws(()=>service.protectedPrompt(ask('studio.example',undefined,'secret')), /current vault/)
  const a=ask('studio.example')
  assert.equal(service.protectedPrompt(a).field,'code')
  assert.throws(()=>service.protectedPrompt({...a, value:'prefilled'}), /current vault/)
  const b=ask('Studio.Example','https://studio.example/','vault.save_login')
  assert.throws(()=>service.protectedPrompt(a), /current vault/)
  await assert.rejects(service.answer({...a, value:'old'}), /changed/)
  assert.equal(service.protectedPrompt(b).site,'studio.example')
  await service.answer({...b,value:''})
  assert.deepEqual(replies,[{value:''}])
  assert.throws(()=>service.protectedPrompt(b), /current vault/)
  const expired = ask('studio.example',undefined,'vault.code',Date.now()-100)
  assert.throws(()=>service.protectedPrompt(expired), /current vault/)
})

test('a delayed attach cannot recreate a forgotten client or publish an earlier socket’s chat', async () => {
  for (const event of ['forgotten', 'reconnecting', 'close']) {
    let release!: () => void
    const reply = new Promise<void>(resolve => { release = resolve })
    const { service, clients } = fixture(async method => {
      if (method === 'session.transcript') return { rows: [] }
      if (method === 'session.resume') {
        await reply
        return newSession
      }
      throw Error(method)
    })
    const opening = service.open({ profile: 'default', sid: 'stored' })
    if (event === 'forgotten') service.forgetProfile('default')
    if (event === 'reconnecting') clients[0].emit('event', { type: 'gateway.reconnecting' })
    if (event === 'close') service.close()
    release()
    await assert.rejects(opening, /connection changed/i)
    assert.equal(clients.length, 1)
    assert.equal(service.hasChat('default', 'stored'), false)
    service.close()
  }
})

test('a delayed first chat cannot send a draft after changing accounts or reconnecting', async () => {
  for (const event of ['forgotten', 'reconnecting']) {
    let created!: () => void
    const started = new Promise<void>(resolve => { created = resolve })
    let release!: () => void
    const reply = new Promise<void>(resolve => { release = resolve })
    const { service, clients } = fixture(async method => {
      if (method === 'session.list') return { sessions: [] }
      if (method === 'session.create') {
        created()
        await reply
        return newSession
      }
      throw Error(method)
    })
    const sending = service.send(prompt('first'))
    await started
    if (event === 'forgotten') service.forgetProfile('default')
    else clients[0].emit('event', { type: 'gateway.reconnecting' })
    release()
    await assert.rejects(sending, /gateway changed/i)
    assert.equal(clients.length, 1)
    assert.equal(service.hasChat('default', 'stored'), false)
    assert.equal(clients[0].calls.at(-1)?.method, 'session.create')
    service.close()
  }
})

test('a project with a folder requires the current Bot, directory and assignment before send, including recovery', async () => {
  const project = { id: 'book', name: 'Release', key: '/Studio/Book' }
  const supplied = { ...prompt('project'), project, fresh: true }
  let path = '/Studio/Book/'
  let repeated = false
  const assigned = { cwd: '/Studio/Book', project: { id: 'book' } }
  const { service, clients } = fixture((method, params) => {
    const item = { ...project, primary_path: path }
    if (method === 'projects.list') return { projects: repeated ? [item, item] : [item] }
    if (method === 'session.create' || method === 'session.resume') return { ...newSession, info: assigned }
    if (method === 'prompt.submit') return { status: 'started', ref: { session_id: 'stored' }, admission_id: params.input_id }
    throw Error(method)
  })
  service.defaultFolder = async () => '/Wrong'
  try {
    await service.send(supplied)
    const calls = clients[0].calls
    assert.deepEqual(calls.find(c => c.method === 'session.create')?.params, {
      request_id: 'project', project_id: 'book', cwd: '/Studio/Book', cwd_explicit: true,
    })
    path = '/A different folder'
    await assert.rejects(service.send({ ...supplied, id: 'moved' }), /project folder changed/i)
    repeated = true
    await assert.rejects(service.send({ ...supplied, id: 'duplicate' }), /project changed/i)
    assert.equal(calls.filter(c => c.method === 'session.create').length, 1)
    repeated = false
    path = '/Studio/Book'
    assigned.cwd = '/Wrong'
    await assert.rejects(service.send({ ...supplied, id: 'mismatch' }), /could not confirm the project/i)
    const retry = { ...supplied, id: 'recovery', sid: 'stored', fresh: false }
    await assert.rejects(service.send(retry), /could not confirm the project/i)
    assigned.cwd = path
    assigned.project.id = 'other'
    await assert.rejects(service.send(retry), /could not confirm the project/i)
    assert.equal(calls.filter(c => c.method === 'prompt.submit').length, 1)
    assigned.project.id = 'book'
    await service.send(retry)
    assert.equal(calls.filter(c => c.method === 'prompt.submit').length, 2)
  } finally {
    service.close()
  }
})

test('compression verifies the reviewed snapshot, claims one result and never labels refusal as success', async () => {
  const target = { profile: 'default', sid: 'stored' }
  const plan = { ...target, action: 'compress' as const, focus: 'Samples' }
  const apply = { ...plan, preview: false as const, revision: 7, generation: 3 }
  let outcome: Record<string, unknown> = {}
  const { service, clients } = fixture((method, params) => {
    if (method === 'session.transcript') return { rows: [] }
    if (method === 'session.resume') return { ...newSession, revision: 7, execution_generation: 3 }
    if (method === 'session.mutate') return {
      session_id: 'stored', operation: 'compress',
      ...((params.payload as { preview: boolean }).preview ? { status: 'preview', lines: ['Keep the samples'] } : outcome),
    }
    throw Error(method)
  })
  const preview = () => service.sessionChange({ ...plan, preview: true })
  const last = () => service.commandHistory.list('default', 'stored')[0]
  try {
    await service.open(target)
    await preview()
    clients[0].emit('event', { type: 'gateway.reconnecting' })
    await assert.rejects(service.sessionChange(apply), /preview compression again/i)
    await preview()
    await assert.rejects(service.sessionChange({ ...apply, focus: 'Different' }), /preview compression again/i)
    for (const invalid of [
      {}, { status: 'preview' }, { status: 'failed' }, { status: 'unconfirmed' },
      { operation: 'branch', status: 'ok' }, { session_id: 'other', status: 'ok' },
      { revision: 7 }, { revision: 8, summary: { aborted: true } },
      { status: 'noop', summary: { blocked_by_data_policy: true } },
      { status: 'noop', summary: { refused_would_grow: true } },
    ]) {
      await preview()
      outcome = invalid
      await assert.rejects(service.sessionChange(apply))
      assert.equal(last().state, 'failed')
      assert.doesNotMatch(last().text, /completed the compression/i)
    }
    await preview()
    outcome = { status: 'noop', summary: { token_line: '300 tokens', details: 'private' } }
    const noChange = await service.sessionChange(apply)
    assert.equal(noChange.status, 'noop')
    assert.match(last().text, /unchanged[\s\S]*300 tokens/)
    assert.doesNotMatch(last().text, /private/)
    await preview()
    outcome = { revision: 8, summary: { headline: 'Changed 22 to 10', fallback_used: true, note: 'token=private' } }
    const first = service.sessionChange(apply)
    await assert.rejects(service.sessionChange(apply), /already running/)
    assert.equal((await first).notice, last().text)
    assert.match(last().text, /Changed 22 to 10[\s\S]*fallback/)
    assert.doesNotMatch(last().text, /private/)
    await assert.rejects(service.sessionChange(apply), /preview compression again/i)
  } finally {
    service.close()
  }
})

test('the main chat follows a verified canonical ID, never the first lookalike or an internal job', async () => {
  const unrelated = { id:'imported', title:'Bot Chat', source:'gui' }
  const main = { id:'root', resolved_id:'continued', root_title:'Bot Chat', title:'Later', source:'gui' }
  const job = { id:'cron_hidden', title:'Bot Chat', source:'gui' }
  const {service, clients} = fixture(() => ({sessions:[unrelated, job, main]}))
  await assert.rejects(service.send(prompt('x')), /could not confirm/)
  service.profiles.rows.get('default')!.canonical_session={id:'root',resolved_id:'continued'}
  assert.equal(await service.mainSession('default'),'continued')
  service.profiles.rows.get('default')!.canonical_session={id:'gone',resolved_id:'gone'}
  await assert.rejects(service.open({profile:'default'}),/could not confirm/)
  assert.deepEqual(clients[0].calls.map(call=>call.method),['session.list','session.list','session.list'])
  service.close()
  for(const response of [{sessions:[job]},{sessions:[{title:'Bot Chat'}]},{sessions:[],next_cursor:'next'}]){
    const other=fixture(()=>response)
    await assert.rejects(other.service.send(prompt('x')), /could not confirm/)
    assert.equal(other.clients[0].calls.length,1)
    other.service.close()
  }
})

test('a main chat lookup cannot reopen a previous profile after the account changes', async () => {
  const {service, clients} = fixture(() => ({sessions:[{id:'previous',title:'Bot Chat'}]}))
  const opening=service.open({profile:'default'})
  service.forgetProfile('default')
  await assert.rejects(opening,/connection changed/)
  assert.equal(clients.length,1)
  assert.deepEqual(clients[0].calls.map(call=>call.method),['session.list'])
  service.close()
})

test('list renames reject stale rows, changed owners, active work and responses for a different conversation', async () => {
  const sid = 'library'
  const profile = 'default'
  const title = 'Printed proof'
  const listed = { title: 'Original proof', source: 'gui', count: 4 }
  const row = { id: sid, title: listed.title, source: 'gui', message_count: listed.count, running: false }
  const snapshot = {
    ...newSession, session_id: sid, info: { profile_name: profile, title: listed.title, source: 'gui' },
    revision: 9, execution_generation: 7, message_count: listed.count,
  }
  for (const mode of ['good', 'renamed', 'stale', 'deleted', 'changed-owner', 'task', 'busy', 'disconnect', 'wrong-reply']) {
    const { service, clients } = fixture((method, params) => {
      if (method === 'session.list') {
        if (params.title || mode === 'deleted') return { sessions: [] }
        return { sessions: [mode === 'renamed' ? {...row, title: 'Elsewhere'} : row] }
      }
      if (method === 'session.resume') {
        if (mode === 'disconnect') clients[0].emit('event', {type:'gateway.reconnecting'})
        return {
          ...snapshot, running:mode === 'busy',
          info: {
            ...snapshot.info,
            profile_name: mode === 'changed-owner' ? 'other' : profile,
            title: mode === 'stale' ? 'Updated while editing' : row.title,
            task_owned: mode === 'task',
          },
        }
      }
      if (method === 'session.mutate') return {
        title, session_id: mode === 'wrong-reply' ? 'unrelated' : sid, revision: 10, operation: 'rename',
      }
      throw Error('Unexpected RPC')
    })
    const edit = service.rename({ profile, sid, title, listed })
    if (mode === 'good') assert.equal(await edit, title)
    else await assert.rejects(edit, /changed|hidden|protected|Finish|could not confirm/)
    const writes = clients[0].calls.filter((call) => call.method === 'session.mutate')
    assert.equal(writes.length, ['good','wrong-reply'].includes(mode) ? 1 : 0, mode)
    if (writes.length) {
      assert.equal(writes[0].params.expected_revision, 9)
      assert.equal(writes[0].params.expected_generation, 7)
      assert.equal(writes[0].params.session_id, sid)
    }
    service.close()
  }
})

const settledSnapshot = () => ({
  ...newSession, stored_session_id:'stored', replay_epoch:'epoch', authority_epoch:1,
  execution_generation:1, message_count:1, running:false, revision:1, info:{ profile_name:'default', source:'gui' },
})
const exactPage = (text = 'First') => ({session_id:'stored',rows:[{row_id:1,role:'user',text,timestamp:10}]})

test('background reconnect subscribes quietly and promotes live work without trusting previous rows', async t => {
  let running = false, changed = false
  const { service, clients, events } = fixture(method => {
    if (method === 'session.resume') return {
      ...settledSnapshot(), running, info: { profile_name: changed ? 'other' : 'default', source: 'gui' },
    }
    if (method === 'session.transcript') return exactPage()
    throw Error(method)
  })
  t.after(() => service.close())
  const resume = () => service.open({ profile: 'default', sid: 'stored', background: true })
  const idle = await resume()
  assert.equal(idle.subscriptionOnly, true)
  assert.equal(idle.historyToken, undefined)
  assert.ok(service.hasChat('default', 'stored'))
  assert.deepEqual(clients[0].calls.map(item => item.method), ['session.resume'])
  running = true
  const live = await resume()
  assert.equal(live.running, true)
  assert.equal(live.rows[0].text, 'First')
  changed = true
  await assert.rejects(resume(), /changed/)
  clients[0].emit('event', { type: 'gateway.reconnecting' })
  clients[0].emit('exit', null)
  assert.equal(service.hasChat('default', 'stored'), false)
  assert.deepEqual(events.filter(e => e.kind === 'connection').map(e => e.state), ['reconnecting'])
})

test('a warm transcript requires a current attach, exact replay fence, and no intervening session edit', async t => {
  let snapshot = settledSnapshot()
  let pages = 0, resumes = 0
  const {service,clients}=fixture(method=>{
    if (method==='session.resume') {resumes++; return {...snapshot}}
    if (method==='session.transcript') {pages++; return exactPage()}
    throw Error(method)
  })
  t.after(()=>service.close())
  const open=(historyToken?:string)=>service.open({profile:'default',sid:'stored',historyToken})
  const first=await open()
  assert.ok(first.historyToken)
  const reads=pages
  for(let i=0;i<25;i++) assert.equal((await open(first.historyToken)).reuseHistory,true)
  assert.equal(pages,reads)
  assert.equal(resumes,26)
  for (const changed of [{last_sequence:9},{authority_epoch:2},{execution_generation:4},
                         {revision:8},{replay_epoch:'new'},{message_count:12},{subscription_id:'replaced'}]){
    const before=await open()
    assert.ok(before.historyToken)
    snapshot={...snapshot,...changed}
    const after=await open(before.historyToken)
    assert.ok(!after.reuseHistory)
    assert.equal(after.rows[0].text,'First')
  }
  const fresh=await open()
  clients[0].emit('event',{type:'sessions.changed',session_id:'stored',payload:{}})
  assert.ok(!(await open(fresh.historyToken)).reuseHistory)
  const updated=await open()
  clients[0].emit('event',{type:'session.replay_gap',session_id:'stored',payload:{}})
  assert.ok(!(await open(updated.historyToken)).reuseHistory)
  const current=await open()
  snapshot={...snapshot,running:true}
  const running=await open(current.historyToken)
  assert.ok(!running.reuseHistory && !running.historyToken)
})

test('a page that beats resume cannot be certified by a later snapshot',async t=>{
  let release!:()=>void
  const wait=new Promise<void>(resolve=>{release=resolve})
  let pages=0
  const {service}=fixture(method=>{
    if(method==='session.resume')return wait.then(settledSnapshot)
    if(method==='session.transcript')return exactPage(++pages===1?'Stale':'Updated')
    throw Error(method)
  })
  t.after(()=>service.close())
  const open=service.open({profile:'default',sid:'stored'})
  await new Promise(resolve=>setImmediate(resolve))
  release()
  const page=await open
  assert.equal(page.rows[0].text,'Updated')
  assert.equal(pages,2)
})

test('an unverified side chat never publishes an early page on a conflicting identity', async t=>{
  const {service,events}=fixture(async method=>{
    if(method==='session.transcript')return exactPage()
    if(method==='session.resume'){
      await new Promise(resolve=>setTimeout(resolve,160))
      return {...settledSnapshot(),info:{profile_name:'other'}}
    }
    throw Error(method)
  })
  t.after(()=>service.close())
  await assert.rejects(service.open({profile:'default',sid:'stored',opening:'open-id'}),/conversation changed/)
  assert.ok(!events.some(e=>e.kind==='openingHistory'))
})

test('events during page enrichment and legacy pages cannot mint warm history tokens',async t=>{
  let identified=true
  const {service,clients}=fixture(async method=>{
    if(method==='session.resume')return settledSnapshot()
    if(method==='session.transcript'){
      if(identified)clients[0].emit('event',{type:'sessions.changed',session_id:'stored',payload:{}})
      return {...exactPage(),session_id:identified?'stored':undefined}
    }
    throw Error(method)
  })
  t.after(()=>service.close())
  assert.ok(!(await service.open({profile:'default',sid:'stored'})).historyToken)
  identified=false
  assert.ok(!(await service.open({profile:'default',sid:'stored'})).historyToken)
})

test('a confirmed rename permits only the unchanged main page to be read until the handle catches up',async t=>{
  let owner='previous', identified=true
  const {service}=fixture((method,params)=>{
    if (method==='session.resume') return {...settledSnapshot(),session_id:params.session_id,info:{profile_name:owner}}
    if (method==='session.transcript') return {...exactPage(),session_id:identified?params.session_id:undefined}
    throw Error(method)
  })
  t.after(()=>service.close())
  const prior={name:'previous',path:'/profiles/previous',canonical_session:{id:'stored',resolved_id:'stored'}}
  const next=service.profiles.rows.get('other')!
  next.canonical_session={...prior.canonical_session}
  service.profiles.rows.set(prior.name,prior)
  const open=(sid='stored')=>service.open({profile:'other',sid})
  await assert.rejects(open(),/conversation changed/)
  service.forgetProfile('previous','other')
  const chat=await open()
  assert.match(chat.readonly!,/updating the Bot handle/)
  assert.equal(chat.rows[0].text,'First')
  assert.ok(!chat.historyToken && !service.hasChat('other','stored'))
  await assert.rejects(open('elsewhere'),/conversation changed/)
  identified=false
  await assert.rejects(open(),/updating the Bot handle/)
  identified=true
  service.profiles.rows.set(prior.name,prior)
  await assert.rejects(open(),/conversation changed/)
  service.profiles.rows.delete(prior.name)
  owner='other'
  assert.ok(!(await open()).readonly)
  owner='previous'
  await assert.rejects(open(),/conversation changed/)
})

test('opening local history issues only user tickets and never waits for thumbnail I/O', async t => {
  const path = '/profiles/default/cache/documents/native-inputs/' + 'a'.repeat(64) + '/one.png'
  const { service } = fixture(method => {
    if (method === 'session.resume') return settledSnapshot()
    if (method === 'session.transcript') return exactPage('Photo\n@image:' + path)
    throw Error(method)
  })
  t.after(() => service.close())
  const previews = service.files.thumbnails!
  const resolve = t.mock.method(previews, 'resolve', () => new Promise<string>(() => {}))
  const page = await service.open({ profile: 'default', sid: 'stored' })
  const file = page.rows[0].files![0]
  assert.ok(file.thumbnail)
  assert.equal(file.url, undefined)
  assert.equal(resolve.mock.callCount(), 0)
  const short = await service.page('default', 'stored', undefined, 18)
  assert.equal(short.rows[0].files?.[0].thumbnail, undefined)
  resolve.mock.restore()
  service.profiles.rows.get('default')!.path = '/different'
  assert.equal(previews.resolve(file.thumbnail), undefined)
})

test('a message to a Bot whose service was replaced reconnects and keeps its input ID', async () => {
  for (const at of ['prompt.submit', 'session.create', 'session.resume']) {
    let refusals = 1
    const { service, clients, events } = fixture((method, p) => {
      if (method === at && refusals-- > 0) throw Error(at === 'session.resume' ? 'runtime_draining' : 'runtime_retired')
      if (method === 'prompt.submit') return { status: 'started', ref: { session_id: 'stored' }, admission_id: p.input_id }
      if (method === 'session.list') return { sessions: [] }
      return newSession
    })
    const receipt = await service.send({ ...prompt('one'), ...(at === 'session.resume' ? { sid: 'stored' } : { fresh: true }) })
    assert.deepEqual([receipt.status, receipt.run], ['started', 'one'], at)
    const kept = at === 'session.resume'
    assert.equal(clients.length, kept ? 1 : 2, at)
    assert.equal(!!clients[0].closed, !kept, at)
    const submitted = clients.flatMap((c) => c.calls).filter((c) => c.method === 'prompt.submit')
    assert.deepEqual(submitted.map((c) => c.params.input_id), at === 'prompt.submit' ? ['one', 'one'] : ['one'])
    assert.equal(events.some((e) => e.kind === 'connection' && e.state === 'offline'), !kept, at)
    service.close()
  }
})

test('a draining Bot keeps the connection that still runs another chat', async () => {
  let draining = false
  const { service, clients, events } = fixture((method, p) => {
    if (method === 'session.transcript') {
      if (draining) throw Error('runtime_draining')
      return { rows: [] }
    }
    return { ...newSession, session_id: p.session_id, running: p.session_id === 'running' }
  })
  await service.open({ profile: 'default', sid: 'running' })
  draining = true
  const opening = service.open({ profile: 'default', sid: 'stored' })
  setTimeout(() => { draining = false }, 200)
  assert.equal((await opening).sid, 'stored')
  assert.equal(clients.length, 1)
  assert.ok(!clients[0].closed && service.hasChat('default', 'running'))
  assert.ok(!events.some((e) => e.kind === 'connection' && e.state === 'offline'))
  service.close()
})

test('another refusal is never resent, and closing the window stops a waiting resend', async () => {
  const refused = fixture((method) => {
    if (method === 'prompt.submit') throw Error('invalid_params')
    return newSession
  })
  await assert.rejects(refused.service.send({ ...prompt('two'), fresh: true }), /invalid_params/)
  assert.equal(refused.clients.length, 1)
  refused.service.close()
  const restarting = fixture((method) => {
    if (method === 'prompt.submit') throw Error('runtime_draining')
    return newSession
  })
  const sending = restarting.service.send({ ...prompt('three'), fresh: true })
  sending.catch(() => {})
  await new Promise((done) => setTimeout(done, 100))
  restarting.service.close()
  const { length } = restarting.clients
  await assert.rejects(sending)
  assert.equal(restarting.clients.length, length)
})

test('a file delivered by a path in the working folder is granted and named before a reload', async () => {
  const { service, clients, events } = fixture((method) => method === 'session.transcript'
    ? { rows: [] } : { ...newSession, info: { source: 'gui', cwd: '/profiles/default/work' } })
  await service.open({ profile: 'default', sid: 'stored' })
  clients[0].emit('event', { type: 'message.complete', session_id: 'stored', payload: { text: 'Here it is.\n\nMEDIA:notes.md' } })
  const event = events.find((e) => e.kind === 'chat' && e.type === 'message.complete')
  assert.ok(event?.kind === 'chat')
  assert.deepEqual(event.payload.resolved_files, { 'notes.md': '/profiles/default/work/notes.md' })
  const { emptyThread, eventIn } = await import('../src/shared/messages')
  const next = eventIn(emptyThread('default'), event)
  assert.equal(next.rows.at(-1)?.files?.[0].path, '/profiles/default/work/notes.md')
  assert.equal(next.rows.at(-1)?.files?.[0].id, 'path:/profiles/default/work/notes.md')
  service.close()
})
