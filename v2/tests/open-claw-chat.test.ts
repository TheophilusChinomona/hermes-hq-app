import { hold } from './support/hold'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Files } from '../electron/files'
import { Uploads } from '../electron/uploads'
import { OpenClawChat } from '../electron/openClawChat'
import { Recovery } from '../electron/recovery'
import { emptyThread, eventIn } from '../src/shared/messages'
import { promptReview } from '../src/shared/questions'
import { wholeChat } from '../src/shared/transcript'
import { reviewStamp } from '../src/shared/sessionReview'
import type { DesktopEvent, Ops, Outgoing, Thread } from '../src/shared/types'

const profile = 'juniper'
const sid = 'agent:juniper:main'
const other = 'agent:juniper:weekend'
const send: Outgoing = { profile, sid, id: 'sample-1', text: 'Plan the weekend', files: [] }
const base = { profile, sid }
type Fields = Record<string, unknown>
type Hooks = Parameters<ConstructorParameters<typeof OpenClawChat>[0]>[0]
function fixture(files?: Files, scopes?: string[], methods = ['approval.resolve']) {
  const events: DesktopEvent[] = []
  const calls: { method: string; params: Fields }[] = []
  const sockets: Hooks[] = []
  const mock: Record<string, (p: Fields) => unknown> = {
    'agents.list': () => ({
      defaultId: profile,
      mainKey: 'main',
      agents: [
        { id: 'nova', name: 'Nova' },
        {
          id: profile,
          identity: { name: 'Juniper', theme: 'Organizer', avatarUrl: 'data:image/png;base64,cGhvdG8=' },
          model: { primary: 'sample/writer' },
        },
        { id: 'private-internal', kind: 'system' },
        { id: 'room:abc' },
        { id: 'constructor' },
      ],
    }),
    'sessions.list': () => ({
      sessions: [
        { key: sid, agentId: profile, updatedAt: 1710000000000, lastMessagePreview: '**Home**' },
        {
          key: other,
          sessionId: 'weekend-1',
          lifecycleRevision: 'r1',
          label: 'Weekend',
          pinned: true,
          markedUnreadAt: 1700000000000,
        },
        { key: 'agent:nova:main', agentId: 'nova', label: 'Other Bot' },
        { key: 'agent:juniper:foreign', agentId: 'nova', label: 'Wrong Bot' },
      ],
    }),
    'chat.history': () => ({
      sessionKey: sid,
      sessionId: 'backing-1',
      messages: [],
      sessionInfo: { agentId: profile, modelProvider: 'sample', model: 'writer', lifecycleRevision: 'test' },
    }),
    'chat.send': (params) => ({ status: 'started', runId: params.idempotencyKey }),
    'chat.abort': () => ({ aborted: true }),
    'sessions.create': ({ key }) => ({ key, sessionId: 'fresh-1' }),
    'sessions.patch': ({ key }) => ({ key, ok: true }),
    'models.list': () => ({
      models: [
        {
          id: 'sample/writer',
          provider: 'sample',
          reasoning: true,
          thinkingLevels: [{ id: 'off' }, { id: 'high' }],
        },
        { id: 'artist', provider: 'sample', manualSelectionAllowed: false },
        { id: 'sk-private', provider: 'unconfigured' },
      ],
    }),
    'approval.resolve': () => ({ applied: true }),
  }
  const policy = { maxPayload: 64000, attachments: { maxBytes: 20, maxImageBytes: 8 } }
  const chat = new OpenClawChat(
    (callbacks) => {
      sockets.push(callbacks)
      return {
        ready: true,
        close() {},
        connect: async () => ({ features: { methods }, policy, auth: { scopes } }),
        async request(method, params = {}) {
          calls.push({ method, params })
          if (!mock[method]) throw Error('Unexpected call ' + method)
          return mock[method](params)
        },
      }
    },
    (event) => events.push(event),
    files,
  )
  const event = (name: string, payload: Fields) => sockets.at(-1)!.onEvent(name, payload)
  const frame = (state: string, fields: Fields = {}) =>
    event('chat', { state, sessionKey: sid, runId: send.id, ...fields })
  const drain = (thread: Thread) =>
    events
      .splice(0)
      .reduce((t, event) => (event.kind === 'chat' && event.sid === t.sid ? eventIn(t, event) : t), thread)
  return { chat, mock, calls, events, sockets, event, frame, drain, policy }
}

test('Agent roster, avatar and primary previews stay scoped and share one session list', async () => {
  const { chat, calls, mock } = fixture()
  const bots = await chat.roster({})
  assert.deepEqual(
    bots.map((b) => b.id),
    [profile, 'nova'],
  )
  const [bot] = bots
  assert.equal(bot.name, 'Juniper')
  assert.equal(bot.primary, true)
  assert.equal(bot.pinned, true)
  assert.equal(bot.description, 'Organizer')
  assert.equal(bot.model, 'writer')
  assert.equal(bot.provider, 'sample')
  assert.equal(bot.session, sid)
  assert.equal(bot.photo, true)
  assert.equal(bot.preview, 'Home')
  assert.equal((await chat.preview({ profile })).lastActive, 1710000000000)
  assert.deepEqual(await chat.rpc(profile, 'profiles.get_asset', { asset: 'avatar', name: profile }), {
    data: 'data:image/png;base64,cGhvdG8=',
    found: true,
  })
  assert.equal(calls.filter((c) => c.method === 'sessions.list').length, 1)
  await assert.rejects(chat.rpc('nova', 'profiles.get_asset', { asset: 'avatar', name: profile }))
  await assert.rejects(chat.rpc(profile, 'cron.manage', { action: 'run' }))
  await assert.rejects(chat.open({ profile: 'nova', sid }))
  await assert.rejects(chat.open({ profile: 'unknown' }))
  assert.ok(!calls.some((c) => c.method === 'chat.history'))
  mock['chat.history'] = () => ({ sessionKey: 'agent:nova:main', messages: [] })
  await assert.rejects(chat.open({ profile }), /changed/)
  assert.equal(chat.hasChat(profile, sid), false)
  await assert.rejects(chat.send(send))
})

test('Directory mode requests compact metadata only and discards unsolicited previews', async () => {
  const { chat, calls } = fixture()
  const [bot] = await chat.roster({}, true)
  assert.equal(bot.lastActive, 1710000000000)
  assert.equal(bot.preview, '')
  assert.deepEqual(calls.find((c) => c.method === 'sessions.list')?.params, {
    limit: 300,
    includeGlobal: true,
    rowMode: 'compact',
    includeDerivedTitles: false,
    includeLastMessage: false,
    includeActivitySummary: false,
  })
  assert.equal((await chat.preview({ profile })).preview, 'Home')
  assert.equal((await chat.sessions({ profile })).sessions[0].source, 'OpenClaw')
})

test('The shared Bots list asks a closed gateway for last messages in the same single read', async () => {
  const { chat, calls } = fixture()
  const [bot] = await chat.roster({}, 'words')
  assert.equal(bot.preview, 'Home')
  const lists = calls.filter((c) => c.method === 'sessions.list')
  assert.equal(lists.length, 1)
  assert.equal(lists[0].params.includeLastMessage, true)
})

test('The latest authenticated socket owns every tab and old disconnects or callbacks are ignored', async () => {
  const { chat, events, sockets, mock } = fixture()
  await chat.roster()
  mock['chat.history'] = ({ sessionKey }) => ({ sessionKey, messages: [] })
  const one = await chat.open(base)
  await chat.open({ profile: 'nova' })
  chat.close()
  assert.equal(chat.hasProfile(profile), false)
  await chat.roster()
  assert.equal(sockets.length, 2)
  assert.deepEqual(events.splice(0), [
    { kind: 'connection', state: 'online', profile },
    { kind: 'connection', state: 'online', profile: 'nova' },
  ])
  await assert.rejects(chat.send(send), /changed/)
  const two = await chat.open(base)
  assert.notEqual(one.epoch, two.epoch)
  sockets[0].onEvent('chat', { state: 'final', sessionKey: sid, runId: 'old', message: 'old' })
  sockets[0].onGap()
  sockets[0].onClose()
  assert.deepEqual(events, [])
  assert.equal(chat.hasChat(profile, sid), true)
  assert.equal((await chat.send(send)).status, 'started')
})

test('A read-only or explicitly unscoped grant allows history but no writes or actionable approvals', async () => {
  for (const scopes of [[], ['operator.read']]) {
    const { chat, event, calls, events } = fixture(undefined, scopes)
    const [primary, secondary] = await chat.roster()
    assert.equal(primary.gatewayReadOnly, true)
    assert.equal(secondary.gatewayReadOnly, undefined)
    const page = await chat.sessions({ profile })
    assert.match((await chat.open(base)).readonly!, /read-only/)
    await assert.rejects(chat.send(send), /read-only/)
    await assert.rejects(chat.send({ ...send, fresh: true, sid: undefined }), /read-only/)
    await assert.rejects(
      chat.sessionAction({ profile, sid: other, action: 'pin', listed: reviewStamp(page.sessions[1]) }),
      /read-only/,
    )
    event('exec.approval.requested', {
      sessionKey: sid,
      id: 'approve',
      request: { command: 'echo sample' },
      expiresAtMs: Date.now() + 60000,
    })
    assert.deepEqual(events, [])
    assert.ok(calls.every((c) => ['agents.list', 'sessions.list', 'chat.history'].includes(c.method)))
  }
  for (const scope of ['operator.sessions.write', 'operator.admin']) {
    const { chat } = fixture(undefined, [scope])
    assert.equal((await chat.roster())[0].gatewayReadOnly, false)
    assert.equal((await chat.open(base)).readonly, undefined)
    assert.equal((await chat.send(send)).status, 'started')
  }
})

test('Remote project search requires a gateway write grant when scopes are advertised', async () => {
  for (const [scopes, expected] of [
    [undefined, true], [[], false], [['operator.read'], false], [['operator.sessions.write'], false],
    [['operator.write'], true], [['operator.admin'], true],
  ] as [string[] | undefined, boolean][]) {
    const { chat } = fixture(undefined, scopes, ['projects.searchRemote'])
    await chat.roster()
    assert.equal(chat.catalogs?.projects, expected)
    chat.close()
  }
})

test('Chat history separates literal user text, model-only blocks, tools, attachments and physical offsets', async () => {
  const { chat, calls, mock } = fixture()
  await chat.roster()
  mock['chat.history'] = () => ({
    sessionKey: sid,
    sessionId: 'history',
    messages: [
      { role: 'system', content: 'private' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'NO_REPLY' },
          { type: 'image', mimeType: 'image/png', data: 'cGhvdG8=' },
          { type: 'image_url', image_url: { url: 'https://private.example' } },
        ],
      },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', text: 'private' },
          { type: 'toolCall', name: 'read', id: 'read-1', arguments: { file: 'menu.md' } },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'read-1',
        isError: true,
        content: [{ type: 'text', text: 'Missing menu' }],
      },
      { role: 'assistant', content: 'private', openclawDisplayContent: '[[reply_to_current]] All set' },
      { role: 'assistant', channel: 'analysis', content: 'private' },
      { role: 'assistant', content: '<think>private</think>Done' },
    ],
    totalMessages: 17,
    nextOffset: 11,
    hasMore: true,
  })
  const opened = await chat.open({ profile })
  assert.deepEqual(
    opened.rows.map((m) => m.role),
    ['user', 'tool', 'assistant', 'assistant'],
  )
  assert.equal(opened.rows[0].text, 'NO_REPLY')
  assert.equal(opened.rows[0].files?.[0].url, 'data:image/png;base64,cGhvdG8=')
  assert.equal(opened.rows[0].files?.[1].url, undefined)
  assert.match(opened.rows[1].args!, /menu.md/)
  assert.equal(opened.rows[1].result, 'Missing menu')
  assert.equal(opened.rows[1].toolFailed, true)
  assert.equal(opened.rows[2].text, 'All set')
  assert.equal(opened.rows[3].text, 'Done')
  assert.doesNotMatch(JSON.stringify(opened), /private/)
  assert.equal(opened.next, '11')
  mock['chat.history'] = () => ({
    sessionKey: sid,
    sessionId: 'history',
    messages: [{ role: 'user', content: 'Older' }],
  })
  const page = await chat.history({ ...base, cursor: opened.next })
  assert.equal(page.rows[0].text, 'Older')
  assert.equal(calls.at(-1)?.params.offset, 11)
  mock['chat.history'] = () => ({ sessionKey: sid, sessionId: 'new-owner', messages: [] })
  await assert.rejects(chat.history({ ...base, cursor: '12' }), /changed/)
  await assert.rejects(chat.history({ ...base, cursor: '-1' }))
})

test('an export of a listed OpenClaw chat reads every page of its history, oldest first', async () => {
  const { chat, mock } = fixture()
  await chat.roster()
  const all = Array.from({ length: 130 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'Line ' + i }))
  mock['chat.history'] = ({ offset, limit }) => {
    const skip = Number(offset ?? 0), take = Math.min(Number(limit ?? 50), 50)
    const end = all.length - skip, messages = all.slice(Math.max(0, end - take), end)
    return { sessionKey: other, sessionId: 'weekend-1', messages, totalMessages: all.length, nextOffset: skip + messages.length, hasMore: skip + messages.length < all.length }
  }
  const opened = await chat.open({ profile, sid: other })
  assert.ok(opened.next)
  const rows = await wholeChat(opened, (cursor) => chat.history({ profile, sid: other, cursor }), () => true)
  assert.deepEqual(rows.map((row) => row.text), all.map((row) => row.content))
})

test('history keeps OpenClaw media names without granting access to remote links or hidden files', async () => {
  const { chat, mock } = fixture()
  await chat.roster()
  const media = [
    {
      fileName: 'colors.txt',
      kind: 'document',
      contentType: 'text/plain',
      url: 'media://inbound/private',
      sizeBytes: 19,
      hydrationSuppressed: true,
    },
  ]
  mock['chat.history'] = () => ({
    sessionKey: sid,
    messages: [
      { role: 'user', content: 'Which color?', __openclaw: { media } },
      {
        role: 'assistant',
        content: [
          {
            type: 'attachment',
            attachment: {
              fileName: 'finish.pdf',
              contentType: 'application/pdf',
              url: 'file:///private/finish.pdf',
            },
          },
        ],
      },
      { role: 'assistant', content: 'private', openclawDisplayContent: '', __openclaw: { media } },
    ],
  })
  const { rows } = await chat.open(base)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].files?.[0].name, 'colors.txt')
  assert.equal(rows[0].files?.[0].bytes, 19)
  assert.equal(rows[0].files?.[0].cached, true)
  assert.equal(rows[1].files?.[0].name, 'finish.pdf')
  assert.doesNotMatch(JSON.stringify(rows), /private|media:\/\/|file:\/\//)
})

test('HQ chat reducer sees one streaming reply across partial text, replacements, tool steps and replayed frames', async () => {
  const { chat, calls, frame, event, drain, events } = fixture()
  await chat.roster()
  let thread = { ...emptyThread(profile), ...(await chat.open({ profile })) }
  const receipt = await chat.send(send)
  assert.equal(receipt.status, 'started')
  assert.deepEqual(calls.at(-1)?.params, {
    sessionKey: sid,
    sessionId: 'backing-1',
    agentId: profile,
    message: send.text,
    idempotencyKey: send.id,
    deliver: false,
  })
  event('agent', {
    runId: send.id,
    stream: 'tool',
    data: { phase: 'start', toolCallId: 'call', name: 'read', args: { file: 'list.txt' } },
  })
  event('agent', {
    runId: send.id,
    stream: 'tool',
    data: { phase: 'result', toolCallId: 'call', result: { content: [{ type: 'text', text: 'Found' }] } },
  })
  frame('delta', { seq: 1, deltaText: '[[reply_to:abc' })
  frame('delta', { seq: 2, deltaText: ']] One' })
  frame('delta', { seq: 2, deltaText: 'REPLAY' })
  thread = drain(thread)
  assert.equal(thread.running, true)
  assert.equal(thread.rows[0].result, 'Found')
  assert.equal(thread.rows[1].text, 'One')
  frame('delta', {
    seq: 3,
    deltaText: '!',
    message: {
      content: [
        { type: 'thinking', text: 'private' },
        { type: 'text', text: 'One more!' },
      ],
    },
  })
  thread = drain(thread)
  assert.equal(thread.rows[1].text, 'One more!')
  frame('delta', { seq: 4, replace: true, deltaText: 'Complete' })
  thread = drain(thread)
  assert.equal(thread.rows[1].text, 'Complete')
  frame('final', { usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } })
  thread = drain(thread)
  assert.equal(thread.running, false)
  assert.equal(thread.usage?.total, 7)
  assert.equal(thread.rows.length, 2)
  frame('final', { message: 'Duplicate' })
  frame('delta', { seq: 6, deltaText: 'Late' })
  assert.deepEqual(events, [])
})

test('Snapshots after a tool append only new words and never reveal model-only deltas', async () => {
  const { chat, frame, event, events, drain } = fixture()
  await chat.roster()
  let thread = { ...emptyThread(profile), ...(await chat.open(base)) }
  await chat.send(send)
  frame('delta', { seq: 1, deltaText: '[[reply_to_cur' })
  assert.ok(!events.some((e) => e.kind === 'chat' && e.type === 'message.delta'))
  frame('delta', { seq: 2, deltaText: 'rent]] Checking' })
  event('agent', {
    runId: send.id,
    stream: 'tool',
    data: { phase: 'start', toolCallId: 'read1', name: 'read' },
  })
  frame('delta', { seq: 3, message: { content: 'Checking\nFound one' } })
  thread = drain(thread)
  assert.deepEqual(
    thread.rows.filter((row) => row.role === 'assistant').map((row) => row.text),
    ['Checking', 'Found one'],
  )
  frame('delta', {
    seq: 4,
    replace: true,
    deltaText: 'private',
    message: { content: 'private', openclawDisplayContent: [] },
  })
  frame('delta', {
    seq: 5,
    deltaText: 'private',
    message: { content: [{ type: 'thinking', text: 'private' }] },
  })
  frame('final', { message: { content: 'private', openclawDisplayContent: null } })
  assert.doesNotMatch(JSON.stringify(events), /private/)
  thread = drain(thread)
  assert.deepEqual(
    thread.rows.filter((row) => row.role === 'assistant').map((row) => row.text),
    ['Checking'],
  )
  assert.equal(thread.running, false)
})

test('History supersedes an old run and rejects stale and cross-agent frames before Stop', async () => {
  const { chat, calls, frame, event, mock, events } = fixture()
  await chat.roster()
  const opened = await chat.open(base)
  const receipt = await chat.send(send)
  mock['chat.history'] = () => ({
    sessionKey: sid,
    sessionId: 'backing-1',
    messages: [],
    sessionInfo: { hasActiveRun: true, activeRunIds: ['new-run'] },
  })
  const updated = await chat.open(base)
  assert.notEqual(updated.generation, opened.generation)
  assert.notEqual(updated.generation, receipt.generation)
  events.length = 0
  frame('final', { message: 'late' })
  frame('delta', { runId: 'new-run', agentId: 'nova', deltaText: 'wrong owner' })
  frame('delta', { runId: 'new-run', sessionId: 'backing-2', deltaText: 'wrong backing' })
  event('agent', {
    runId: 'new-run',
    stream: 'tool',
    data: { phase: 'start', agentId: 'nova', toolCallId: 'tool' },
  })
  assert.deepEqual(events, [])
  await assert.rejects(
    chat.rpc(profile, 'session.interrupt', { session_id: sid, execution_generation: receipt.generation }),
    /changed/,
  )
  await chat.rpc(profile, 'session.interrupt', { session_id: sid, execution_generation: updated.generation })
  assert.equal(calls.at(-1)?.params.runId, 'new-run')
  mock['chat.history'] = () => ({ sessionKey: sid, messages: [], sessionInfo: { hasActiveRun: false } })
  assert.equal((await chat.open(base)).running, false)
  frame('delta', { runId: 'new-run', deltaText: 'old' })
  assert.deepEqual(events, [])
})

test('Restoring in-flight text supports Stop only for the reviewed generation and session', async () => {
  const { chat, frame, calls, mock, drain } = fixture()
  await chat.roster()
  mock['chat.history'] = () => ({
    sessionKey: sid,
    messages: [],
    sessionInfo: { hasActiveRun: true },
    inFlightRun: { runId: send.id, text: 'Writing' },
  })
  const opened = await chat.open(base)
  let thread = drain({ ...emptyThread(profile), ...opened })
  frame('delta', { seq: 1, message: { content: 'Writing now' } })
  thread = drain(thread)
  assert.equal(thread.rows[0].text, 'Writing now')
  await assert.rejects(chat.send(send), /Wait/)
  await assert.rejects(
    chat.rpc(profile, 'session.interrupt', { session_id: sid, execution_generation: opened.generation + 1 }),
  )
  await assert.rejects(
    chat.rpc('nova', 'session.interrupt', { session_id: sid, execution_generation: opened.generation }),
  )
  await chat.rpc(profile, 'session.interrupt', { session_id: sid, execution_generation: opened.generation })
  assert.deepEqual(calls.at(-1), {
    method: 'chat.abort',
    params: { sessionKey: sid, agentId: profile, runId: send.id },
  })
  frame('aborted', {})
  thread = drain(thread)
  assert.equal(thread.rows.at(-1)?.text, 'Stopped')
  assert.equal(thread.running, false)
  assert.equal((await chat.open(base)).running, false)
})

test('Early terminal events cannot be reopened by a late send ack. Raw error details stay private', async () => {
  const { chat, frame, mock, events } = fixture()
  await chat.roster()
  await chat.open(base)
  mock['chat.send'] = () => {
    frame('error', { errorKind: 'rate_limit', errorMessage: 'private credential' })
    return { runId: send.id, status: 'started' }
  }
  const receipt = await chat.send(send)
  assert.equal(receipt.status, 'terminal')
  assert.doesNotMatch(JSON.stringify(events), /private/)
  assert.match(JSON.stringify(events), /rate limit/)
  assert.equal((await chat.open(base)).running, false)
})

test('New chat uses a stable HQ key, persists model choice at creation, and rejects misrouted confirmations', async () => {
  const { chat, calls, mock } = fixture()
  await chat.roster()
  const message = { ...send, sid: undefined, fresh: true, model: { provider: 'sample', model: 'writer' } }
  const expected = 'agent:juniper:hq-sample-1'
  let assigned = ''
  const receipt = await chat.send(message, (id) => {
    assigned = id
  })
  assert.equal(receipt.sid, expected)
  assert.equal(assigned, expected)
  assert.deepEqual(calls.at(-2), {
    method: 'sessions.create',
    params: { agentId: profile, key: expected, model: 'sample/writer', idempotencyKey: send.id },
  })
  assert.equal(calls.at(-1)?.params.sessionKey, expected)
  assert.equal(calls.at(-1)?.params.sessionId, 'fresh-1')
  mock['sessions.create'] = () => ({ key: 'agent:nova:hq-another' })
  await assert.rejects(chat.send({ ...message, id: 'another' }), /changed/)
  assert.equal(calls.filter((c) => c.method === 'chat.send').length, 1)
})

test('Session list ownership, native mutation guards, model catalog and reasoning levels', async () => {
  const { chat, calls } = fixture()
  await chat.roster()
  const page = await chat.sessions({ profile })
  assert.deepEqual(
    page.sessions.map((row) => row.id),
    [sid, other],
  )
  assert.deepEqual(
    (await chat.sessions({ profile, scope: 'unread' })).sessions.map((row) => row.id),
    [other],
  )
  await chat.sessionAction({ profile, sid: other, action: 'unpin', listed: reviewStamp(page.sessions[1]) })
  assert.deepEqual(calls.at(-1)?.params, {
    agentId: profile,
    key: other,
    expectedSessionId: 'weekend-1',
    expectedLifecycleRevision: 'r1',
    pinned: false,
  })
  await assert.rejects(chat.sessionAction({ profile, sid: other, action: 'prepareDelete' }))
  await assert.rejects(chat.rename({ ...base, title: 'Renamed primary' }))
  await chat.rename({ profile, sid: other, title: 'Renamed' })
  assert.equal(calls.at(-1)?.params.label, 'Renamed')
  const opened = await chat.open(base)
  const choice = {
    ...base,
    generation: opened.generation,
    revision: opened.revision!,
    action: 'model' as const,
    provider: 'sample',
    model: 'writer',
  }
  const result = await chat.rpc(profile, 'model.options', { session_id: sid })
  assert.ok('providers' in result && result.providers)
  assert.deepEqual(result.providers[0].capabilities?.writer.reasoning_efforts, ['none', 'high'])
  assert.doesNotMatch(JSON.stringify(result), /sk-private/)
  await assert.rejects(chat.modelChange({ ...choice, model: 'artist' }))
  await assert.rejects(chat.modelChange({ ...choice, effort: 'xhigh' }))
  await chat.modelChange({ ...choice, effort: 'none' })
  assert.deepEqual(calls.at(-1)?.params, {
    agentId: profile,
    key: sid,
    model: 'sample/writer',
    thinkingLevel: 'off',
    expectedSessionId: 'backing-1',
    expectedLifecycleRevision: 'test',
  })
  await assert.rejects(chat.modelChange(choice), /changed/)
})

test('Attachment sends use only file grants, honor gateway limits, and revalidate original bytes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-openclaw-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = new Files(dir, true)
  const { chat, calls, frame } = fixture(files)
  const path = join(dir, 'menu.txt')
  writeFileSync(path, 'Sample')
  const picked = await files.pick(path)
  await chat.roster()
  await chat.open(base)
  const message = { ...send, files: [{ ...picked, name: 'forged.txt', path: '/never-read', bytes: 100 }] }
  await chat.send(message)
  assert.deepEqual(calls.at(-1)?.params.attachments, [
    {
      type: 'file',
      origin: 'file',
      sizeBytes: 6,
      fileName: 'menu.txt',
      mimeType: 'text/plain',
      content: 'U2FtcGxl',
    },
  ])
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /never-read|forged|hq-openclaw-/)
  frame('final', { message: 'Done' })
  writeFileSync(path, 'Changed')
  await assert.rejects(chat.send(message), /changed|Choose/)
  writeFileSync(join(dir, 'photo.png'), 'sample photo')
  await assert.rejects(chat.send({ ...send, files: [await files.pick(join(dir, 'photo.png'))] }), /too large/)
  assert.equal(calls.filter((call) => call.method === 'chat.send').length, 1)
})

test('A voice memo sends its words from the grant, and the recording only when it fits', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-openclaw-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = new Files(dir, true)
  const { chat, calls, frame, policy } = fixture(files)
  await chat.roster()
  await chat.open(base)
  const sent = () => calls.filter((call) => call.method === 'chat.send')
  const sound = new Uint8Array(12).buffer
  const memo = await files.memo(sound, { transcript: 'Print the blue proof', seconds: 1 })
  const forged = { ...memo, memo: { transcript: 'Something else' } }
  await chat.send({ ...send, text: 'By Friday', files: [forged] })
  assert.equal(sent()[0].params.message, 'Print the blue proof\n\nBy Friday')
  assert.deepEqual((sent()[0].params.attachments as Fields[]).map((a) => [a.mimeType, a.fileName, a.sizeBytes]), [
    ['audio/wav', 'voice-memo.wav', 12],
  ])
  frame('final', { message: 'Done' })
  policy.attachments.maxBytes = 4
  await chat.send({ ...send, id: 'sample-2', text: '', files: [memo] })
  assert.equal(sent()[1].params.message, 'Print the blue proof')
  assert.equal(sent()[1].params.attachments, undefined)
  frame('final', { runId: 'sample-2', message: 'Done' })
  const silent = await files.memo(sound, { transcript: '(No speech detected)' })
  await assert.rejects(chat.send({ ...send, id: 'sample-3', text: '', files: [silent] }), /too large/)
  assert.equal(sent().length, 2)
})

test('Delivery stays uncertain across disconnect until the matching gateway receipt and never auto-sends', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-openclaw-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  }
  const journal = new Recovery(dir, cipher, () => profile)
  const { chat, mock, calls, sockets, events } = fixture()
  await chat.roster()
  await chat.open(base)
  mock['chat.send'] = () => {
    sockets[0].onClose()
    throw Object.assign(Error('Lost'), { code: 'CONNECTION_LOST' })
  }
  const result = await journal.track(
    send,
    (assign) => chat.send(send, assign),
    () => assert.fail(),
  )
  assert.equal(result.status, 'unknown')
  assert.ok(
    events.some(
      (event) => event.kind === 'connection' && event.profile === 'default' && event.state === 'offline',
    ),
  )
  assert.equal(chat.hasChat(profile, sid), false)
  await chat.roster({ restart: true })
  assert.equal(sockets.length, 2)
  mock['chat.history'] = () => ({
    sessionKey: sid,
    messages: [{ role: 'user', content: send.text }],
    inputReceipts: [{ runId: 'other', state: 'consumed' }],
  })
  assert.equal((await chat.review(journal, base)).waiting[0].payload.id, send.id)
  mock['chat.history'] = () => ({
    sessionKey: sid,
    messages: [],
    inputReceipts: [{ runId: send.id, state: 'consumed' }],
  })
  assert.equal(await chat.check(journal, { profile, id: send.id }), 'accepted')
  assert.deepEqual(journal.list(), [])
  const other = { ...send, id: 'second-turn' }
  await journal.track(
    other,
    async (assign) => {
      assign(sid, other.text)
      return { sid, run: other.id, status: 'unknown' }
    },
    () => assert.fail(),
  )
  mock['chat.history'] = () => ({
    sessionKey: sid,
    messages: [{ role: 'user', content: other.text, __openclaw: { idempotencyKey: other.id + ':user' } }],
  })
  assert.equal(await chat.check(journal, { profile, id: other.id }), 'accepted')
  assert.deepEqual(journal.list(), [])
  assert.equal(calls.filter((c) => c.method === 'chat.send').length, 1)
})

test('Even a matching live command is review-only in HQ', async () => {
  const { chat, event, calls, events, sockets } = fixture()
  await chat.roster()
  await chat.open(base)
  await chat.send(send)
  const request = {
    sessionKey: sid,
    id: 'ask-1',
    expiresAtMs: Date.now() + 60000,
    request: {
      command: 'echo sample',
      agentId: profile,
      allowedDecisions: ['allow-once', 'allow-always', 'deny'],
    },
  }
  event('exec.approval.requested', { ...request, sessionKey: other })
  event('exec.approval.requested', { ...request, expiresAtMs: Date.now() - 1 })
  assert.equal(events.filter((e) => e.kind === 'request').length, 0)
  event('exec.approval.requested', request)
  const first = events.find((e) => e.kind === 'request')
  assert.ok(first?.kind === 'request')
  const q = first.request
  assert.deepEqual(q.choices, [])
  const answer: Ops['answer'][0] = {
    ...base,
    id: q.id,
    type: q.type,
    review: promptReview(q),
    frame: q.frame,
    generation: q.generation,
    value: 'once',
    rpc: q.rpc,
  }
  for (const invalid of [
    { profile: 'nova' },
    { sid: other },
    { frame: 'other' },
    { review: 'different' },
    { generation: 99 },
    { value: 'always' },
  ])
    await assert.rejects(chat.answer({ ...answer, ...invalid }))
  await assert.rejects(chat.answer(answer), /respond in OpenClaw/)
  assert.equal(calls.some(c=>c.method==='approval.resolve'),false)
  event('exec.approval.requested', { ...request, id: 'ask-2' })
  sockets[0].onGap()
  assert.equal((await chat.open(base)).prompts.length, 0)
  assert.equal(calls.filter((c) => c.method === 'approval.resolve').length, 0)
})

test('Withdrawing the last approval choice invalidates an already displayed prompt', async () => {
  const { chat, event, calls, events } = fixture()
  await chat.roster()
  await chat.open(base)
  const item = { sessionKey: sid, id: 'revoked', expiresAtMs: Date.now() + 60000, request: { command: 'echo demo' } }
  event('exec.approval.requested', item)
  const first = events.find((e) => e.kind === 'request')
  assert.ok(first?.kind === 'request')
  const q = first.request
  event('exec.approval.requested', { ...item, presentation: { allowedDecisions: [] } })
  await assert.rejects(chat.answer({
    ...base, id: q.id, type: q.type, review: promptReview(q), frame: q.frame,
    generation: q.generation, value: 'once', rpc: q.rpc,
  }), /respond in OpenClaw/)
  assert.equal((await chat.open(base)).prompts.length, 0)
  assert.ok(!calls.some((call) => call.method === 'approval.resolve'))
})

test('a read receipt cannot erase a newer unread mark from another device', async () => {
  const { chat, calls, mock } = fixture()
  await chat.roster()
  const page = await chat.sessions({ profile })
  const listed = reviewStamp(page.sessions[1])
  const read = { profile, sid: other, action: 'read' as const, listed }
  mock['sessions.list'] = () => ({
    sessions: [{ key: other, label: 'Weekend', markedUnreadAt: 1800000000000 }],
  })
  await chat.sessions({ profile })
  mock['sessions.patch'] = () => ({ ok: true, applied: false, key: other })
  await assert.rejects(chat.sessionAction(read), /changed/)
  assert.equal(calls.at(-1)?.params.expectedMarkedUnreadAt, 1700000000000)
  assert.equal(calls.at(-1)?.params.unread, false)
})

test('OpenClaw strips repeated and split reply directives and keeps trailing machine context out of history', async () => {
  const { chat, mock, frame, drain } = fixture()
  await chat.roster()
  mock['chat.history'] = () => ({
    sessionKey: sid,
    messages: [
      { role:'user', content:'Can you check?\n<memory-context>private</memory-context>' },
      { role:'assistant', content:'[[reply_to_current]] Yes [[reply_to: last]] I can.' },
      { role:'assistant', content:'All [[ REPLY_TO_CURRENT ]] done.' },
      { role:'assistant', content:'MEDIA:/tmp/fictional/photo.png' },
    ],
  })
  const opened = await chat.open(base)
  assert.deepEqual(opened.rows.map(r=>r.text), ['Can you check?', 'Yes I can.', 'All done.', 'photo.png'])
  assert.equal(opened.rows.at(-1)?.files, undefined)
  let thread = { ...emptyThread(profile), ...opened }
  await chat.send(send)
  frame('delta', { seq: 1, deltaText: 'First [[reply_to_c' })
  thread = drain(thread)
  assert.equal(thread.rows.at(-1)?.text.trim(), 'First')
  frame('delta', { seq: 2, deltaText: 'urrent]] next [[reply_to:fiction]] last.' })
  frame('final', { seq: 3 })
  thread = drain(thread)
  assert.equal(thread.rows.at(-1)?.text, 'First next last.')
})

test('hidden terminal events settle only the matching run and cannot leave a draft reply or an attachment', async () => {
  for (const state of ['final', 'error', 'aborted']) {
    const { chat, frame, events, drain } = fixture()
    await chat.roster()
    let thread = { ...emptyThread(profile), ...(await chat.open(base)) }
    const hidden = { modelOnly: true, message: 'private MEDIA:/tmp/hidden.png' }
    frame(state, { ...hidden, runId: 'unknown' })
    assert.equal(events.length, 0)
    await chat.send(send)
    frame('delta', { seq: 1, deltaText: 'Temporary' })
    thread = drain(thread)
    assert.equal(thread.rows.at(-1)?.text, 'Temporary')
    frame(state, { ...hidden, agentId: 'nova' })
    frame(state, { ...hidden, runId: 'other' })
    frame(state, { ...hidden, sessionId: 'other' })
    frame(state, { ...hidden, sessionKey: other })
    assert.deepEqual(events, [])
    frame(state, hidden)
    assert.doesNotMatch(JSON.stringify(events), /private|hidden\.png/)
    thread = drain(thread)
    assert.equal(thread.running, false)
    assert.ok(thread.rows.every((row) => !row.files?.length && !row.pending && row.role !== 'assistant'))
    assert.equal(thread.segmentBuffer, undefined)
    frame('delta', { seq: 3, deltaText: 'late' })
    assert.deepEqual(events, [])
    assert.equal((await chat.send({ ...send, id: 'next' })).status, 'started')
  }
})

test('an early hidden completion cannot be reopened by the send acknowledgement', async () => {
  const { chat, mock, frame, events } = fixture()
  await chat.roster()
  await chat.open(base)
  mock['chat.send'] = () => {
    frame('final', { message: { modelOnly: true, content: 'private' } })
    return { runId: send.id, status: 'started' }
  }
  assert.equal((await chat.send(send)).status, 'terminal')
  assert.doesNotMatch(JSON.stringify(events), /private/)
})

test('OpenClaw honors projected blocks, snapshots, restored runs and hidden attachment metadata', async () => {
  const { chat, mock, frame, events, drain } = fixture()
  await chat.roster()
  mock['chat.history'] = () => ({
    sessionKey: sid,
    inFlightRun: { runId: send.id, text: 'private', openclawDisplayContent: '' },
    messages: [
      { role: 'assistant', text: 'private', display_content: '' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'private', openclawDisplayContent: '' },
          {
            type: 'text',
            text: 'private',
            openclawDisplayContent: [{ type: 'text', text: 'Public answer' }],
          },
          { type: 'attachment', attachment: { fileName: 'private.png' }, openclawDisplayContent: [] },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 't',
        error: 'private',
        result: 'private',
        openclawDisplayContent: '',
      },
      { role: 'assistant', content: 'Example: `[[reply_to_current]]`. [[reply_to: here]]Continue.' },
      {
        role: 'assistant',
        content: '```txt\n[[reply_to_current]] example\n```\n[[reply_to_current]] Reply.',
      },
    ],
  })
  const opened = await chat.open(base)
  assert.doesNotMatch(JSON.stringify([opened.rows, events]), /private/)
  assert.deepEqual(
    opened.rows.filter((r) => r.role === 'assistant').map((r) => r.text),
    [
      'Public answer',
      'Example: `[[reply_to_current]]`. Continue.',
      '```txt\n[[reply_to_current]] example\n```\nReply.',
    ],
  )
  assert.equal(opened.rows.find((r) => r.role === 'tool')?.result, 'Tool failed.')
  let thread = drain({ ...emptyThread(profile), ...opened })
  frame('delta', { seq: 1, deltaText: 'private', openclawDisplayContent: 'Writing.' })
  assert.doesNotMatch(JSON.stringify(events), /private/)
  thread = drain(thread)
  assert.equal(thread.rows.at(-1)?.text, 'Writing.')
  frame('final', { message: 'private', openclawDisplayContent: 'MEDIA:/tmp/private/report.pdf' })
  assert.doesNotMatch(JSON.stringify(events), /private/)
  thread = drain(thread)
  assert.equal(thread.rows.at(-1)?.text, 'report.pdf')
  assert.equal(thread.rows.at(-1)?.files?.length ?? 0, 0)
})

test('A snoozed session is listed with its wake time and stays out of unread, pinned and linked lists', async () => {
  const { chat, mock } = fixture()
  const item = { key:other, label:'Weekend', unread:true, pinned:true, category:'Trips', snoozedUntil:Date.now()+3600000 }
  mock['sessions.list']=()=>({sessions:[item]})
  await chat.roster({})
  const [listed] = (await chat.sessions({ profile })).sessions as { claw?: unknown }[]
  assert.deepEqual(listed.claw, { zone:'other', group:'Trips', wakeAt:item.snoozedUntil })
  for (const scope of ['unread','pinned','live'] as const)
    assert.deepEqual((await chat.sessions({ profile, scope })).sessions, [])
  assert.deepEqual((await chat.sessions({ profile }, true)).sessions, [])
  assert.equal((await chat.sessions({ profile, query:'Weekend' })).sessions[0].id, other)
  item.snoozedUntil=Date.now()-10
  assert.equal((await chat.sessions({ profile })).sessions[0].id, other)
})

test('OpenClaw never truncates an agent selector into a different profile', async () => {
  const { chat, mock } = fixture()
  const longest = 'a'.repeat(64)
  mock['agents.list'] = () => ({
    defaultId: longest,
    agents: [longest + 'b', longest, 'K', 'ops 中文', 'Sample-2_x'].map((id) => ({ id })),
  })
  assert.deepEqual((await chat.roster()).map((bot) => bot.id), [longest, 'Sample-2_x'])
})

test('Explicit gateway search uses the message index alongside titles without crossing agents or duplicating results',async()=>{
 const {chat,mock,calls}=fixture(undefined,undefined,['sessions.search'])
 mock['sessions.list']=()=>({sessions:[{key:other,agentId:profile,label:'Weekend',lastMessagePreview:'Newest'}]})
 mock['sessions.search']=()=>({sessions:[{key:'global',agentId:'nova'}],results:[
   {sessionKey:other,snippet:'Weekend proofs'},
   {sessionKey:other,snippet:'Second match'},
   {sessionKey:'agent:juniper:extra',snippet:'Proof from storage'},
   {sessionKey:'agent:nova:other',snippet:'Private elsewhere'},
   {sessionId:'agent:juniper:wrong',agentId:'nova',snippet:'Wrong agent'},
   {sessionKey:'global',snippet:'Conflicting owner'},
 ]})
 await chat.roster()
 const result=await chat.sessions({profile,query:'proof'})
 assert.deepEqual(
   result.sessions.map((s) => [s.title, s.preview, (s as { snippetTitle?: boolean }).snippetTitle]),
   [
     ['Weekend', 'Weekend proofs', undefined],
     ['Proof from storage', 'Proof from storage', true],
   ],
 )
 assert.deepEqual((await chat.sessions({profile})).sessions.map(s=>s.preview),['Newest'])
 await chat.sessions({profile,query:'proof',scope:'archived'})
 await chat.sessions({profile,query:'proof',cursor:'3'})
 const expected={query:'proof',scope:{agentId:profile,includeGlobal:true},limit:25}
 const searches=()=>calls.filter(c=>c.method==='sessions.search').map(c=>c.params)
 assert.deepEqual(searches(),[expected])
 mock['sessions.search']=()=>{throw Error('Index unavailable')}
 assert.equal((await chat.sessions({profile,query:'proof'})).sessions.length,1)
 assert.deepEqual(searches(),[expected,expected])
})

test('A secondary agent cannot search global transcripts or use a foreign session owner', async () => {
  const { chat, mock, calls } = fixture(undefined, undefined, ['sessions.search'])
  mock['sessions.list'] = () => ({ sessions: [] })
  mock['sessions.search'] = () => ({
    sessions: [{ key: 'agent:nova:wrong', agentId: profile }],
    results: [
      { sessionKey: 'agent:nova:note', snippet: 'Proof' },
      { sessionKey: 'agent:nova:wrong', snippet: 'Other' },
      { sessionKey: 'global', snippet: 'Private' },
      { sessionKey: sid, agentId: 'nova', snippet: 'Conflicting key' },
    ],
  })
  await chat.roster()
  const result = await chat.sessions({ profile: 'nova', query: 'proof' })
  assert.deepEqual(result.sessions.map((s) => s.id), ['agent:nova:note'])
  assert.deepEqual(calls.filter((c) => c.method === 'sessions.search').map((c) => c.params),
    [{ query: 'proof', scope: { agentId: 'nova' }, limit: 25 }])
})

test('Plugin and system requests stay review-only and bound to their kind, expiry and agent',async()=>{
 const {chat,event,events,calls}=fixture()
 await chat.roster()
 await chat.open(base)
 const expiresAtMs=Date.now()+60000
 const item={sessionKey:sid,id:'proof',expiresAtMs,request:{title:'Publish preview',agentId:profile,description:'Release the proof to Studio',allowedDecisions:['allow-once','deny']}}
 event('plugin.approval.requested',{...item,request:{...item.request,agentId:'other'}})
 event('plugin.approval.requested',{...item,expiresAtMs:0})
 event('plugin.approval.requested',{...item,kind:'exec'})
 assert.ok(!events.some(e=>e.kind==='request'))
 event('plugin.approval.requested',item)
 const request=events.find(e=>e.kind==='request')
 assert.ok(request?.kind==='request')
 const q=request.request
 assert.match(q.detail!,/Release the proof/)
 event('exec.approval.resolved',{id:item.id})
 await assert.rejects(chat.answer({...base,id:q.id,review:promptReview(q),frame:q.frame,type:q.type,rpc:true,generation:q.generation,value:'once'}))
 assert.equal(calls.some(c=>c.method==='approval.resolve'),false)
 event('plugin.approval.resolved',{id:item.id})
 event('openclaw.approval.requested',{...item,id:'change',allowedDecisions:['deny']})
 const last=events.filter(e=>e.kind==='request').at(-1)
 assert.ok(last?.kind==='request')
 assert.deepEqual(last.request.choices,[])
 event('openclaw.approval.resolved',{id:'change'})
 assert.equal((await chat.open(base)).prompts.length,0)
})
test('Reconnect reads pending requests, with live removal taking precedence over a delayed list',async()=>{
 const {chat,event,events,calls,mock}=fixture(undefined,undefined,['plugin.approval.list','plugin.approval.resolve'])
 const pending={id:'one',sessionKey:sid,expiresAtMs:Date.now()+50000,request:{title:'Approve plugin action',allowedDecisions:['allow-once','deny']}}
 let resolve!:(data:unknown)=>void
 mock['plugin.approval.list']=()=>new Promise(done=>{resolve=done})
 mock['plugin.approval.resolve']=()=>({ok:true})
 await chat.roster()
 await chat.open(base)
 event('plugin.approval.removed',{id:'one'})
 resolve({pending:[pending]})
 await new Promise<void>(done=>setImmediate(done))
 assert.equal(events.some(e=>e.kind==='request'),false)
 mock['plugin.approval.list']=()=>({pending:[pending,{...pending,id:'two',sessionKey:other}]})
 await chat.open(base)
 await new Promise<void>(done=>setImmediate(done))
 const requests=events.filter(e=>e.kind==='request')
 assert.equal(requests.length,1)
 const q=requests[0].request
 await assert.rejects(chat.answer({...base,id:q.id,review:promptReview(q),frame:q.frame,type:q.type,rpc:true,generation:q.generation,value:'deny'}))
 assert.equal(calls.some(c=>c.method==='plugin.approval.resolve'),false)
})

test('opening an OpenClaw run keeps scheduled provenance after a generic history refresh', async () => {
  const { chat, mock } = fixture()
  const job = 'agent:juniper:night'
  mock['sessions.list'] = () => ({ sessions: [{ key: job, source: 'Cron', agentId: profile }] })
  mock['chat.history'] = () => ({
    sessionKey: job, messages: [], sessionInfo: { agentId: profile, source: 'gui' },
  })
  await chat.roster({})
  await chat.sessions({ profile })
  assert.equal((await chat.open({ profile, sid: job })).source, 'cron')
})

test('cancelling OpenClaw file preparation cannot create a chat, send or leak a grant to the next selection', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-openclaw-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = new Files(dir, true)
  const { chat, calls } = fixture(files)
  const path = join(dir, 'menu.txt')
  writeFileSync(path, 'Sample')
  const picked = await files.pick(path)
  const started = hold()
  const resume = hold()
  const read = files.bytesFor.bind(files)
  files.bytesFor = async file => {
    started.resolve()
    await resume.promise
    return read(file)
  }
  await chat.roster()
  const uploads = new Uploads()
  const q = { ...send, fresh: true, sid: undefined, files: [picked], uploadAttempt: 'one' }
  let assigned = false
  const delivery = uploads.prepare(q, upload => chat.send(q, () => { assigned = true }, upload))
  await started.promise
  assert.equal(uploads.cancel({ id: q.id, profile, attempt: 'one' }), true)
  await assert.rejects(delivery, /cancelled before sending/)
  resume.resolve()
  await read(picked)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(assigned, false)
  assert.deepEqual(calls.filter(c => ['sessions.create', 'chat.send', 'agent'].includes(c.method)), [])
})

test('OpenClaw progress follows the opened session and ignores stale or foreign updates', async () => {
  const { chat, mock, event, drain } = fixture(undefined, ['operator.read'], ['progressCard.get'])
  await chat.roster({})
  let card: Fields | null = {revision:3,steps:[{step:'Review samples',status:'in_progress'}]}
  mock['progressCard.get'] = (p) => {
    assert.equal(p.sessionKey,sid)
    return {sessionKey:sid,card}
  }
  let thread = { ...emptyThread(profile), ...await chat.open(base) }
  const updated = async () => {
    await new Promise(resolve=>setImmediate(resolve))
    thread = drain(thread)
    return thread.todos?.todos[0]?.content
  }
  assert.equal(await updated(),'Review samples')
  for (card of [{revision:2,steps:[]},{revision:4,sessionKey:other,steps:[]}]) {
    event('progressCard.changed',{sessionKey:sid})
    assert.equal(await updated(),'Review samples')
  }
  card=null
  event('progressCard.changed',{sessionKey:other})
  assert.equal(await updated(),'Review samples')
  event('progressCard.changed',{sessionKey:sid})
  assert.equal(await updated(),undefined)
})

test('linked OpenClaw history filters raw private rows and pages by source offsets before projection', async () => {
  const { chat, mock, calls } = fixture()
  await chat.roster()
  mock['sessions.list'] = ({ offset }) => offset ? {
    sessions: [{ key: other, agentId: profile, label: 'Weekend' }], total: 10,
  } : {
    sessions: [
      { key: sid, agentId: profile, hidden: true },
      { key: other, isHidden: true },
      { key: other, visibility: 'internal' },
      { key: other, kind: 'system' },
      { key: other, archived: true },
      { key: other, status: 'archived' },
      { key: other, profile_name: 'nova' },
      { key: other, agentId: 'nova' },
      { key: 'agent:nova:other', agentId: profile },
    ],
    total: 10,
  }
  const page = await chat.sessions({ profile }, true)
  assert.deepEqual(page.sessions, [])
  assert.equal(page.next_cursor, '9')
  const next = await chat.sessions({ profile, cursor: page.next_cursor! }, true)
  assert.equal(next.next_cursor, undefined)
  assert.deepEqual(next.sessions.map(row => row.title), ['Weekend'])
  assert.equal(calls.at(-1)?.params.offset, 9)
  mock['chat.history'] = () => ({ sessionKey: other, sessionInfo: { hidden: true }, messages: [] })
  await assert.rejects(chat.open({ profile, sid: other }, true), /changed/)
  mock['sessions.list'] = () => ({ sessions: [], nextOffset: 9, hasMore: true })
  await assert.rejects(chat.sessions({ profile, cursor: '9' }, true), /list changed/)
  chat.close()
})

const questionMethods = ['question.list', 'question.get', 'question.resolve']
const paperQuestion = {
  id: 'stock',
  sessionKey: sid,
  sessionId: 'backing-1',
  agentId: profile,
  questions: [
    { questionId: 'paper', question: 'Which stock?', options: [{ label: 'A4', value: 'internal-a4' }] },
    { questionId: 'color', question: 'Inks?', multiSelect: true, isOther: true, options: [{ label: 'Blue', value: 'b' }] },
  ],
}

test('OpenClaw questions restore into chat, keep wire values private and resolve only the reviewed answers', async () => {
  const { chat, mock, calls, events, event } = fixture(undefined, ['operator.sessions.write'], questionMethods)
  mock['question.list'] = () => ({ items: [{ question: paperQuestion }] })
  mock['question.get'] = () => ({ question: paperQuestion })
  mock['question.resolve'] = () => ({ ok: true })
  await chat.roster()
  await chat.open(base)
  await new Promise((done) => setImmediate(done))
  const q = events.find((e) => e.kind === 'request')?.request
  assert.ok(q)
  assert.equal(q.type, 'clarify')
  assert.equal(q.questions?.[0].closed, true)
  assert.doesNotMatch(JSON.stringify(q), /internal-a4/)
  event('question.requested', paperQuestion)
  assert.equal(events.filter((e) => e.kind === 'request').length, 1)
  const answer = {
    ...base, id: q.id, generation: q.generation, frame: q.frame, review: promptReview(q), rpc: true,
    type: q.type, value: '', answers: { paper: 'A4', color: '["Blue","Gold"]' },
  }
  await assert.rejects(chat.answer({ ...answer, answers: { ...answer.answers, paper: 'A5' } }), /listed/)
  await assert.rejects(chat.answer({ ...answer, frame: 'old' }), /changed/)
  await assert.rejects(chat.answer({ ...answer, review: 'old' }), /changed/)
  const first = chat.answer(answer)
  await assert.rejects(chat.answer(answer))
  await first
  await assert.rejects(chat.answer(answer))
  assert.deepEqual(calls.filter((c) => c.method === 'question.resolve').map((c) => c.params), [
    { id: 'stock', answers: { answers: { paper: ['internal-a4'], color: ['b', 'Gold'] } } },
  ])
})

test('OpenClaw live questions ignore other chats, full forms, stale replacements and withdrawn requests', async () => {
  const { chat, mock, calls, events, event } = fixture(undefined, ['operator.write'], questionMethods)
  mock['question.list'] = () => ({ questions: [] })
  mock['question.get'] = () => ({ ...paperQuestion, questions: [{ questionId: 'paper', question: 'Changed' }] })
  await chat.roster()
  await chat.open(base)
  for (const fields of [
    { agentId: 'nova' }, { sessionKey: other }, { sessionId: 'previous' }, { expiresAtMs: 1 },
    { presentation: 'form' }, { questions: [{ questionId: 'secret', question: 'Private', isSecret: true }] },
    { questions: [{ questionId: 'key', question: 'Private', secretStore: { name: 'Secret' } }] },
  ]) event('question.requested', { ...paperQuestion, ...fields })
  assert.equal(events.some((e) => e.kind === 'request'), false)
  event('question.requested', { question: paperQuestion })
  const q = events.find((e) => e.kind === 'request')?.request
  assert.ok(q)
  const answer = { ...base, id: q.id, generation: q.generation, frame: q.frame, review: promptReview(q),
    rpc: true, type: q.type, value: '', dismiss: true }
  await assert.rejects(chat.answer(answer), /changed/)
  event('question.resolved', { id: 'stock' })
  assert.ok(events.some((e) => e.kind === 'chat' && e.type === 'request.cancel' && e.payload.prompt_id === q.id))
  await assert.rejects(chat.answer(answer))
  assert.equal(calls.some((c) => c.method === 'question.resolve'), false)
})

test('OpenClaw question dismissal is scoped to the live socket and does not grant writes on read-only accounts', async () => {
  for (const scopes of [['operator.read'], ['operator.questions','operator.write']]) {
    const { chat, mock, events, event, calls, sockets } = fixture(undefined, scopes, ['question.resolve'])
    mock['question.resolve'] = () => ({ ok: true })
    await chat.roster()
    await chat.open(base)
    event('question.requested', paperQuestion)
    const q = events.find((e) => e.kind === 'request')?.request
    if (scopes.includes('operator.read')) {
      assert.equal(q, undefined)
      continue
    }
    assert.ok(q)
    const answer = { ...base, id: q.id, generation: q.generation, frame: q.frame, review: promptReview(q),
      rpc: true, type: q.type, value: '', dismiss: true }
    await chat.answer(answer)
    assert.deepEqual(calls.at(-1)?.params, { id: 'stock', cancel: true })
    sockets.at(-1)!.onClose()
    await chat.roster()
    await chat.open(base)
    event('question.requested', paperQuestion)
    await assert.rejects(chat.answer(answer))
    assert.equal(calls.filter((c) => c.method === 'question.resolve').length, 1)
  }
})

test('OpenClaw queue and steer use distinct admissions without replacing the running reply', async () => {
  const { chat, calls, mock, frame, events } = fixture()
  await chat.roster()
  await chat.open(base)
  const run = await chat.send(send)
  const follow = { ...send, queued: true, id: 'follow', text: 'Use blue.' }
  await assert.rejects(chat.send({ ...follow, steerGeneration: run.generation! + 1 }), /changed/)
  await assert.rejects(chat.send({ ...follow, text: '/stop' }), /plain text/)
  mock['chat.send'] = (p) => ({ runId: p.idempotencyKey, status: p.queueMode === 'steer' ? 'steered' : 'queued' })
  assert.equal((await chat.send(follow)).status, 'scheduled')
  assert.equal((await chat.send({ ...follow, id: 'edit', steerGeneration: run.generation })).status, 'steered')
  const submitted = calls.filter((c) => c.method === 'chat.send').map((c) => c.params)
  assert.deepEqual(submitted.map((p) => p.queueMode), [undefined, 'followup', 'steer'])
  assert.deepEqual(submitted.map((p) => p.idempotencyKey), [send.id, 'follow', 'edit'])
  assert.equal(events.filter((e) => e.kind === 'chat' && e.type === 'message.start').length, 1)
  frame('final', { message: { content: 'Done' } })
  await assert.rejects(chat.send({ ...follow, id: 'stale', steerGeneration: run.generation }))
  frame('delta', { runId: 'follow', deltaText: 'Next' })
  assert.ok(events.some((e) => e.kind === 'chat' && e.type === 'message.start' && e.run === 'follow'))
})

test('an ID-only live resolution beats a delayed OpenClaw list without discarding unrelated questions', async () => {
  const { chat, mock, events, event } = fixture(undefined, ['operator.write'], questionMethods)
  const pending = hold()
  mock['question.list'] = async () => {
    await pending.promise
    return { questions: [paperQuestion, { ...paperQuestion, id: 'second' }] }
  }
  await chat.roster()
  await chat.open(base)
  event('question.resolved', { id: 'stock' })
  pending.resolve()
  await new Promise((done) => setImmediate(done))
  assert.deepEqual(events.filter((e) => e.kind === 'request').map((e) => e.request.id), ['ocq:second'])
})

test('shared identity requires enrollment, device permission and a matching acknowledgement', async () => {
  const methods = ['agents.update','agent.identity.get','themes.list']
  const a = fixture(undefined,['operator.admin'],methods)
  const [before] = await a.chat.roster()
  a.mock['agents.update'] = ({agentId})=>({ok:true,agentId})
  a.mock['agent.identity.get'] = ()=>({agentId:profile,avatar:'data:image/png;base64,cGhvdG8=',name:'/file'})
  const approve = async()=>{}
  const update = (name:string)=>a.chat.updateIdentity(profile,{name},()=>true,approve)
  await assert.rejects(a.chat.updateIdentity(profile,{photoData:null},()=>true,async()=>{throw Error('Cancelled')}),/Cancelled/)
  let writable=true
  await assert.rejects(a.chat.updateIdentity(profile,{photoData:null},()=>writable,async()=>{writable=false}),/management/)
  await assert.rejects(a.chat.updateIdentity(profile,{name:'Maple'},()=>false,approve),/management/)
  assert.equal(a.calls.some(c=>c.method==='agents.update'),false)
  await a.chat.updateIdentity(profile,{name:'Ink',photoData:null},()=>true,approve)
  assert.deepEqual(a.calls.at(-1)?.params,{agentId:profile,name:'Ink',avatar:'j'})
  a.mock['agents.update'] = ()=>({ok:true,agentId:'nova'})
  await assert.rejects(update('Maple'))
  a.mock['agents.list'] = ()=>({defaultId:profile,agents:[{id:profile,identity:{
    name:'Ink',avatar:'data:image/png;base64,QUJD',avatarUrl:'https://invalid.example/ignore'}}]})
  const [after] = await a.chat.roster()
  assert.notEqual(after.avatarRevision,before.avatarRevision)
  assert.equal(after.name,'Ink')
  assert.deepEqual(await a.chat.rpc(profile,'profiles.get_asset',{asset:'avatar',name:profile}),
    {found:true,data:'data:image/png;base64,QUJD'})
  const limited = fixture(undefined,['operator.write'],methods)
  await limited.chat.roster()
  await assert.rejects(limited.chat.updateIdentity(profile,{name:'Ink'},()=>true,approve),/management/)
  assert.equal(limited.calls.some(c=>c.method==='agents.update'),false)
})

test('requests, pairing and channel changes refresh the waiting list without their payload',async()=>{
  const a = fixture(undefined,undefined,['question.list','exec.approval.list','device.pair.list','channels.status'])
  await a.chat.roster()
  for(const name of ['question.requested','exec.approval.resolved','device.pair.requested','channels.changed','question.other','node.pair.requested'])
    a.event(name,{command:'private'})
  const changes=a.events.filter(e=>e.kind==='clawChange'&&e.page==='attention')
  assert.equal(changes.length,4)
  assert.doesNotMatch(JSON.stringify(changes),/private/)
  a.chat.close()
})

test('theme notifications exclude unrelated preferences and the event log redacts secrets and skips terminal output',async()=>{
  const a = fixture(undefined,['operator.read'],['themes.list'])
  await a.chat.roster()
  a.event('users.prefs.changed',{keys:['ui.sound']})
  a.event('users.prefs.changed',{keys:['ui.themeMode'],token:'private',value:'dark'})
  a.event('terminal.data',{sessionId:'one',data:'typed text'})
  assert.equal(a.events.filter(e=>e.kind==='clawChange'&&e.page==='theme').length,1)
  const wire = a.chat.tools(profile)
  const events = wire.recentEvents?.() ?? []
  assert.deepEqual(events.map(e=>[e.id,e.name]),[[2,'users.prefs.changed'],[1,'users.prefs.changed']])
  assert.deepEqual(events[0].payload,{keys:['ui.themeMode'],token:'[redacted]',value:'dark'})
  assert.deepEqual(wire.recentEvents?.()[0],events[0])
  assert.doesNotMatch(JSON.stringify(events),/private|typed text/)
  a.mock['themes.list'] = ()=>['ink','paper']
  assert.deepEqual(await wire.exact?.('themes.list',{}),['ink','paper'])
  assert.deepEqual(await wire.request('themes.list',{}),{items:['ink','paper']})
  for(let i=0;i<160;i++)a.event('users.prefs.changed',{keys:['ui.sound']})
  assert.equal(wire.recentEvents?.().length,150)
  a.chat.close()
  assert.deepEqual(wire.recentEvents?.(),[])
})

test('reaction lists are optional, scoped to the transcript and never grant permission to react',async()=>{
  const read='session.reactions.list'
  const history=()=>({sessionKey:sid,sessionId:'one',messages:[
    {id:'first',role:'user',content:'Question',display_metadata:{reactions:[{author:'agent',emoji:'❤️'}]}},
    {__openclaw:{id:'second'},role:'assistant',content:'Answer',row_id:8},
  ]})
  const target={session_id:sid,author:'user',emoji:'👍',row_id:8}
  const a=fixture(undefined,['operator.write'],[read])
  await a.chat.roster()
  a.mock['chat.history']=history
  a.mock[read]=()=>({sessionKey:sid,reactions:[{messageId:'second',author:'user',emoji:'👍'}]})
  const chat=await a.chat.open(base)
  assert.equal(chat.reactionsMissing,true)
  assert.equal(chat.rows[0].reactions?.[0].emoji,'❤️')
  assert.equal(chat.rows[1].reaction,'👍')
  assert.deepEqual(a.calls.find(c=>c.method===read)?.params,{sessionKey:sid})
  await assert.rejects(a.chat.rpc(profile,'message.react',target))
  a.mock[read]=()=>({sessionKey:other,reactions:[{messageId:'second',author:'user',emoji:'👍'}]})
  assert.equal((await a.chat.open(base)).rows[1].reaction,undefined)
  a.mock[read]=()=>{throw Error('Unavailable')}
  assert.equal((await a.chat.open(base)).rows.length,2)
  assert.equal(a.calls.some(c=>c.method==='message.react'),false)

  const b=fixture(undefined,['operator.write'],['message.react'])
  await b.chat.roster()
  b.mock['chat.history']=history
  b.mock['message.react']=()=>({row_id:8,reactions:[{author:'user',emoji:'👍'}]})
  assert.equal((await b.chat.open(base)).reactionsMissing,false)
  for(const bad of [{author:'agent'},{session_id:other},{row_id:-1},{newest_role:'user'},{emoji:'other'}])
    await assert.rejects(b.chat.rpc(profile,'message.react',{...target,...bad}))
  await b.chat.rpc(profile,'message.react',{...target,extra:true})
  assert.deepEqual(b.calls.filter(c=>c.method==='message.react').map(c=>c.params),[target])
  assert.equal(b.calls.some(c=>c.method===read),false)
})

test('roster resolves gateway image references in bounded batches and ignores foreign identities',async()=>{
  const a=fixture(undefined,['operator.read'],['agent.identity.get'])
  const agents=Array.from({length:9},(_,i)=>({id:'bot'+i,identity:{avatarUrl:'https://example.invalid/photo'}}))
  a.mock['agents.list']=()=>({defaultId:'bot0',agents:[...agents,{id:'ink',identity:{avatar:'🦋'}}]})
  let running=0, peak=0
  a.mock['agent.identity.get']=async({agentId})=>{
    peak=Math.max(peak,++running)
    await new Promise(resolve=>setImmediate(resolve))
    running--
    return {agentId:agentId==='bot1'?'other':agentId,avatar:'data:image/png;base64,QUJD'}
  }
  const bots=await a.chat.roster()
  assert.equal(peak,4)
  assert.equal(a.calls.filter(c=>c.method==='agent.identity.get').length,9)
  assert.equal(bots.filter(b=>b.avatarRevision).length,8)
  assert.equal(bots.find(b=>b.id==='bot1')?.photo,false)
})

test('OpenClaw history hides silentTurnActivity rows while preserving restored rows and physical offsets', async () => {
  const { chat, mock } = fixture()
  await chat.roster()
  mock['chat.history'] = () => ({
    sessionKey: sid,
    sessionId: 'silent-1',
    messages: [
      { role: 'user', content: 'Heartbeat check', __openclaw: { seq: 1, silentTurnActivity: true } },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'check_inbox', id: 'c1', arguments: {} }],
        __openclaw: { seq: 2, silentTurnActivity: true },
      },
      { role: 'toolResult', toolCallId: 'c1', content: '0 unread', __openclaw: { seq: 3, silentTurnActivity: true } },
      { role: 'user', content: 'What is on the schedule?', __openclaw: { seq: 4 } },
      { role: 'assistant', content: 'Lunch at noon.', __openclaw: { seq: 5, silentTurnActivity: false } },
    ],
    totalMessages: 10,
    nextOffset: 5,
    hasMore: true,
  })
  const opened = await chat.open(base)
  assert.deepEqual(
    opened.rows.map((r) => [r.role, r.text]),
    [
      ['user', 'What is on the schedule?'],
      ['assistant', 'Lunch at noon.'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(opened.rows), /Heartbeat|check_inbox|0 unread/)
  assert.equal(opened.next, '5')
})

test('OpenClaw model catalog and reasoning selection allow advertised adaptive and persistent levels only', async () => {
  const { chat, calls, mock } = fixture()
  mock['models.list'] = () => ({
    models: [
      {
        id: 'openai/gpt-6.3-astra',
        provider: 'openai',
        reasoning: true,
        thinkingLevels: [{ id: 'off' }, { id: 'high' }, { id: 'persistent' }],
      },
      {
        id: 'google/gemini-2.5-pro',
        provider: 'google',
        reasoning: true,
        thinkingLevels: ['off', 'adaptive'],
      },
    ],
  })
  await chat.roster()
  const opened = await chat.open(base)
  const options = await chat.rpc(profile, 'model.options', { session_id: sid })
  assert.ok('providers' in options && options.providers)
  const openai = options.providers.find((p) => p.slug === 'openai')
  const google = options.providers.find((p) => p.slug === 'google')
  assert.deepEqual(openai?.capabilities?.['gpt-6.3-astra']?.reasoning_efforts, ['none', 'high', 'persistent'])
  assert.deepEqual(google?.capabilities?.['gemini-2.5-pro']?.reasoning_efforts, ['none', 'adaptive'])

  await assert.rejects(
    chat.modelChange({
      ...base,
      generation: opened.generation,
      revision: opened.revision!,
      action: 'model',
      provider: 'openai',
      model: 'gpt-6.3-astra',
      effort: 'adaptive',
    }),
    /reasoning effort/,
  )
  await chat.modelChange({
    ...base,
    generation: opened.generation,
    revision: opened.revision!,
    action: 'model',
    provider: 'openai',
    model: 'gpt-6.3-astra',
    effort: 'persistent',
  })
  assert.equal(calls.at(-1)?.params.thinkingLevel, 'persistent')

  const refreshed = await chat.open(base)
  await chat.modelChange({
    ...base,
    generation: refreshed.generation,
    revision: refreshed.revision!,
    action: 'model',
    provider: 'google',
    model: 'gemini-2.5-pro',
    effort: 'adaptive',
  })
  assert.equal(calls.at(-1)?.params.thinkingLevel, 'adaptive')
})

test('chat.abort no-active-run refreshes history before clearing stale run state and never auto-resends', async () => {
  for (const abortResponse of [
    { aborted: false },
    { ok: true, status: 'no-active-run' },
    { ok: true, abortedRunId: null },
  ]) {
    const { chat, calls, mock, events } = fixture()
    await chat.roster()
    await chat.open(base)
    const sent = await chat.send(send)
    mock['chat.abort'] = () => abortResponse
    mock['chat.history'] = () => ({
      sessionKey: sid,
      sessionId: 'backing-1',
      messages: [{ role: 'assistant', content: 'Already finished.' }],
      sessionInfo: { hasActiveRun: false },
    })
    events.length = 0
    const beforeHistoryCalls = calls.filter((c) => c.method === 'chat.history').length
    const res = await chat.rpc(profile, 'session.interrupt', {
      session_id: sid,
      execution_generation: sent.generation,
    })
    assert.deepEqual(res, { status: 'not_interrupted', interrupted: false })
    assert.equal(calls.filter((c) => c.method === 'chat.history').length, beforeHistoryCalls + 1)
    assert.equal(calls.filter((c) => c.method === 'chat.send').length, 1)
    assert.ok(events.some((e) => e.kind === 'chat' && e.type === 'session.replay_gap' && e.sid === sid))
    // Stale run was cleared after fresh history confirmed hasActiveRun: false, so sending a new user turn works.
    const next = await chat.send({ ...send, id: 'sample-2', text: 'Next message' })
    assert.equal(next.status, 'started')
    chat.close()
  }

  // If the follow-up chat.history read fails, do not blindly clear the active run.
  const { chat, mock } = fixture()
  await chat.roster()
  await chat.open(base)
  const sent = await chat.send(send)
  mock['chat.abort'] = () => ({ status: 'no-active-run' })
  mock['chat.history'] = () => {
    throw Error('history unavailable')
  }
  await assert.rejects(
    chat.rpc(profile, 'session.interrupt', { session_id: sid, execution_generation: sent.generation }),
    /history unavailable/,
  )
  await assert.rejects(chat.send({ ...send, id: 'sample-blocked', text: 'Still active' }), /Wait/)
})

test('OpenClaw roster enforces strict 64-character agentId ceiling', async () => {
  const ok64 = 'a'.repeat(64)
  const tooLong65 = 'b'.repeat(65)
  const { chat, mock } = fixture()
  mock['agents.list'] = () => ({
    defaultId: ok64,
    mainKey: 'main',
    agents: [{ id: ok64, name: 'Sixty Four' }, { id: tooLong65, name: 'Too Long' }],
  })
  const bots = await chat.roster()
  assert.deepEqual(
    bots.map((b) => b.id),
    [ok64],
  )
})

test('sessions.search excludes conflicting owners across results and metadata and rejects empty or null agentId', async () => {
  const { chat, mock, event, events } = fixture(undefined, ['operator.read', 'operator.write'], ['sessions.search', 'session.reactions.list', 'progressCard.get'])
  mock['sessions.list'] = () => ({
    sessions: [
      { key: other, label: 'Shared without owner' },
      { key: 'agent:juniper:null-owner', agentId: null, label: 'Null owner' },
      { key: 'agent:juniper:empty-owner', agentId: '', label: 'Empty owner' },
      { key: 'agent:juniper:valid', agentId: profile, label: 'Valid' },
    ],
  })
  mock['sessions.search'] = () => ({
    sessions: [{ key: 'global', agentId: null }],
    results: [
      { sessionKey: other, agentId: 'nova', snippet: 'Foreign hit' },
      { sessionKey: 'global', snippet: 'Null-excluded global' },
      { sessionKey: 'agent:juniper:null-result', agentId: null, snippet: 'Null hit' },
      { sessionKey: 'agent:juniper:empty-result', agentId: '', snippet: 'Empty hit' },
      { sessionKey: 'agent:juniper:valid', snippet: 'Valid hit' },
    ],
  })
  await chat.roster()
  const found = await chat.sessions({ profile, query: 'hit' })
  assert.deepEqual(found.sessions.map((s) => s.id), ['agent:juniper:valid'])

  for (const badAgent of ['', null]) {
    mock['chat.history'] = () => ({ sessionKey: sid, agentId: badAgent, messages: [] })
    await assert.rejects(chat.open(base), /changed/)
  }
  mock['chat.history'] = () => ({ sessionKey: sid, sessionId: 'backing-1', messages: [{ id: 'm1', role: 'assistant', content: 'Hi' }] })
  mock['session.reactions.list'] = () => ({ sessionKey: sid, agentId: '', reactions: [{ messageId: 'm1', author: 'user', emoji: '👍' }] })
  assert.equal((await chat.open(base)).rows[0].reaction, undefined)

  events.length = 0
  event('chat', { state: 'delta', sessionKey: sid, runId: 'bad-null', agentId: null, deltaText: 'leak' })
  event('chat', { state: 'delta', sessionKey: sid, runId: 'bad-empty', agentId: '', deltaText: 'leak' })
  event('chat', { state: 'delta', sessionKey: sid, runId: 'bad-data', data: { agentId: '' }, deltaText: 'leak' })
  event('exec.approval.requested', { id: 'bad-apr', sessionKey: sid, agentId: null, request: { command: 'echo x' }, expiresAtMs: Date.now() + 60000 })
  event('exec.approval.requested', { id: 'bad-apr-2', sessionKey: sid, request: { command: 'echo x', agentId: '' }, expiresAtMs: Date.now() + 60000 })
  assert.deepEqual(events, [])
  await assert.rejects(chat.rpc(profile, 'cron.manage', {}), /not supported/i)
})

test('readSection enforces operator grants before sending RPCs', async () => {
  const empty = fixture(undefined, [], ['device.pair.list', 'node.list'])
  await empty.chat.roster()
  await assert.rejects(empty.chat.readSection({ profile, section: 'devices' }), /permissions/)
  await assert.rejects(empty.chat.readSection({ profile, section: 'nodes' }), /permissions/)
  assert.ok(empty.calls.every((c) => ['agents.list', 'sessions.list'].includes(c.method)))

  const pairingOnly = fixture(undefined, ['operator.pairing'], ['device.pair.list', 'node.list'])
  pairingOnly.mock['device.pair.list'] = () => ({ paired: [{ displayName: 'Desk' }] })
  await pairingOnly.chat.roster()
  assert.deepEqual(await pairingOnly.chat.readSection({ profile, section: 'devices' }), [{ name: 'Desk', detail: '' }])
  await assert.rejects(pairingOnly.chat.readSection({ profile, section: 'nodes' }), /permissions/)
})

test('concurrent idle chat.send calls are rejected during attachment preparation and in-flight submit', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-openclaw-race-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = new Files(dir, true)
  const filePath = join(dir, 'note.txt')
  writeFileSync(filePath, 'Sample')
  const picked = await files.pick(filePath)
  const reading = hold()
  const releaseRead = hold()
  const readBytes = files.bytesFor.bind(files)
  files.bytesFor = async (file) => {
    reading.resolve()
    await releaseRead.promise
    return readBytes(file)
  }

  const { chat, mock, calls } = fixture(files)
  await chat.roster()
  await chat.open(base)
  const sending = hold()
  const releaseSend = hold()
  mock['chat.send'] = async (params) => {
    sending.resolve()
    await releaseSend.promise
    return { status: 'started', runId: params.idempotencyKey }
  }
  const first = chat.send({ ...send, id: 'race-1', files: [picked] })
  await reading.promise
  await assert.rejects(chat.send({ ...send, id: 'race-2' }), /finish sending/)
  releaseRead.resolve()
  await sending.promise
  await assert.rejects(chat.send({ ...send, id: 'race-3' }), /finish sending/)
  releaseSend.resolve()
  assert.equal((await first).status, 'started')
  assert.equal(calls.filter((c) => c.method === 'chat.send').length, 1)
})

test('cancelling an existing-chat upload immediately releases preparing while keeping late-result cancellation checks', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-openclaw-cancel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = new Files(dir, true)
  const filePath = join(dir, 'draft.txt')
  writeFileSync(filePath, 'Sample')
  const picked = await files.pick(filePath)
  const reading = hold()
  const releaseRead = hold()
  let reads = 0
  const readBytes = files.bytesFor.bind(files)
  files.bytesFor = async (file) => {
    reads++
    if (reads === 1) {
      reading.resolve()
      await releaseRead.promise
    }
    return readBytes(file)
  }
  const { chat, calls } = fixture(files)
  await chat.roster()
  await chat.open(base)
  const uploads = new Uploads()
  const firstReq = { ...send, id: 'cancel-1', files: [picked], uploadAttempt: 'attempt-1' }
  const first = uploads.prepare(firstReq, (upload) => chat.send(firstReq, undefined, upload))
  await reading.promise
  assert.equal(uploads.cancel({ profile, id: firstReq.id, attempt: 'attempt-1' }), true)
  await assert.rejects(first, /cancelled before sending/)
  // Resend immediately with the same message ID BEFORE the suspended bytesFor() resolves.
  const secondReq = { ...send, id: 'cancel-1', text: 'Retry after cancel', files: [] }
  assert.equal((await chat.send(secondReq)).status, 'started')
  // Now resolve the stale read and verify it never submits a second chat.send.
  releaseRead.resolve()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(
    calls.filter((c) => c.method === 'chat.send').map((c) => c.params.message),
    ['Retry after cancel'],
  )
})

test('roster drops cached global when primary disappears and live refresh falls back to the first bot', async () => {
  const { chat, mock, event, events } = fixture()
  mock['sessions.list'] = () => ({ sessions: [{ key: 'global', label: 'Global' }] })
  await chat.roster()
  assert.equal((await chat.sessions({ profile })).sessions.some((s) => s.id === 'global'), true)
  mock['agents.list'] = () => ({ defaultId: 'missing', agents: [{ id: 'nova', name: 'Nova' }] })
  await chat.roster()
  events.length = 0
  event('sessions.changed', {})
  event('config.changed', {})
  assert.deepEqual(
    events.filter((e) => e.kind === 'refresh').map((e) => e.profile),
    ['nova', 'nova'],
  )
  await assert.rejects(chat.rename({ profile: 'nova', sid: 'global', title: 'Renamed' }), /changed/)
})

test('trailing whitespace before a tool call does not re-emit pre-tool text on final frame', async () => {
  const { chat, frame, event, events, drain } = fixture()
  await chat.roster()
  let thread = { ...emptyThread(profile), ...(await chat.open(base)) }
  await chat.send(send)
  frame('delta', { seq: 1, deltaText: 'Checking. ' })
  event('agent', { runId: send.id, stream: 'tool', data: { phase: 'start', toolCallId: 't1', name: 'read' } })
  frame('final', { message: { content: 'Checking.' } })
  const complete = events.find((e) => e.kind === 'chat' && e.type === 'message.complete')
  assert.ok(complete?.kind === 'chat')
  assert.equal(complete.payload.text, '')
  thread = drain(thread)
  assert.deepEqual(
    thread.rows.filter((r) => r.role === 'assistant').map((r) => r.text.trim()),
    ['Checking.'],
  )
})

test('patch preserves returned sessionId and restore clears readonly on writable chats', async () => {
  const { chat, mock, calls } = fixture()
  mock['sessions.list'] = () => ({ sessions: [{ key: other, label: 'Draft' }] })
  mock['sessions.patch'] = ({ key, archived }) => ({ key, ok: true, entry: { sessionId: 'server-sid', archived } })
  await chat.roster()
  const page = await chat.sessions({ profile })
  await chat.sessionAction({ profile, sid: other, action: 'pin', listed: reviewStamp(page.sessions[0]) })
  mock['sessions.patch'] = ({ key, archived }) => ({ key, ok: true, entry: { sessionId: '', archived } })
  await chat.sessionAction({ profile, sid: other, action: 'archive', listed: reviewStamp(page.sessions[0]) })
  assert.equal(calls.at(-1)?.params.expectedSessionId, 'server-sid')
  mock['chat.history'] = () => ({ sessionKey: other, messages: [] })
  await chat.open({ profile, sid: other })
  await assert.rejects(chat.send({ ...send, sid: other }), /Restore/)
  await chat.sessionAction({ profile, sid: other, action: 'restore', listed: reviewStamp(page.sessions[0]) })
  assert.equal(calls.at(-1)?.params.expectedSessionId, 'server-sid')
  assert.equal((await chat.send({ ...send, sid: other, id: 'after-restore' })).status, 'started')
})

test('empty authorized roster rejects with NO_AGENTS code', async () => {
  const { chat, mock } = fixture()
  mock['agents.list'] = () => ({ agents: [] })
  await assert.rejects(chat.roster(), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'NO_AGENTS')
    return true
  })
})

test('a side chat knows the chat it came from, and only one this Bot owns', async () => {
  const { chat, mock } = fixture()
  const listing = mock['sessions.list'], history = mock['chat.history']
  mock['chat.history'] = (p) => ({ ...(history(p) as Fields), sessionKey: p.sessionKey })
  const side = (extra: Fields) => {
    mock['sessions.list'] = () => ({ sessions: [...(listing({}) as { sessions: Fields[] }).sessions,
      { key: 'agent:juniper:side', agentId: profile, label: 'Side', ...extra }] })
  }
  const parent = async (extra: Fields) => {
    side(extra)
    chat.close()
    await chat.roster()
    await chat.sessions({ profile })
    return (await chat.open({ profile, sid: 'agent:juniper:side' })).parent
  }
  assert.deepEqual(await parent({ parentSessionKey: sid }), { sid, main: true })
  assert.deepEqual(await parent({ spawnedBy: other }), { sid: other, main: false, title: 'Weekend' })
  assert.deepEqual(await parent({ forkedFrom: other }), { sid: other, main: false, title: 'Weekend' })
  assert.equal(await parent({ parentSessionKey: 'agent:nova:main' }), undefined)
  assert.equal(await parent({}), undefined)
  // A fork made here is remembered when the gateway's list leaves its parent out.
  chat.forks = { read: () => ({ 'agent:juniper:side': other }), save: () => {} }
  assert.deepEqual(await parent({}), { sid: other, main: false, title: 'Weekend' })
  chat.close()
})
