import assert from 'node:assert/strict'
import test from 'node:test'
import { chunks } from '../src/shared/chat-steps'
import { publicRows } from '../src/shared/continuity'
import type { Message } from '../src/shared/types'

const person = (id: string, text = 'Review the samples'): Message => ({ id, role: 'user', text, time: 1 })
const peer = (id: string, run: string): Message => ({ id, role: 'assistant', text: 'Teammate-only findings', author: 'Ivy',
  authorID: 'ivy', protectedTurn: true, run, time: 1 })
const reply = (id: string, run: string): Message => ({ id, role: 'assistant', text: 'Thanks, Ivy. Check the blue sample.', run, time: 1 })
const report: Message = { id: 'report', role: 'assistant', text: 'Your samples are ready.', time: 1 }
const old: Message[] = [peer('ivy-one', 'one'), reply('reply-one', 'one'), person('separator'),
  peer('ivy-two', 'two'), reply('reply-two', 'two'), person('latest'), report]
const disclosures = (rows: Message[], busy = false, active?: string) => chunks(rows, true, active, { busy }).groups.filter(g => g.activity)

test('settled bot exchanges keep the same closed-group identities during owner, teammate and background runs', () => {
  const before = disclosures(old).map(g => g.id)
  assert.equal(before.length, 2)
  for (const origin of ['owner', 'teammate', 'background']) {
    const start: Message = origin === 'owner' ? { ...person('active'), run: 'active' } : origin === 'teammate'
      ? peer('active', 'active') : { id: 'active', role: 'note', text: 'Finished', time: 1, run: 'active',
        update: { kind: 'process', title: 'Background task finished' } }
    const running: Message = { id: 'stream', role: 'assistant', text: 'Checking', run: 'active', time: 1, pending: true }
    const rows = [...old, start, running]
    assert.deepEqual(disclosures(rows, true, 'active').map(g => g.id), before, origin)
    const end = rows.map(row => row.id === 'stream' ? { ...row, pending: false } : row)
    assert.deepEqual(disclosures(end).slice(0, 2).map(g => g.id), before, origin)
    assert.ok(!publicRows(end).some(row => /Teammate-only|Thanks, Ivy/.test(row.text)), origin + ' inert cached preview')
    const shown = chunks(rows, true, 'active', { busy: true }).groups
    for (const id of ['latest', 'report', 'active', 'stream']) assert.ok(shown.some(g => g.message?.id === id), id)
  }
})

test('active, pending, queued and failed deliveries never enter a quiet group', () => {
  for (const change of [{ pending: true }, { delivery: 'sending' as const }, { delivery: 'queued' as const },
    { delivery: 'failed' as const }, { delivery: 'unknown' as const }, { run: 'active' }]) {
    const live = { ...peer('live', 'live'), ...change }
    const groups = chunks([...old, live], true, 'active', { busy: true }).groups
    assert.ok(groups.some(g => g.message?.id === 'live'), JSON.stringify(change))
  }
})
