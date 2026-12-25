import test from 'node:test'
import assert from 'node:assert/strict'
import { alwaysConfirm } from '../src/shared/approvalAlways'
import { presentQuestion } from '../src/shared/questions'
import type { Question } from '../src/shared/types'

const ask = (payload: Record<string, unknown>) =>
  presentQuestion(
    { id: 'a', type: 'approval', rpc: true, generation: 1, title: 'Allow this action?' } as Question,
    { request_id: 'r', choices: ['once', 'always', 'deny'], ...payload },
  )

test('Always Allow names the command, folder or website and what it covers', () => {
  assert.deepEqual(alwaysConfirm(ask({ command: ' ls /Users/me ', description: 'List files' }), 'Otto'), {
    title: 'Always Allow This Command?',
    message:
      'Otto won’t ask again before running commands that match “List files” — in this chat or any other, from now on.',
    subject: 'ls /Users/me',
  })
  const folder = (access?: string) =>
    alwaysConfirm(ask({ kind: 'access', path: '/Users/me/notes', access }), 'Otto')
  assert.deepEqual(folder('read_write'), {
    title: 'Always Allow Folder Access?',
    message: 'Otto will always have read and write access to this folder in its sandbox.',
    subject: '/Users/me/notes',
  })
  assert.match(folder('read').message, /read-only access/)
  assert.match(folder().message, /have access to this folder/)
  assert.deepEqual(alwaysConfirm(ask({ kind: 'network', host: 'example.com', label: 'Example' }), 'Otto'), {
    title: 'Always Allow Website Access?',
    message: 'Otto will always be allowed to reach Example from its sandbox.',
    subject: 'example.com',
  })
  const bare = alwaysConfirm(ask({ kind: 'network', host: 'example.com' }), 'Otto')
  assert.match(bare.message, /reach example\.com from/)
  assert.equal(bare.subject, undefined)
  assert.match(alwaysConfirm(ask({ kind: 'network' }), 'Otto').message, /this website/)
})

test('a Bot name or rule that looks like a placeholder stays as written', () => {
  const { message } = alwaysConfirm(ask({ command: 'x', description: '$& %@' }), 'Ivy %@')
  assert.match(message, /^Ivy %@ won’t ask/)
  assert.ok(message.includes('“$& %@”'))
  assert.equal(alwaysConfirm({ ...ask({}), context: 'not json' }, 'Ivy').title, 'Always Allow This Command?')
})

test('a gateway-owned chat names the folder or website, not a command', () => {
  const owned = (approval_kind: string, extra = {}) =>
    alwaysConfirm(
      ask({ kind: 'approval', approval_kind, command: 'x', description: 'Read the notes', ...extra }),
      'Otto',
    )
  assert.equal(owned('network', { host: 'example.com' }).title, 'Always Allow Website Access?')
  assert.match(owned('network', { host: 'example.com' }).message, /reach example\.com/)
  assert.equal(owned('access', { path: '/Users/me/notes' }).subject, '/Users/me/notes')
  // Without a path or host, the request's own words say what is allowed.
  assert.deepEqual(
    [owned('access').title, owned('access').subject],
    ['Always Allow Folder Access?', 'Read the notes'],
  )
  assert.equal(owned('network').subject, 'Read the notes')
})
