import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import type { WidgetView } from '../electron/claw/widget'
import { tabId } from '../electron/claw/dashboards'
const sessionKey = 'agent:main:orders',
  agentId = 'main'
const ref = { sessionKey, agentId }
const session = { key: sessionKey, title: 'Orders' }
const board = {
  sessionKey,
  revision: 3,
  tabs: [
    { tabId: 'ink', title: 'Ink' },
    { tabId: 'prints', title: 'Prints' },
  ],
}
const widget = {
  name: 'orders',
  instanceId: 'x1',
  revision: 2,
  grantState: 'granted',
  frameUrl: '/widget',
  viewTicket: 'gateway-private-ticket',
}
const list = () => ({ sessions: [session] })
test('Dashboard mutations recheck revision, generate distinct tab IDs and enforce sizes and unique names', async () => {
  const data = { ...board, widgets: [widget] }
  const a = workbench({
    'sessions.list': list,
    'board.get': () => data,
    'board.update': () => ({ ok: true }),
    'board.widget.put': () => ({ ok: true }),
  })
  const view = await a.visit(await a.open('dashboards'), 'Open dashboard')
  assert.equal(tabId('PAPER Sizes', new Set(['paper-sizes'])), 'paper-sizes-2')
  assert.doesNotMatch(JSON.stringify(view), /gateway-private-ticket/)
  await assert.rejects(a.review(view, 'Resize widget', { width: '13' }), /1 to 12/)
  await assert.rejects(a.review(view, 'Add HTML widget', { name: 'orders', html: '<h1>A</h1>' }), /unique/)
  const moved = await a.apply(view, 'Move widget', { target: 'prints' })
  assert.deepEqual(a.sent('board.update'), [
    { ...ref, ops: [{ kind: 'widget_move', name: 'orders', tabId: 'prints' }] },
  ])
  const added = await a.apply(moved, 'Add HTML widget', { name: 'New press', html: '<h1>B</h1>' })
  assert.deepEqual(a.sent('board.widget.put'), [
    { ...ref, name: 'new-press', placement: { tabId: 'ink' }, content: { kind: 'html', html: '<h1>B</h1>' } },
  ])
  data.revision++
  await assert.rejects(a.apply(added, 'Delete tab'), /dashboard changed/)
  assert.equal(a.sent('board.update').length, 1)
})
test('Dashboard grants bind the widget instance and never project pending contents, links or tickets', async () => {
  const pending = {
    ...widget,
    grantState: 'pending',
    declared: { tools: ['studio'] },
    props: { blocks: [{ type: 'text', text: 'should-be-hidden' }] },
  }
  const a = workbench({
    'sessions.list': list,
    'board.get': () => ({ ...board, widgets: [pending] }),
    'board.widget.grant': () => ({ ok: true }),
  })
  const gallery = await a.open('dashboards')
  const view = await a.visit(gallery, 'Open dashboard')
  assert.doesNotMatch(JSON.stringify([view, gallery]), /gateway-private-ticket|should-be-hidden/)
  await a.apply(view, 'Grant access')
  assert.deepEqual(a.sent('board.widget.grant'), [
    { ...ref, decision: 'granted', name: 'orders', instanceId: 'x1', revision: 2 },
  ])
  const second = await a.visit(await a.open('dashboards'), 'Open dashboard')
  pending.instanceId = 'x2'
  await assert.rejects(a.apply(second, 'Grant access'), /dashboard changed/)
})
test('Session reports preserve ordered data, empty cells, repeated labels and negative values', async () => {
  const blocks = [
    {
      type: 'table',
      columns: ['Unit', 'Unit', 'Name'],
      rows: [
        ['', '', 1],
        [false, 3],
      ],
    },
    {
      type: 'chart',
      points: [
        { label: 'A', value: -1 },
        { label: 'A', value: 0 },
      ],
    },
  ]
  const a = workbench({
    'sessions.list': list,
    'board.get': () => ({ ...board, widgets: [{ name: 'orders', props: { blocks } }] }),
  })
  const report = await a.visit(await a.visit(await a.open('dashboards'), 'Open dashboard'), 'Read report')
  const entries = report.groups.flatMap((g) => g.rows)
  assert.deepEqual(entries[0].table, {
    columns: blocks[0].columns,
    rows: [
      ['', '', '1'],
      ['false', '3', ''],
    ],
  })
  assert.deepEqual(entries[1].chart?.points, blocks[1].points)
})
test('Linked progress remains read only while editable progress preserves plan and rejects stale or mismatched revisions', async () => {
  const other = 'agent:maple:paper'
  let revision = 1
  const a = workbench({
    'sessions.list': list,
    'board.get': () => ({
      ...board,
      widgets: [{ name: 'orders', pluginKind: 'session:progress', props: { sessionKey: other } }],
    }),
    'progressCard.get': (q) => ({
      card: { sessionKey: q.sessionKey, revision, steps: [{ step: 'Print', status: 'pending' }] },
    }),
    'progressCard.put': () => ({ ok: true }),
  })
  const open = async () => a.visit(await a.open('dashboards'), 'Open dashboard')
  const linked = await a.visit(await open(), 'Linked progress')
  assert.deepEqual(a.sent('progressCard.get')[0], { sessionKey: other, agentId: 'maple' })
  assert.equal(a.actions(linked).length, 0)
  const current = await a.visit(await open(), 'Task progress')
  revision++
  await assert.rejects(a.apply(current, 'Edit progress notes', { notes: 'New' }), /progress card changed/)
  const page = await open()
  a.methods['progressCard.get'] = () => ({ card: { sessionKey: other } })
  await assert.rejects(a.visit(page, 'Task progress'), /different session/)
  assert.equal(a.sent('progressCard.put').length, 0)
})
test('Widget actions use only the main-process ticket, require confirmation and stop after the window or account changes', async () => {
  let view!: WidgetView
  const current = { ...widget }
  const a = workbench(
    {
      'sessions.list': list,
      'board.get': () => ({ ...board, widgets: [current] }),
      'board.data.read': () => ({ value: 2, token: 'never' }),
      'board.action': () => ({ ok: true }),
      'board.event': () => ({ ok: true }),
      'board.prompt.authorize': () => ({ confirmationRequired: false }),
      'chat.send': () => ({ ok: true }),
    },
    {
      gateway: () => 'wss://gateway.test',
      widget: async (input) => {
        view = input
      },
    },
  )
  const page = await a.visit(await a.open('dashboards'), 'Open dashboard')
  await a.apply(page, 'Open widget')
  const approved = async () => {}
  const declined = async () => {
    throw Error('Cancelled')
  }
  assert.equal(view.url, 'https://gateway.test/widget')
  await assert.rejects(view.invoke('config.patch', {}, approved), /Unsupported/)
  const data = await view.invoke('data.read', { bindingId: 'ink', ticket: 'forged' }, approved)
  assert.doesNotMatch(JSON.stringify(data), /never/)
  assert.deepEqual(a.sent('board.data.read'), [{ ticket: widget.viewTicket, bindingId: 'ink' }])
  await assert.rejects(view.invoke('prompt.send', { text: 'Print now' }, declined), /Cancelled/)
  assert.equal(a.sent('chat.send').length, 0)
  await view.invoke('prompt.send', { text: 'Print now' }, approved)
  assert.equal(a.sent('chat.send')[0].sessionKey, sessionKey)
  await view.invoke('state.emit', { payload: { copy: 1 } }, approved)
  await view.invoke('state.emit', { payload: { copy: 1 } }, approved)
  assert.equal(a.sent('board.event').length, 1)
  await assert.rejects(view.invoke('state.emit', { payload: '😀'.repeat(4096) }, approved), /too large/)
  current.viewTicket = 'updated'
  await view.invoke('cron.trigger', { jobId: 'a' }, approved)
  assert.deepEqual(a.sent('board.action'), [{ action: 'cron.trigger', ticket: 'updated', jobId: 'a' }])
  current.revision++
  await assert.rejects(view.invoke('action.run', { action: 'print' }, approved), /Widget changed/)
  view.close()
  await assert.rejects(view.invoke('data.read', { bindingId: 'old' }, approved), /disconnected/)
})
test('a dashboard draws every tab’s widgets as cards and never sends pending contents or tickets', async () => {
  const a = workbench(
    {
      'sessions.list': list,
      'board.get': () => ({
        ...board,
        widgets: [
          { ...widget, sizeW: 12, sizeH: 6 },
          {
            name: 'stock',
            tabId: 'prints',
            props: { blocks: [{ type: 'text', title: 'Stock', text: 'Forty' }] },
          },
          { name: 'job', tabId: 'prints', pluginKind: 'session:progress' },
          {
            ...widget,
            name: 'locked',
            grantState: 'pending',
            props: { blocks: [{ type: 'text', text: 'Secret stock' }] },
          },
        ],
      }),
      'board.update': () => ({ ok: true }),
      'progressCard.get': () => ({ card: { sessionKey, steps: [{ step: 'Print', status: 'in_progress' }] } }),
    },
    { gateway: () => 'wss://gateway.test', frame: async () => 'hq-plugin://claw/x' },
  )
  const view = await a.visit(await a.open('dashboards'), 'Open dashboard')
  const cards = view.groups.flatMap((g) => (g.widget ? [g.widget] : []))
  assert.deepEqual(
    cards.map((c) => [c.tab, c.width, !!c.live, c.state]),
    [
      ['ink', 12, true, undefined],
      ['prints', 6, false, undefined],
      ['prints', 6, false, undefined],
      ['ink', 6, false, 'Waiting'],
    ],
  )
  assert.equal(cards[1].body[0].body, 'Forty')
  assert.ok(cards[2].progress && JSON.stringify(cards[2].body).includes('Print'))
  assert.deepEqual(
    view.dashboard!.tabs.map((t) => t.title),
    ['Ink', 'Prints'],
  )
  assert.ok(JSON.stringify(view.dashboard!.progress).includes('Print'))
  assert.doesNotMatch(JSON.stringify(view), /gateway-private-ticket|Secret stock/)
  // The same widget keeps its frame across a refresh. A new revision starts again.
  const again = (await a.service.run({ profile: 'main', action: 'refresh', page: view.id })).panel!
  assert.equal(again.groups.find((g) => g.widget)!.widget!.id, cards[0].id)
  assert.equal(new Set(cards.map((c) => c.key)).size, 4)
  a.service.clear()
})
test('an inline widget keeps its ticket in main, asks before acting and closes with the account', async () => {
  const opened: WidgetView[] = [],
    closed: string[] = [],
    asked: string[] = []
  const current = { ...widget }
  let allow = false
  const a = workbench(
    {
      'sessions.list': list,
      'board.get': () => ({ ...board, widgets: [current] }),
      'board.data.read': () => ({ value: 2, token: 'never' }),
      'board.action': () => ({ ok: true }),
      'board.event': () => ({ ok: true }),
    },
    {
      gateway: () => 'wss://gateway.test',
      frame: async (view, id) => {
        opened.push(view)
        return 'hq-plugin://claw/' + id
      },
      unframe: (id) => void closed.push(id),
      confirmWidget: async (name, title) => {
        asked.push(name + ' ' + title)
        if (!allow) throw Error('Declined.')
      },
    },
  )
  const profile = 'main'
  const view = await a.visit(await a.open('dashboards'), 'Open dashboard')
  const id = view.groups.find((g) => g.widget)!.widget!.id
  const open = (page: string, name = id) => a.service.frame({ profile, action: 'open', page, widget: name })
  await assert.rejects(open(view.id, 'other'), /changed/)
  await assert.rejects(
    a.service.frame({ profile: 'maple', action: 'open', page: view.id, widget: id }),
    /changed/,
  )
  const { frame, url } = await open(view.id)
  assert.equal(url, 'hq-plugin://claw/' + frame)
  const ask = (method: string, params: unknown = {}, who = profile) =>
    a.service.frame({ profile: who, action: 'ask', frame: frame!, method, params })
  assert.deepEqual(await ask('data.read', { bindingId: 'ink', ticket: 'forged' }), {
    ok: true,
    result: { value: 2, token: '[redacted]' },
  })
  assert.deepEqual(a.sent('board.data.read'), [{ ticket: widget.viewTicket, bindingId: 'ink' }])
  assert.deepEqual(await ask('config.patch'), { ok: false })
  assert.deepEqual(await ask('data.read', { bindingId: 'x'.repeat(70000) }), { ok: false })
  await assert.rejects(ask('data.read', {}, 'maple'), /closed/)
  assert.deepEqual(await ask('action.run', { action: 'print' }), { ok: false })
  assert.equal(a.sent('board.action').length, 0)
  allow = true
  assert.deepEqual(await ask('action.run', { action: 'print' }), { ok: true, result: { ok: true } })
  assert.deepEqual(asked, ['orders Run print', 'orders Run print'])
  // Refreshing the page leaves the frame running. Read-only mode stops writes only.
  await a.service.run({ profile, action: 'refresh', page: view.id })
  a.state.writable = false
  assert.equal((await ask('data.read', { bindingId: 'ink' })).ok, true)
  assert.equal((await ask('state.emit', { payload: 1 })).ok, false)
  assert.equal(a.sent('board.event').length, 0)
  a.state.epoch = 'second'
  assert.equal((await ask('data.read', { bindingId: 'ink' })).ok, false)
  a.service.clear()
  assert.deepEqual(closed, [frame])
  assert.ok(opened[0].signal.aborted)
  await assert.rejects(ask('data.read'), /closed/)
})
