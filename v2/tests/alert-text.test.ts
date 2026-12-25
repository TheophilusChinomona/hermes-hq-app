import test from 'node:test'
import assert from 'node:assert/strict'
import { presentQuestion } from '../src/shared/questions'
import { commandSummary, requestDetail } from '../src/shared/requestNotice'
import { clearDraft, draftNotice, draftSnippet } from '../src/shared/draftNotice'
import { eventNotice, matchesNotice, noticeKey, type NotificationPrefs } from '../src/shared/notifications'
import { emptyThread } from '../src/shared/messages'
import { notificationPane } from '../electron/notificationPane'
import type { Question } from '../src/shared/types'

const base: Question = { id: 'q1', type: 'approval', generation: 1, rpc: true, title: 'Allow this command?' }
const approval = (payload: Record<string, unknown>) => presentQuestion(base, { request_id: 'r1', ...payload })
const secret = (extra: Partial<Question>): Question => ({ ...base, type: 'secret', title: '', ...extra })

test('a command is one masked, clipped line that says when more follows', () => {
  assert.equal(commandSummary('\n  npm   run build \n'), 'npm run build')
  assert.equal(commandSummary('cd /tmp\nrm notes.txt'), 'cd /tmp …')
  assert.equal(commandSummary(''), '')
  const long = commandSummary('echo ' + 'a'.repeat(300))
  assert.equal(long.length, 120)
  assert.ok(long.endsWith('…'))
  assert.doesNotMatch(commandSummary('curl -u wren:hunter42 https://example.com'), /hunter42/)
})

test('approval alerts name the command, folder or website', () => {
  assert.equal(
    requestDetail(approval({ command: 'npm test', description: 'Runs tests' })),
    'Wants to run: npm test',
  )
  assert.equal(requestDetail(approval({ description: 'Change the schedule' })), 'Change the schedule')
  assert.equal(requestDetail(approval({})), 'Needs your approval')
  assert.equal(
    requestDetail(approval({ kind: 'access', path: '/Users/me/Notes' })),
    'Folder access needed: /Users/me/Notes',
  )
  assert.equal(requestDetail(approval({ kind: 'access' })), 'Folder access needed')
  assert.equal(
    requestDetail(approval({ kind: 'network', host: 'example.com', label: 'Example' })),
    'Website access needed: Example',
  )
  assert.equal(
    requestDetail(approval({ kind: 'network', host: 'example.com' })),
    'Website access needed: example.com',
  )
  assert.equal(requestDetail({ ...base, detail: 'ls -la' }), 'Wants to run: ls -la')
  // A context that is not a list of fields says nothing, so the visible request is used.
  assert.equal(requestDetail({ ...base, detail: 'ls -la', context: 'plain' }), 'Wants to run: ls -la')
  assert.equal(requestDetail({ ...base, title: 'Allow this plugin?' }), 'Allow this plugin?')
})

test('questions show their first line, and private input is described without its value', () => {
  assert.equal(requestDetail({ ...base, type: 'clarify', title: 'Which city?' }), 'Which city?')
  assert.equal(
    requestDetail({
      ...base,
      type: 'clarify',
      title: 'x',
      questions: [{ question: 'First?' }, { question: 'Second?' }],
    } as Question),
    'First?',
  )
  assert.equal(requestDetail({ ...base, type: 'clarify', title: '' }), 'Waiting for your answer')
  assert.equal(
    requestDetail({ ...base, type: 'sudo', title: 'anything' }),
    'Your administrator password is needed',
  )
  assert.equal(requestDetail(secret({ protectedKind: 'unlock' })), 'Unlock your password manager to continue')
  assert.equal(
    requestDetail(secret({ protectedKind: 'unlock', site: 'Example Vault' })),
    'Unlock Example Vault to continue',
  )
  assert.equal(
    requestDetail(secret({ protectedKind: 'save', site: 'example.com' })),
    'Save your example.com login?',
  )
  assert.equal(requestDetail(secret({ protectedKind: 'save' })), 'Save a login?')
  assert.equal(
    requestDetail(secret({ protectedKind: 'code', site: 'example.com' })),
    'A verification code for example.com is needed',
  )
  assert.equal(requestDetail(secret({ protectedKind: 'code' })), 'A verification code is needed')
  assert.equal(requestDetail(secret({ protectedKind: 'password' })), 'A password or secret is needed')
  const drafted = secret({
    protectedKind: 'password',
    title: 'Token for the weather tool',
    draft: { answer: 'typed-value-42', answers: {}, picks: {} },
  })
  assert.equal(requestDetail(drafted), 'Token for the weather tool')
})

test('request text follows the previews switch', () => {
  const prefs: NotificationPrefs = {
    notifications: true,
    muted: [],
    muteUntil: {},
    showBody: false,
    approvalActions: true,
    disabledAlerts: [],
  }
  const thread = { ...emptyThread('otto'), sid: 's1' }
  const event = {
    kind: 'request',
    profile: 'otto',
    sid: 's1',
    request: approval({ command: 'npm test' }),
  } as const
  assert.equal(eventNotice(event, thread, prefs, 'Otto', '')!.detail, 'Review an approval request')
  assert.equal(
    eventNotice(event, thread, { ...prefs, showBody: true }, 'Otto', '')!.detail,
    'Wants to run: npm test',
  )
})

test('an email draft alert reads as on iPhone and stays until it is reviewed', () => {
  const draft = {
    id: 'd1',
    profile: 'otto',
    to: ['ann@example.com'],
    body: 'Can you look at the budget with me tonight please?',
  }
  const alert = draftNotice(draft, 'Otto', true)
  assert.equal(alert.title, 'Otto wrote an email')
  assert.equal(alert.detail, 'To ann@example.com: Can you look at the budget with me…')
  assert.equal(
    draftNotice({ ...draft, to: ['ann@example.com', 'b@example.com', 'c@example.com'], body: 'Hi' }, '', true)
      .detail,
    'To ann@example.com & 2 more: Hi',
  )
  assert.equal(draftNotice({ ...draft, to: [] }, '', true).title, 'Hermes wrote an email')
  assert.match(draftNotice({ ...draft, to: [] }, '', true).detail, /^To someone: /)
  const quiet = draftNotice(draft, 'Otto', false)
  assert.doesNotMatch(quiet.detail, /ann|budget/)
  assert.equal(draftSnippet(' one\ntwo '), 'one\ntwo')
  assert.notEqual(noticeKey(alert), noticeKey(draftNotice({ ...draft, id: 'd2' }, 'Otto', true)))
  assert.equal(matchesNotice(alert, { profile: 'otto' }), false)
  assert.equal(matchesNotice(alert, clearDraft('d1')), true)
  assert.equal(matchesNotice(alert, clearDraft('d2')), false)
})

test('System Settings opens on this app, and never on a crafted id', () => {
  const list = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
  assert.equal(notificationPane('com.example.hq', 'darwin'), list + '?id=com.example.hq')
  assert.equal(notificationPane(undefined, 'darwin'), list)
  assert.equal(notificationPane('a&b=c', 'darwin'), list)
  assert.equal(notificationPane('com.example.hq', 'win32'), 'ms-settings:notifications')
})

test('a schedule, folder or website request in a gateway-owned chat is never announced as a command', () => {
  const job = { kind: 'approval', approval_kind: 'schedule', command: '<cronjob_manage>' }
  const detail = (extra: Record<string, unknown>) => requestDetail(approval({ ...job, ...extra }))
  assert.equal(detail({ description: 'Morning brief\nEvery day at 8' }), 'Schedule this job? Morning brief')
  assert.equal(
    detail({ description: 'Two jobs', jobs: [{ index: 1, name: 'Brief', summary: 'Daily' }] }),
    'Schedule this job? Brief',
  )
  assert.equal(detail({ approval_kind: 'schedule_edit', description: '' }), 'Change this job?')
  assert.doesNotMatch(detail({ description: 'curl -u wren:hunter42 https://example.com' }), /cronjob|hunter42/)
  assert.equal(
    detail({ approval_kind: 'access', path: '/Users/me/Notes' }),
    'Folder access needed: /Users/me/Notes',
  )
  assert.equal(
    detail({ approval_kind: 'network', host: 'example.com' }),
    'Website access needed: example.com',
  )
  assert.equal(detail({ approval_kind: undefined, command: 'npm test' }), 'Wants to run: npm test')
  // A kind this version does not know has no command to name.
  assert.equal(detail({ approval_kind: 'payment', description: 'Pay for a sample' }), 'Pay for a sample')
})
