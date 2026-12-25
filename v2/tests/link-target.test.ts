import assert from 'node:assert/strict'
import test from 'node:test'
import { linkTarget } from '../src/shared/linkTarget'

test('only web addresses and absolute paths get their own menu', () => {
  assert.deepEqual(linkTarget('https://example.com/a?b=1#c'), {
    kind: 'web',
    value: 'https://example.com/a?b=1#c',
  })
  assert.deepEqual(linkTarget('/Users/me/My%20Plan.md'), { kind: 'file', value: '/Users/me/My Plan.md' })
  assert.deepEqual(linkTarget('sandbox:/tmp/page.html'), { kind: 'file', value: '/tmp/page.html' })
  assert.deepEqual(linkTarget('~/notes.txt'), { kind: 'file', value: '~/notes.txt' })
  for (const raw of [
    null,
    undefined,
    '',
    '#session/otto',
    'javascript:alert(1)',
    'mailto:me@example.com',
    'notes.txt',
    'https://me:pass@example.com/',
    '/Users/me/%E0%A4%A',
    '/Users/me/a%0Ab',
    '/' + 'a'.repeat(9000),
  ])
    assert.equal(linkTarget(raw), undefined, String(raw).slice(0, 40))
})
