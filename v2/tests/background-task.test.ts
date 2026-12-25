import assert from 'node:assert/strict'
import test from 'node:test'
import { chunks } from '../src/shared/chat-steps'
import { toMessages } from '../src/shared/messages'

function processNotice(exit: number, command?: string, metadata = true) {
  return toMessages([{ role: 'user', row_id: 1, display_kind: 'process_complete',
    display_metadata: { exit_code: exit, ...(metadata && command ? { command } : {}) },
    text: '[IMPORTANT: Background process proc_sample completed (exit code ' + exit + ').\n' +
      (command ? 'Command: ' + command + '\n' : '') + 'Output:\nSample output\n]' }])[0]
}

test('finished and failed task titles reuse the running-command comment name, with an unnamed fallback', () => {
  for (const exit of [0, 1]) {
    const verb = exit ? 'failed' : 'finished'
    for (const metadata of [true, false]) {
      assert.equal(processNotice(exit, '# Checking the blue samples\nprintf sample', metadata).update?.title,
        'Background task ' + verb + ' · Checking the blue samples')
    }
    assert.equal(processNotice(exit).update?.title, 'Background task ' + verb)
  }
})

test('failures remain attention barriers rather than disappearing into an activity group', () => {
  const failed = processNotice(1, '# Checking the blue samples\nprintf sample')
  assert.equal(failed.update?.attention, true)
  assert.equal(failed.update?.failed, true)
  const groups = chunks([failed], true).groups
  assert.equal(groups[0].message, failed)
  assert.equal(groups[0].activity, undefined)
})

test('a person can write the same task-failed heading without becoming a background notice', () => {
  const text = 'Background task failed · Checking the blue samples\nThis is my example.'
  const [row] = toMessages([{ role: 'user', row_id: 1, text }])
  assert.equal(row.role, 'user')
  assert.equal(row.text, text)
  assert.equal(row.update, undefined)
})
