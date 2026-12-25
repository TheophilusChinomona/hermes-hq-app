import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createdByWord,
  learningGraph,
  spawnRows,
  starShown,
  starTitle,
  usedLine,
} from '../src/shared/gatewayTools'
import { allowsQuery } from '../src/shared/readOnly'
test('orphaned helpers, reused IDs and cycles cannot hide or duplicate a child', () => {
  const data = spawnRows([
    { subagent_id: 'a', parent_id: 'b', owner_agent_session_id: 'first' },
    { subagent_id: 'b', parent_id: 'a' },
    { subagent_id: 'c', parent_id: 'unknown' },
    { subagent_id: 'a' },
    { subagent_id: 'd', parent_id: 'a', owner_agent_session_id: 'second' },
  ])
  assert.equal(data.length, 4)
  assert.equal(data.find((d) => d.row.subagent_id === 'b')?.owner, 'first')
  assert.equal(data.find((d) => d.row.subagent_id === 'd')?.depth, 0)
})
test('Star Map keeps known records and undirected edges once', () => {
  const data = learningGraph({
    nodes: [{ id: 'one' }, { id: 'one' }, { id: 'two', kind: 'memory' }],
    edges: [
      { source: 'one', target: 'two' },
      { source: 'two', target: 'one' },
      { source: 'two', target: 'two' },
      { source: 'one', target: 'missing' },
    ],
    memory: [{ title: 'Book' }, { body: 'Press' }, {}],
  })
  assert.equal(data.nodes.length, 2)
  assert.equal(data.edges.length, 1)
  assert.equal(data.memory.length, 2)
})
test('read-only allows previews and rejects importing a coding chat', () => {
  assert.equal(allowsQuery('session.foreign.preview', { id: 'one' }), true)
  assert.equal(allowsQuery('session.foreign.import', { id: 'one' }), false)
})

test('Star Map says who made a skill and what state it is in, and filters by them', () => {
  const { nodes } = learningGraph({
    nodes: [
      { id: 'a', createdBy: 'agent', state: 'stale', useCount: 3 },
      { id: 'b', createdBy: 'learn' },
      { id: 'c', createdBy: 'user', useCount: 1 },
      { id: 'd', kind: 'memory', createdBy: 'agent', memorySource: 'profile' },
      { id: 'e', createdBy: 'some-studio' },
    ],
  })
  const ids = (filter: Parameters<typeof starShown>[1]) =>
    nodes.filter((n) => starShown(n, filter)).map((n) => n.id)
  assert.deepEqual(
    [ids(''), ids('used'), ids('learned')],
    [
      ['a', 'b', 'c', 'd', 'e'],
      ['a', 'c'],
      ['a', 'b'],
    ],
  )
  assert.deepEqual(
    nodes.map((n) => n.state),
    ['stale', 'active', 'active', 'active', 'active'],
  )
  assert.deepEqual(
    nodes.map((n) => createdByWord(n.createdBy)),
    ['Hermes', 'Taught by You', 'You', 'Hermes', 'Some Studio'],
  )
  assert.equal(nodes[3].profile, true)
  assert.equal(starTitle('software-development'), 'Software Development')
  assert.deepEqual([0, 1, 4].map(usedLine), ['Not used yet', 'Used 1 time', 'Used %@ times'])
})
