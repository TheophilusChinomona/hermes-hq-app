import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalCopy, expiryLabel } from '../src/shared/approvalCopy'
import { cardCopies, sentReply } from '../src/shared/cardCopy'
import { cardChoices, cardMessage } from '../src/shared/cardActions'
import { cardsFor } from '../src/shared/chatCards'
import { presentQuestion } from '../src/shared/questions'
import type { Message, Question } from '../src/shared/types'

const tool = (name: string, args: object): Message => ({
  id: name,
  role: 'tool',
  name,
  text: '',
  time: 1,
  args: JSON.stringify(args),
  result: '{"ok":true}',
})
const asked = (payload: Record<string, unknown>) =>
  presentQuestion(
    {
      id: 'one',
      type: 'approval',
      generation: 1,
      title: 'Approval',
      detail: String(payload.command ?? ''),
    } as Question,
    payload,
  )

test('an approval copies the command, host or path it is about', () => {
  assert.deepEqual(approvalCopy(asked({ command: 'rm -r build\nls', choices: ['once'] })), {
    label: 'Copy Command',
    text: 'rm -r build\nls',
  })
  assert.deepEqual(
    approvalCopy(asked({ kind: 'network', host: 'example.com', command: 'curl example.com' })),
    { label: 'Copy Host', text: 'example.com' },
  )
  assert.deepEqual(approvalCopy(asked({ kind: 'access', path: '/Users/me/Notes', command: 'cat' })), {
    label: 'Copy Path',
    text: '/Users/me/Notes',
  })
  assert.deepEqual(approvalCopy(asked({ kind: 'network', command: 'curl example.com' })), {
    label: 'Copy Host',
    text: 'curl example.com',
  })
  assert.deepEqual(
    approvalCopy({ id: 'a', type: 'approval', generation: 0, title: 'Run', detail: 'ls -la' }),
    { label: 'Copy Command', text: 'ls -la' },
  )
  assert.equal(approvalCopy({ id: 'a', type: 'approval', generation: 0, title: 'Run' }), undefined)
  assert.equal(
    approvalCopy({ id: 'a', type: 'secret', generation: 0, title: 'Password', detail: 'x' }),
    undefined,
  )
})
test('a job request offers no command to copy, and a gateway-owned folder or website copies its own part', () => {
  const owned = (approval_kind: string, extra = {}) =>
    approvalCopy(asked({ kind: 'approval', approval_kind, command: '<cronjob_manage>', ...extra }))
  assert.equal(owned('schedule', { description: 'Morning brief' }), undefined)
  assert.equal(owned('schedule_edit', { description: 'Morning brief' }), undefined)
  assert.deepEqual(owned('network', { host: 'example.com' }), { label: 'Copy Host', text: 'example.com' })
  assert.deepEqual(owned('access', { path: '/Users/me/Notes' }), {
    label: 'Copy Path',
    text: '/Users/me/Notes',
  })
})
test('an approval counts down in the iPhone card’s steps', () => {
  const label = (seconds: number) => {
    const row = expiryLabel(seconds * 1000, 0)
    return row && row.key.replace('%@', row.value)
  }
  assert.equal(label(42), 'Expires within 0:42')
  assert.equal(label(90), 'Expires within 1:30')
  assert.equal(label(91), 'Expires within 2 min')
  assert.equal(label(99 * 60), 'Expires within 99 min')
  assert.equal(label(99 * 60 + 1), 'Expires within 2 h')
  assert.equal(label(0), undefined)
})
test('each card copies its own parts and never an empty one', () => {
  const [draft] = cardsFor(
    tool('draft_message', { app: 'Email', to: 'ivy@example.com', subject: 'Plan', body: 'Hello' }),
  )
  assert.deepEqual(cardCopies(draft), [
    { label: 'Copy Text', text: 'Hello' },
    { label: 'Copy Subject', text: 'Plan' },
  ])
  assert.equal(cardCopies(draft, { draft: 'Hello again' })[0].text, 'Hello again')
  const [ask] = cardsFor(
    tool('ask_to_act', {
      app: 'Email',
      question: 'Reply to Wren?',
      quote: 'Are you free?',
      choices: ['Yes', 'No'],
      replies: ['I am free.\n\nSee you.', 'Not today.'],
      reply_to: { app: 'Email', to: 'wren@example.com' },
      link: { url: 'https://example.com/thread' },
    }),
  )
  assert.deepEqual(
    cardCopies(ask, { reply: 'I am free.' }).map((row) => row.label),
    ['Copy Question', 'Copy Quote', 'Copy Reply', 'Copy Link'],
  )
  assert.equal(
    cardCopies(ask).find((row) => row.label === 'Copy Reply'),
    undefined,
  )
  const choice = cardChoices(ask)[0],
    text = cardMessage(ask, 'a-abcdef12', choice, 'I am free.\n\nSee you then.')
  const sent: Message = {
    id: 'u',
    role: 'user',
    text,
    time: 2,
    decision: { id: 'a-abcdef12', kind: 'ask', choice: choice.action },
  }
  assert.equal(sentReply([sent], 'a-abcdef12'), 'I am free.\n\nSee you then.')
  assert.equal(sentReply([sent], 'other'), '')
  assert.equal(sentReply([{ ...sent, delivery: 'failed' }], 'a-abcdef12'), '')
  const [alert] = cardsFor(
    tool('slack_notification', {
      from: 'Juno',
      channel: 'studio',
      title: 'Print is late',
      body: 'Two days.',
      note: 'I can ask.',
      url: 'https://example.com/a',
    }),
  )
  assert.deepEqual(cardCopies(alert), [
    { label: 'Copy Message', text: 'Print is late\nTwo days.' },
    { label: 'Copy Bot Note', text: 'I can ask.' },
    { label: 'Copy Link', text: 'https://example.com/a' },
  ])
  // The heading HQ gives an untitled message is not part of it.
  const [plain] = cardsFor(tool('slack_notification', { from: 'Juno', channel: 'studio', body: 'Two days.' }))
  assert.deepEqual(cardCopies(plain), [{ label: 'Copy Message', text: 'Two days.' }])
})
