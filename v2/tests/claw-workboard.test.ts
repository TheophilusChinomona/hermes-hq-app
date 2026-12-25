import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { boardId } from '../electron/claw/workboard'
import { labelField } from '../electron/claw/workData'
import { addValue, suggestions } from '../src/shared/clawTools'
const board = { id: 'press', name: 'Press', kind: 'cards', archived: 7 }
const card = {
  id: 'c1',
  title: 'Check inks',
  status: 'todo',
  agentId: 'main',
  labels: ['proof'],
  updatedAt: 10,
  metadata: { automation: { boardId: 'press' } },
}
const queue = 'workboard.cards.list'
test('Workboard IDs cannot silently overwrite an existing board. Archived card counts leave the board active', async () => {
  const boards = [board]
  const a = workbench({
    [queue]: () => ({ boards, cards: [] }),
    'workboard.boards.upsert': () => ({ ok: true }),
  })
  const view = await a.open('workboard')
  assert.match(JSON.stringify(view), /Press/)
  assert.equal(boardId('Press', new Set(['press'])), 'press-2')
  assert.ok(boardId('ä'.repeat(80), new Set()).length <= 80)
  const review = await a.review(view, 'Create board', { name: 'Press' })
  assert.ok(review.items.some(([k, v]) => k === 'Board ID' && v === 'press-2'))
  boards.push({ ...board, id: 'press-2' })
  await assert.rejects(a.confirm(view, review.token), /just created/)
  assert.deepEqual(a.sent('workboard.boards.upsert'), [])
})
test('Criteria for missing proof, diagnostics and archival use full metadata. Bulk edits verify each selected card.', async () => {
  const next = { ...card, id: 'c2', title: 'Blue', status: 'done', updatedAt: 22 }
  const news = { ...card, id: 'c3', title: 'Green', metadata: { ...card.metadata, archivedAt: 10 } }
  const skipped = {
    ...next,
    id: 'c4',
    title: 'Metallic',
    metadata: { ...card.metadata, artifacts: [{ id: 'a' }] },
  }
  const cards = [card, next, news, skipped]
  const a = workbench({
    [queue]: () => ({ boards: [board], cards }),
    'workboard.cards.bulk': () => ({ ok: true }),
  })
  const pane = async () => a.visit(await a.open('workboard'), 'Open board')
  const view = await pane()
  assert.doesNotMatch(JSON.stringify(view), /Green/)
  const filtered = await a.visit(view, 'Filter cards', { missing: 'true' })
  assert.match(JSON.stringify(filtered), /Blue/)
  assert.doesNotMatch(JSON.stringify(filtered), /Metallic|Check inks/)
  const review = await a.review(filtered, 'Bulk actions', { items: '[0]', action: 'archive' })
  next.updatedAt++
  await assert.rejects(a.confirm(filtered, review.token), /changed/)
  await a.apply(await pane(), 'Bulk actions', { items: '[0,1]', action: 'move-review' })
  assert.deepEqual(a.sent('workboard.cards.bulk'), [{ ids: ['c1', 'c2'], patch: { status: 'review' } }])
})
test('Creation keeps a template and the selected session scoped to real conversations', async () => {
  const a = workbench({
    [queue]: () => ({ boards: [board], cards: [] }),
    'sessions.list': () => ({
      sessions: [
        { key: 'agent:main:press' },
        { key: 'agent:main:job', createdVia: 'cron', label: 'Background' },
      ],
    }),
    'workboard.cards.create': () => ({ ok: true }),
  })
  const task = await a.visit(await a.visit(await a.open('workboard'), 'Open board'), 'New card', {
    template: 'docs',
  })
  assert.doesNotMatch(JSON.stringify(task), /Background/)
  await a.apply(task, 'Create card', {
    title: 'Guide',
    notes: 'Preview',
    session: 'agent:main:press',
    labels: 'print, proof',
  })
  assert.deepEqual(a.sent('workboard.cards.create'), [
    {
      title: 'Guide',
      boardId: 'press',
      priority: 'normal',
      status: 'todo',
      notes: 'Preview',
      templateId: 'docs',
      labels: ['print', 'proof'],
      sessionKey: 'agent:main:press',
    },
  ])
})
test('Session boards preserve hidden matching rules and fallback columns, and reject stale moves', async () => {
  const columns = [
    {
      id: 'main',
      label: 'Now',
      description: 'Active',
      color: 'green',
      match: [{ run: 'running' }, { tag: 'red' }],
    },
    { id: 'done', label: 'Done', description: 'Finished', fallback: true, match: { status: 'done' } },
  ]
  const session = { key: 'agent:main:print', label: 'Printing', columnId: 'main' }
  const a = workbench({
    [queue]: () => ({ boards: [{ ...board, kind: 'sessions' }], cards: [] }),
    'workboard.sessionsBoard.read': () => ({
      board: { sessions: { columns } },
      sessions: [session],
      people: [{ identity: { id: 'j' }, label: 'Jay' }],
    }),
    'workboard.sessionsBoard.update': () => ({ ok: true }),
    'workboard.sessionsBoard.move': () => ({ ok: true }),
  })
  const view = await a.visit(await a.open('workboard'), 'Open board')
  const filtered = await a.visit(view, 'Filter sessions', { person: 'j' })
  assert.deepEqual(a.sent('workboard.sessionsBoard.read').at(-1), {
    boardId: 'press',
    view: { includePeople: true, involvingProfileId: 'j' },
  })
  const latest = await a.apply(filtered, 'Edit columns', { label0: 'Active work' })
  assert.deepEqual(a.sent('workboard.sessionsBoard.update'), [
    { boardId: 'press', patch: { columns: [{ ...columns[0], label: 'Active work' }, columns[1]] } },
  ])
  session.columnId = 'done'
  await assert.rejects(a.apply(latest, 'Move session', { target: 'done' }), /session moved/)
  assert.equal(a.sent('workboard.sessionsBoard.move').length, 0)
})
test('Workboard comments, proof and dependency directions refer only to the reviewed card', async () => {
  const c2 = { ...card, id: 'c2', title: 'Print' }
  const a = workbench({
    [queue]: () => ({ boards: [board], cards: [card, c2] }),
    'workboard.cards.comment': () => ({ ok: true }),
    'workboard.cards.proof': () => ({ ok: true }),
    'workboard.cards.linkDependency': () => ({ ok: true }),
    'workboard.cards.attachments.list': () => ({ attachments: [{ id: 'x', fileName: 'A4.pdf' }] }),
  })
  const view = await a.visit(await a.visit(await a.open('workboard'), 'Open board'), 'View card')
  assert.match(JSON.stringify(view), /A4\.pdf/)
  const commented = await a.apply(view, 'Add comment', { comment: 'Approved' })
  const proof = await a.apply(commented, 'Record proof', { label: 'Checks', command: 'npm test' })
  await a.apply(proof, 'Link dependency', { other: 'c2', direction: 'child' })
  assert.deepEqual(a.sent('workboard.cards.comment'), [{ id: 'c1', body: 'Approved' }])
  assert.deepEqual(a.sent('workboard.cards.proof'), [
    { id: 'c1', label: 'Checks', status: 'passed', command: 'npm test' },
  ])
  assert.deepEqual(a.sent('workboard.cards.linkDependency'), [{ parentId: 'c1', childId: 'c2' }])
})
test('A failed stop never marks work reviewed. A confirmed abort moves only its bound card and run.', async () => {
  const entry = { ...card, status: 'running', execution: { sessionKey: 'agent:main:press', runId: 'run' } }
  const a = workbench({
    [queue]: () => ({ boards: [board], cards: [entry] }),
    'workboard.cards.move': () => ({ ok: true }),
    'chat.abort': () => ({ aborted: false }),
  })
  const view = await a.visit(await a.visit(await a.open('workboard'), 'Open board'), 'View card')
  await assert.rejects(a.apply(view, 'Stop work'), /confirm the stop/)
  assert.equal(a.sent('workboard.cards.move').length, 0)
  a.methods['chat.abort'] = () => ({ aborted: true })
  await a.apply(view, 'Stop work')
  assert.deepEqual(a.sent('chat.abort')[1], entry.execution)
  assert.deepEqual(a.sent('workboard.cards.move'), [{ id: 'c1', status: 'review', expectedUpdatedAt: 10 }])
})
test('labels in use are offered, the most used first, without the ones already typed', () => {
  const field = labelField([
    { labels: ['print', 'proof'] },
    { labels: ['proof', 'a,b'] },
    { labels: ['ink'] },
  ])
  assert.deepEqual(field.suggest, ['proof', 'ink', 'print'])
  assert.deepEqual(suggestions(field.suggest, 'Proof, art'), ['ink', 'print'])
  assert.equal(
    suggestions(
      Array.from({ length: 12 }, (_, i) => 'l' + i),
      '',
    ).length,
    8,
  )
  assert.equal(addValue('Proof, ', 'ink'), 'Proof, ink')
  assert.equal(addValue('', 'ink'), 'ink')
})
