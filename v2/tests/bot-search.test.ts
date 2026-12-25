import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesBotSearch, searchWords } from '../src/shared/botSearch'
import { remoteRoster } from '../src/shared/gatewayRoster'

const bot = {
  id: 'herald',
  name: 'Hérald',
  description: 'Plans the trips',
  preview: 'The **ferry** leaves at nine.',
}

test('a bot is found by its name, handle, description or last message', () => {
  for (const query of ['herald', 'HERALD', 'hérald', '@herald', '@her', 'trips', 'ferry leaves', 'nine'])
    assert.equal(matchesBotSearch(bot, query), true, query)
  for (const query of ['otto', 'train', '**ferry**']) assert.equal(matchesBotSearch(bot, query), false, query)
})

test('every word has to match, in any order and in any field', () => {
  assert.equal(matchesBotSearch(bot, 'ferry herald'), true)
  assert.equal(matchesBotSearch(bot, '  trips   @herald nine '), true)
  assert.equal(matchesBotSearch(bot, 'herald train'), false)
  assert.equal(matchesBotSearch(bot, 'home herald', 'Home'), true)
  assert.deepEqual(searchWords(' @Otto  Été '), ['otto', 'ete'])
})

test('a group’s internal id is not a name people can search for', () => {
  const group = {
    ...bot,
    id: 'room:4f2a',
    name: 'Book club',
    members: ['ivy', 'wren'],
    description: 'Ivy, Wren',
  }
  assert.equal(matchesBotSearch(group, '4f2a'), false)
  assert.equal(matchesBotSearch(group, 'wren'), true)
})

test('bots of other gateways follow the same words', () => {
  const sections = [
    {
      id: 'b',
      name: 'Studio',
      state: 'online' as const,
      bots: [{ profile: 'juno', name: 'Junó', unread: 0, working: false, preview: 'Ordered the tiles' }],
    },
  ]
  const found = (term: string) =>
    remoteRoster(
      sections,
      [{ id: 'b', name: 'Studio' }],
      [],
      { kind: 'all', activity: 'all', term, sort: 'recent', now: 0 },
      6,
      new Set(),
    ).results.map((r) => r.bot.profile)
  assert.deepEqual(found('studio juno'), ['juno'])
  assert.deepEqual(found('juno home'), [])
  assert.deepEqual(found('ordered tiles'), ['juno'])
})
