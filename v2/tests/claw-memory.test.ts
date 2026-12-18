import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { period } from '../electron/claw/migration'
const config = {
  'config.get': () => ({ hash: 'v1', sourceConfig: { plugins: { slots: { memory: 'quill' } } } }),
  'config.patch': () => ({ ok: true }),
}

test('Memory settings keep the engine, citations and active plugin separate and use the live revision', async () => {
  const a = workbench({
    ...config,
    'plugins.list': () => ({
      plugins: [
        { id: 'active-memory' },
        { id: 'quill', kind: 'memory' },
        { id: 'other', kind: ['memory'] },
        { id: 'missing', kind: 'memory', installed: false },
      ],
    }),
  })
  const view = await a.open('memorySettings')
  assert.doesNotMatch(JSON.stringify(view), /missing/)
  const next = await a.apply(view, 'Choose engine', { engine: 'other' })
  await a.apply(next, 'Memory preferences', { logging: 'true', query: 'full', citations: 'on' })
  const sent = a.sent('config.patch')
  assert.deepEqual(
    sent.map((d) => JSON.parse(String(d.raw))),
    [
      { plugins: { slots: { memory: 'other' } } },
      {
        memory: { citations: 'on' },
        plugins: {
          entries: { 'active-memory': { config: { mode: 'escalate', queryMode: 'full', logging: true } } },
        },
      },
    ],
  )
  assert.equal(sent[0].baseHash, 'v1')
})
test('Memory searches both protocols, projects the reference and numbers provider excerpts', async () => {
  const a = workbench({
    'doctor.memory.status': () => ({ health: { status: 'ready' }, provider: 'stacks' }),
    'memory.search': () => ({
      hits: [
        {
          source: 'sessions',
          excerpt: 'The orchard',
          reference: { providerId: 'stacks', id: 'paper', revision: 'r2', fragment: 'i', token: 'private' },
          citations: [{ startLine: 27, endLine: 29 }],
        },
      ],
    }),
    'memory.get': () => ({ text: 'Maple\nBranches', from: 27, truncated: true }),
  })
  const page = await a.open('memorySettings')
  assert.doesNotMatch(JSON.stringify(page), /Check embeddings/)
  await assert.rejects(a.visit(page, 'Search memory', { query: 'orchard', minimum: '-1' }), /nonnegative/)
  const results = await a.visit(page, 'Search memory', {
    query: 'orchard',
    source: 'sessions',
    minimum: '.4',
  })
  assert.deepEqual(a.sent('memory.search'), [
    { agentId: 'main', query: 'orchard', maxResults: 30, version: 2, minScore: 0.4, sources: ['sessions'] },
  ])
  assert.doesNotMatch(JSON.stringify(results), /private/)
  const source = await a.visit(results, 'Open source')
  assert.match(JSON.stringify(source), /› 27  Maple/)
  assert.deepEqual(a.sent('memory.get'), [
    {
      agentId: 'main',
      reference: { providerId: 'stacks', id: 'paper', revision: 'r2', fragment: 'i' },
      from: 17,
      lines: 250,
    },
  ])
})
test('Legacy file previews are restricted to memory and incompatible filters fall back locally', async () => {
  const a = workbench({
    'memory.search': (v) => {
      if (v.version) throw Object.assign(Error(), { code: 'INVALID_REQUEST' })
      return {
        results: [
          { path: 'conversation', source: 'sessions' },
          { path: 'memory/../../keys' },
          { path: 'memory/../prefs' },
          { path: 'memory/desk.md', startLine: 3 },
        ],
      }
    },
    'agents.workspace.get': () => ({ file: { content: 'Desk' } }),
  })
  const page = await a.visit(await a.open('memorySettings'), 'Search memory', {
    query: 'pens',
    source: 'memory',
  })
  assert.equal(a.actions(page).length, 1)
  assert.doesNotMatch(JSON.stringify(page), /conversation/)
  assert.equal(a.sent('memory.search').length, 2)
  await a.visit(page, 'Open source')
  assert.deepEqual(a.sent('agents.workspace.get'), [{ agentId: 'main', path: 'memory/desk.md' }])
})
test('Wiki reads grouped claims and import signals, selects corpus and follows page boundaries', async () => {
  const a = workbench({
    'wiki.overview': () => ({
      clusters: [{ label: 'Concept', items: [{ title: 'Ink', claims: ['Blue'], questions: ['Color?'] }] }],
    }),
    'wiki.importInsights': () => ({
      clusters: [{ label: 'Studio', items: [{ title: 'Paper', preferenceSignals: ['Portrait'] }] }],
    }),
    'wiki.search': () => ({ items: [{ path: 'ink', title: 'Ink', score: 1 }] }),
    'wiki.get': (q) => ({
      content: q.fromLine === 1 ? 'Part one' : 'Part two',
      lineCount: 5,
      totalLines: 10,
      fromLine: q.fromLine,
    }),
    'wiki.lint': () => ({ issues: [{ path: 'ink', message: 'Broken link' }] }),
  })
  const view = await a.open('wiki')
  assert.match(JSON.stringify(view), /Color\?/)
  const result = await a.visit(view, 'Search wiki', { corpus: 'all', query: 'ink', backend: 'local' })
  assert.deepEqual(a.sent('wiki.search'), [
    { agentId: 'main', corpus: 'all', backend: 'local', query: 'ink', maxResults: 25 },
  ])
  const next = await a.visit(await a.visit(result, 'Read page'), 'Next lines')
  assert.deepEqual(a.sent('wiki.get')[1], { agentId: 'main', lookup: 'ink', fromLine: 6, lineCount: 1000 })
  assert.match(JSON.stringify(next), /Part two/)
  assert.match(JSON.stringify(await a.visit(await a.open('wiki'), 'Import insights')), /Portrait/)
  const tools = await a.visit(await a.open('wiki'), 'Wiki tools')
  assert.match(JSON.stringify(await a.apply(tools, 'Lint wiki')), /Broken link/)
})
test('Dreaming edits affect only the loaded engine, preserve activation and clear optional thresholds', async () => {
  const a = workbench({
    ...config,
    'doctor.memory.status': () => ({ dreaming: { enabled: true, phases: { deep: { cron: '0 1 * * *' } } } }),
    'doctor.memory.dreamDiary': () => ({
      content:
        'Before<!-- openclaw:dreaming:diary:start -->*First*\nA\n---\n## Last\nB<!-- openclaw:dreaming:diary:end -->After',
    }),
    'doctor.memory.resetDreamDiary': () => ({ removedEntries: 7 }),
  })
  const view = await a.open('dreaming')
  const titles = view.groups.at(-1)?.rows.map((r) => r.title)
  assert.deepEqual(titles, ['DREAMS.md', 'Last', 'First'])
  await assert.rejects(a.review(view, 'Edit Dreaming settings', { deep_minScore: '2' }), /between/)
  await assert.rejects(a.review(view, 'Edit Dreaming settings', { deep_maxAgeDays: '0' }), /whole number/)
  const saved = await a.apply(view, 'Edit Dreaming settings', {
    rem_minPatternStrength: '.5',
    deep_maxAgeDays: '55',
  })
  const draft = JSON.parse(String(a.sent('config.patch')[0].raw)).plugins.entries.quill.config.dreaming
  assert.equal('enabled' in draft, false)
  assert.equal(draft.model, null)
  assert.equal(draft.frequency, '0 1 * * *')
  assert.equal(draft.phases.deep.maxAgeDays, 55)
  assert.equal(draft.phases.rem.minPatternStrength, 0.5)
  const paused = await a.apply(saved, 'Pause Dreaming')
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[1].raw)).plugins.entries.quill.config.dreaming, {
    enabled: false,
  })
  assert.match((await a.apply(paused, 'Reset backfilled entries')).notice || '', /7 backfilled/)
  assert.equal(a.state.approvals, 1)
  assert.deepEqual(a.sent('doctor.memory.resetDreamDiary'), [{ agentId: 'main' }])
})
test('Dreaming respects closed schemas and read-only access', async () => {
  const a = workbench({
    ...config,
    'config.schema.lookup': () => ({ schema: { properties: {}, additionalProperties: false } }),
    'doctor.memory.resetDreamDiary': () => ({ ok: true }),
  })
  assert.doesNotMatch(JSON.stringify(await a.open('dreaming')), /Enable Dreaming/)
  a.state.writable = false
  assert.equal(a.actions(await a.open('dreaming')).length, 0)
})
test('Imports recheck file identity, reject forged selections and reuse an idempotency key on retry', async () => {
  const items = [
    { id: 'aa', status: 'planned', target: 'one' },
    { id: 'bb', status: 'conflict', target: 'two' },
    { id: 'cc', status: 'skipped', target: 'three' },
  ]
  const a = workbench({
    'migrations.memory.plan': () => ({ providers: [{ providerId: 'studio', planFingerprint: 'v1', items }] }),
    'migrations.memory.apply': () => {
      throw Error('disconnected')
    },
  })
  const plan = await a.visit(await a.open('memoryImport'), 'Preview import')
  const review = await a.review(plan, 'Import files')
  assert.equal(review.items.length, 1)
  assert.doesNotMatch(review.items[0][1], /two|three/)
  await assert.rejects(a.review(plan, 'Import files', { files: '[1]' }), /available items/)
  await assert.rejects(a.review(plan, 'Import files', { files: '[0,0]' }), /available items/)
  items[0].target = 'changed'
  await assert.rejects(a.confirm(plan, review.token), /plan changed/)
  assert.equal(a.sent('migrations.memory.apply').length, 0)
  const overwrite = await a.visit(await a.open('memoryImport'), 'Preview import', { overwrite: 'true' })
  await assert.rejects(a.apply(overwrite, 'Import files', { files: '[1]' }), /disconnected/)
  a.methods['migrations.memory.apply'] = () => ({
    summary: { errors: 1 },
    items: [{ id: 'bb', details: { recoveryPath: '/recover' } }],
  })
  const report = await a.apply(overwrite, 'Import files', { files: '[1]' })
  assert.match(JSON.stringify(report), /recover/)
  const [first, retry] = a.sent('migrations.memory.apply')
  assert.ok(first.idempotencyKey)
  assert.deepEqual(first, retry)
  assert.deepEqual(first, {
    idempotencyKey: retry.idempotencyKey,
    agentId: 'main',
    providerId: 'studio',
    planFingerprint: 'v1',
    itemIds: ['bb'],
    overwrite: true,
  })
})
test('Conversation backfill validates days, halts on a stuck cursor and rolls back without a date range', async () => {
  assert.throws(() => period({ from: '2026-02-29' }), /YYYY/)
  assert.throws(() => period({ from: '2026-03-01', to: '2026-01-01' }), /before/)
  const day = { candidates: 2, days: 1, perDay: [{ day: '2026-05-03', sample: ['Use blue'] }], staged: 1 }
  let n = 0
  const a = workbench({
    'memory.sessionBackfill.preview': () => day,
    'memory.sessionBackfill.apply': () => ({ ...day, cursor: { advanced: ++n === 1, exhausted: false } }),
    'memory.sessionBackfill.rollback': () => ({ removedDiaryEntries: 1, removedStagedEntries: 2 }),
  })
  const preview = await a.visit(await a.open('memoryImport'), 'Preview conversations', { to: '2026-05-03' })
  const result = await a.apply(preview, 'Backfill memory')
  assert.match(result.notice || '', /did not advance/)
  assert.equal(n, 2)
  assert.deepEqual(a.sent('memory.sessionBackfill.apply')[1], {
    agentId: 'main',
    limitDays: 14,
    to: '2026-05-03',
  })
  await a.apply(result, 'Undo backfill')
  assert.deepEqual(a.sent('memory.sessionBackfill.rollback'), [{ agentId: 'main' }])
  day.candidates = 1
  const stale = await a.visit(await a.open('memoryImport'), 'Preview conversations')
  day.perDay[0].sample = ['Use red']
  await assert.rejects(a.apply(stale, 'Backfill memory'), /preview changed/)
  assert.equal(n, 2)
})
test('Stop during backfill finishes the active batch without another write', async () => {
  function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { resolve, promise }
  }
  const wait = deferred()
  const started = deferred()
  const a = workbench({
    'memory.sessionBackfill.preview': () => ({ candidates: 1 }),
    'memory.sessionBackfill.apply': async () => {
      started.resolve()
      await wait.promise
      return { candidates: 1, staged: 1, cursor: { advanced: true } }
    },
  })
  const plan = await a.visit(await a.open('memoryImport'), 'Preview conversations')
  const result = a.apply(plan, 'Backfill memory')
  await started.promise
  await a.service.run({ profile: 'main', page: plan.id, action: 'stop' })
  wait.resolve()
  assert.match((await result).notice || '', /Stopped before batch 2/)
  assert.equal(a.sent('memory.sessionBackfill.apply').length, 1)
})
