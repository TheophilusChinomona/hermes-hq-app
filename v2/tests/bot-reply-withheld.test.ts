import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withheldTurn } from '../src/shared/chatPreview'

const rows = [
  { row_id: 7, role: 'user', content: 'Message from 🤖 Herald (@herald): fictional question' },
  { row_id: 8, role: 'assistant', content: '[SILENT]',
    display_metadata: { bot_reply_withheld: true, silence_admission_id: 'fictional-run' } },
]

test('a stored withheld row is found by its admission or its row ID', () => {
  assert.equal(withheldTurn(rows, 'fictional-run'), true)
  assert.equal(withheldTurn(rows, undefined, 8), true)
  assert.equal(withheldTurn([{ ...rows[1], display_metadata: JSON.stringify(rows[1].display_metadata) }], 'fictional-run'), true)
})

test('another turn, a silent marker without the flag and no identity are not withheld', () => {
  assert.equal(withheldTurn(rows, 'fictional-other-run', 9), false)
  assert.equal(withheldTurn(rows), false)
  assert.equal(withheldTurn([{ row_id: 8, role: 'assistant', content: '[SILENT]' }], 'fictional-run', 8), false)
})
