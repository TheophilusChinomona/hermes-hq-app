import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FirstRun } from '../electron/firstRun'
import { arrivingBot, companions } from '../src/shared/arrival'

test('the arrival shows once on a new Mac, after however many launches setup takes', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hq-first-run-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  new FirstRun(root)
  // The first launch opened a window, but setup wasn't finished.
  mkdirSync(join(root, 'Partitions'))
  const second = new FirstRun(root)
  assert.equal(second.claim(), true)
  assert.equal(second.claim(), false)
  assert.equal(new FirstRun(root).claim(), false)
})

test('someone who already uses HQ on this Mac never sees the arrival', (t) => {
  for (const name of ['Partitions', 'Local Storage', 'gateways.bin']) {
    const root = mkdtempSync(join(tmpdir(), 'hq-first-run-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, name))
    assert.equal(new FirstRun(root).claim(), false)
    assert.equal(new FirstRun(root).claim(), false)
  }
})

test('the main Bot arrives and the others are counted without groups', () => {
  const bots = [
    { id: 'team', members: ['otto', 'ivy'] },
    { id: 'otto' },
    { id: 'default' },
    { id: 'ivy' },
  ] as never as Parameters<typeof companions>[0]
  assert.equal(arrivingBot(bots)?.id, 'default')
  assert.deepEqual(
    companions(bots).map((bot) => bot.id),
    ['otto', 'ivy'],
  )
  assert.equal(arrivingBot(bots.filter((bot) => bot.id !== 'default'))?.id, 'otto')
  assert.equal(arrivingBot([bots[0]]), undefined)
})
