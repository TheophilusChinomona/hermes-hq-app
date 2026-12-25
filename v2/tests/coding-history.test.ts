import test from 'node:test'
import assert from 'node:assert/strict'
import { codingEvents, editedFiles } from '../src/shared/codingHistory'
import { codingHistory } from '../electron/codingHistory'
import { projectCheckout } from '../electron/projectCheckout'
import { checkoutWords, commitId, readCheckout } from '../src/shared/checkout'
import { GatewayHttpError, responseBytes, type GatewayHttp } from '../electron/gatewayHttp'

const owner = { profile: 'otto', id: 'site-chat' }
let clock = 10
const tool = (tool_name: string, args: object, result: object, more: object = {}) => ({
  role: 'tool',
  timestamp: clock++,
  tool_name,
  args,
  result,
  ...more,
})
const run = (command: string, output: string, exit_code = 0, more: object = {}, row: object = {}) =>
  tool('terminal', { command }, { output, exit_code, ...more }, row)

test('coding history accepts only complete results, as the iPhone does', () => {
  const events = codingEvents(
    [
      run('git commit', '[main (root-commit) 1234567] First change'),
      run('gh pr checks', 'Build\tpass\nLayout\tfail', 1),
      run('gh pr checks', 'Build\tfail', 1, { truncated: true }),
      run('gh pr checks', 'Build\tfail\nunknown', 1),
    ],
    owner,
  )
  assert.equal(events.length, 2)
  assert.deepEqual(
    events.map(({ time, ...event }) => event),
    [
      { kind: 'checks', failed: ['Layout'], passed: 1, note: '' },
      { kind: 'commit', sha: '1234567', title: 'First change', note: 'main · 1234567' },
    ],
  )
})

test('coding history reads commits, pull requests and edits, newest first', () => {
  const diff = '--- a/site/index.css\n+++ b/site/index.css\n@@ -1 +1 @@\n-a\n+b'
  const events = codingEvents(
    [
      {
        role: 'assistant',
        timestamp: 20,
        tool_calls: [{ id: 'c1', function: { name: 'patch', arguments: '{"path":"site/index.css"}' } }],
      },
      {
        role: 'tool',
        timestamp: 21,
        tool_call_id: 'c1',
        tool_name: 'patch',
        content: JSON.stringify({ success: true, diff }),
      },
      run(
        'cd site && git commit -m x',
        '[layout abcdef1] Move heading\n 2 files changed, 5 insertions(+), 1 deletion(-)',
      ),
      run('gh pr create --fill', 'Creating…\nhttps://github.com/example/site/pull/12'),
      tool('write_file', { path: 'site/new.md' }, { bytes_written: 4 }),
      tool('patch', { path: 'site/index.css' }, { ok: true, diff: diff.replace('+b', '+c') }),
    ].map((row, index) => ({ ...row, timestamp: 1000 + index })),
    owner,
  )
  assert.deepEqual(
    events.map((event) => event.kind),
    ['edit', 'edit', 'request', 'commit', 'edit'],
  )
  assert.equal(events[3].note, 'layout · abcdef1 · 2 files  +5  −1')
  const files = editedFiles(events)
  assert.deepEqual(
    files.map(([path]) => path),
    ['site/index.css', 'site/new.md'],
  )
  assert.match(files[0][1], /\+c$/)
})

test('coding history leaves out failed, hidden, unmatched and earlier work', () => {
  const commit = '[main 1234567] Change'
  const rows = [
    run('git commit', commit, 1),
    run('git commit', commit, 0, { background: true }),
    run('git commit', commit, 0, {}, { display_kind: 'hidden' }),
    run('git commit', commit, 0, {}, { compacted: true }),
    run('git commit', commit, 0, {}, { display_metadata: { tool_result_metadata: { is_error: true } } }),
    run('git commit', commit, 0, {}, { tool_call_id: 'never-called' }),
    run('git commit', commit, 0, {}, { session_id: 'another' }),
    run('echo git commit', commit),
    run('git commit', '[main 0000000] Change'),
    run('gh pr create', 'https://github.com.example.com/a/b/pull/1'),
    tool('patch', { path: 'a' }, { success: true, no_change: true }),
    tool('patch', { path: 'a' }, { success: true, error: 'refused' }),
    tool('patch', { path: 'a' }, {}),
  ]
  assert.deepEqual(codingEvents(rows, owner), [])
  const own = [
    { ...run('git commit', commit), id: 5, timestamp: 100 },
    { ...run('git commit', commit), id: 9, timestamp: 200 },
  ]
  assert.equal(codingEvents(own, { ...owner, started: 150 }).length, 1)
  assert.equal(codingEvents(own, { ...owner, started: 150, forkAfter: 4 }).length, 2)
  assert.equal(codingEvents(own, { ...owner, forkAfter: 5 }).length, 1)
  assert.throws(() => codingEvents([{ ...own[0], profile: 'ivy' }], owner), /another Bot/)
})

test('the window gets events only, from one verified chat, and a large page is read smaller', async () => {
  const asked: string[] = []
  const answer =
    (page: object): GatewayHttp =>
    async ({ path, query }) => {
      assert.equal(path, '/api/sessions/site-chat/messages')
      asked.push(query!.limit)
      if (query!.limit === '120') throw new GatewayHttpError(0, 'The service returned too much data.')
      return {
        session_id: 'site-chat',
        profile: 'otto',
        messages: [{ role: 'user', content: 'private words' }, run('git commit', '[main 1234567] Change')],
        ...page,
      }
    }
  const result = await codingHistory(answer({ pagination: { order: 'latest', has_more: true } }), {
    ...owner,
    limit: 120,
  })
  assert.deepEqual(asked, ['120', '60'])
  assert.equal(result.partial, true)
  // Without has_more, the total decides. A short page can still have older rows behind it.
  const total = (value: number) =>
    codingHistory(answer({ pagination: { order: 'latest', returned: 2, total: value } }), {
      ...owner,
      limit: 500,
    })
  assert.deepEqual([(await total(2)).partial, (await total(900)).partial], [false, true])
  assert.doesNotMatch(JSON.stringify(result), /private words/)
  await assert.rejects(
    codingHistory(answer({ profile: 'ivy' }), { ...owner, limit: 500 }),
    /could not confirm/,
  )
  await assert.rejects(
    codingHistory(answer({}), { ...owner, id: '../other', limit: 500 }),
    /saved project chat/,
  )
  await assert.rejects(codingHistory(answer({}), { ...owner, limit: 9999 }), /Refresh/)
})

test('a page over the limit is recognized whether or not the gateway names its size', async () => {
  const large = 'x'.repeat(40)
  for (const headers of [{ 'content-length': '40' }, undefined]) {
    let first = true
    const http: GatewayHttp = async () => {
      if (first) {
        first = false
        await responseBytes(new Response(large, { headers }), 10)
      }
      return { session_id: 'site-chat', profile: 'otto', messages: [] }
    }
    assert.deepEqual(await codingHistory(http, { ...owner, limit: 500 }), { events: [], partial: false })
  }
})

test('a project folder reports its branch, changes and commit', async () => {
  const sha = 'a'.repeat(39) + '1'
  const calls: unknown[] = []
  const service =
    (status: object, commit: object | Error = { sha }): GatewayHttp =>
    async ({ path, query, profile }) => {
      calls.push([profile, path, query])
      if (path.endsWith('status')) return { ...status }
      if (commit instanceof Error) throw commit
      return { ...commit }
    }
  const q = { profile: 'otto', project: '/Users/me/site' }
  assert.deepEqual(
    await projectCheckout(service({ branch: 'main', changed: 3, ahead: 1, behind: -2, conflicted: 'x' }), q),
    { branch: 'main', changed: 3, ahead: 1, sha },
  )
  assert.deepEqual(calls, [
    ['otto', '/api/git/status', { path: '/Users/me/site' }],
    ['otto', '/api/git/review/rev-parse', { path: '/Users/me/site', ref: 'refs/heads/main' }],
  ])
  assert.deepEqual(await projectCheckout(service({ detached: true }, Error('gone')), q), {
    branch: 'Detached HEAD',
    detached: true,
  })
  assert.deepEqual(calls.at(-1), [
    'otto',
    '/api/git/review/rev-parse',
    { path: '/Users/me/site', ref: 'HEAD' },
  ])
  assert.equal(await projectCheckout(service({}), q), undefined)
  assert.equal(readCheckout({ branch: 'a\nb' }), undefined)
  assert.equal(commitId('0'.repeat(40)), undefined)
})

test('checkout words match the iPhone', () => {
  const words = (facts: object) => checkoutWords({ branch: 'main', ...facts })
  assert.deepEqual(words({ conflicted: 0, changed: 0, ahead: 0, behind: 0 }), {
    details: ['Clean'],
    brief: 'Clean',
  })
  assert.deepEqual(words({ changed: 1, ahead: 2, behind: 3 }), {
    details: ['1 changed file', '2 ahead', '3 behind'],
    brief: '1 changed',
  })
  assert.deepEqual(words({ conflicted: 2, changed: 140 }), {
    details: ['2 conflicts', '140 changed files'],
    brief: '2 conflicts',
  })
  assert.deepEqual(words({}), { details: [], brief: undefined })
})
