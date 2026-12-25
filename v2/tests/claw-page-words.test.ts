import assert from 'node:assert/strict'
import test from 'node:test'
import { chip, count, dated, dayName, parts, sentence, size, some, when } from '../electron/claw/fields'
import { clawAbout, clawPin } from '../src/shared/clawAbout'
import { clawSections, clawTitle, clawWorkSection, type ClawSection } from '../src/shared/clawSections'
import { botLabel } from '../src/botLabel'
import chinese from '../src/shared/chinese.json'

const noon = new Date(2030, 2, 14, 12).getTime()
const day = 86400000

test('dates say today, yesterday and tomorrow, then the date', () => {
  assert.match(when(noon, noon), /^Today, /)
  assert.match(when(noon - day, noon), /^Yesterday, /)
  assert.match(when(noon + day, noon, true), /^tomorrow, /)
  assert.match(when(noon - 5 * day, noon), /^Mar 9/)
  assert.match(when(noon - 400 * day, noon), /2029/)
  assert.equal(dayName(noon, noon), 'Today')
  assert.equal(dayName(noon - 5 * day, noon), 'Saturday, March 9')
  assert.equal(dayName('', noon), 'Undated')
  assert.equal(dated('Next', undefined), '')
  assert.match(dated('Next', Date.now()), /^Next today, /)
})

test('counts, sizes and states read as words', () => {
  assert.equal(count(1, 'chat'), '1 chat')
  assert.equal(count(0, 'entry', 'entries'), '0 entries')
  assert.equal(some(0, 'chat'), '')
  assert.equal(size(1536), '1.5 KB')
  assert.equal(size(undefined), '')
  assert.equal(sentence('not_ready'), 'Not ready')
  assert.deepEqual(chip('in_progress'), { label: 'Running', tone: 'good' })
  assert.deepEqual(chip('FAILED'), { label: 'Failed', tone: 'bad' })
  assert.deepEqual(chip('on_the_press'), { label: 'On the press' })
  assert.equal(chip(''), undefined)
  // A bare true answers a question nobody can see.
  assert.equal(parts('Ready', true, 2), 'Ready · 2')
})

test('every OpenClaw page says what it is for, in every language', () => {
  for (const id of Object.keys(clawSections) as ClawSection[]) {
    assert.ok(clawAbout[id], id)
    assert.ok(Object.hasOwn(chinese, clawAbout[id]), clawAbout[id])
    assert.ok(clawPin(id), id)
  }
})

test('work opens in the main window and setup stays in Settings', () => {
  assert.equal(clawWorkSection('workboard'), 'workboard')
  assert.equal(clawWorkSection('sessionWorkspace/agent:main:main'), 'sessionWorkspace')
  assert.equal(clawWorkSection('configuration'), undefined)
  assert.equal(clawWorkSection('constructor'), undefined)
  assert.equal(clawTitle('schedules'), 'Jobs')
})

test('two bots with one name keep their IDs', () => {
  const bots = [{ id: 'otto', name: 'Otto' }, { id: 'ivy', name: 'Ivy' }, { id: 'ivy-2', name: 'Ivy' }]
  assert.deepEqual(bots.map((b) => botLabel(b, bots)), ['Otto', '@ivy', '@ivy-2'])
})
