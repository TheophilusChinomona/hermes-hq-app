import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayHttpError, type GatewayHttp } from '../electron/gatewayHttp'
import { remoteTasks } from '../electron/remoteTasks'
import { taskDocuments } from '../electron/taskDocuments'
import { normalizeTask } from '../src/shared/tasks'

type Call = { path: string; method?: string; body?: unknown; profile: string; includeDefaultProfile?: boolean }

function makeFixture(opts?: { owner?: () => string | undefined }) {
  const calls: Call[] = []
  let rev = 1
  const sections: Array<{ id: string; name: string; color?: string; today?: boolean }> = [
    { id: 'work', name: 'Work', color: 'blue', today: true },
  ]
  const tasks: Array<Record<string, unknown> & { id: string; rev: number; made: Array<Record<string, unknown>> }> = [
    {
      id: 't1',
      title: 'Draft release note',
      notes: 'Keep it concise',
      who: 'bot',
      bot: 'jasper',
      status: 'open',
      priority: 2,
      rev: 1,
      prep: false,
      created_at: '2026-01-01T00:00:00Z',
      steps: [{ id: 's1', title: 'Collect highlights', done: false, who: 'bot' }],
      made: [{ id: 'f1', kind: 'file', title: 'brief.md', ref: '/remote/brief.md' }],
    },
  ]
  const goals = [{ id: 'g1', title: 'Ship v2', status: 'active', rev: 1 }]
  let ideasEnabled = true
  let failOnce: { status: number; message: string } | undefined

  const http: GatewayHttp = async (req) => {
    calls.push({
      path: req.path,
      method: req.method ?? 'GET',
      body: req.body,
      profile: req.profile,
      includeDefaultProfile: req.includeDefaultProfile,
    })
    if (failOnce) {
      const err = failOnce
      failOnce = undefined
      throw new GatewayHttpError(err.status, err.message)
    }
    if (req.current && !req.current()) throw Error('Owner changed')
    const p = req.path.replace('/api/plugins/hermes-hq-push', '')
    const m = req.method ?? 'GET'
    const body = (req.body ?? {}) as Record<string, unknown>

    if (m === 'GET' && p === '/tasks') {
      return { enabled: true, rev, tasks, goals, sections, ideas: ideasEnabled, offers: [] }
    }
    if (m === 'GET' && p === '/tasks/ideas') {
      return { ideas: [{ id: 'i1', title: 'Audit settings', why: 'Check sync' }] }
    }
    if (m === 'GET' && p === '/tasks/settings') {
      return { enabled: true, goals: true, ideas: ideasEnabled, prep: true, offers: true }
    }
    if (m === 'PUT' && p === '/tasks/settings') {
      if (typeof body.ideas === 'boolean') ideasEnabled = body.ideas
      return { ok: true }
    }
    if (m === 'PUT' && p === '/tasks/sections') {
      const next = (body.sections as Array<Record<string, unknown>>).map((s, idx) => ({
        id: String(s.id || `sec-${idx}`),
        name: String(s.name),
        color: typeof s.color === 'string' ? s.color : undefined,
        today: typeof s.today === 'boolean' ? s.today : undefined,
      }))
      sections.splice(0, sections.length, ...next)
      rev += 1
      return { sections }
    }
    if (m === 'POST' && p === '/tasks') {
      rev += 1
      const item = {
        id: `t${tasks.length + 1}`,
        title: String(body.title),
        notes: typeof body.notes === 'string' ? body.notes : '',
        who: body.who === 'bot' ? 'bot' : 'me',
        bot: typeof body.bot === 'string' ? body.bot : null,
        status: 'open',
        priority: typeof body.priority === 'number' ? body.priority : 0,
        rev,
        prep: false,
        created_at: '2026-01-02T00:00:00Z',
        steps: Array.isArray(body.steps) ? body.steps : [],
        made: [],
      }
      tasks.push(item)
      return item
    }
    const taskMatch = p.match(/^\/tasks\/([^/]+)$/)
    if (taskMatch && m === 'PATCH') {
      const item = tasks.find((t) => t.id === taskMatch[1])
      if (!item) throw new GatewayHttpError(404, 'Not found')
      if (body.rev !== item.rev) throw new GatewayHttpError(409, 'Conflict')
      rev += 1
      Object.assign(item, body, { rev })
      return item
    }
    if (taskMatch && m === 'DELETE') {
      const idx = tasks.findIndex((t) => t.id === taskMatch[1])
      if (idx < 0) throw new GatewayHttpError(404, 'Not found')
      tasks.splice(idx, 1)
      rev += 1
      return { ok: true }
    }
    if (m === 'POST' && p.startsWith('/tasks/prep-job/')) {
      return { ok: true }
    }
    if (m === 'POST' && p === '/tasks/ideas/i1/add') {
      return { already: true }
    }
    if (m === 'POST' && p === '/tasks/ideas/i1/dismiss') {
      return { ok: true }
    }
    if (m === 'POST' && p === '/tasks/offers/o1') {
      return { ok: true }
    }
    if (m === 'POST' && p === '/goals') {
      const g = { id: 'g2', title: String(body.title), status: 'active', rev: 1 }
      goals.push(g)
      return g
    }
    if (m === 'PATCH' && p === '/goals/g1') {
      goals[0] = { ...goals[0], ...body, rev: goals[0].rev + 1 }
      return goals[0]
    }
    if (m === 'POST' && p.match(/^\/tasks\/([^/]+)\/attach$/)) {
      const item = tasks.find((t) => t.id === p.split('/')[2])!
      item.made.push({
        id: `m${item.made.length + 1}`,
        kind: String(body.kind),
        title: String(body.name || body.title),
        ref: String(body.url || '/remote/new'),
      })
      rev += 1
      item.rev = rev
      return { ok: true }
    }
    if (m === 'DELETE' && p.match(/^\/tasks\/([^/]+)\/made\/([^/]+)$/)) {
      const parts = p.split('/')
      const item = tasks.find((t) => t.id === parts[2])!
      item.made = item.made.filter((f) => f.id !== parts[4])
      rev += 1
      item.rev = rev
      return { ok: true }
    }
    throw Error(`Unhandled mock route: ${m} ${p}`)
  }

  const profiles = { known: (id: string) => ['default', 'jasper', 'atlas'].includes(id) }
  const owner = opts?.owner ?? (() => 'remote-owner-1')
  const adapter = remoteTasks(http, profiles, owner)
  return {
    calls,
    adapter,
    setFailOnce: (status: number, message = 'err') => {
      failOnce = { status, message }
    },
  }
}

test('remoteTasks loads tasks + ideas, creates lists/tasks, updates tasks, and reconciles prep jobs', async () => {
  const { calls, adapter } = makeFixture()
  const list = await adapter.ops.tasks({ profile: 'jasper' })
  assert.equal(list.tasks.length, 1)
  assert.equal(list.ideas?.length, 1)
  assert.equal(calls[0].profile, 'default')
  assert.equal(calls[0].includeDefaultProfile, true)

  const reminders = await adapter.ops.taskReminders({ profile: 'default', previews: true })
  assert.deepEqual(reminders, [])

  const sec = await adapter.ops.taskListCreate({ profile: 'default', rev: list.rev, name: 'Personal' })
  assert.equal(sec.name, 'Personal')

  const created = await adapter.ops.taskCreate({
    profile: 'default',
    fields: { title: 'Write checklist', who: 'me', steps: [{ id: 'x', title: 'One', done: false, who: 'bot' }] },
  })
  assert.equal(created.who, 'me')
  assert.equal(created.steps?.[0].who, 'me')

  const updated = await adapter.ops.taskUpdate({
    profile: 'default',
    id: 't1',
    rev: 1,
    fields: { status: 'done', bot: 'jasper' },
  })
  assert.equal(updated.status, 'done')
  assert.ok(calls.some((c) => c.method === 'POST' && c.path === '/api/plugins/hermes-hq-push/tasks/prep-job/jasper'))

  await assert.rejects(
    () => adapter.ops.taskCreate({ profile: 'default', fields: { title: 'Bad bot', bot: 'ghost' } }),
    /existing Bot/,
  )
})

test('remoteTasks translates 409/404 errors and rejects owner changes', async () => {
  let ownerId: string | undefined = 'owner-a'
  const { adapter, setFailOnce } = makeFixture({ owner: () => ownerId })

  setFailOnce(409)
  await assert.rejects(() => adapter.ops.tasks({ profile: 'default' }), /changed in HQ/)

  setFailOnce(404)
  await assert.rejects(() => adapter.ops.tasks({ profile: 'default' }), /no longer available/)

  ownerId = undefined
  await assert.rejects(() => adapter.ops.tasks({ profile: 'default' }), /Reconnect to this gateway/)
})

test('remoteTasks handles goals, sections, promote, ideas, offers, chatLink, and remote document preview refusal', async () => {
  const { adapter } = makeFixture()
  const initial = await adapter.ops.tasks({ profile: 'default' })

  const afterGoal = await adapter.ops.taskChange({
    profile: 'default',
    change: {
      kind: 'goal',
      fields: {
        title: 'Expand coverage',
        why: 'Protect parity',
        due: null,
        status: 'active',
        milestones: [],
        measure: null,
        lead: 'jasper',
        helpers: [],
        review: null,
        adds: 'ask',
        known_to_all: false,
      },
    },
  })
  assert.equal(afterGoal.goals?.length, 2)

  const afterIdea = await adapter.ops.taskChange({
    profile: 'default',
    change: { kind: 'idea', id: 'i1', action: 'add' },
  })
  assert.match(afterIdea.warning ?? '', /already open/)

  const afterOffer = await adapter.ops.taskChange({
    profile: 'default',
    change: { kind: 'offer', id: 'o1', action: 'accept' },
  })
  assert.ok(afterOffer.tasks.length >= 1)

  const afterPromote = await adapter.ops.taskChange({
    profile: 'default',
    change: { kind: 'promote', task: { id: 't1', rev: initial.tasks[0].rev }, step: 's1' },
  })
  assert.ok(afterPromote.tasks.some((t) => t.title === 'Collect highlights'))

  const linked = await adapter.chatLink({
    profile: 'default',
    id: 't1',
    rev: afterPromote.tasks.find((t) => t.id === 't1')!.rev,
    bot: 'jasper',
    session_id: 'sid-123',
  })
  assert.deepEqual(normalizeTask(linked).chat, { profile: 'jasper', session_id: 'sid-123' })

  const afterLink = await adapter.documentStore({
    profile: 'default',
    id: 't1',
    rev: linked.rev,
    action: 'link',
    url: 'https://example.invalid/spec',
    title: 'Spec',
  })
  assert.ok(afterLink.list?.tasks.find((t) => t.id === 't1')?.made?.some((m) => m.title === 'Spec'))

  const docs = taskDocuments({
    available: () => true,
    store: adapter.documentStore,
    pick: async () => undefined,
    files: {
      inspectTile: async () => {
        throw Error('should not inspect local file')
      },
      inspect: async () => {
        throw Error('should not inspect local file')
      },
    },
  })
  const rev = afterLink.list!.tasks.find((t) => t.id === 't1')!.rev
  await assert.rejects(
    () => docs({ profile: 'default', id: 't1', rev, action: 'preview', item: 'f1' }),
    /remote gateway computer/,
  )
})

test('a transient outage preserves Tasks while revoked, disabled and missing services retire the pin and snapshot', async () => {
  const { railAvailable, saveRail, visibleRail } = await import('../src/shared/rail')
  const pins = saveRail({ order: ['bots', 'tasks', 'jobs'], hidden: [] })
  for (const status of [401, 403, 404, 'disabled']) {
    const host = { platform: 'darwin', gatewayName: 'Archive' } as import('../src/shared/types').HostInfo
    let fault: number | string | undefined
    const adapter = remoteTasks(async q => {
      if (typeof fault === 'number') throw new GatewayHttpError(fault)
      if (fault === 'disabled') return { settings: { enabled: false }, tasks: [] }
      if (q.path.endsWith('/settings')) return { enabled: true }
      assert.equal(q.query, undefined)
      return { rev: 4, tasks: [] }
    }, { known: () => true }, () => 'archive', undefined, available => { host.remoteTasks = available })
    const profile = 'default'
    await adapter.ops.tasks({ profile })
    fault = 0
    await adapter.probe()
    assert.ok(railAvailable('tasks', host))
    fault = status
    await assert.rejects(adapter.ops.tasks({ profile }))
    assert.deepEqual(visibleRail(pins, host), ['bots', 'jobs'])
    await assert.rejects(adapter.ops.taskCreate({ profile, fields: { title: 'Draft' } }), /unavailable/)
    fault = undefined
    await adapter.probe()
    assert.deepEqual(visibleRail(pins, host), ['bots', 'tasks', 'jobs'])
    assert.equal((await adapter.ops.tasks({ profile })).rev, 4)
  }
})

test('concurrent list and verified attachment reads share one request and since is scoped to the owner', async () => {
  const queries: (string | undefined)[] = []
  let owner = 'first'
  const adapter = remoteTasks(async q => {
    queries.push(q.query?.since)
    return q.query ? { unchanged: true, rev: 5 } : { rev: 5, tasks: [{
      id: 'one', rev: 2, title: 'Proof', made: [{ id: 'f', kind: 'file', ref: '/proof.pdf', by: 'you' }],
    }] }
  }, { known: () => true }, () => owner)
  const profile = 'default'
  const q = { profile, id: 'one', rev: 2, item: 'f' }
  const [, ref] = await Promise.all([adapter.ops.tasks({ profile }), adapter.attachment(q)])
  assert.deepEqual(ref, { path: '/proof.pdf', profile, sid: '' })
  await assert.rejects(adapter.attachment({ ...q, rev: 1 }))
  owner = 'second'
  await adapter.ops.tasks({ profile })
  assert.deepEqual(queries, [undefined, '5', undefined])
})

test('partial bulk changes stop at the first failure and a queued write cannot cross owners', async () => {
  let owner = 'archive'
  const sent: string[] = []
  const items = ['a', 'b', 'c'].map(id => ({ id, rev: 1 }))
  const { ops } = remoteTasks(async q => {
    if (q.method === 'GET') return { rev: 1, tasks: items.map(t => ({ ...t, title: t.id })) }
    sent.push(q.path.split('/').at(-1)!)
    if (sent.length === 2) throw new GatewayHttpError(409)
    return {}
  }, { known: () => true }, () => owner)
  const profile = 'default'
  await assert.rejects(ops.taskChange({ profile, change: { kind: 'delete', items } }), /Some changes were saved/)
  const late = ops.taskCreate({ profile, fields: { title: 'Late' } })
  owner = 'replacement'
  await assert.rejects(late, /connection changed/)
  assert.deepEqual(sent, ['a', 'b'])
})
