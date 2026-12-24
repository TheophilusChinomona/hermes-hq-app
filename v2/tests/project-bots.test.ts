import assert from 'node:assert/strict'
import test from 'node:test'
import { changeProjectBots, projectBots } from '../src/shared/projectBots'

test('a shared project sends its full list of bots and never an empty one', () => {
  assert.deepEqual(changeProjectBots(['otto'], 'ivy', true), ['otto', 'ivy'])
  assert.deepEqual(changeProjectBots(['otto', 'ivy'], 'ivy', true), ['otto', 'ivy'])
  assert.deepEqual(changeProjectBots(['otto', 'ivy', 'hidden-bot'], 'otto', false), ['ivy', 'hidden-bot'])
  assert.equal(changeProjectBots(['otto'], 'otto', false), undefined)
})

test('an older gateway without a bot list shows no sharing control', () => {
  assert.equal(projectBots({}), undefined)
  assert.equal(projectBots({ agents: null }), undefined)
  assert.deepEqual(projectBots({ agents: ['otto', 'otto', '', 4] }), ['otto'])
})
