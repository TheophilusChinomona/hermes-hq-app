import assert from 'node:assert/strict'
import test from 'node:test'
import { approvalCard, approvalNotes, cardChoices, effectLines, jobsToKeep, placeLines } from '../src/shared/approvalCard'
import { presentQuestion, promptReview } from '../src/shared/questions'
import type { Question } from '../src/shared/types'

const jobs = [
  { index: 1, name: 'Morning brief', summary: 'every day at 8am' },
  { index: 3, name: 'Water the plants', summary: 'every Friday' },
]
const ask = (p: Record<string, unknown>): Question => presentQuestion({
  id: 'A', type: 'approval', generation: 1, title: String(p.description ?? 'Allow this action?'), detail: String(p.command ?? ''),
}, { prompt_id: 'A', kind: 'approval', choices: ['once', 'session', 'always', 'deny'], ...p })

test('a card without the new fields keeps its title, details and choices', () => {
  const q = ask({ command: 'git status', description: 'Check the repository' })
  assert.equal(q.title, 'Check the repository')
  assert.equal(q.detail, 'git status')
  assert.deepEqual(q.choices, ['once', 'session', 'always', 'deny'])
  assert.deepEqual(Object.values(q.approval!).filter(v => v !== undefined), [])
  assert.equal(approvalNotes(q.approval), '')
})
test('a schedule card shows the job instead of its placeholder command', () => {
  const p = { approval_kind: 'schedule', command: '<cronjob_manage> (schedule "Morning brief")', description: 'Schedule "Morning brief"\nevery day at 8am' }
  const q = ask(p)
  assert.equal(q.title, 'Schedule this job?')
  assert.equal(q.detail, p.description)
  assert.equal(ask({ ...p, jobs }).title, 'Schedule these jobs?')
  assert.deepEqual(ask({ ...p, jobs, choices: ['once', 'deny'] }).choices, ['once', 'deny'])
  const edit = ask({ ...p, approval_kind: 'schedule_edit' })
  assert.equal(edit.title, 'Change this job?')
  assert.deepEqual(edit.choices, ['once', 'deny'])
})
test('a card HQ cannot read in full can only be denied', () => {
  const p = { approval_kind: 'schedule', description: 'Schedule two jobs' }
  for (const bad of [
    { ...p, jobs: 'all' }, { ...p, jobs: [{ index: 0, name: 'Zero' }] }, { ...p, jobs: [{ index: '1', name: 'Text' }] },
    { ...p, jobs: [jobs[0], jobs[0]] }, { ...p, jobs: [{ index: 1 }] }, { ...p, jobs: [null] },
    { approval_kind: 'schedule', description: ' ' }, { approval_kind: 'purchase', description: 'Buy a lamp' },
  ]) {
    const q = ask(bad)
    assert.equal(q.approval?.unclear, true, JSON.stringify(bad))
    assert.deepEqual(q.choices, ['deny'])
  }
  assert.equal(ask({ ...p, jobs: [] }).approval?.unclear, undefined)
})
test('folder and website cards never offer the chat scope, on either connection', () => {
  for (const kind of ['access', 'network']) {
    assert.deepEqual(cardChoices(approvalCard({ kind }), ['once', 'session', 'always', 'deny']), ['once', 'always', 'deny'])
    assert.deepEqual(ask({ approval_kind: kind }).choices, ['once', 'always', 'deny'])
  }
})
test('only an explicit selection of listed jobs can be sent', () => {
  const card = approvalCard({ approval_kind: 'schedule', description: 'Two jobs', jobs })
  assert.deepEqual(jobsToKeep(card, 'once', [3, 1]), [1, 3])
  assert.deepEqual(jobsToKeep(card, 'always', [3]), [3])
  assert.equal(jobsToKeep(card, 'deny', undefined), undefined)
  for (const bad of [undefined, null, [], 'all', [2], [1, 1], ['1'], [1.5], [true], [1, 2]])
    assert.throws(() => jobsToKeep(card, 'once', bad), /job/)
  assert.throws(() => jobsToKeep(card, 'deny', [1]))
  assert.throws(() => jobsToKeep(approvalCard({ command: 'ls' }), 'once', [1]))
  assert.equal(jobsToKeep(undefined, 'once', undefined), undefined)
})
test('every fact on the card is part of the review', () => {
  const base = { command: 'send', description: 'Send mail', jobs, why: 'A rule asked', runs_on: 'docker',
    effect: { action: 'send', recipients: ['ann@example.com'] }, boundary: { network: { policy: 'off' } } }
  const before = promptReview(ask(base))
  assert.equal(promptReview(ask(structuredClone(base))), before)
  for (const change of [
    { jobs: jobs.slice(1) }, { why: 'Another rule' }, { runs_on: 'device' }, { approval_kind: 'schedule' },
    { effect: { action: 'send', recipients: ['bob@example.com'] } }, { boundary: { network: { policy: 'on' } } },
  ]) assert.notEqual(promptReview(ask({ ...base, ...change })), before, JSON.stringify(change))
})
test('effect lines say who, as whom and what stays unknown', () => {
  const text = (effect: unknown) => effectLines(approvalCard({ effect }).effect).map(l => [l.label, l.text].filter(Boolean).join(' ')).join('\n')
  const sent = text({ action: 'send', recipients: ['ann@example.com', 'bob@example.com'], account: 'me@example.com', reversible: false, unreadable: ['bcc'] })
  assert.match(sent, /Sends to ann@example.com, bob@example.com/)
  assert.match(sent, /Acts as me@example.com/)
  assert.match(sent, /Not read by Hermes bcc/)
  assert.match(sent, /Can’t be undone/)
  assert.match(text({ action: 'draft', recipients: [], reversible: true }), /Draft for Recipients not read by Hermes[^]*Can be undone/)
  assert.match(text({ action: 'delete', recipients: ['Inbox'] }), /Deletes in Inbox[^]*can’t tell whether/)
  assert.match(text({ action: 'publish', recipients: ['x'] }), /can’t read what this action does/)
  assert.equal(text(undefined), '')
  const many = Array.from({ length: 60 }, (_, i) => 'a' + i + '@example.com')
  assert.match(text({ action: 'send', recipients: many }), /a59@example.com/)
  assert.match(text({ action: 'send', recipients: ['a\u202e@example.com'] }), /Sends to a @example.com/)
  assert.ok(text({ action: 'send', recipients: ['x'.repeat(900)] }).includes('…'))
})
test('where it runs is quiet for a local run and never overstates a boundary', () => {
  const place = (runs_on: string, boundary?: unknown) => placeLines(approvalCard({ runs_on, boundary }).place)
  assert.equal(place('local', { host: 'tool_host', availability: 'verified' }), undefined)
  assert.equal(place('local', { availability: 'unavailable' })?.line.warn, true)
  const box = place('docker', { host: 'tool_host', availability: 'configured', mounts: { scope: 'listed', source: 'configured', paths: ['/work'] }, network: { policy: 'off', source: 'configured' } })!
  assert.match(box.line.text, /Docker container · Configured, not checked yet/)
  assert.equal(box.line.warn, true)
  assert.deepEqual(box.facts.map(f => f.text), ['/work (configured)', 'Off (configured)'])
  assert.equal(place('modal', { availability: 'verified' })?.line.warn, false)
  assert.match(place('device', { host: 'device', availability: 'unavailable' })!.line.text, /your computer · Unavailable/)
  const odd = place('lab', { availability: 'maybe', mounts: { scope: 'some' }, network: { policy: 'partial', source: 'x' } })!
  assert.match(odd.line.text, /Bot’s lab environment/)
  assert.deepEqual(odd.facts.map(f => f.text), ['Not reported', 'Not reported'])
  assert.equal(place('docker', { mounts: { scope: 'listed', paths: [] } })?.facts[0].text, 'No folders mounted')
})
test('the reason is shown once', () => {
  assert.equal(approvalCard({ why: 'You asked for it', description: 'Schedule it' }).why, 'You asked for it')
  assert.equal(approvalCard({ why: 'You asked for it', description: 'Schedule it\nYou asked for it' }).why, undefined)
  assert.equal(approvalCard({ description: 'x' }).why, undefined)
})
