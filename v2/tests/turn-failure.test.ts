import test from 'node:test'
import assert from 'node:assert/strict'
import { errorSentence, failureAlert, failureFacts, failureReason } from '../src/shared/turnFailure'
import {
  eventNotice,
  noticeRelevance,
  type Notice,
  type NotificationPrefs,
} from '../src/shared/notifications'
import { emptyThread } from '../src/shared/messages'

const now = new Date('2026-12-24T10:00:00').getTime()
test('a failed turn says why in the iPhone app’s words', () => {
  assert.equal(
    failureAlert('The provider returned nothing. Try later.'),
    'Couldn’t finish: the provider returned nothing',
  )
  assert.equal(
    failureAlert('ignored', { code: 'overloaded' }),
    'Couldn’t finish: the AI service is overloaded',
  )
  assert.equal(
    failureAlert('Session is open in another Hermes window'),
    'Couldn’t finish: this chat is open somewhere else',
  )
  assert.equal(failureAlert(''), 'Couldn’t finish this reply')
  assert.equal(failureAlert('Hermes could not finish this reply.'), 'Couldn’t finish this reply')
  assert.equal(failureAlert('OpenClaw couldn’t finish this reply.'), 'Couldn’t finish this reply')
  assert.equal(failureReason('x', { code: 'constructor' }), 'x')
  assert.equal(errorSentence('Usage limit reached..'), 'usage limit reached')
  assert.equal(errorSentence('OpenAI is down.'), 'OpenAI is down')
})
test('a usage limit names its service and when it lifts', () => {
  assert.equal(
    failureReason('HTTP 429: retry after 1800 s', {}, now, 'en-US').replace(/\s/g, ' '),
    'usage limit reached until 10:30 AM',
  )
  assert.equal(
    failureReason('Rate limit', { code: 'rate_limit', provider: 'anthropic' }, now),
    'Anthropic usage limit reached',
  )
  assert.match(
    failureReason('too many requests', { resetsAt: now / 1000 + 90000 }, now, 'en-US'),
    /^usage limit reached until Fri, Dec 25, 11:00/,
  )
  assert.equal(failureReason('usage limit, resets_at: 1000000000', {}, now), 'usage limit reached')
})
test('secrets are masked before a failure is shown, and odd payloads are ignored', () => {
  assert.doesNotMatch(failureAlert('Login failed with password: hunter2-fixture'), /hunter2/)
  assert.deepEqual(failureFacts({ error_surface: 'x' }), {})
  assert.deepEqual(
    failureFacts({ error_surface: { code: 'auth', provider: 'nous', provider_label: ' ', resets_at: NaN } }),
    { code: 'auth', provider: 'nous' },
  )
})
test('the alert keeps the reason behind the preview choice', () => {
  const prefs: NotificationPrefs = {
    notifications: true,
    muted: [],
    muteUntil: {},
    showBody: true,
    approvalActions: false,
    disabledAlerts: [],
  }
  const thread = {
    ...emptyThread('otto'),
    sid: 'chat-1',
    rows: [{ id: 'e', role: 'error' as const, text: 'The tool host stopped responding.', time: 1 }],
  }
  const event = {
    kind: 'chat',
    profile: 'otto',
    sid: 'chat-1',
    type: 'message.complete',
    generation: 1,
    seq: 2,
    payload: { status: 'error', error: 'The tool host stopped responding.' },
  } as const
  assert.equal(
    eventNotice(event, thread, prefs, 'Otto', '')?.detail,
    'Couldn’t finish: the tool host stopped responding',
  )
  assert.equal(
    eventNotice(event, thread, { ...prefs, showBody: false }, 'Otto', '')?.detail,
    'A turn needs attention',
  )
  assert.equal(
    eventNotice(
      { ...event, payload: { status: 'error', error_surface: { code: 'timeout' } } },
      thread,
      prefs,
      'Otto',
      '',
    )?.detail,
    'Couldn’t finish: the reply timed out',
  )
})
test('alerts rank as they do on iPhone', () => {
  const rank = (category: Notice['category'], viewing?: boolean) => noticeRelevance({ category, viewing })
  assert.deepEqual(
    [
      rank('approvals'),
      rank('questions'),
      rank('errors'),
      rank('replies', true),
      rank('replies'),
      rank('work'),
      rank('computer'),
    ],
    [1, 1, 0.8, 0.9, 0.6, 0.4, 0.3],
  )
})
