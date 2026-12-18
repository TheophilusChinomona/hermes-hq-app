import test from 'node:test'
import assert from 'node:assert/strict'
import { MacTasks, type ReminderRow } from '../electron/macTasks'
import { allowsRead } from '../src/shared/readOnly'

function sample(count = 2) {
  const state = {
    id: 'owner',
    permission: 'allowed',
    items: Array.from({ length: count }, (_, i) => ({
      id: 'private-' + i,
      title: 'Title ' + i,
      notes: 'Paper',
      due: '2028-05-09',
      repeat: 'weekly',
    })),
    known: [] as string[],
    saved: [] as ReminderRow[],
    calls: [] as string[],
    repeats: ['weekly'],
  }
  const tasks = new MacTasks({
    owner: (profile) => (profile === 'atlas' ? undefined : state.id),
    records: async (rows = []) => {
      state.saved.push(...rows)
      return { known: state.known, added: rows.length, repeats: state.repeats }
    },
    native: async (q) => {
      state.calls.push(String(q.action))
      const offset = Number(q.offset)
      if (q.action === 'authorize') return { permission: state.permission }
      return {
        status: 'done',
        result: { items: state.items.slice(offset, offset + 50), total: state.items.length },
      }
    },
    privacy: async () => {},
  })
  const preview = async (offset = 0) =>
    (await tasks.run({ action: 'preview', profile: 'jasper', offset })).preview!
  const accept = (ticket: string, keys: string[], profile = 'jasper') =>
    tasks.run({ action: 'import', ticket, keys, profile })
  return { state, tasks, preview, accept }
}

test('Apple import keeps private identifiers out of the renderer and can only apply the reviewed selection once', async () => {
  const { state, preview, accept } = sample(4)
  state.known.push('private-0')
  state.items[1].notes = '0'.repeat(3999) + '📋'
  state.items[2].repeat = 'custom'
  const p = await preview()
  assert.doesNotMatch(JSON.stringify(p), /private-|Title 0/)
  assert.equal(p.duplicates, 1)
  assert.equal(p.items[0].shortened, true)
  assert.equal(p.items[0].notes.length, 3999)
  assert.equal(p.items[1].repeat, undefined)
  const key = p.items[2].key
  for (const invalid of [[], [key, key], ['private-3'], ['anything']])
    await assert.rejects(accept(p.ticket, invalid), /Review/)
  await assert.rejects(accept(p.ticket, [key], 'other'), /Review/)
  assert.deepEqual(await accept(p.ticket, [key]), { added: 1 })
  assert.deepEqual(state.saved, [
    {
      id: 'private-3',
      fields: { title: 'Title 3', notes: 'Paper', who: 'me', due: '2028-05-09', repeat: 'weekly' },
    },
  ])
  await assert.rejects(accept(p.ticket, [key]), /Review/)
  assert.deepEqual(state.calls, ['authorize', 'import', 'import'])
})

test('Apple import refuses permission failures, stale profiles, title changes and newly unsupported repeats', async () => {
  const { state, preview, tasks, accept } = sample()
  assert.equal(allowsRead('macTasks', { profile: 'jasper', action: 'preview' }), false)
  await assert.rejects(tasks.run({ profile: 'atlas', action: 'preview' }), /selected/)
  state.permission = 'denied'
  await assert.rejects(preview(), /System Settings/)
  assert.deepEqual(state.calls, ['authorize'])
  state.permission = 'allowed'
  for (const change of [
    () => {
      state.id = 'new'
    },
    () => {
      state.items[0].title = 'Edited'
    },
    () => {
      state.repeats = []
    },
    () => {
      state.items.shift()
    },
    () => tasks.close(),
  ]) {
    const p = await preview()
    change()
    await assert.rejects(accept(p.ticket, [p.items[0].key]), /Review/)
  }
  assert.equal(state.saved.length, 0)
})

test('Apple import pages, cancellation, superseded previews and extra keys cannot apply stale rows', async () => {
  const { state, tasks, preview, accept } = sample(51)
  for (const offset of [-1, 1, NaN, 100]) await assert.rejects(preview(offset), /Review/)
  const first = await preview()
  assert.equal(first.items.length, 50)
  const second = await preview(first.more)
  assert.equal(second.more, undefined)
  assert.equal(second.items[0].title, 'Title 50')
  await tasks.run({ action: 'discard', ticket: first.ticket, profile: 'jasper' })
  await assert.rejects(accept(first.ticket, [first.items[0].key]), /Review/)
  await tasks.run({ action: 'discard', ticket: second.ticket, profile: 'jasper' })
  await assert.rejects(accept(second.ticket, [second.items[0].key]), /Review/)
  assert.equal(state.saved.length, 0)
  const last = await preview(50)
  assert.deepEqual(await accept(last.ticket, [last.items[0].key]), { added: 1 })
  assert.equal(state.saved[0].id, 'private-50')
})
