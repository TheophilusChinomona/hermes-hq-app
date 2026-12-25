import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

// Python on Windows writes the system code page unless told otherwise.
const env = { ...process.env, PYTHONUTF8: '1' }
const run = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync('python3', ['-B', 'scripts/release-notes.py', ...args], { encoding: 'utf8', env })
  return { status, out: stdout.replaceAll('\r\n', '\n').trim(), error: stderr.trim() }
}
const builds = readdirSync('release-notes').map((file) => file.match(/^(ios|mac|windows)-(\d+(?:\.\d+)*)\.json$/)!)
const python = (code: string) => {
  const setup = "import importlib.util,json,sys\nfrom pathlib import Path\ns=importlib.util.spec_from_file_location('n','scripts/release-notes.py');n=importlib.util.module_from_spec(s);s.loader.exec_module(n)\n"
  return spawnSync('python3', ['-B', '-c', setup + code], { encoding: 'utf8', env })
}

test('every release note is complete and fits where it is shown', () => {
  assert.ok(builds.length && builds.every(Boolean))
  for (const [, platform, build] of builds) {
    assert.deepEqual(run('check', platform, build), { status: 0, out: 'Release note is complete.', error: '' })
    assert.match(run('testflight', platform, build).out, /\n\nWHAT TO TEST\n• /)
    const post = run('discord', platform, build).out
    assert.ok(post.length <= 2000 && post.includes('\nWhat to test\n• '), `${build} does not fit one Discord post`)
    assert.doesNotMatch(post, /[*`]|^#/m)
  }
})

test('a build without a note is refused with what to write', () => {
  const result = run('check', 'ios', '9999')
  assert.equal(result.status, 1)
  assert.match(result.error, /Build 9999 has no release note\. Write ios-9999\.json first/)
  const gate = python("n.bundle('ios','9999')")
  assert.notEqual(gate.status, 0)
  assert.match(gate.stderr, /has no release note/)
})

test('an unfinished note is refused', () => {
  const folder = mkdtempSync(join(tmpdir(), 'hq-notes-'))
  const good = JSON.parse(readFileSync('release-notes/ios-1749.json', 'utf8'))
  const problem = (change: object) => {
    writeFileSync(join(folder, 'ios-1749.json'), JSON.stringify({ ...good, ...change }))
    return python(`n.load('ios','1749',Path(${JSON.stringify(folder)}))`).stderr
  }
  assert.equal(problem({}), '')
  assert.match(problem({ test: [] }), /one to four things to test/)
  assert.match(problem({ new: [], improved: [], fixed: [] }), /say what is new, improved or fixed/)
  assert.match(problem({ summary: 'TODO' }), /summary must be one line of plain text/)
  assert.match(problem({ summary: '**Bold**' }), /plain text/)
  assert.match(problem({ new: [{ title: 'A', detail: 'x'.repeat(191) }] }), /over 190/)
  assert.match(problem({ build: '1748' }), /match the file name/)
  assert.match(problem({ notes: 'x' }), /unknown field notes/)
})

test('the app shows newest first and never a later build', () => {
  const rows = JSON.parse(python("print(json.dumps(n.bundle('ios','1748')))").stdout)
  assert.equal(rows[0].build, '1748')
  assert.deepEqual(rows.map((r: any) => +r.build), rows.map((r: any) => +r.build).sort((a: number, b: number) => b - a))
  assert.doesNotMatch(JSON.stringify(rows), /github|"prs"|"credit"/)
})

test('the website entry escapes text, credits people and needs a public date', () => {
  const people = join(mkdtempSync(join(tmpdir(), 'hq-notes-')), 'credits.json')
  writeFileSync(people, JSON.stringify({ 'ios-1742': { 'Open linked chats': 'Requested by example-user on Discord' } }))
  const page = run('site', 'ios', '1742', '--credits', people).out
  assert.match(page, /^<article id="build-1742" class="chapter-block release" data-month="2026-12"><h2><a href="#build-1742">Build 1742<\/a> <time datetime="2026-12-20">20 December 2026<\/time>/)
  assert.match(page, /to open that chat[^]*<em>Requested by example-user on Discord\.<\/em>/)
  assert.match(page, /pull\/1239">PR #1239<\/a> and <a [^>]+>PR #1273<\/a> by krzysztofwojt/)
  assert.match(python("print(n.site({'build':'1','platform':'ios','version':'2.0','date':'2026-01-02','summary':'A & B','new':[{'title':'T','detail':'R&D'}],'test':['x']}))").stdout, /A &amp; B[\s\S]*R&amp;D/)
  assert.match(run('discord', 'ios', '1742', '--credits', people).out, /Thanks to krzysztofwojt on GitHub\.\nRequested by example-user on Discord\./)
  writeFileSync(people, JSON.stringify({ 'ios-1742': { 'Renamed change': 'Requested by example-user' } }))
  assert.match(run('site', 'ios', '1742', '--credits', people).error, /No change is called Renamed change/)
  assert.match(python("n.site({'build':'1'})").stderr, /not public yet/)
})
