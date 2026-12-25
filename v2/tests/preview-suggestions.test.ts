import assert from 'node:assert/strict'
import test from 'node:test'
import { LivePages } from '../electron/livePages'
import { madePages, previewLabel, recentPreviews, toolPreviews } from '../src/shared/previewSuggestions'
import type { Message } from '../src/shared/types'

let n = 0
const call = (name: string, args: unknown, result: unknown, change: Partial<Message> = {}): Message => ({
  id: 'tool:' + ++n,
  role: 'tool',
  time: 0,
  text: 'Ran a tool',
  name,
  args: JSON.stringify(args),
  result: typeof result === 'string' ? result : JSON.stringify(result),
  ...change,
})
const targets = (row: Message) => toolPreviews(row).map((item) => item.target)
const dev = { command: 'npm run dev' }

test('server addresses keep their ports, queries and fragments', () => {
  const output = [
    'http://localhost:8080/?theme=light#top',
    'http://localhost:8080/?theme=dark#top',
    'http://localhost:8080/?theme=dark#end',
    'http://localhost:8081/?theme=dark#end',
  ]
  assert.deepEqual(
    targets(call('terminal', dev, { stdout: output.map((url) => 'Local: ' + url).join('\n'), exit_code: 0 })),
    output,
  )
  assert.deepEqual(
    targets(
      call(
        'desktop_preview',
        { action: 'open', url: 'http://localhost:8080' },
        { success: true, url: 'http://LOCALHOST:8080/' },
      ),
    ),
    ['http://localhost:8080/'],
  )
  assert.deepEqual(targets(call('dev_server', {}, { url: 'https://[::1]:4000/a%20b?x=a%2Bb#c' })), [
    'https://[::1]:4000/a%20b?x=a%2Bb#c',
  ])
  const color =
    'Local: \x1b[36mhttp://localhost:5173/index.html?x=a%23b#first\x1b[0m\nSaved /tmp/results.HTML and file:///tmp/my%20report.htm.'
  assert.deepEqual(targets(call('terminal', dev, { stdout: color })), [
    'http://localhost:5173/index.html?x=a%23b#first',
  ])
  assert.deepEqual(
    targets(call('process', { action: 'poll' }, { output: 'Server running at http://127.0.0.1:3000.' })),
    ['http://127.0.0.1:3000/'],
  )
  assert.equal(previewLabel({ kind: 'web', target: 'http://localhost:5173/a' }), 'localhost:5173/a')
  assert.equal(previewLabel({ kind: 'html', target: '/tmp/site/index.html' }), 'index.html')
})

test('model servers, failed calls, plain mentions and unsafe addresses offer nothing', () => {
  const api = 'http://127.0.0.1:8094/v1/models'
  const page = 'http://127.0.0.1:8094/ui?source=/v1/models'
  assert.deepEqual(
    targets(call('terminal', dev, { stdout: 'Checking ' + api + '\nLocal: ' + page, exit_code: 0 })),
    [page],
  )
  assert.deepEqual(targets(call('dev_server', {}, { url: 'http://localhost:8094/v1/models.html' })), [
    'http://localhost:8094/v1/models.html',
  ])
  const result = { url: 'http://localhost:8000/', success: true }
  for (const tool of [
    'read_file',
    'list_files',
    'search_files',
    'drive_preview',
    'annotate_preview',
    'upload',
  ])
    assert.deepEqual(targets(call(tool, { path: '/tmp/index.html' }, result)), [], tool)
  for (const row of [
    call('desktop_preview', { action: 'close' }, result),
    call('write_file', { path: '/tmp/index.html' }, ''),
    call('write_file', { path: '/tmp/index.html' }, 'false'),
    call('write_file', { path: '/tmp/index.html' }, { success: true }, { toolFailed: true }),
    call('write_file', { path: '/tmp/index.html' }, { success: true }, { pending: true }),
    call(
      'write_file',
      { path: '/tmp/index.html' },
      { success: true },
      { outputWarning: 'Check this output.' },
    ),
    call('terminal', dev, { stdout: 'Local: http://127.0.0.1:4321', exit_code: 1 }),
    call('terminal', { command: 'echo http://localhost:4000' }, { stdout: 'Local: http://localhost:4000' }),
    call('terminal', { command: 'echo "npm run dev"' }, { stdout: 'Local: http://localhost:4000' }),
    call('terminal', { command: 'ls # && npm start' }, { stdout: 'Local: http://localhost:4000' }),
  ])
    assert.deepEqual(targets(row), [], row.args)
  for (const url of [
    api,
    'javascript:bad()',
    'data:text/html,hi',
    'http://localhost.example.com/',
    'http://user@localhost:4321/',
    'http://localhost:70000/',
    'http://localhost:0/',
    'http://localhost:9222/',
    'http://localhost:4000/json/list',
    'file://example.com/a.htm',
    'https://example.com/a.html',
    '//example.com/index.html',
  ])
    assert.deepEqual(targets(call('dev_server', {}, { url })), [], url)
})

test('pages are listed newest first, inside the chat folder, and at most four', () => {
  const rows = [
    call('write_file', { path: './dist/My Page.html' }, { success: true }),
    call('patch', {}, { success: true }, { inlineDiff: '--- a/start.htm\n+++ b/start.htm\n+hello' }),
    call('desktop_preview', { action: 'open', url: 'file:///tmp/my%20page.htm' }, { success: true }),
    call('write_file', { path: '../../secret.html' }, { success: true }),
  ]
  assert.deepEqual(
    recentPreviews(rows, '/Users/me/project/', true).map((item) => item.target),
    ['/tmp/my page.htm', '/Users/me/project/start.htm', '/Users/me/project/dist/My Page.html'],
  )
  assert.deepEqual(
    recentPreviews(rows, undefined, true).map((item) => item.target),
    ['/tmp/my page.htm'],
  )
  const servers = [1, 2, 3, 4, 5, 2].map((i) =>
    call('dev_server', {}, { url: 'http://localhost:3000/#' + i }),
  )
  assert.deepEqual(
    recentPreviews(servers, undefined, true).map((item) => item.target.at(-1)),
    ['2', '5', '4', '3'],
  )
  assert.deepEqual(
    recentPreviews([...servers, rows[2]], undefined, false).map((item) => item.target),
    ['/tmp/my page.htm'],
  )
  // Over SSH only the pages its tunnel can carry are offered.
  assert.deepEqual(
    recentPreviews(servers, undefined, (url) => url.endsWith('4')).map((item) => item.target.at(-1)),
    ['4'],
  )
  const talk = Array.from({ length: 64 }, (_, i): Message => ({
    id: 'm' + i,
    role: 'assistant',
    text: 'Word',
    time: 0,
  }))
  assert.deepEqual(recentPreviews([...servers, ...talk], undefined, true), [])
})

test('a page written just now can be opened from its own chat before a reload', () => {
  const live = new LivePages()
  live.start('juno', 'one', { tool_id: 'a', name: 'write_file', args: { path: 'site/index.html' } })
  assert.deepEqual(
    madePages(
      live.finish('juno', 'two', { tool_id: 'a', name: 'write_file', result: { success: true } })!,
      '/Users/me/work',
    ),
    [],
  )
  const row = live.finish('juno', 'one', { tool_id: 'a', result: { success: true } })!
  assert.deepEqual(madePages(row, '/Users/me/work'), ['/Users/me/work/site/index.html'])
  assert.equal(live.finish('juno', 'one', { tool_id: 'a' }), undefined)
})
