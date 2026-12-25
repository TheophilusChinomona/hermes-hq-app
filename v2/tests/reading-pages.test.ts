import assert from 'node:assert/strict'
import test from 'node:test'
import { firstPress } from '../src/shared/onePress'
import { colored } from '../src/components/codeColors'
import { groupArtifacts, type ArtifactRecord } from '../src/shared/artifacts'
import { botArtifacts } from '../src/shared/botArtifacts'
import { codeLanguage, colorable, readableText } from '../src/shared/codeFiles'
import { attachmentOf } from '../src/shared/messages'
import { latestPages, pageTitle, updatedBelow } from '../src/shared/pageOrder'
import type { Message } from '../src/shared/types'
import { updateWords } from '../src/shared/updateWords'

const row = (id: string, paths: string[], more: Partial<Message> = {}): Message => ({
  id,
  role: 'assistant',
  text: 'Here it is',
  time: 1,
  files: paths.map(attachmentOf),
  ...more,
})

test('only the newest reply keeps a page’s card', () => {
  const rows = [
    row('a', ['/w/plan.html', '/w/costs.html']),
    row('b', ['/w/plan.html', '/w/oak.png']),
    row('u', ['/w/costs.html'], { role: 'user' }),
    row('c', ['/w/plan.html']),
    row('d', ['/w/costs.html'], { update: { title: 'Costs', kind: 'job' } }),
  ]
  assert.deepEqual(
    [...latestPages(rows)],
    [
      ['/w/plan.html', 'c'],
      ['/w/costs.html', 'a'],
    ],
  )
  assert.deepEqual(
    ['a', 'b', 'c'].map((id) => updatedBelow(rows, id, '/w/plan.html')),
    [true, true, false],
  )
  assert.equal(updatedBelow(rows, 'a', '/w/costs.html'), false)
  assert.equal(updatedBelow(rows, 'b', '/w/oak.png'), false)
  // A message from another list (a thread's own rows) is left alone.
  assert.equal(updatedBelow(rows, 'elsewhere', '/w/plan.html'), false)
  assert.equal(updatedBelow([...rows, row('e', ['/w/plan.html'])], 'c', '/w/plan.html'), true)
})

test('a page’s title is one tidy line', () => {
  assert.equal(pageTitle('<head><TITLE lang="en">\n Oak &amp; pine\n  costs </TITLE>'), 'Oak & pine costs')
  assert.equal(pageTitle('<title>oak-costs.html</title>'), 'Oak Costs')
  assert.equal(pageTitle('<title>Oak costs.html</title>'), 'Oak costs')
  assert.equal(
    pageTitle('<title>Replies per hundred follow-ups by week and board</title>'),
    'Replies per hundred follow-ups by week…',
  )
  for (const none of ['<h1>Oak</h1>', '<title> </title>', '<title>—</title>', '<title>.html</title>'])
    assert.equal(pageTitle(none), undefined)
})

test('code opens as text and takes its language’s colours', () => {
  for (const name of [
    'run.sh',
    'main.go',
    'lib.rs',
    'App.java',
    'App.jsx',
    'a.kt',
    'b.HPP',
    'log.jsonl',
    'x.conf',
    'notes.rst',
    'page.html',
  ])
    assert.ok(readableText(name), name)
  for (const name of ['a.zip', 'go', 'plan.docx', 'photo.png', 'id.pem']) assert.ok(!readableText(name), name)
  assert.deepEqual(
    ['a.sh', 'a.rs', 'a.jsx', 'a.toml', 'notes.md', 'a.txt', 'a.constructor'].map(codeLanguage),
    ['bash', 'rust', 'javascript', 'ini', undefined, undefined, undefined],
  )
  assert.match(colored('main.go', 'func main() { return "<b>" }')!, /hljs-keyword">func<.*&lt;b&gt;/)
  assert.equal(colored('notes.txt', 'func'), undefined)
  assert.ok(!colorable('a\n'.repeat(3000)))
  assert.ok(!colorable('a'.repeat(150_001)))
  assert.equal(colored('big.go', 'a\n'.repeat(4000)), undefined)
})

test('a folded result is copied, read and shared with its title, and a report on its own', () => {
  assert.equal(
    updateWords({ text: 'All 12 passed', update: { title: 'Tests finished', kind: 'process' } }),
    'Tests finished\n\nAll 12 passed',
  )
  assert.equal(
    updateWords({ text: ' Oak is down 2% ', update: { title: 'Prices', kind: 'job' } }),
    'Oak is down 2%',
  )
  assert.equal(
    updateWords({ text: 'Done, Ivy', update: { title: 'Ivy: Done', kind: 'helper', deliveryTarget: 'ivy' } }),
    'Done, Ivy',
  )
  assert.equal(
    updateWords({ text: '', update: { title: 'Helper finished', kind: 'helper' } }),
    'Helper finished',
  )
  assert.equal(updateWords({ text: 'Summary', result: 'Three points' }), 'Summary\n\nThree points')
})

test('Bot Info lists pages and pictures, then the rest, and leaves out tiles and hidden files', () => {
  const record = (path: string, time: number): ArtifactRecord => ({
    profile: 'otto',
    sid: 's',
    title: 'Oak',
    time,
    count: 1,
    author: '',
    link: path.startsWith('http'),
    file: path.startsWith('http')
      ? { id: 'url:' + path, path, name: path, mime: 'text/uri-list', bytes: 0 }
      : attachmentOf(path),
  })
  const items = groupArtifacts([
    ...Array.from({ length: 11 }, (_, i) => record('/w/' + i + '.png', i)),
    ...Array.from({ length: 6 }, (_, i) => record('/w/' + i + '.pdf', i)),
    record('/w/plan.html', 50),
    record('/w/tile.html', 60),
    record('/w/gone.png', 70),
    record('https://example.com/logo.png', 80),
  ])
  const identity = (path: string) => items.find((item) => item.file.path === path)!.identity
  const shown = botArtifacts(items, new Set([identity('/w/tile.html')]), new Set([identity('/w/gone.png')]))
  assert.equal(shown.count, 20)
  assert.deepEqual(shown.visual.map((item) => item.file.name).slice(0, 2), ['plan.html', '10.png'])
  assert.equal(shown.visual.length, 9)
  assert.deepEqual(
    shown.others.map((item) => item.file.name),
    ['https://example.com/logo.png', '5.pdf', '4.pdf', '3.pdf', '2.pdf'],
  )
})

test('a double click on a suggestion counts once', () => {
  assert.deepEqual(
    [
      firstPress('Later flights', 0),
      firstPress('Later flights', 900),
      firstPress('Cheaper', 950),
      firstPress('Cheaper', 2000),
    ],
    [true, false, true, true],
  )
})
