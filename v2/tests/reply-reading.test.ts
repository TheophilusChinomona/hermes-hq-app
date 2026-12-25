import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { workRows } from '../src/shared/chatActivity'
import { fenceGrammar, fenceGrammars } from '../src/shared/codeFence'
import { remarkAlerts } from '../src/shared/markdownAlerts'
import { newestReply } from '../src/shared/sessionTurns'
import { emptyThread, eventIn } from '../src/shared/messages'
import { commandExit, stepExit, stepOutput } from '../src/shared/stepOutput'
import { addMark, findMark, fingerprint, readMarks, turnTime } from '../src/shared/turnTime'
import type { Message } from '../src/shared/types'

const row = (id: string, role: Message['role'], more: Partial<Message> = {}): Message => ({
  id,
  role,
  text: id,
  time: 1000,
  ...more,
})

test('every language a fence can name has a colour grammar that ships with the app', () => {
  assert.equal(fenceGrammar('C#'), 'csharp')
  assert.equal(fenceGrammar('golang'), 'go')
  assert.equal(fenceGrammar('toml'), 'ini')
  assert.equal(fenceGrammar(' TSX '), 'typescript')
  assert.equal(fenceGrammar('log'), undefined)
  assert.equal(fenceGrammar('constructor'), undefined)
  const source = readFileSync(new URL('../src/components/codeGrammars.ts', import.meta.url), 'utf8')
  for (const id of fenceGrammars) assert.ok(source.includes('highlight.js/lib/languages/' + id + "'"), id)
})

const html = (text: string) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, remarkAlerts], children: text }))
test('a quote that opens with a GitHub mark becomes a box without the mark', () => {
  assert.equal(
    html('> [!TIP]\n> Save **often**.'),
    '<blockquote data-alert="tip">\n<p>Save <strong>often</strong>.</p>\n</blockquote>',
  )
  assert.match(html('> [!warning]  \n> Hot'), /data-alert="warning">\n<p>Hot<\/p>/)
  assert.match(html('> [!NOTE]\n>\n> - one'), /data-alert="note">\n<ul>/)
  assert.match(
    html('> [!CAUTION]\n> **Stop** now'),
    /data-alert="caution">\n<p><strong>Stop<\/strong> now<\/p>/,
  )
  assert.match(html('- item\n  > [!IMPORTANT]\n  > Inside'), /data-alert="important"/)
  for (const plain of [
    '> [!TIP] on one line',
    '> [!OTHER]\n> x',
    '> Words\n> [!TIP]',
    '[!TIP]',
    '> [!TIP] **bold**',
  ])
    assert.doesNotMatch(html(plain), /data-alert/, plain)
})

test('turn times read as on iPhone and follow a reply to its saved id', () => {
  assert.deepEqual([0.4, 4.4, 72, 3780, NaN].map(turnTime), [undefined, '4s', '1m 12s', '1h 3m', undefined])
  let marks = addMark([], { scope: 'a', id: 'live-1', seconds: 9, at: 5000, words: fingerprint('Done') })
  assert.equal(findMark(marks, 'a', { id: 'row:7', text: 'Done', time: 6000 })?.seconds, 9)
  assert.equal(findMark(marks, 'b', { id: 'row:7', text: 'Done', time: 6000 }), undefined)
  assert.equal(findMark(marks, 'a', { id: 'row:7', text: 'Else', time: 6000 }), undefined)
  assert.equal(findMark(marks, 'a', { id: 'row:7', text: 'Done', time: 5000 + 3 * 60_000 }), undefined)
  marks = addMark(marks, { scope: 'a', id: 'row:8', seconds: 3, at: 5000, words: fingerprint('Done') })
  // A saved reply keeps its own time. The same words in another reply never borrow it.
  assert.equal(findMark(marks, 'a', { id: 'row:8', text: 'Done', time: 5000 })?.seconds, 3)
  assert.equal(addMark(marks, { scope: 'a', id: 'x', seconds: 90_000, at: 1, words: '' }), marks)
  for (let i = 0; i < 250; i++)
    marks = addMark(marks, { scope: 'a', id: 'row:' + i, seconds: i, at: i, words: '' })
  assert.equal(marks.length, 200)
  assert.deepEqual(readMarks(JSON.stringify(marks)), marks)
  assert.deepEqual(readMarks('{'), [])
  assert.deepEqual(readMarks('[{"id":1}]'), [])
  assert.ok(!fingerprint('private words').includes('private'))
})

test('only the reply a finished chat ends on is the newest one', () => {
  const rows = [
    row('a', 'user'),
    row('b', 'assistant'),
    row('c', 'tool'),
    row('d', 'assistant'),
    row('e', 'note'),
  ]
  assert.equal(newestReply({ rows }), 'd')
  assert.equal(newestReply({ rows, running: true }), undefined)
  assert.equal(newestReply({ rows: [...rows, row('f', 'user')] }), undefined)
  assert.equal(newestReply({ rows: [row('a', 'assistant', { pending: true })] }), undefined)
})

test('a command result splits into output, error output and exit code without losing a field', () => {
  const call = (result: unknown, more: Partial<Message> = {}) =>
    row('t', 'tool', {
      name: 'terminal',
      result: typeof result === 'string' ? result : JSON.stringify(result),
      ...more,
    })
  const failed = call({ output: 'one\ntwo', stderr: 'no such file', exit_code: 2, error: null })
  assert.deepEqual(stepOutput(failed), {
    output: 'one\ntwo',
    errorOutput: 'no such file',
    error: '',
    exitCode: 2,
    rest: '',
  })
  assert.equal(stepExit(failed), 2)
  assert.equal(stepExit(call({ output: 'ok', exit_code: 0 })), undefined)
  assert.equal(stepExit(call({ output: 'x', exit_code: 2 }, { name: 'web_search' })), undefined)
  assert.equal(
    stepOutput(call({ output: '', error: 'Command timed out', exit_code: 124 }, { toolFailed: true }))!.error,
    'Command timed out',
  )
  assert.deepEqual(JSON.parse(stepOutput(call({ output: 'x', exit_code: 0, cwd: '/Users/me' }))!.rest), {
    cwd: '/Users/me',
  })
  for (const whole of [
    call('plain words'),
    call('{"output": "cut'),
    call({ matches: [] }),
    call({ output: 'x' }, { outputToken: 'token' }),
    call({ output: 'x' }, { partialOutput: true }),
  ])
    assert.equal(stepOutput(whole), undefined)
})

test('a long command still says how it ended, and its cut result keeps both parts', () => {
  const result = JSON.stringify({ output: 'x'.repeat(30_000), stderr: 'missing rule', exit_code: 2 })
  assert.deepEqual(commandExit('terminal', result), { code: 2, stderr: 'missing rule' })
  assert.equal(commandExit('web_search', result), undefined)
  assert.equal(commandExit('terminal', '{"output":"short","exit_code":2}'), undefined)
  const chat = { ...emptyThread('otto', 'one'), running: true }
  const event = (type: string, payload: Record<string, unknown>) =>
    ({ kind: 'chat', profile: 'otto', sid: 'one', type, payload, run: 'r' }) as Parameters<typeof eventIn>[1]
  const done = eventIn(
    eventIn(chat, event('tool.start', { tool_id: 't', name: 'terminal' })),
    event('tool.complete', { tool_id: 't', name: 'terminal', result }),
  )
  const call = done.rows.find((m) => m.role === 'tool')!
  assert.equal(stepExit(call), 2)
  assert.equal(call.exit?.stderr, 'missing rule')
  const hidden = eventIn(
    chat,
    event('tool.complete', { tool_id: 'u', name: 'terminal', result, display_content: 'Done' }),
  )
  assert.equal(hidden.rows.find((m) => m.role === 'tool')?.exit, undefined)
})

test('a turn joined part way has no start of its own, unless the gateway names it', () => {
  const event = {
    kind: 'chat',
    profile: 'otto',
    sid: 'one',
    type: 'tool.start',
    payload: { tool_id: 't', name: 'terminal' },
    run: 'r',
  } as Parameters<typeof eventIn>[1]
  assert.equal(eventIn({ ...emptyThread('otto', 'one'), running: true }, event).turn?.joined, true)
  const known = eventIn({ ...emptyThread('otto', 'one'), running: true, turnStartedAt: 5000 }, event).turn!
  assert.equal(known.since, 5000)
  assert.equal(known.joined, undefined)
  assert.equal(
    eventIn(emptyThread('otto', 'one'), { ...event, type: 'message.start', payload: {} } as typeof event).turn
      ?.joined,
    undefined,
  )
})

test('a background task says what it watches for and copies the whole command', () => {
  const long = 'run ' + 'x'.repeat(9000)
  const [job] = workRows([
    {
      session_id: 'p1',
      status: 'running',
      command: long,
      watch_patterns: ['ready', '', 'error'],
      watch_hit: 'ready' as never,
    },
  ])
  assert.deepEqual(job.watching, ['ready', 'error'])
  assert.equal(job.watchHit, 'ready')
  assert.equal(job.fullCommand, long)
  assert.equal(job.command.length, 4096)
  assert.deepEqual(workRows([{ session_id: 'p2', status: 'running', watch_hit: true }])[0].watching, [])
})
