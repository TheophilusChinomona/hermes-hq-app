import { test } from 'node:test'
import assert from 'node:assert/strict'
import { botViewSort, orderBotRows, matchesBotView } from '../src/shared/botView'
import type { Bot } from '../src/shared/types'

const bot = (id: string, lastActive = 0, patch: Partial<Bot> = {}): Bot => ({
  id, name: id, profile: id, section: 'Studio', lastActive, ...patch,
}) as Bot

test('new installations default to recency; explicit and pre-existing drag orders stay manual', () => {
  assert.equal(botViewSort(undefined, []), 'recent')
  assert.equal(botViewSort(undefined, ['cedar']), 'manual')
  assert.equal(botViewSort('recent', ['cedar']), 'recent')
  assert.equal(botViewSort('manual', []), 'manual')
})

test('None + recency ignores section and saved ranks; never-used bots use creation time, ties are stable', () => {
  const bots = [bot('cedar', 100, { section: 'Home' }), bot('iris', 300),
    bot('room:studio', 300, { members: ['cedar'] }), bot('fresh', 0, { createdAt: 400 })]
  const saved = ['room:studio', 'cedar', 'fresh', 'iris']
  assert.deepEqual(orderBotRows(bots, 'recent', saved).map(b => b.id), ['fresh', 'iris', 'room:studio', 'cedar'])
  assert.deepEqual(orderBotRows(bots, 'manual', saved).map(b => b.id), saved)
  assert.deepEqual(bots.map(b => b.id), ['cedar', 'iris', 'room:studio', 'fresh'])
  assert.equal(bots[0].section, 'Home')
})

test('Show distinguishes rooms, Activity uses working and the native inclusive seven-day window, not creation', () => {
  const now = 1_000_000_000, week = 7 * 24 * 60 * 60 * 1000
  const regular = bot('cedar', now - week)
  const room = bot('room:studio', now, { members: ['cedar'] })
  assert.equal(matchesBotView(regular, 'bots', 'all', false, now), true)
  assert.equal(matchesBotView(room, 'bots', 'all', false, now), false)
  assert.equal(matchesBotView(room, 'groups', 'active', true, now), true)
  assert.equal(matchesBotView(regular, 'groups', 'active', true, now), false)
  assert.equal(matchesBotView(regular, 'all', 'active', false, now), false)
  assert.equal(matchesBotView(regular, 'all', 'active', true, now), true)
  assert.equal(matchesBotView(regular, 'all', 'recent', false, now), true)
  assert.equal(matchesBotView(regular, 'all', 'older', false, now + 1), true)
  const fresh = bot('fresh', 0, { createdAt: now })
  assert.equal(matchesBotView(fresh, 'all', 'recent', false, now), false)
  assert.equal(matchesBotView(fresh, 'all', 'older', false, now), true)
})
