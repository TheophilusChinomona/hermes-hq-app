import test from 'node:test'
import assert from 'node:assert/strict'
import { replyQuote, underQuote } from '../src/shared/replyQuote'

test('a reply goes out under the first two readable lines of the message', () => {
  const quote = replyQuote(
    'assistant',
    '# Plan\n\n- **Blue** is `__ready__`, see [notes](https://example.com/a)\nThird line',
  )!
  assert.equal(quote.markdown, '> Plan\n> • Blue is __ready__, see notes (https://example.com/a) …')
  assert.equal(quote.excerpt, 'Plan • Blue is __ready__, see notes (https://example.com/a) …')
  assert.equal(underQuote(quote, 'Why?'), quote.markdown + '\n\nWhy?')
  assert.equal(underQuote(quote, ' '), quote.markdown)
  assert.equal(underQuote(undefined, 'Why?'), 'Why?')
})
test('your own message is named as yours, long ones are cut, and a selection is kept whole', () => {
  assert.equal(replyQuote('user', 'Bring both')!.markdown, '> My earlier message:\n> Bring both')
  const long = replyQuote('assistant', 'a'.repeat(100) + '\n' + 'b'.repeat(100))!
  assert.equal(long.markdown, '> ' + 'a'.repeat(100) + '\n> ' + 'b'.repeat(60) + '…')
  assert.equal(replyQuote('assistant', 'x', 'one\ntwo\nthree')!.markdown, '> one\n> two\n> three')
  assert.equal(replyQuote('assistant', ' \n'), undefined)
})
