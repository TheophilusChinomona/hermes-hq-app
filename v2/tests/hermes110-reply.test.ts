import assert from 'node:assert/strict'
import test from 'node:test'
import { typedSend } from '../src/shared/busyMode'
import { emptyThread, toMessages } from '../src/shared/messages'
import { quoteMarkdown, refusesReply, replyRow, replyTarget, restoreQuote, submitReply, validReply } from '../src/shared/replyTo'
import type { Message } from '../src/shared/types'

const saved: Message = { id: 'row:42', role: 'assistant', text: 'Two samples fit.\nThe third is late.', time: 1 }
const reply = { author: 'assistant' as const, excerpt: saved.text, row_id: 42 }

test('a saved row gives a structured reply, and a row without an ID keeps the markdown quote', () => {
  assert.deepEqual(replyTarget(saved), reply)
  assert.equal(replyTarget({ ...saved, text: 'x'.repeat(4000) })!.excerpt.length, 2000)
  for (const row of [undefined, { ...saved, id: 'live-1' }, { ...saved, role: 'note' as const }, { ...saved, text: '  ' }])
    assert.equal(replyTarget(row), undefined)
})

test('a selection with line breaks or indentation keeps the markdown quote, and one plain line does not', () => {
  for (const text of ['  let tray = 2', 'first\nsecond', 'a\tb'])
    assert.equal(replyTarget({ ...saved, text, excerpt: true }), undefined)
  assert.deepEqual(replyTarget({ ...saved, text: 'Two samples', excerpt: true }), { ...reply, excerpt: 'Two samples' })
})

test('a gateway without reply_to gets the quoted text once, and other failures are never sent again', async () => {
  const sent: Record<string, unknown>[] = []
  const texts: string[] = []
  const answer = (error?: object) => async (p: Record<string, unknown>) => {
    sent.push(p)
    if (error && 'reply_to' in p) throw Object.assign(Error(), error)
    return 'accepted'
  }
  const payload = { text: 'Which one is cheaper?', api_text: 'Which one is cheaper? (note)', input_id: 'one' }
  assert.equal(await submitReply(payload, reply, answer() as never), 'accepted')
  assert.deepEqual(sent, [{ ...payload, reply_to: reply }])

  sent.length = 0
  const old = { code: 4000, message: 'invalid params for prompt.submit: reply_to: Extra inputs are not permitted' }
  assert.equal(await submitReply(payload, reply, answer(old) as never, (text) => texts.push(text)), 'accepted')
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[1], {
    text: quoteMarkdown(reply) + payload.text, api_text: quoteMarkdown(reply) + payload.api_text, input_id: 'one',
  })
  assert.deepEqual(texts, ['> Two samples fit.\n> The third is late.\n\nWhich one is cheaper?'])

  for (const error of [{ code: 4000, message: 'invalid params for prompt.submit: text: too long' }, { code: 4001, message: 'busy' }, { message: 'socket closed' }]) {
    sent.length = 0
    assert.equal(refusesReply(error), false)
    await assert.rejects(submitReply(payload, reply, answer(error) as never))
    assert.equal(sent.length, 1)
  }
  assert.equal(refusesReply({ code: 4001, data: { reason: 'invalid_params' } }), true)
})

test('a reply waits its turn, keeps its quote in the draft and links back after a reload', () => {
  const chat = { ...emptyThread('otto'), sid: 'one', draft: 'Which one?', running: true, generation: 3, modelSession: true, autoGuidance: true }
  assert.ok(typedSend(chat, 'steer')?.steerGeneration)
  assert.equal(typedSend({ ...chat, quoted: saved }, 'steer'), undefined)
  assert.equal(restoreQuote(reply, [saved]), saved)
  assert.deepEqual(restoreQuote({ ...reply, excerpt: 'Two samples' }, []), {
    id: 'row:42', time: 0, role: 'assistant', text: 'Two samples', excerpt: true, files: undefined,
  })
  const [row] = toMessages([{ role: 'user', content: 'Which one?', row_id: 50, display_metadata: { reply_to: reply } }])
  assert.equal(row.text, 'Which one?')
  assert.equal(row.replyContext?.id, replyRow(reply).replyContext?.id)
})

test('a reply target from outside is copied field by field or dropped', () => {
  assert.deepEqual(validReply({ ...reply, extra: 'x' }), reply)
  for (const bad of [undefined, 'x', { ...reply, author: 'system' }, { ...reply, excerpt: ' ' },
    { ...reply, excerpt: 'x'.repeat(2001) }, { ...reply, row_id: 1.5 }, { ...reply, row_id: '42' }])
    assert.equal(validReply(bad), undefined)
})
