import test from 'node:test'
import assert from 'node:assert/strict'
import { chatStarters, canStartChat } from '../src/shared/chatStarters'
import { emptyThread } from '../src/shared/messages'
import { projectConversations } from '../src/shared/projectChats'

test('v1 introduction uses whole words and prioritizes coding, then projects, over the other specialties', () => {
  const suggestions = (description: string, project = false) => {
    const items = chatStarters({ name: 'Piper', description }, project)
    assert.equal(new Set(items.map((item) => item.draft)).size, 3)
    return items.map((item) => item.title)
  }
  assert.deepEqual(suggestions('Software developer', true), [
    'Review recent changes',
    'Make a test plan',
    'Explain the code',
  ])
  assert.deepEqual(suggestions('Editor', true), [
    'Pick the next step',
    'Summarize this project',
    'Draft a project update',
  ])
  assert.deepEqual(suggestions('Research analyst'), [
    'Compare my options',
    'Check a claim',
    'Summarize my notes',
  ])
  assert.equal(suggestions('Notes from meetings')[1], 'Find action items')
  assert.equal(suggestions('Writing and replies')[1], 'Polish a draft')
  assert.equal(suggestions('Planning and writing')[0], 'Plan my day')
  assert.deepEqual(suggestions('Decode'), ['Plan my day', 'Compare my options', 'Summarize my notes'])
  assert.equal(chatStarters({ name: 'Research', description: '' }, false)[1].title, 'Check a claim')
})

test('a pending reply, attachment, quote, link or newer draft always wins over a starter', () => {
  const t = emptyThread('jasper')
  assert.equal(canStartChat(t), true)
  for (const change of [
    { draft: ' ' },
    { files: [{}] },
    { links: ['https://example.org'] },
    { quoted: {} },
    { running: true },
    { submitting: true },
    { prompts: [{}] },
    { queued: [{}] },
    { rows: [{}] },
    { next: 'cursor' },
    { loading: true },
    { readonly: 'read only' },
    { archived: true },
    { cachedAt: 1 },
  ])
    assert.equal(canStartChat({ ...t, ...change } as typeof t), false, JSON.stringify(change))
})

test('project membership uses the closest folder, rejects unrelated profiles and never revives internal or archived runs', () => {
  const base = {
    id: 'ok',
    session_id: 'ok',
    title: 'Layout',
    cwd: '/Book/Pages',
    source: 'gui',
    running: false,
    started_at: 1,
    message_count: 1,
  }
  const rows = projectConversations(
    'tulip',
    '/Book',
    ['/Book', '/Book/Sub'],
    [
      base,
      ...['/Books', '/Book/Sub/assets'].map((cwd) => ({ ...base, id: cwd, session_id: cwd, cwd })),
      { ...base, id: 'linked', session_id: 'linked', source: 'cron' },
      { ...base, id: 'stored', session_id: 'stored', resolved_id: 'ok' },
    ],
    [
      { id: 'ok' },
      { id: 'linked' },
      { id: 'other', profile: 'atlas' },
      { id: 'hidden', hidden: true },
      { id: 'deleted', archived: true },
      { id: 'marked' },
      { id: 'cron_daily' },
      { id: 'helper', source: 'subagent' },
    ],
    { marked: { archived: true } },
  )
  assert.deepEqual(
    rows.map((r) => r.id),
    ['ok'],
  )
})
