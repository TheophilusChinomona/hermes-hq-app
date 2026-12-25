import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  callTimer,
  phoneResultCall,
  phoneResultCard,
  phoneResultDisplay,
  phoneResultMark,
  phoneResultSubtitle,
  phoneResultTitle,
  phoneShare,
  phoneShown,
} from '../src/shared/phoneCards'
import { phoneResult, type PhoneCall } from '../src/shared/phone'
import { phoneResultMessage } from '../src/shared/phoneResults'

const call: PhoneCall = {
  id: 'c1',
  profile: 'ivy',
  sid: 's1',
  to: '+12125550142',
  name: 'Corner Bistro',
  purpose: 'Book a table.\nFor two.',
  voicemail: false,
  recording: false,
  from: '+12125550100',
  assistant: 'Caller',
  created: 1000,
  updated: 9000,
  ended: 8000,
  state: 'finished',
  duration: 124,
  summary: 'A table is booked for 7. They close at 10.',
  transcript: [
    { speaker: 'Recipient', text: 'Hello.' },
    { speaker: 'You', question: 'Which day?', text: 'Friday' },
    { speaker: 'You', text: 'Ask about parking.' },
  ],
}
test('a sent result is read back whole, and anything else stays a message', () => {
  const card = phoneResultCard(phoneResultMessage(call))!
  assert.deepEqual(
    { ...card, stored: '' },
    {
      stored: '',
      number: '+12125550142',
      name: 'Corner Bistro',
      goal: 'Book a table.\nFor two.',
      outcome: 'finished, 2m 4s',
      summary: call.summary,
      questions: ['Which day? → Friday'],
      transcript: ['Them: Hello.', 'You: Friday', 'You: Ask about parking.'],
    },
  )
  assert.equal(phoneResultTitle(card), 'Corner Bistro · Finished, 2m 04s')
  assert.equal(phoneResultSubtitle(card), 'A table is booked for 7.')
  assert.equal(phoneResultDisplay(card), 'Call to Corner Bistro: finished, 2m 4s')
  const quiet = phoneResultCard(
    phoneResultMessage({
      ...call,
      name: '',
      summary: undefined,
      state: 'missed',
      duration: undefined,
      transcript: [],
    }),
  )!
  assert.equal(phoneResultTitle(quiet), '+1 212 555 0142 · No answer')
  assert.equal(phoneResultSubtitle(quiet), 'Book a table. For two.')
  assert.deepEqual([quiet.questions, quiet.transcript], [[], []])
  for (const text of [
    '',
    'hello',
    'I said: ' + phoneResultMessage(call),
    phoneResultMessage(call).replace('+1212', '1212'),
    phoneResultMessage(call).replace('Outcome: ', 'Out: '),
  ])
    assert.equal(phoneResultCard(text), undefined)
})
test('each outcome has its own mark', () => {
  const mark = (state: PhoneCall['state'], more = {}) =>
    phoneResultMark(phoneResultCard(phoneResultMessage({ ...call, state, ...more }))!)
  assert.deepEqual(
    (['finished', 'voicemail', 'missed', 'busy', 'declined', 'failed', 'unknown'] as const).map((s) =>
      mark(s),
    ),
    ['success', 'voicemail', 'missed', 'missed', 'missed', 'failed', 'ended'],
  )
  assert.equal(phoneResultMark(phoneResultCard(phoneResult(call))!), 'success')
})
test('a result finds its call, also when the summary came later or two calls read the same', () => {
  const early = phoneResultCard(phoneResultMessage({ ...call, summary: undefined }))!
  assert.equal(phoneResultCall(early, [call])?.id, 'c1')
  assert.equal(phoneResultCall(phoneResultCard(phoneResult(call, true))!, [call])?.id, 'c1')
  assert.equal(phoneResultCall(early, [{ ...call, state: 'talking' }]), undefined)
  assert.equal(phoneResultCall(early, [{ ...call, purpose: 'Other' }]), undefined)
  const twins = [
    { ...call, id: 'new', ended: 20000 },
    { ...call, id: 'mid', ended: 8000 },
    { ...call, id: 'old', ended: 2000 },
  ]
  assert.equal(phoneResultCall(early, twins, 9000)?.id, 'mid')
  assert.equal(phoneResultCall(early, twins), undefined)
})
test('a call reads as plain text elsewhere, without keys', () => {
  assert.equal(
    phoneShare(call),
    [
      'Finished · 2m 04s',
      'Corner Bistro · +1 212 555 0142',
      '',
      'Goal',
      'Book a table.\nFor two.',
      '',
      'What happened',
      call.summary,
      '',
      'You were asked',
      'Which day? → Friday',
      '',
      'Transcript',
      'Them: Hello.',
      'You answered: Friday',
      'You told it: Ask about parking.',
    ].join('\n'),
  )
  const bare = phoneShare({
    ...call,
    summary: undefined,
    unanswered: ['What time?', 'Inside or out?'],
    state: 'canceled',
  })
  assert.match(bare, /What happened\nYou hung up before anyone answered\. You answered “Friday”\./)
  assert.match(bare, /What time\? → Unanswered\nInside or out\? → Unanswered/)
  assert.match(
    phoneShare({
      ...call,
      summary: undefined,
      transcript: [],
      state: 'failed',
      cause: 'network_out_of_order',
    }),
    /What happened\nThe network is out of order\./,
  )
  assert.match(
    phoneShare({ ...call, summary: undefined, state: 'failed', cause: 'number' }),
    /because it doesn’t exist\./,
  )
  assert.ok(
    !phoneShare({ ...call, summary: 'Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }).includes(
      'abcdefghijklmnop',
    ),
  )
})
test('the timer and numbers read as the iPhone’s', () => {
  assert.deepEqual(
    [
      [0, 0],
      [1000, 66_900],
      [5000, 1000],
      [0, 3_725_000],
    ].map(([a, b]) => callTimer(a, b)),
    ['0:00', '1:05', '0:00', '62:05'],
  )
  assert.deepEqual(['+12125550142', '+442079460123'].map(phoneShown), ['+1 212 555 0142', '+442079460123'])
})
