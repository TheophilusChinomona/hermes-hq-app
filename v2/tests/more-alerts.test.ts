import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connectorText, moreBadge, needTitle } from '../src/shared/moreAlerts'

test('More counts broken connectors in red and requests waiting for a person in orange', () => {
  assert.deepEqual(moreBadge(0, []), {})
  assert.deepEqual(moreBadge(2, []), {
    'data-updates': '2',
    'aria-description': '2 connectors need attention',
  })
  assert.deepEqual(
    moreBadge(0, [
      { title: 'Question to answer', tone: 'wait' },
      { title: 'Backup failed', tone: 'bad' },
    ]),
    { 'data-updates': '2', 'data-waiting': true, 'aria-description': 'Question to answer, Backup failed' },
  )
  assert.equal(
    moreBadge(1, [{ title: '3 questions to answer', tone: 'wait', count: 3 }])['data-updates'],
    '4',
  )
  assert.equal('data-waiting' in moreBadge(0, [{ title: 'Backup failed', tone: 'bad' }]), false)
  assert.equal(moreBadge(120, [])['data-updates'], '99+')
  assert.equal(connectorText(1), '1 connector needs attention')
})

test('counts and channel names survive the translated sentence', () => {
  assert.equal(needTitle('3 questions to answer'), '3 questions to answer')
  assert.equal(needTitle('Studio $& isn’t working'), 'Studio $& isn’t working')
})
