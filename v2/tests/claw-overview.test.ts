import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { cronWords, everyWords } from '../src/shared/schedule'
import { controlUi } from '../electron/claw/frames'
import { clawCategories, clawGroups, coveredView, type ClawSection } from '../src/shared/clawSections'
import type { ClawPanel } from '../src/shared/clawTools'

const group = (panel: ClawPanel, title: string) => panel.groups.find((g) => g.title === title)?.rows ?? []

test('the gateway overview lists only what waits for a person, most urgent first, and never settles it there', async () => {
  const soon = Date.now() + 60000
  const a = workbench({
    health: () => ({ ok: true }),
    'exec.approval.list': () => ({
      items: [
        { id: 'one', request: { command: 'print proof' }, expiresAtMs: soon },
        { id: 'old', request: { command: 'expired' }, expiresAtMs: 1 },
      ],
    }),
    'question.list': () => ({
      questions: [
        { id: 'q1', questions: [{ questionId: 'a', question: 'Which paper?' }] },
        { id: 'q2', status: 'answered', questions: [{ questionId: 'a', question: 'Done?' }] },
      ],
    }),
    'device.pair.list': () => ({ pending: [{ requestId: 'd1', displayName: 'iPad', remoteIp: '192.0.2.4' }] }),
    'node.pair.list': () => ({ pending: [{ requestId: 'n1', displayName: 'iPad', remoteIp: '192.0.2.4' }] }),
    'channels.status': () => ({
      channelLabels: { slack: 'Slack' },
      statusIssues: [
        { channel: 'slack', message: 'Token rejected.' },
        { channel: 'slack', message: 'Again.' },
      ],
    }),
    'backup.status': () => ({ targets: [{ target: 'archive', latest: { status: 'failed', error: 'No disk.' } }] }),
    'cron.list': () => ({
      jobs: [
        { id: 'a', name: 'Later', enabled: true, schedule: { kind: 'cron', expr: '0 16 * * 5' }, state: { nextRunAtMs: soon + 9000 } },
        { id: 'b', name: 'Sooner', enabled: true, schedule: { kind: 'every', everyMs: 7200000 }, state: { nextRunAtMs: soon } },
        { id: 'c', name: 'Paused', enabled: false, state: { nextRunAtMs: soon } },
      ],
    }),
  })
  const panel = await a.open('status')
  assert.deepEqual(
    group(panel, 'Needs you').map((r) => [r.title, r.detail, r.open, r.tone]),
    [
      ['Approval request', 'print proof', 'decisions', 'wait'],
      ['Question to answer', 'Which paper?', 'questions', 'wait'],
      ['Device wants access', 'iPad', 'pairing', 'wait'],
      ['Slack isn’t working', 'Token rejected.', 'channelManager', 'bad'],
      ['Backup failed', 'No disk.', 'systems', 'bad'],
    ],
  )
  assert.ok(group(panel, 'Needs you').every((r) => !r.actions?.length))
  const jobs = group(panel, 'Next jobs')
  assert.deepEqual(jobs.map((r) => r.title), ['Sooner', 'Later'])
  assert.match(jobs[1].detail!, /Every Friday at 4:00 PM/)
  // A five-second health refresh does not ask everything again. A new visit does.
  const again = (await a.service.run({ profile: 'main', action: 'refresh', page: panel.id })).panel!
  assert.equal(group(again, 'Needs you').length, 5)
  assert.equal(a.sent('question.list').length, 1)
  await a.open('status')
  assert.equal(a.sent('question.list').length, 2)
})

test('the overview ends with what is left of each plan, read as rarely as the rest', async () => {
  const reset = Date.now() + 3600_000
  const a = workbench({
    health: () => ({ ok: true }),
    'usage.status': () => ({ providers: [
      { provider: 'sample', displayName: 'Sample AI', windows: [{ label: 'Weekly', usedPercent: 30, resetAt: reset }, { label: 'Old', usedPercent: 90, resetAt: 5 }, { label: 'Broken' }] },
      { provider: 'empty', windows: [] },
    ] }),
  })
  const panel = await a.open('status')
  assert.deepEqual(group(panel, 'Plan limits').map((r) => [r.title, r.allowanceLeft]), [['Sample AI · Weekly', 70]])
  await a.service.run({ profile: 'main', action: 'refresh', page: panel.id })
  assert.equal(a.sent('usage.status').length, 1)
  const without = workbench({ health: () => ({ ok: true }) })
  assert.deepEqual(group(await without.open('status'), 'Plan limits'), [])
})

test('an unreadable or empty gateway says nothing waits without failing the overview', async () => {
  const a = workbench({
    health: () => ({ ok: true }),
    'question.list': () => {
      throw Error('unavailable')
    },
  })
  assert.deepEqual(group(await a.open('status'), 'Needs you').map((r) => r.title), ['Nothing needs you'])
})

test('a single listed question is answered from the list after review, and a changed one is refused', async () => {
  let question = 'Which paper?'
  const entry = () => ({
    id: 'q1',
    agentId: 'main',
    sessionKey: 'agent:main:main',
    questions: [
      { questionId: 'paper', question, options: [{ label: 'Matte', value: 'matte' }, { label: 'Gloss' }] },
    ],
  })
  const a = workbench({ 'question.list': () => ({ questions: [entry()] }), 'question.resolve': () => ({ ok: true }) })
  let panel = await a.open('questions')
  assert.deepEqual(a.actions(panel).map((c) => c.label), ['Matte', 'Gloss', 'Open question'])
  const review = await a.review(panel, 'Matte')
  assert.match(review.explanation, /Which paper\?.*Matte/)
  assert.equal(a.sent('question.resolve').length, 0)
  await a.confirm(panel, review.token)
  assert.deepEqual(a.sent('question.resolve'), [{ id: 'q1', answers: { answers: { paper: ['matte'] } } }])
  panel = await a.open('questions')
  question = 'Which ink?'
  await assert.rejects(a.apply(panel, 'Gloss'), /changed/)
  assert.equal(a.sent('question.resolve').length, 1)
})

test('private, multiple and open questions keep their full form', async () => {
  const base = { questionId: 'a', question: 'Pick', options: [{ label: 'Yes' }] }
  for (const questions of [
    [{ ...base, isSecret: true }],
    [{ ...base, multiSelect: true }],
    [base, { ...base, questionId: 'b' }],
    [{ questionId: 'a', question: 'Say more' }],
  ]) {
    const a = workbench({ 'question.list': () => ({ questions: [{ id: 'q', questions }] }), 'question.resolve': () => ({}) })
    assert.deepEqual(a.actions(await a.open('questions')).map((c) => c.label), ['Open question'])
  }
})

test('an approval stays undecidable in HQ and offers only the gateway’s own page, without credentials', async () => {
  const a = workbench(
    { 'exec.approval.list': () => ({ items: [{ id: 'one', request: { command: 'print proof' } }] }) },
    { gateway: () => 'wss://studio.example.com/claw' },
  )
  const panel = await a.open('decisions')
  const [entry] = panel.groups[0].rows
  assert.equal(entry.controlUi, true)
  assert.deepEqual(a.actions(panel), [])
  await a.service.run({ profile: 'main', action: 'controlUi' })
  assert.deepEqual(a.state.opens, ['https://studio.example.com/claw'])
})

test('the control page address drops credentials and never follows a loopback, plain or foreign scheme', () => {
  const base = 'wss://studio.example.com/'
  assert.equal(controlUi(base), 'https://studio.example.com/')
  assert.equal(controlUi(base, 'https://a:b@claw.example.com/ui?token=x#y'), 'https://claw.example.com/ui')
  assert.equal(controlUi(base, 'http://127.0.0.1:18789/ui?token=x'), 'https://studio.example.com/ui')
  assert.equal(controlUi(base, '/ui'), 'https://studio.example.com/ui')
  assert.equal(controlUi(base, 'http://claw.example.com/ui'), 'https://studio.example.com/')
  assert.equal(controlUi(base, 'javascript:alert(1)'), 'https://studio.example.com/')
  assert.equal(controlUi('ws://127.0.0.1:18789/', 'http://127.0.0.1:18789/ui'), 'http://127.0.0.1:18789/ui')
})

test('schedules read as words and anything that would lose detail stays as written', () => {
  for (const [expr, words] of [
    ['0 16 * * 5', 'Every Friday at 4:00 PM'],
    ['15 8 * * 1-5', 'Weekdays at 8:15 AM'],
    ['0 9,17 * * *', 'Every day at 9:00 AM and 5:00 PM'],
    ['*/15 9-17 * * 1-5', 'Every 15 minutes, 9:00 AM–5:59 PM (weekdays)'],
    ['0 9 1 * *', 'Monthly on day 1 at 9:00 AM'],
    ['0 */2 * * *', 'Every 2 hours at :00'],
    ['0 * * * *', 'Every hour, on the hour'],
  ])
    assert.equal(cronWords(expr), words)
  for (const expr of ['0 9 1 6 *', '0 9 1 * 1', '0 0 9 * * *', '*/5 */2 * * *', '99 9 * * *', '0 25 * * *', 'x'])
    assert.equal(cronWords(expr), undefined, expr)
  assert.equal(everyWords(3600000), 'Every hour')
  assert.equal(everyWords(5400000), 'Every 90 minutes')
})

test('deleting waits in a row’s More menu while stopping and rejecting stay in view', async () => {
  const a = workbench({
    'worktrees.list': () => ({ worktrees: [{ id: 'w', name: 'proof', path: '/tmp/proof' }] }),
    'worktrees.remove': () => ({ removed: true }),
    'device.pair.list': () => ({ pending: [{ requestId: 'd1', displayName: 'iPad' }] }),
    'device.pair.approve': () => ({}),
    'device.pair.reject': () => ({}),
  })
  const actions = a.actions(await a.open('worktrees'))
  assert.equal(actions.find((c) => c.label === 'Delete worktree')?.tucked, true)
  const [approve, reject] = a.actions(await a.open('pairing'))
  assert.deepEqual([approve.main, reject.danger, reject.tucked], [true, true, false])
})

test('the page list drops read-only repeats only while the full page is available, and every group has an order', () => {
  assert.deepEqual([...new Set(Object.values(clawCategories))].sort(), [...clawGroups].sort())
  assert.equal(coveredView('files', () => true), true)
  assert.equal(coveredView('files', (key: ClawSection) => key !== 'agentFiles'), false)
  assert.equal(coveredView('questions', () => true), false)
})

test('Gateway status keeps Check when the gateway does not answer its health', async () => {
  let up = false
  const a = workbench({ health: () => { if (!up) throw Error('Still starting.'); return { ok: true } } })
  const panel = await a.open('status')
  assert.deepEqual(group(panel, 'Gateway').map((r) => [r.title, r.tone]), [['Unavailable', 'bad']])
  up = true
  assert.equal(group(await a.visit(panel, 'Check'), 'Gateway')[0].title, 'Healthy')
})

test('Check on Gateway status asks the channels once, on the same page, and the timed reads never do', async () => {
  const a = workbench({ health: () => ({ ok: true, version: '2026.10.2' }) })
  const panel = await a.open('status')
  assert.deepEqual(a.sent('health'), [{ probe: false }])
  const button = group(panel, 'Gateway')[0].actions![0]
  assert.deepEqual([button.label, button.edit, button.here], ['Check', false, true])
  const checked = await a.visit(panel, 'Check')
  assert.deepEqual(a.sent('health').at(-1), { probe: true })
  assert.equal(checked.back, undefined)
  assert.equal(checked.title, panel.title)
  assert.equal(group(checked, 'Gateway')[0].title, 'Healthy')
  await a.service.run({ profile: 'main', action: 'refresh', page: checked.id })
  assert.deepEqual(a.sent('health').at(-1), { probe: false })
  // The page that was checked is gone, so its button can't be used twice.
  await assert.rejects(a.visit(panel, 'Check'))
})
