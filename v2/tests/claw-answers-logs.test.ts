import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { dreamScene } from '../electron/claw/dreamScene'
import { parseLog } from '../electron/claw/logs'
import { heapSummary, profilerData } from '../electron/claw/profileCapture'
import { rpcParams } from '../electron/claw/manualCall'
import { logLevels, matchingLog, textLevel } from '../src/shared/clawLog'
import { fillWords, wordsText } from '../src/shared/clawWords'
import type { ClawPanel } from '../src/shared/clawTools'
import type { Data } from '../electron/claw/fields'

const ok = () => ({ ok: true })
const group = (panel: ClawPanel, title: string) => panel.groups.find((g) => g.title === title)?.rows ?? []

test('Column order is a full permutation and keeps each column’s rules', async () => {
  const columns = [
    { id: 'todo', label: 'To do', description: 'Next', match: { run: 'idle' } },
    { id: 'doing', label: 'Doing', description: 'Now', color: 'green' },
    { id: 'done', label: 'Done', description: 'Finished', fallback: true },
  ]
  const a = workbench({
    'workboard.sessionsBoard.read': () => ({ board: { sessions: { columns } }, sessions: [] }),
    'workboard.sessionsBoard.update': ok,
    'workboard.cards.list': () => ({ boards: [{ id: 'press', name: 'Press', kind: 'sessions' }], cards: [] }),
  })
  const view = await a.visit(await a.open('workboard'), 'Open board')
  for (const order of ['[0,1]', '[0,1,1]', '[0,1,3]', 'x'])
    await assert.rejects(a.review(view, 'Edit columns', { order }), /items/)
  const review = await a.review(view, 'Edit columns', { order: '[2,0,1]', label0: 'Later' })
  assert.deepEqual(review.items[0], ['Column order', '1. Done\n2. To do\n3. Doing'])
  await a.confirm(view, review.token)
  assert.deepEqual(a.sent('workboard.sessionsBoard.update')[0].patch, {
    columns: [columns[2], { ...columns[0], label: 'Later' }, columns[1]],
  })
})

test('Just answered keeps this visit’s outcomes, hides private answers and forgets on a new visit', async () => {
  const entry = (id: string, more: Data = {}, question: Data = {}) => ({
    id,
    agentId: 'main',
    questions: [
      {
        questionId: 'q',
        question: 'Which ' + id + '?',
        options: [{ label: 'Matte', value: 'm1' }],
        ...question,
      },
    ],
    ...more,
  })
  let waiting: Data[] = [
    entry('paper'),
    entry('key', {}, { isSecret: true, options: [] }),
    entry('extra', {}, { allowEmpty: true }),
    entry('ink'),
    entry('size'),
  ]
  const a = workbench({
    'question.list': () => ({ questions: waiting }),
    'question.resolve': ({ id }) => {
      if (id === 'size') {
        a.event('question.resolved', { id, status: 'expired' })
        throw Error('Too late.')
      }
      a.event('question.resolved', { id, status: 'answered' })
      // A dismissed question can stay on the gateway.
      if (id !== 'extra') waiting = waiting.filter((d) => d.id !== id)
      return { ok: true }
    },
  })
  let panel = await a.open('questions')
  panel = await a.apply(panel, 'Matte')
  assert.deepEqual(
    group(panel, 'Just answered').map((r) => [r.title, r.detail]),
    [['Which paper?', '@main · Answered · Matte']],
  )
  const secret = await a.visit(panel, 'Open question', {})
  panel = await a.apply(secret, 'Submit answers', { answer0: 'private-value' })
  assert.doesNotMatch(JSON.stringify(panel), /private-value/)
  assert.deepEqual(group(panel, 'Just answered')[0].words, ['@main', ['Answered']])
  panel = await a.apply(await a.visit(panel, 'Open question'), 'Dismiss question')
  assert.equal(
    group(panel, 'Just answered')[0].detail,
    '@main · Dismissed · You can still answer this question later.',
  )
  assert.deepEqual(
    group(panel, 'Just answered').map((r) => r.actions?.map((c) => c.label)),
    [['Answer'], [], []],
  )
  // Someone else answers one that this page has shown.
  waiting = waiting.filter((d) => d.id !== 'ink')
  a.event('question.resolved', { id: 'ink', status: 'answered' })
  a.event('question.resolved', { id: 'unseen', status: 'answered' })
  const size = await a.visit(panel, 'Open question', {}, 2)
  await assert.rejects(a.apply(size, 'Submit answers', { pick0: '0' }), /Too late/)
  waiting = []
  panel = (await a.service.run({ profile: 'main', action: 'back', page: size.id })).panel!
  assert.deepEqual(
    group(panel, 'Just answered').map((r) => r.detail),
    [
      '@main · Expired',
      '@main · Answered elsewhere',
      '@main · Dismissed · You can still answer this question later.',
      '@main · Answered',
      '@main · Answered · Matte',
    ],
  )
  assert.equal(group(await a.open('questions'), 'Just answered').length, 0)
})

test('Logbook gives the focused share of a tracked day', async () => {
  let stats: Data = { trackedMs: 7_200_000, distractionMs: 1_800_000 }
  const a = workbench({ 'logbook.timeline': () => ({ stats }) })
  const read = async () => a.visit(await a.open('logbook'), 'Read day')
  assert.deepEqual(group(await read(), 'Time')[0].words, [['%@% focus', '75']])
  stats = { trackedMs: 60_000, distractionMs: 90_000 }
  assert.equal(group(await read(), 'Time')[0].detail, '0% focus')
  stats = { trackedMs: 0 }
  assert.equal(group(await read(), 'Time')[0].title, 'Tracked')
})

test('A machine counts the sessions bound to it and says when the list cannot be read', async () => {
  let fail = false
  const a = workbench({
    'node.list': () => ({ nodes: [{ nodeId: 'north', displayName: 'North' }] }),
    'environments.list': () => {
      if (fail) throw Error('Offline')
      return {
        environments: [
          { id: 'node:north', type: 'node', worker: { attachedSessionIds: ['a', 'b'] } },
          { id: 'cloud', type: 'worker', status: 'ready' },
        ],
      }
    },
  })
  const panel = await a.open('systems')
  assert.match(
    group(await a.visit(panel, 'Node details'), 'Related sessions')[0].detail!,
    /^Attached sessions: 2 · /,
  )
  assert.match(
    group(await a.visit(await a.open('systems'), 'Worker details'), 'Related sessions')[0].detail!,
    /^No related sessions in the loaded list\./,
  )
  const again = await a.open('systems')
  fail = true
  const node = await a.visit(again, 'Node details')
  assert.equal(group(node, 'Related sessions').length, 0)
  assert.match(group(node, 'Needs attention')[0].title, /Related sessions · Offline/)
})

test('Log lines keep their level, source and redacted record', () => {
  const line = parseLog(
    JSON.stringify({
      0: 'Printed',
      1: { sheet: 2 },
      token: 'credential',
      time: '2026-12-24T09:30:00Z',
      _meta: { logLevelName: 'WARN', name: 'press' },
    }),
    7,
  )
  assert.deepEqual(
    [line.id, line.level, line.source, line.text, line.at],
    [7, 'warn', 'press', 'Printed {"sheet":2}', '2026-12-24T09:30:00Z'],
  )
  assert.doesNotMatch(line.raw!, /credential/)
  assert.deepEqual(parseLog('\x1b[31m[ERR]\x1b[0m Paper jam', 1), {
    id: 1,
    at: '',
    level: 'error',
    source: '',
    text: '[ERR] Paper jam',
  })
  assert.equal(textLevel('x'.repeat(70) + ' ERROR'), 'info')
  assert.equal(parseLog('{"level":"silly","msg":"a"}', 1).level, 'trace')
  const all = [line, parseLog('Ready', 8)]
  assert.deepEqual(
    matchingLog(all, '', ['info']).map((e) => e.id),
    [8],
  )
  assert.deepEqual(
    matchingLog(all, ' PRESS ', logLevels).map((e) => e.id),
    [7],
  )
  assert.deepEqual(matchingLog(all, '', []), [])
})

test('Exporting a log saves every match and nothing else, with secrets removed', async () => {
  const saved: { name: string; text: string }[] = []
  let cursor = 0
  const a = workbench(
    {
      health: ok,
      'logs.tail': () => ({
        file: 'studio.log',
        cursor: ++cursor,
        ...(cursor === 2 ? { skippedBytes: 12 } : {}),
        lines: ['{"level":"error","msg":"Jam ' + cursor + '","password":"hunter"}', 'Ready ' + cursor],
      }),
    },
    {
      save: async (name, data) => {
        saved.push({ name, text: data.toString() })
        return true
      },
    },
  )
  let live = await a.visit(await a.open('diagnostics'), 'Follow logs')
  assert.equal(live.refreshAfter, 2000)
  live = (await a.service.run({ profile: 'main', action: 'refresh', page: live.id })).panel!
  assert.deepEqual(
    live.log?.entries.map((e) => e.id),
    [0, 1, 2, 3],
  )
  assert.deepEqual(live.log?.warning, ['Log stream truncated (%@ bytes skipped).', '12'])
  const values = { query: 'jam', levels: 'error,fatal' }
  const ask = async (values: Record<string, string>) =>
    (
      await a.service.run({
        profile: 'main',
        action: 'review',
        page: live.id,
        id: live.log!.save!.id,
        values,
      })
    ).review!
  await assert.rejects(ask({ query: '', levels: '' }), /No matching/)
  await a.confirm(live, (await ask(values)).token)
  assert.equal(saved[0].name, 'openclaw-gateway.log')
  assert.match(saved[0].text, /Jam 1[\s\S]*Jam 2/)
  assert.doesNotMatch(saved[0].text, /hunter|Ready/)
})

test('A typed method needs management access, review and approval, and HQ’s refusals still hold', async () => {
  const a = workbench({
    health: ok,
    'press.run': () => ({ ok: false, token: 'credential', sheets: 3 }),
    'gateway.stop.request': ok,
    'environments.destroy': ok,
  })
  const panel = await a.open('diagnostics')
  for (const [method, params, error] of [
    ['press.run', '{', /Invalid JSON in params\./],
    ['press.run', '[]', /JSON object/],
    ['gateway.stop.request', '{}', /disabled from HQ/],
    ['environments.destroy', '{"force":true}', /Force-destroying/],
    ['press.missing', '{}', /does not offer/],
    ['no method', '{}', /method name/],
  ] as const)
    await assert.rejects(a.review(panel, 'Call a method', { method, params }), error)
  const result = await a.apply(panel, 'Call a method', { method: 'press.run', params: '{"sheets":3}' })
  assert.deepEqual(a.sent('press.run'), [{ sheets: 3 }])
  assert.equal(a.state.approvals, 1)
  const [row] = result.groups[0].rows
  assert.match(row.copy!.text, /"ok": false/)
  assert.doesNotMatch(JSON.stringify(result), /credential/)
  // A long answer copies whole, and the page says it shows only its start.
  a.methods['press.run'] = () => ({ sheets: Array.from({ length: 30000 }, (_, i) => 'sheet ' + i) })
  const long = await a.apply(await a.open('diagnostics'), 'Call a method', {
    method: 'press.run',
    params: '{"a":1}',
  })
  assert.equal((JSON.parse(long.groups[0].rows[0].copy!.text) as { sheets: string[] }).sheets.length, 30000)
  assert.match(long.groups[0].rows[0].detail!, /first part/)
  a.state.approvals = 1
  await a.apply(await a.open('diagnostics'), 'Call a method', { method: 'health', params: '{}' })
  assert.equal(a.state.approvals, 1)
  a.state.admin = false
  assert.ok(!a.actions(await a.open('diagnostics')).some((c) => c.label === 'Call a method'))
  assert.deepEqual(rpcParams(' {"a":1} '), { a: 1 })
})

test('Profiles save in the format a profiler opens, and an unknown answer stays readable', async () => {
  const cpu = { nodes: [{ id: 1 }], startTime: 0, endTime: 9 }
  assert.deepEqual(profilerData({ profile: JSON.stringify(cpu) }, 'cpu'), cpu)
  assert.deepEqual(profilerData({ ...cpu }, 'cpu'), cpu)
  assert.equal(profilerData({ profile: { nodes: [] } }, 'cpu'), undefined)
  assert.equal(profilerData({ profile: 'text' }, 'heap'), undefined)
  assert.equal(
    heapSummary({ summary: [{ selfBytes: 2048, stack: ['render'] }, { totalBytes: 10 }] }),
    '2 KB · render\n10 B · unknown',
  )
  const saved: [string, unknown][] = []
  const a = workbench(
    {
      'diagnostics.cpuProfile': () => ({ actualDurationMs: 4987, profile: cpu }),
      'diagnostics.heapProfile': () => ({ ok: true }),
    },
    {
      save: async (name, data) => {
        saved.push([name, JSON.parse(data.toString())])
        return true
      },
    },
  )
  const done = await a.apply(await a.open('diagnostics'), 'Capture CPU profile')
  assert.equal(done.groups[0].rows[0].detail, 'Captured 4987 ms CPU profile.')
  assert.doesNotMatch(JSON.stringify(done.groups), /startTime/)
  await a.apply(done, 'Save profile')
  await a.apply(await a.apply(await a.open('diagnostics'), 'Capture Heap profile'), 'Save profile')
  assert.deepEqual(saved, [
    ['openclaw-cpu.cpuprofile', cpu],
    ['openclaw-heap.json', { ok: true }],
  ])
})

test('The night scene follows the engine, the switch and the next sweep', async () => {
  const soon = Date.UTC(2026, 11, 25, 3)
  const time = new Date(soon).toLocaleTimeString(undefined, { timeStyle: 'short' })
  const d = {
    enabled: true,
    promotedToday: 4,
    timezone: 'UTC',
    phases: {
      rem: { nextRunAtMs: soon + 3_600_000, managedCronPresent: true },
      light: { nextRunAtMs: soon, managedCronPresent: true },
      deep: { enabled: false },
    },
  }
  const plain = (words: Parameters<typeof wordsText>[0]) => wordsText(words, (key) => key)
  const scene = dreamScene(d, true, 'memory-core')
  assert.equal(plain(scene.line), '4 promoted · next sweep ' + time + ' · UTC')
  assert.deepEqual(
    scene.phases.map((p) => [p.id, p.on, p.scheduled]),
    [
      ['light', true, true],
      ['deep', false, false],
      ['rem', true, true],
    ],
  )
  assert.equal(
    plain(dreamScene({ enabled: true }, true, '').line),
    '0 promoted · no sweep scheduled · Gateway local timezone',
  )
  assert.equal(plain(dreamScene(undefined, true, '').line), 'Waiting for the first sweep')
  assert.equal(plain(dreamScene(undefined, false, '').line), 'Turn dreaming on to tidy memory overnight')
  const off = dreamScene(d, true, 'none')
  assert.equal(off.active, false)
  assert.equal(plain(off.line), 'Memory engine is off')
  assert.ok(off.phases.every((p) => !p.on))
  const a = workbench({ 'doctor.memory.status': () => ({ dreaming: { ...d, agentId: 'maple' } }) })
  // Another agent’s status never colors this one’s scene.
  assert.deepEqual((await a.open('dreaming')).scene?.phases, [])
})

test('Words fill their places in any order', () => {
  assert.equal(fillWords('%2$@ of %1$@', ['a', '$&']), '$& of a')
  assert.equal(fillWords('%@% focus', ['72']), '72% focus')
})
