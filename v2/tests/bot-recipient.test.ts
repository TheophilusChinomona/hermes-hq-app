import assert from 'node:assert/strict'
import test from 'node:test'
import { chunks } from '../src/shared/chat-steps'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'

const request =
  'Jasper, a small fictional copy please.\n\nConstraints: use the demo folder only.\nReply needed: confirm the fictional copy.'
const sender = { id: 'bot:nova', name: 'Nova', is_bot: true }

test('recipient-side canonical bot authors collapse requests without treating DM footers as provenance', () => {
  for (const stamp of [
    { author: sender },
    { turn_author: sender },
    { display_metadata: { author: sender } },
    { display_metadata: { turn_author: sender } },
    { author: { id: 'bot:nova', name: 'Nova' } },
    { author: { id: 'fictional-agent', name: 'Nova', is_bot: true } },
  ]) {
    const [message] = toMessages([{ role: 'user', text: request, ...stamp }])
    assert.equal(message.author, 'Nova')
    assert.equal(message.text, request)
    assert.equal(chunks([message], true).groups[0].title, 'With Nova · 1 message')
    const replies = toMessages([
      { role: 'user', text: request, ...stamp },
      { role: 'assistant', text: 'Nova, the fictional copy is ready.' },
    ])
    assert.equal(chunks(replies, true).groups[0].activity?.length, 2)
  }
  for (const stamp of [
    {},
    { author: { id: 'person:demo', name: 'Nova' } },
    { author: { ...sender, is_bot: false } },
    { author: sender, display_metadata: { typed_ask: request } },
  ]) {
    const [message] = toMessages([{ role: 'user', text: request, ...stamp }])
    assert.equal(message.role, 'user')
    assert.equal(message.author, undefined)
    assert.equal(message.text, request)
  }
})

test('recipient-side attribution works live and cannot bypass public-content visibility', () => {
  const live = eventIn(
    emptyThread('jasper'),
    {
      kind: 'chat',
      profile: 'jasper',
      sid: 'fictional',
      type: 'message.start',
      payload: { text: request, turn_author: sender },
      run: 'demo',
    },
    1000,
  )
  assert.equal(live.rows[0]?.author, 'Nova')
  assert.equal(live.rows[0]?.text, request)
  for (const display_kind of [
    'hidden',
    'internal',
    'content_refused',
    'failed_turn',
    'future_gateway_type',
  ]) {
    assert.ok(
      toMessages([{ role: 'user', text: request, author: sender, display_kind }]).every(
        (m) => !m.text.includes('fictional copy'),
      ),
    )
  }
  assert.deepEqual(toMessages([{ role: 'user', text: request, author: sender, display_content: '' }]), [])
  const literal = 'Message from 🤖 Nova (@nova): ' + request
  assert.equal(toMessages([{ role: 'user', text: literal }])[0].text, literal)
})
