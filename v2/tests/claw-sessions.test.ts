import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workbench, type MockRPC } from './support/claw-tools'
import type { Data, Values } from '../electron/claw/fields'
import { snoozeChoices } from '../electron/claw/sessionEdits'
import { sessionWorkspaceKey } from '../src/shared/clawSections'
import { canOpenAgent } from '../src/shared/availability'
import type { HostInfo } from '../src/shared/types'
const key = 'agent:main:books'
const first = { key, label: 'Books', sessionId: 'books-1', lifecycleRevision: 'r3' }
const second = { key: 'agent:main:other', label: 'Other', sessionId: 'other-1' }
const sessions = [
  first,
  second,
  { key: 'agent:main:main', label: 'Home' },
  { key: 'agent:main:cron:hourly', label: 'Clock' },
  { key: 'agent:main:snooze', label: 'Nap', wakeAt: Date.now() + 3600000 },
  { key: 'agent:main:scheduled', createdVia: 'cron', label: 'Routine' },
  { key: 'agent:main:old', label: 'Old', archived: true },
  { key: 'agent:maple:other', label: 'Maple session' },
]
const detail = async (a: ReturnType<typeof workbench>, sessionKey = key) =>
  (await a.service.run({ action: 'page', section: 'sessionWorkspace', profile: 'main', sessionKey })).panel!
const fixtures = (methods: MockRPC = {}) =>
  workbench({ 'sessions.list': () => ({ sessions: [first] }), ...methods })

test('Session routes and preferences are scoped to the gateway Bot. Cron, snoozed and archive stay out of active lists', async () => {
  let stored: Record<string, Values> = {}
  const a = workbench(
    { 'sessions.list': () => ({ sessions }) },
    {
      workspace: {
        save: (s) => {
          stored = s
        },
        read: () => stored,
      },
    },
  )
  const host = { engine: 'openclaw' } as HostInfo
  assert.equal(sessionWorkspaceKey('sessionWorkspace/' + key), key)
  assert.equal(canOpenAgent(host, 'system', 'sessionWorkspace/' + key), true)
  assert.equal(canOpenAgent(host, 'system', 'sessionWorkspace/other'), false)
  const active = await a.open('sessionWorkspace')
  assert.doesNotMatch(JSON.stringify(active), /Maple session|Clock|Routine|Nap|Old/)
  let page = await a.visit(active, 'Display and filters', { status: 'snoozed' })
  assert.match(JSON.stringify(page), /Nap/)
  page = await a.visit(page, 'Display and filters', {
    status: 'all',
    runs: 'true',
    team: 'true',
    query: 'routine',
  })
  assert.match(JSON.stringify(page), /Routine/)
  assert.equal(stored.main.query, undefined)
  const all = JSON.stringify(await a.open('sessionWorkspace'))
  for (const name of ['Clock', 'Routine', 'Maple session', 'Old', 'Nap']) assert.ok(all.includes(name))
  await assert.rejects(detail(a, 'agent:maple:other'), /belonging/)
  await assert.rejects(detail(a, 'agent:main:missing'), /no longer/)
})
test('Session patches carry the reviewed version, reject reused IDs and preserve booleans for fast mode', async () => {
  const entry: Data = { ...first, markedUnreadAt: 9 }
  const a = workbench({ 'sessions.list': () => ({ sessions: [entry] }), 'sessions.patch': () => ({ key }) })
  let page = await detail(a)
  page = await a.apply(page, 'Mark as read')
  assert.deepEqual(a.sent('sessions.patch')[0], {
    key,
    agentId: 'main',
    expectedSessionId: 'books-1',
    expectedLifecycleRevision: 'r3',
    unread: false,
    expectedMarkedUnreadAt: 9,
  })
  page = await a.apply(page, 'Change fast mode', { value: '2' })
  assert.equal(a.sent('sessions.patch')[1].fastMode, false)
  const ticket = await a.review(page, 'Archive session')
  entry.sessionId = 'different'
  await assert.rejects(a.confirm(page, ticket.token), /changed/)
  assert.equal(a.sent('sessions.patch').length, 2)
  a.state.admin = false
  page = await detail(a)
  assert.doesNotMatch(JSON.stringify(page), /Change verbose output/)
  assert.match(JSON.stringify(page), /Change fast mode/)
  entry.running = true
  await assert.rejects(a.apply(page, 'Pin session'), /finish/)
})
test('Snooze evening cutoff and Sundays do not produce duplicate or past choices', () => {
  const early = snoozeChoices(new Date(2026, 0, 5, 12))
  assert.deepEqual(
    early.map(([ts]) => new Date(Number(ts)).getHours()),
    [13, 15, 18, 9, 9],
  )
  assert.equal(new Date(Number(early.at(-1)![0])).getDay(), 1)
  assert.equal(snoozeChoices(new Date(2026, 0, 4, 17)).length, 3)
})
test('Session groups are changed only against the reviewed order and defaults', async () => {
  const groups: Data[] = [
    { id: 'b', name: 'Book', position: 1 },
    { name: 'Art', position: 0 },
  ]
  const a = fixtures({
    'sessions.groups.list': () => ({ groups }),
    'sessions.groups.put': () => ({}),
    'sessions.groups.update': () => ({}),
    'sessions.patch': () => ({ key }),
  })
  let page = await a.visit(await a.open('sessionWorkspace'), 'Session groups')
  page = await a.apply(page, 'New group', { name: 'Paper' })
  assert.deepEqual(a.sent('sessions.groups.put'), [{ names: ['Art', 'Book', 'Paper'] }])
  await a.apply(page, 'Group defaults', { cwd: '/Studio', tree: 'true' })
  assert.deepEqual(a.sent('sessions.groups.update'), [{ name: 'Art', cwd: '/Studio', worktree: true }])
  await a.apply(await detail(a), 'Move to group', { category: 'b' })
  assert.equal(a.sent('sessions.patch')[0].category, 'b')
  page = await a.visit(await a.open('sessionWorkspace'), 'Session groups')
  groups.push({ name: 'Elsewhere', position: 2 })
  await assert.rejects(a.apply(page, 'New group', { name: 'Folios' }), /groups changed/)
  assert.equal(a.sent('sessions.groups.put').length, 1)
})
test('Bulk archive excludes cron, home and other agents, checks identity and reports partial gateway success', async () => {
  const list: Data[] = structuredClone(sessions)
  const a = workbench({
    'sessions.list': () => ({ sessions: list }),
    'sessions.patchMany': () => ({
      outcomes: [
        { key, ok: true },
        { key: second.key, ok: false, error: { message: 'Approval active' } },
      ],
    }),
  })
  const page = await a.open('sessionWorkspace')
  const command = a.actions(page).find((c) => c.label === 'Archive sessions')!
  assert.equal(command.fields[0].choices?.length, 2)
  const ticket = await a.review(page, 'Archive sessions', { sessions: '[0,1]' })
  list[0].sessionId = 'reused'
  await assert.rejects(a.confirm(page, ticket.token), /changed/)
  list[0].sessionId = first.sessionId
  const result = await a.apply(page, 'Archive sessions', { sessions: '[0,1]' })
  assert.match(result.notice!, /1 of 2 confirmed.*Approval active/)
  assert.deepEqual(a.sent('sessions.patchMany'), [
    {
      targets: [
        { key, expectedSessionId: 'books-1' },
        { key: second.key, expectedSessionId: 'other-1' },
      ],
      patch: { archived: true },
    },
  ])
})
test('Session file edits keep the gateway handle and exact whitespace, with edits blocked on conflict or truncation', async () => {
  const file = {
    path: '/Studio/a.md',
    workspacePath: 'a.md',
    content: '  start\n',
    hash: 'first',
    truncated: false,
  }
  const a = fixtures({
    'sessions.files.list': () => ({
      browser: { entries: [file] },
      files: [{ path: 'changed.txt', sessionKind: 'modified' }],
    }),
    'sessions.files.get': () => ({ file }),
    'sessions.files.set': () => ({ hash: 'new' }),
  })
  const open = async () => a.visit(await a.visit(await detail(a), 'Session files'), 'View file')
  const initial = await open()
  file.hash = 'changed'
  await assert.rejects(a.apply(initial, 'Edit session file', { content: 'added' }), /file changed/)
  await a.apply(await open(), 'Edit session file', { content: '  final\n' })
  assert.deepEqual(a.sent('sessions.files.set'), [
    { sessionKey: key, path: file.path, content: '  final\n', expectedHash: 'changed' },
  ])
  file.truncated = true
  assert.doesNotMatch(JSON.stringify(await open()), /Edit session file/)
})
test('History skips hidden and pending entries, blocks stale rewinds, and shows returned text without touching local drafts', async () => {
  const messages: Data[] = [
    { role: 'user', content: 'Check chapter', __openclaw: { id: 'stable' } },
    { role: 'user', id: 'pending:edit', content: 'pending edit' },
    { role: 'user', id: 'internal', display: false, content: 'Hidden question' },
    { role: 'assistant', id: 'a', content: 'Answer' },
  ]
  const a = fixtures({
    'chat.history': () => ({ messages }),
    'sessions.rewind': () => ({ editorText: 'Check chapter' }),
    'sessions.fork': () => ({
      sessionKey: second.key,
      editorText: 'Revise chapter',
      editorAttachments: [{}, {}],
    }),
  })
  const page = await a.visit(await detail(a), 'Branches and history')
  assert.doesNotMatch(JSON.stringify(page), /pending edit|Hidden question|Answer/)
  messages.push({ role: 'user', id: 'new', content: 'Another question' })
  await assert.rejects(a.apply(page, 'Rewind here'), /changed/)
  const result = await a.apply(page, 'Fork here')
  assert.deepEqual(a.sent('sessions.fork'), [{ sessionKey: key, entryId: 'stable' }])
  assert.match(JSON.stringify(result), /Revise chapter/)
  assert.match(JSON.stringify(result), /2 attachments/)
  assert.equal(a.sent('sessions.rewind').length, 0)
})
const options = {
  personal: { generation: 'v1', state: 'connected', account: { accountId: 80, login: 'typist' } },
  shared: { accountId: 70, login: 'publisher', source: 'gh' },
  repository: { fullName: 'press/books' },
}
test('Publishing verifies the repository, selected account and changes, retaining its idempotency key through a lost response', async () => {
  let responseLost = true
  const account = structuredClone(options)
  const diff = { branch: 'next', additions: 1, files: [{ path: 'cover.txt', patch: '+new' }] }
  const a = fixtures({
    'sessions.diff': () => diff,
    'sessions.github.options': () => account,
    'sessions.github.publish': () => {
      if (responseLost) throw Error('offline')
      return { status: 'failed', message: 'Missing rights', url: 'https://example.com/not-a-pull-request' }
    },
  })
  const page = await a.visit(await detail(a), 'GitHub pull request')
  await assert.rejects(a.apply(page, 'Publish pull request'), /offline/)
  diff.additions = 2
  await assert.rejects(a.apply(page, 'Publish pull request'), /diff changed/)
  diff.additions = 1
  account.shared.login = 'someone-else'
  await assert.rejects(a.apply(page, 'Publish pull request'), /account or repository/)
  account.shared.login = 'publisher'
  responseLost = false
  const result = await a.apply(page, 'Publish pull request')
  assert.match(JSON.stringify(result), /Missing rights/)
  assert.doesNotMatch(JSON.stringify(result), /not-a-pull-request|Open pull request/)
  const edits = a.sent('sessions.github.publish')
  assert.equal(edits.length, 2)
  assert.deepEqual(edits[0], edits[1])
  assert.deepEqual(edits[0].selection, { source: 'shared', expected: options.shared })
})
test('Personal publishing requires current account, digest, destination and exact request ID across two reviews', async () => {
  const result = { status: 'needs_confirmation', requestId: 'pending-test' }
  const confirmation = {
    account: options.personal.account,
    generation: 'v1',
    requestDigest: 'pending-hash',
    repository: 'press/books',
    pushRepository: 'typist/books',
    baseBranch: 'main',
    branch: 'dev',
  }
  const a = fixtures({
    'sessions.github.options': () => options,
    'sessions.github.publish': () => result,
    'sessions.github.status': () => ({ result, confirmation }),
    'sessions.github.confirm': () => ({
      result: {
        status: 'published',
        requestId: result.requestId,
        url: 'https://github.com/press/books/pull/1',
      },
    }),
  })
  const start = await a.visit(await detail(a), 'GitHub pull request')
  const page = await a.apply(start, 'Publish pull request', { account: 'personal', title: 'Cover' })
  assert.doesNotMatch(JSON.stringify(page), /pending-hash/)
  assert.equal(a.sent('sessions.github.confirm').length, 0)
  const ticket = await a.review(page, 'Confirm publication')
  assert.match(ticket.explanation, /typist\/books.*dev.*press\/books.*main/)
  confirmation.requestDigest = 'another-hash'
  await assert.rejects(a.confirm(page, ticket.token), /changed/)
  confirmation.requestDigest = 'pending-hash'
  const response = await a.apply(page, 'Confirm publication')
  assert.match(JSON.stringify(response), /Pull request published/)
  assert.deepEqual(a.sent('sessions.github.confirm'), [
    {
      sessionKey: key,
      requestId: result.requestId,
      generation: 'v1',
      account: confirmation.account,
      requestDigest: 'pending-hash',
    },
  ])
  assert.deepEqual(a.state.opens, [])
})
test('Session settings thinkingLevel derives dynamic model options, omits unadvertised adaptive and preserves stored values', async () => {
  // Without models.list, fallback omits adaptive unless already stored on the session.
  const storedAdaptive: Data = { ...first, model: 'google/gemini-2.5-pro', thinkingLevel: 'adaptive' }
  const fallback = workbench({
    'sessions.list': () => ({ sessions: [{ ...first, model: 'openai/gpt-5' }] }),
    'sessions.patch': () => ({ key }),
  })
  const fallbackChoice = fallback.actions(await detail(fallback)).find((c) => c.label === 'Change thinking')!
  assert.deepEqual(
    fallbackChoice.fields[0].options?.map(([, title]) => title),
    ['Default', 'Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra high'],
  )

  const preserved = workbench({
    'sessions.list': () => ({ sessions: [storedAdaptive] }),
    'sessions.patch': () => ({ key }),
  })
  const preservedChoice = preserved.actions(await detail(preserved)).find((c) => c.label === 'Change thinking')!
  assert.ok(preservedChoice.fields[0].options?.some(([, title]) => title === 'Adaptive'))

  // With models.list advertising persistent (and no adaptive), Change thinking offers persistent only.
  const astra: Data = { ...first, model: 'openai/gpt-6.3-astra' }
  const dynamic = workbench({
    'sessions.list': () => ({ sessions: [astra] }),
    'models.list': () => ({
      models: [
        { id: 'openai/gpt-6.3-astra', provider: 'openai', thinkingLevels: ['off', 'high', 'persistent'] },
      ],
    }),
    'sessions.patch': () => ({ key }),
  })
  const page = await detail(dynamic)
  const change = dynamic.actions(page).find((c) => c.label === 'Change thinking')!
  assert.deepEqual(
    change.fields[0].options?.map(([, title]) => title),
    ['Default', 'Off', 'High', 'Persistent'],
  )
  await dynamic.apply(page, 'Change thinking', { value: '3' })
  assert.equal(dynamic.sent('sessions.patch')[0].thinkingLevel, 'persistent')
})
test('session groups move up and down as one shared order, and stop when someone else changed them', async () => {
  let groups = ['Art', 'Book', 'Paper'].map((name) => ({ name, id: name }))
  const a = workbench({
    'sessions.list': () => ({ sessions: [] }),
    'sessions.groups.list': () => ({ groups }),
    'sessions.groups.put': ({ names }) => {
      groups = (names as string[]).map((name) => ({ name, id: name }))
      return {}
    },
  })
  const open = async () => a.visit(await a.open('sessionWorkspace'), 'Session groups')
  const page = await open()
  const labels = page.groups.find((g) => g.title === 'Shared groups')!.rows.map((r) => r.actions!.map((c) => c.label))
  assert.deepEqual(labels, [['Move down'], ['Move up', 'Move down'], ['Move up']])
  assert.ok(a.actions(page).filter((c) => /^Move/.test(c.label)).every((c) => c.tucked))
  const next = await a.apply(page, 'Move down')
  assert.deepEqual(a.sent('sessions.groups.put'), [{ names: ['Book', 'Art', 'Paper'] }])
  groups = [...groups, { name: 'New', id: 'New' }]
  await assert.rejects(a.apply(next, 'Move up'), /groups changed/)
  assert.equal(a.sent('sessions.groups.put').length, 1)
  a.service.clear()
})
