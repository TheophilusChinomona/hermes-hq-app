import assert from 'node:assert/strict'
import test from 'node:test'
import { presentQuestion } from '../src/shared/questions'
import { uiText } from '../src/shared/localization'
import { liveSay, voiceEvent, type LiveEvent } from '../src/shared/liveVoice'
import { ApprovalVoice, liveApproval, spokenApproval, stillOpen, unconfirmed, type ApprovalStep } from '../src/shared/voiceApproval'
import type { Question, Thread } from '../src/shared/types'

const ask = (p: Record<string, unknown> = {}, id = 'A', q: Partial<Question> = {}): Question => presentQuestion({
  id, type: 'approval', generation: 1, title: String(p.description ?? 'Allow this action?'),
  detail: typeof p.command === 'string' ? p.command : undefined, ...q,
}, { request_id: id, choices: ['once', 'session', 'always', 'deny'], ...p })
const chat = (prompts: Question[], more: Partial<Thread> = {}) =>
  ({ profile: 'otto', sid: 'otto-main', rows: [], queued: [], draft: '', files: [], running: true, generation: 1, prompts, ...more }) as Thread
const card = (p: Record<string, unknown> = {}, id?: string) => liveApproval(chat([ask({ description: 'delete the build folder', ...p }, id)]))!

// The rules and cases of Hermes 1.1, apps/desktop/src/store/voice-prompts.test.ts.
test('a clear yes allows once, and a question decides nothing', () => {
  for (const said of ['Yes, go ahead.', 'go ahead', 'Okay, run it.', 'Yeah, go ahead and do it.', 'Sure, please.', 'Hermes, approve it.', 'Yes please', 'Um, yes.',
    'Yes, it should.', 'It should.', 'That’s fine.', 'Yes, that is fine.'])
    assert.equal(spokenApproval(said), 'once', said)
  assert.equal(spokenApproval('what does it do?'), null)
})
test('a refusal anywhere denies, even after a yes word', () => {
  for (const said of ["No, don't do that.", "Okay, don't run it.", 'Sure... no, wait.', 'Yeah no.', 'Yes, actually no.', 'Go ahead, never mind.',
    'Okay wait, cancel that.', 'I don’t think so', 'run it? no', 'Stop', 'I would not'])
    assert.equal(spokenApproval(said), 'deny', said)
})
test('a condition, a hesitation, a question or a cut-off sentence leaves the card open', () => {
  for (const said of ['Yes, but delete the other folder first', 'okay so what does it touch', 'sure wait', 'maybe', 'Okay and', 'yes but',
    'You sure?', 'Okay?', 'yes you can', 'yes？', '', 'always allow it',
    'it should be the other one', "that's fine but wait", 'should it', 'that is'])
    assert.equal(spokenApproval(said), null, said)
  for (const yes of ['yes', 'okay', 'sure', 'go ahead', 'run it', 'yeah go ahead and do it'])
    for (const extra of ['wait', 'and', 'then', 'you', 'can', 'first', 'what', 'maybe', 'later', 'but', 'it', 'that']) {
      assert.notEqual(spokenApproval(yes + ' ' + extra), 'once', yes + ' ' + extra)
      assert.notEqual(spokenApproval(extra + ' ' + yes), 'once', extra + ' ' + yes)
    }
})

test('the voice names what is approved, shortened, without secrets', () => {
  assert.equal(card().speech, 'Hermes wants to delete the build folder. Should it go ahead? Say yes or no.')
  assert.equal(liveApproval(chat([ask({ command: 'git push' })]))!.what, 'run git push')
  assert.equal(card({ approval_kind: 'access', path: '/Users/me/notes', command: 'x' }).what, 'use the folder /Users/me/notes')
  assert.equal(card({ approval_kind: 'network', host: 'example.com' }).what, 'reach example.com')
  assert.equal(card({ approval_kind: 'network', host: 'example.com', label: 'Example' }).what, 'reach Example')
  assert.equal(card({ approval_kind: 'schedule', description: 'Schedule "Morning brief"\nevery day at 8am' }).what, 'Schedule "Morning brief" every day at 8am')
  // Nothing is cut and then approved. Exactly 160 characters are still read out.
  assert.equal(card({ description: 'x'.repeat(160) }).what!.length, 160)
  assert.equal(card({ description: 'x'.repeat(161) }).what, undefined)
  assert.equal(card({ description: '***' }).what, undefined)
  const secret = 'sk-proj-' + 'a1b2c3d4'.repeat(8)
  assert.equal(card({ description: 'send ' + secret + ' and ' + secret }).what, 'send [key] and [key]')
  for (const description of ['send ' + secret, 'x'.repeat(145) + ' ' + secret, 'set password=hunter2000', 'open https://me:hunter2000@example.com'])
    assert.doesNotMatch(card({ description }).speech, /a1b2|hunter|sk-proj/)
  assert.equal(card({ description: 'pay $& now' }).speech, 'Hermes wants to pay $& now. Should it go ahead? Say yes or no.')
})
test('cards that need the chat are only announced', () => {
  const jobs = [{ index: 1, name: 'Morning brief', summary: 'daily' }, { index: 2, name: 'Plants', summary: 'weekly' }]
  const inChat = (q: Question, more?: Partial<Thread>) => {
    const found = liveApproval(chat([q], more))
    assert.equal(found?.what, undefined)
    assert.equal(found?.speech, 'I need your approval in the chat.')
  }
  const plain = { description: 'delete the build folder' }
  inChat(ask({ ...plain, approval_kind: 'schedule', jobs }))
  assert.ok(liveApproval(chat([ask({ ...plain, approval_kind: 'schedule', jobs: jobs.slice(0, 1) })]))!.what)
  inChat(ask({ ...plain, approval_kind: 'purchase' }))
  inChat(ask({ ...plain, runs_on: 'device' }))
  inChat(ask({ ...plain, tool_name: 'computer_use' }))
  // What Hermes 1.1 really sends for computer use.
  inChat(ask({ command: 'computer_use: click element 4', description: 'Allow computer_use to perform `click`?', pattern_key: 'cua:click:background' }))
  inChat(ask({ ...plain, pattern_key: 'cua:click:background' }))
  inChat(ask({ ...plain, pattern_keys: ['rm', 'cua:type:foreground'] }))
  inChat(ask({ ...plain, command: 'computer_use: type "hello"' }))
  for (const action of ['send', 'draft', 'delete', 'publish'])
    inChat(ask({ ...plain, effect: { action, recipients: ['ann@example.com'], reversible: true } }))
  inChat(ask({ approval_kind: 'schedule_edit', description: 'Change "Morning brief": every hour' }))
  inChat(ask({ ...plain, approval_kind: 'schedule', jobs: 'two' }))
  inChat(ask({ ...plain, runs_on: 'local', boundary: { availability: 'unavailable' } }))
  for (const availability of ['unavailable', 'configured'])
    inChat(ask({ ...plain, runs_on: 'docker', boundary: { availability } }))
  inChat(ask({ ...plain, runs_on: 'docker', boundary: { availability: 'verified', mounts: { host_access: true } } }))
  assert.ok(liveApproval(chat([ask({ ...plain, runs_on: 'docker', boundary: { availability: 'verified' } })]))!.what)
  inChat(ask({ description: 'x '.repeat(100) }))
  inChat(ask({ ...plain, choices: ['deny'] }))
  inChat(ask({ ...plain, choices: ['always', 'deny'] }))
  inChat(ask({ ...plain, choices: ['once'] }))
  inChat(ask(plain), { readonly: 'Limited chat' })
  inChat(ask(plain), { profile: 'room:studio' })
  // OpenClaw and other cards without Hermes' own details.
  inChat({ id: 'A', type: 'approval', generation: 1, title: 'Allow this plugin action?', choices: ['once', 'deny'] })
  for (const type of ['secret', 'sudo', 'connection'] as const) inChat({ id: 'A', type, generation: 1, title: 'Password' })
})
test('questions, answered, expired and unloaded cards are not asked', () => {
  const q = ask({ description: 'delete the build folder' })
  assert.equal(liveApproval(chat([])), undefined)
  assert.equal(liveApproval(chat([{ ...q, type: 'clarify' }])), undefined)
  assert.equal(liveApproval(chat([{ ...q, approvalSent: true }])), undefined)
  assert.equal(liveApproval(chat([{ ...q, expiresAt: 99 }]), 100), undefined)
  assert.ok(liveApproval(chat([{ ...q, expiresAt: 101 }]), 100))
  for (const more of [{ error: 'x' }, { cachedAt: 1 }, { loading: true }, { promptDisconnected: true }])
    assert.equal(liveApproval(chat([q], more)), undefined)
})
test('a new frame of one card is the same card, and changed content is another', () => {
  const again = { ...ask({ description: 'delete the build folder' }, 'A'), frame: 'later' }
  assert.equal(liveApproval(chat([again]))!.key, card().key)
  assert.notEqual(card({ description: 'delete everything' }).key, card().key)
  assert.notEqual(card({ command: 'rm -rf build' }).key, card().key)
})

/** A call that ticks ten times a second. `speaking` is set for the time the voice is heard. */
function call(first?: ReturnType<typeof card>) {
  const voice = new ApprovalVoice()
  let now = 100_000
  const steps: ApprovalStep[] = []
  const c = {
    voice, steps, shown: first,
    holds: () => voice.holds(c.shown, now),
    mutes: () => voice.forget(),
    unmutes: () => voice.unmuted(now),
    lines: () => steps.flatMap((s) => (s.kind === 'say' ? [s.card.speech] : [])),
    kinds: (): string[] => steps.map((s) => (s.kind === 'answer' ? s.value : s.kind)),
    wait(ms: number, speaking = false): void {
      for (const end = now + ms; now < end; ) {
        now += 100
        const step = voice.tick(now, speaking, c.shown)
        if (step) steps.push(step)
      }
    },
    hear: (event: LiveEvent) => voice.hear(event, now),
    /** The person says something. The engine tells that they began. */
    says(text: string): void {
      if (!voice.talking) voice.hear({ kind: 'speech' }, now)
      c.caption(text)
    },
    /** Their words alone. */
    caption: (text: string) => voice.hear({ kind: 'input', text }, now),
    /** The voice reads the card and stops. */
    asks(text?: string): void {
      c.wait(100)
      voice.hear({ kind: 'output', text: text ?? c.shown!.speech }, now)
      c.wait(3000, true)
      c.wait(1000)
    },
  }
  return c
}
test('a card is asked once, and the next words answer it once', () => {
  const c = call(card())
  c.asks()
  c.wait(20_000)
  assert.deepEqual(c.kinds(), ['say'])
  assert.equal(c.voice.state(c.shown), 'ready')
  c.says('Yes, ')
  c.wait(400)
  c.says('go ahead.')
  assert.ok(c.voice.talking)
  c.wait(1400)
  assert.deepEqual(c.kinds(), ['say'])
  c.wait(300)
  assert.deepEqual(c.kinds(), ['say', 'once'])
  // The card is still shown while Hermes confirms. Nothing answers it again.
  c.says('Yes.')
  c.wait(2000)
  assert.deepEqual(c.kinds(), ['say', 'once', 'other'])
})
test('words that decide nothing leave the card open for a clear answer', () => {
  const c = call(card())
  c.asks()
  c.says('What does it touch?')
  c.wait(2000)
  c.says('Yes, but')
  c.wait(700)
  c.says(' keep the logs')
  c.wait(2000)
  c.says("No, don't.")
  c.wait(2000)
  assert.deepEqual(c.kinds(), ['say', 'other', 'other', 'deny'])
})
test('words begun before the card was heard never answer it', () => {
  const early = call()
  early.says('Yes')
  early.shown = card()
  early.wait(300)
  early.says(' do it')
  early.wait(2000)
  assert.deepEqual(early.kinds(), ['other', 'say'])
  // The engine has not said the question yet, or says something else first.
  const unsaid = call(card())
  unsaid.wait(1000)
  unsaid.says('Okay.')
  unsaid.wait(2000)
  unsaid.asks('I am still working on it.')
  unsaid.says('Okay.')
  unsaid.wait(2000)
  // Never said, so it is asked again, and then left to the chat.
  assert.deepEqual(unsaid.kinds(), ['say', 'other', 'say', 'say'])
  assert.deepEqual(unsaid.lines(), [card().speech, card().speech, 'I need your approval in the chat.'])
})
test('the voice and its echo are not the person', () => {
  const during = call(card())
  during.wait(100)
  during.hear({ kind: 'output', text: during.shown!.speech })
  during.wait(1000, true)
  during.says('go ahead')
  during.wait(600, true)
  during.wait(3000)
  assert.deepEqual(during.kinds(), ['say', 'other'])
  assert.deepEqual(during.lines(), [during.shown!.speech])
  const trailing = call(card())
  trailing.wait(100)
  trailing.hear({ kind: 'output', text: trailing.shown!.speech })
  trailing.wait(1000, true)
  trailing.wait(300)
  trailing.says('no')
  trailing.wait(2000)
  assert.deepEqual(trailing.lines(), [trailing.shown!.speech, stillOpen])
  // "Yes or no" is the question itself, however late it arrives.
  trailing.says('Say yes or no.')
  trailing.wait(2000)
  // The assistant's own transcript is never an answer.
  trailing.hear({ kind: 'output', text: 'Yes.' })
  trailing.wait(3000)
  trailing.says('Yes.')
  trailing.wait(2000)
  assert.deepEqual(trailing.kinds(), ['say', 'say', 'other', 'once'])
})
test('a cut into the question is transcribed late and does not count, the next answer does', () => {
  const c = call(card())
  c.wait(100)
  c.hear({ kind: 'output', text: c.shown!.speech })
  c.wait(1000, true)
  c.hear({ kind: 'interrupt' })
  c.wait(1200)
  c.says('Yes')
  c.wait(2000)
  // The caption was complete, but its sound was not.
  assert.deepEqual(c.lines(), [c.shown!.speech, c.shown!.speech])
  c.asks()
  c.says('Yes')
  c.wait(2000)
  assert.deepEqual(c.kinds(), ['say', 'say', 'once'])
})
test('a card answered by touch, expired or replaced is not answered by a late yes', () => {
  const touched = call(card())
  touched.asks()
  touched.says('Yes')
  touched.wait(500)
  touched.shown = undefined
  touched.wait(2000)
  assert.deepEqual(touched.kinds(), ['say', 'other'])
  const next = call(card())
  next.asks()
  next.says('Yes')
  next.shown = card({ description: 'empty the archive' }, 'B')
  next.wait(1500)
  // The late yes is spent. The next card is asked by itself and takes its own answer.
  assert.deepEqual(next.kinds(), ['say', 'other'])
  next.asks()
  next.says('No')
  next.wait(2000)
  assert.deepEqual(next.kinds(), ['say', 'other', 'say', 'deny'])
  assert.match((next.steps.at(-1) as Extract<ApprovalStep, { kind: 'answer' }>).card.speech, /archive/)
})
test('one answer never settles two cards, and a card put aside is not asked again', () => {
  const first = card(), second = card({ description: 'empty the archive' }, 'B')
  const c = call(first)
  c.asks()
  c.says('Yes')
  c.wait(2000)
  c.shown = second
  c.asks()
  assert.deepEqual(c.kinds(), ['say', 'once', 'say'])
  c.shown = first
  c.says('Yes')
  c.wait(3000)
  assert.deepEqual(c.kinds(), ['say', 'once', 'say', 'other'])
})
test('a card for the chat is announced once and takes no spoken answer', () => {
  const c = call(liveApproval(chat([{ id: 'A', type: 'sudo', generation: 1, title: 'Password' }])))
  c.asks()
  c.says('Yes')
  c.wait(5000)
  assert.deepEqual(c.kinds(), ['say', 'other'])
  assert.equal(c.voice.state(c.shown), 'chat')
})
test('final transcripts replace partial ones, repeats count once and corrections are not new answers', () => {
  const c = call(card())
  c.asks()
  c.hear({ kind: 'input', text: 'Yes', item: 'i1', eventId: 'e1' })
  c.wait(2000)
  assert.deepEqual(c.kinds(), ['say'])
  c.hear({ kind: 'input', text: 'Yes, but not now', item: 'i1', final: true, eventId: 'e2' })
  c.hear({ kind: 'input', text: 'Yes, but not now', item: 'i1', final: true, eventId: 'e2' })
  c.wait(2000)
  assert.deepEqual(c.kinds(), ['say', 'deny'])
  const lost = call(card())
  lost.asks()
  lost.hear({ kind: 'input', text: 'Yes', item: 'i1' })
  lost.wait(7000)
  lost.hear({ kind: 'input', text: 'Yes', item: 'i1', final: true })
  lost.wait(3000)
  assert.deepEqual(lost.lines(), [lost.shown!.speech, stillOpen])
  assert.deepEqual(lost.kinds(), ['say', 'say'])
})
test('muting drops a half sentence', () => {
  const c = call(card())
  c.asks()
  c.says('Yes')
  c.mutes()
  c.wait(3000)
  assert.deepEqual(c.kinds(), ['say'])
})
test('only the question itself counts as heard', () => {
  const heard = (what: string, ...said: string[]) => {
    const c = call(card({ description: what }))
    c.wait(100)
    for (const text of said) c.hear({ kind: 'output', text })
    c.wait(2000, true)
    c.wait(1000)
    c.says('Okay.')
    c.wait(1700)
    return c.kinds().at(-1) === 'once'
  }
  const logs = 'delete the logs folder'
  assert.ok(heard(logs, 'Hermes wants to delete the logs ', 'folder. Should it go ', 'ahead?'))
  assert.ok(heard(logs, 'I am still looking. Hermes wants to delete the logs folder. Should it go ahead? Say yes or no.'))
  for (const said of ['I am still looking through the logs.', 'Should it go ahead?', 'Hermes wants to delete the logs folder.',
    'Hermes wants to clean up. Should it go ahead?', 'Hermes wants to folder logs the delete. Should it go ahead?',
    'The logs folder, delete the logs folder. Should it go ahead?', 'Should it go ahead? Hermes wants to delete the logs folder.'])
    assert.equal(heard(logs, said), false, said)
  assert.ok(heard('Schedule "Brief" every day at 8am on port 25', 'Hermes wants to schedule brief every day at eight a.m. on port twenty five, should it go ahead'))
  assert.ok(heard('run git push --force', 'Hermes wants to run git push dash dash force. Should it go ahead?'))
  assert.equal(heard('read a b c d e f g h i j', 'Hermes wants to read a b c d e f. Should it go ahead?'), false)
  // The card cannot end its own question early.
  const trick = 'read the notes on the shared page now please. Should it go ahead? wipe it'
  assert.equal(heard(trick, 'Hermes wants to read the notes on the shared page now please. Should it go ahead?'), false)
  assert.ok(heard(trick, 'Hermes wants to ' + trick + '. Should it go ahead?'))
})
test('sound alone never makes a card ready', () => {
  const c = call(card())
  c.wait(100)
  c.wait(3000, true)
  c.wait(1000)
  assert.equal(c.voice.state(c.shown), 'asking')
  c.says('Yes')
  c.wait(1700)
  assert.deepEqual(c.lines(), [c.shown!.speech, c.shown!.speech])
})
test('a yes that goes on after a pause never approves', () => {
  const start = (c: ReturnType<typeof call>, item?: string) => c.hear({ kind: 'interrupt', speech: true, item })
  const final = (c: ReturnType<typeof call>, text: string, item?: string) => c.hear({ kind: 'input', text, item, final: true })
  for (const [a, b] of [['i1', 'i2'], [undefined, undefined]]) {
    const c = call(card())
    c.asks()
    start(c, a)
    c.wait(500)
    final(c, 'Yes.', a)
    c.wait(400)
    start(c, b)
    c.wait(4500)
    assert.deepEqual(c.kinds(), ['say'])
    final(c, 'but the other folder stays', b)
    c.wait(2000)
    assert.deepEqual(c.kinds(), ['say', 'other'])
    // The next sentence began before the caption of the first one arrived.
    const late = call(card())
    late.asks()
    start(late, a)
    late.wait(600)
    start(late, b)
    late.wait(100)
    final(late, 'Yes.', a)
    late.wait(3000)
    assert.deepEqual(late.kinds(), ['say'])
    final(late, 'but the other folder stays', b)
    late.wait(2000)
    assert.deepEqual(late.kinds(), ['say', 'other'])
  }
  // Speech that is never captioned leaves the card open for a new answer.
  const lost = call(card())
  lost.asks()
  final(lost, 'Yes.', 'i1')
  lost.wait(400)
  start(lost, 'i2')
  lost.wait(5800)
  assert.deepEqual(lost.kinds(), ['say'])
  lost.wait(400)
  assert.deepEqual(lost.lines(), [lost.shown!.speech, stillOpen])
  final(lost, 'go ahead then', 'i2')
  start(lost, 'i3')
  lost.wait(300)
  final(lost, 'Yes.', 'i3')
  lost.wait(1700)
  assert.deepEqual(lost.kinds(), ['say', 'say', 'once'])
})
test('speech that began before the question ended does not answer it, however late its words come', () => {
  const c = call(card())
  c.wait(100)
  c.hear({ kind: 'output', text: c.shown!.speech })
  c.wait(2000, true)
  c.wait(400)
  c.hear({ kind: 'interrupt', speech: true, item: 'i1' })
  c.wait(1500)
  assert.equal(c.voice.state(c.shown), 'ready')
  c.hear({ kind: 'input', text: 'Yes.', item: 'i1', final: true })
  c.wait(20_000)
  assert.deepEqual(c.lines(), [c.shown!.speech, stillOpen])
  assert.deepEqual(c.kinds(), ['say', 'say'])
})
test('a run of words from the question is its echo', () => {
  const c = call(card())
  c.asks()
  for (const text of ['go ahead', 'Should it go ahead?', 'yes or no', 'or no', 'delete the build folder', 'ahead, say yes or no. Yes.']) {
    c.caption(text)
    c.wait(3200)
  }
  assert.deepEqual([...new Set(c.kinds())], ['say', 'other'])
  // The first one is a yes too, and it came so soon that it can be either. The last one ends in a yes.
  assert.deepEqual(c.lines(), [c.shown!.speech, stillOpen, stillOpen])
  c.wait(5000)
  // All that was said is judged together, and the yes at its end gets a reminder.
  c.hear({ kind: 'input', text: 'Yes or no.', item: 'e1', final: true })
  c.hear({ kind: 'input', text: 'Yes, go ahead.', item: 'e2', final: true })
  c.wait(3200)
  assert.equal(c.lines().length, 4)
  assert.equal(c.kinds().includes('once'), false)
  c.wait(2000)
  c.hear({ kind: 'input', text: 'Yes, go ahead.', item: 'e3', final: true })
  c.wait(3200)
  assert.equal(c.kinds().at(-1), 'once')
})
test('a question that is cut off twice is left to the chat and never asked again', () => {
  const c = call(card())
  const cut = () => {
    c.wait(100)
    c.hear({ kind: 'output', text: 'Hermes wants to delete' })
    c.wait(1000, true)
    c.hear({ kind: 'interrupt', speech: true })
    c.says('Yes')
    c.wait(5000)
  }
  for (let i = 0; i < 4; i++) cut()
  assert.deepEqual(c.lines(), [c.shown!.speech, c.shown!.speech, 'I need your approval in the chat.'])
  assert.equal(c.kinds().includes('once'), false)
  assert.equal(c.voice.state(c.shown), 'chat')
  // Without a word from the person nothing is asked again.
  const silent = call(card())
  silent.wait(100)
  silent.hear({ kind: 'output', text: 'Hermes wants to' })
  silent.wait(500, true)
  silent.hear({ kind: 'interrupt' })
  silent.wait(20_000)
  assert.deepEqual(silent.kinds(), ['say'])
})
test('a late yes is spent and held back from the Bot, and other words are not', () => {
  const after = (said: string, wait = 1000) => {
    const c = call(card())
    c.asks()
    c.shown = undefined
    c.wait(wait)
    assert.equal(c.holds(), wait < 5000)
    c.says(said)
    c.wait(2000)
    return c.steps.at(-1)
  }
  assert.deepEqual(after('Yes, do it.'), { kind: 'other', spent: true })
  assert.deepEqual(after('No.'), { kind: 'other', spent: true })
  assert.deepEqual(after('Check my calendar.'), { kind: 'other' })
  assert.deepEqual(after('Cancel that task.'), { kind: 'other' })
  assert.deepEqual(after('Yes.', 8000), { kind: 'other' })
})
test('an answer that did not reach Hermes leaves the card to touch', () => {
  const c = call(card())
  c.asks()
  c.says('Yes')
  c.wait(2000)
  assert.equal(c.voice.state(c.shown), 'sent')
  c.voice.leave(c.shown!)
  c.says('Yes')
  c.wait(20_000)
  assert.equal(c.voice.state(c.shown), 'chat')
  assert.deepEqual(c.kinds(), ['say', 'once', 'other'])
})
// Timelines shared with iPhone and iPad (Hermes110SpokenApprovalTests).
const begins = (c: ReturnType<typeof call>, kind: 'interrupt' | 'speech' = 'interrupt') =>
  c.hear(kind === 'speech' ? { kind } : { kind, speech: true })
test('a caption that comes late leaves newer speech pending', () => {
  // GPT-Live's start is an interrupt, Gemini's comes from the microphone. Neither marks a caption as final.
  for (const kind of ['interrupt', 'speech'] as const) {
    const c = call(card())
    c.asks()
    begins(c, kind)
    c.wait(1500)
    begins(c, kind)
    c.wait(200)
    c.says('Yes')
    c.wait(1700)
    assert.deepEqual(c.kinds(), ['say'])
    c.says(' but not the other folder')
    c.wait(9000)
    assert.equal(c.kinds().includes('once'), false)
    // The card still takes a clear answer.
    begins(c, kind)
    c.wait(500)
    c.says('Yes')
    c.wait(1700)
    assert.equal(c.kinds().at(-1), 'once')
  }
})
test('a second piece of the first words says nothing about the next ones', () => {
  for (const early of [true, false]) {
    const c = call(card())
    c.asks()
    begins(c)
    c.wait(500)
    if (early) begins(c)
    c.wait(500)
    c.says('Yes')
    c.wait(500)
    if (!early) begins(c)
    c.wait(200)
    c.says(' please')
    c.wait(1900)
    assert.equal(c.kinds().includes('once'), false)
    c.says(' but not the other folder')
    c.wait(9000)
    assert.equal(c.kinds().includes('once'), false)
  }
})
test('a named start is settled by a transcript without a name', () => {
  const c = call(card())
  c.asks()
  c.hear({ kind: 'interrupt', speech: true, item: 'i1' })
  c.wait(500)
  c.says('Yes')
  c.wait(1700)
  assert.deepEqual(c.kinds(), ['say', 'once'])
})
test('a refusal after a pause still denies', () => {
  const c = call(card())
  c.asks()
  begins(c)
  c.wait(400)
  c.says('No')
  c.wait(1200)
  begins(c)
  c.wait(400)
  c.says(" don't do it")
  c.wait(1700)
  assert.deepEqual(c.kinds(), ['say', 'deny'])
})
test('the microphone tells who goes on or began too early when captions are late, and cuts nothing off', () => {
  const on = call(card())
  on.asks()
  begins(on, 'speech')
  on.wait(1000)
  on.says('Yes')
  on.wait(1200)
  begins(on, 'speech')
  on.wait(400)
  assert.deepEqual(on.kinds(), ['say'])
  on.says(' but not the other folder')
  on.wait(1700)
  assert.deepEqual(on.kinds(), ['say', 'deny'])
  // Begun before the card took an answer.
  const early = call(card())
  early.wait(100)
  early.hear({ kind: 'output', text: early.shown!.speech })
  early.wait(3000, true)
  // The window still plays the last of the question: it was heard all the same.
  begins(early, 'speech')
  early.wait(1000)
  assert.equal(early.voice.state(early.shown), 'ready')
  early.says('Yes')
  early.wait(8000)
  assert.deepEqual(early.kinds(), ['say', 'say'])
  early.says('Yes')
  early.wait(1700)
  assert.equal(early.kinds().at(-1), 'once')
})
test('a new question right after an approval went is no approval', () => {
  const c = call(card())
  c.asks()
  // The call pauses for it, so its answer is never a spoken approval.
  c.shown = liveApproval(chat([{ id: 'C', type: 'clarify', generation: 1, title: 'Keep the backups?' }]))
  assert.equal(c.shown, undefined)
  c.wait(2000)
  c.says('Yes')
  c.wait(3000)
  assert.deepEqual(c.kinds(), ['say', 'other'])
})
test('a yes to a card only touch settles never reaches the Bot', () => {
  const effect = card({ effect: { action: 'send', recipients: ['ann@example.com'], reversible: false } })
  for (const said of ['Yes', 'No', 'Yes, go ahead.', 'Yes, send it']) {
    const c = call(effect)
    c.asks()
    c.says(said)
    c.wait(2000)
    assert.deepEqual(c.steps.at(-1), { kind: 'other', spent: true })
    const unheard = call(card())
    for (let i = 0; i < 2; i++) {
      unheard.asks('Can I clean up?')
      unheard.says('Yes')
      unheard.wait(5000)
    }
    assert.equal(unheard.voice.state(unheard.shown), 'chat')
    unheard.says(said)
    unheard.wait(2000)
    assert.deepEqual(unheard.steps.at(-1), { kind: 'other', spent: true })
  }
})
test('a caption after the mute answers nothing', () => {
  const c = call(card())
  c.asks()
  begins(c)
  c.wait(400)
  c.mutes()
  // Unmuted at once or much later: the engine sends the words that were cut off only now.
  c.wait(200)
  c.unmutes()
  c.caption('Yes')
  c.wait(4000)
  assert.deepEqual(c.lines(), [c.shown!.speech, stillOpen])
  c.says('Yes')
  c.wait(1700)
  assert.deepEqual(c.kinds(), ['say', 'say', 'once'])
  for (const item of [undefined, 'i1']) {
    const late = call(card())
    late.asks()
    late.hear({ kind: 'interrupt', speech: true, item })
    late.wait(400)
    late.mutes()
    late.wait(4600)
    late.unmutes()
    late.wait(800)
    late.hear({ kind: 'input', text: 'Yes', item, final: !!item || undefined })
    late.wait(20_000)
    assert.deepEqual(late.kinds(), item ? ['say'] : ['say', 'say'])
    // Speech begun with the microphone on is a new answer, also right after it came on.
    late.mutes()
    late.unmutes()
    late.wait(300)
    begins(late)
    late.wait(400)
    late.says('Yes')
    late.wait(1700)
    assert.equal(late.kinds().at(-1), 'once')
  }
  // Transcribed while the microphone is off, and finished after.
  const held = call(card())
  held.asks()
  held.mutes()
  held.hear({ kind: 'input', text: 'Ye', item: 'i1' })
  held.wait(3000)
  held.unmutes()
  held.wait(4000)
  held.hear({ kind: 'input', text: 'Yes', item: 'i1', final: true })
  held.wait(3000)
  assert.deepEqual(held.kinds(), ['say'])
})
test('an answer that did not count is not met with silence', () => {
  for (const said of ['Yes', 'No']) {
    const c = call(card())
    c.wait(100)
    c.hear({ kind: 'output', text: c.shown!.speech })
    c.wait(2000, true)
    c.wait(400)
    begins(c)
    c.wait(500)
    c.says(said)
    c.wait(20_000)
    assert.deepEqual(c.steps.at(-1), { kind: 'say', card: { ...c.shown, speech: stillOpen }, spent: true })
    assert.equal(c.voice.state(c.shown), 'ready')
    // Again too early, over the voice, and told again.
    c.wait(500, true)
    c.says(said)
    c.wait(500, true)
    c.wait(20_000)
    assert.deepEqual(c.lines(), [c.shown!.speech, stillOpen, stillOpen])
    c.says(said)
    c.wait(2000)
    assert.equal(c.kinds().at(-1), said === 'Yes' ? 'once' : 'deny')
  }
  // Judged while the voice still finishes the question.
  const over = call(card())
  over.wait(100)
  over.hear({ kind: 'output', text: over.shown!.speech })
  over.wait(400, true)
  over.says('Yes')
  over.wait(4000, true)
  assert.equal(over.lines().length, 1)
  over.wait(3000)
  assert.deepEqual(over.lines(), [over.shown!.speech, stillOpen])
  // Other words need no reminder, and neither does a card that went away.
  const other = call(card())
  other.wait(100)
  other.hear({ kind: 'output', text: other.shown!.speech })
  other.wait(2000, true)
  other.wait(400)
  other.says('What is it for?')
  other.wait(9000)
  assert.deepEqual(other.kinds(), ['say', 'other'])
})
test('a yes in two parts counts once nothing more can follow', () => {
  const c = call(card())
  c.asks()
  begins(c, 'speech')
  c.wait(400)
  c.says('Yes.')
  c.wait(1300)
  begins(c, 'speech')
  c.wait(400)
  c.says(' Go ahead.')
  c.wait(2800)
  assert.deepEqual(c.kinds(), ['say'])
  c.wait(400)
  assert.deepEqual(c.kinds(), ['say', 'once'])
})
// The shapes of the engines: starts with names (Grok, ElevenLabs), without (GPT-Live), from the microphone (Gemini), or none.
type Shape = 'named' | 'interrupt' | 'speech' | 'bare'
const shapes: Shape[] = ['named', 'interrupt', 'speech', 'bare']
let sentences = 0
/** One sentence of the person: it begins, and its words come `late` ms after. */
const speaks = (c: ReturnType<typeof call>, shape: Shape, text: string, late = 300) => {
  const item = shape === 'named' ? `s${++sentences}` : undefined
  if (shape === 'speech') c.hear({ kind: 'speech' })
  else if (shape !== 'bare') c.hear({ kind: 'interrupt', speech: true, item })
  c.wait(late)
  c.hear({ kind: 'input', text, item, ...(item ? { final: true } : {}) })
}
test('words of the question after a yes may narrow it', () => {
  for (const shape of shapes)
    for (const more of [' The build folder.', ' Or no?']) {
      const c = call(card())
      c.asks()
      c.wait(1000)
      speaks(c, shape, 'Yes.')
      c.wait(600)
      speaks(c, shape, more)
      c.wait(12_000)
      assert.deepEqual(c.kinds(), ['say', 'other'], shape + more)
      speaks(c, shape, 'Yes.')
      c.wait(3500)
      assert.equal(c.kinds().at(-1), 'once')
    }
})
test('go ahead answers "Should it go ahead?"', () => {
  for (const shape of shapes)
    for (const [text, value] of [['Go ahead.', 'once'], ['Go ahead, please.', 'once'], ['go', 'other']]) {
      const c = call(card())
      c.asks()
      c.wait(900)
      speaks(c, shape, text)
      c.wait(shape === 'bare' ? 3200 : 1700)
      assert.deepEqual(c.kinds(), ['say', value], shape + text)
    }
  // Its words came alone and so soon that they can be the voice's. The person is told.
  const soon = call(card())
  soon.asks()
  speaks(soon, 'bare', 'Go ahead.', 100)
  soon.wait(8000)
  assert.deepEqual(soon.lines(), [soon.shown!.speech, stillOpen])
  assert.equal(soon.kinds().includes('once'), false)
  // Begun over the voice it is the question coming back, however late its words come.
  const echoes = call(card())
  echoes.wait(100)
  echoes.hear({ kind: 'output', text: echoes.shown!.speech })
  echoes.wait(2900, true)
  echoes.hear({ kind: 'speech' })
  echoes.wait(100, true)
  echoes.wait(3000)
  echoes.says('Go ahead.')
  echoes.wait(9000)
  assert.deepEqual(echoes.kinds(), ['say', 'other'])
})
test('words that came alone count only when they are too late to be the voice, and once nothing follows', () => {
  for (const late of [800, 1100, 1400]) {
    const c = call(card())
    c.wait(100)
    c.hear({ kind: 'output', text: c.shown!.speech })
    c.wait(3000, true)
    c.wait(late)
    speaks(c, 'bare', 'Yes.', 0)
    c.wait(9000)
    assert.deepEqual(c.lines(), [c.shown!.speech, stillOpen], String(late))
    assert.equal(c.kinds().includes('once'), false)
  }
  // The person pauses and then narrows it. Nothing but the words tells that they went on.
  for (const more of [' not the logs folder', ' if it is safe']) {
    const c = call(card())
    c.asks()
    c.wait(1000)
    speaks(c, 'bare', 'Sure.')
    c.wait(1600)
    speaks(c, 'bare', more, 0)
    c.wait(9000)
    assert.equal(c.kinds().includes('once'), false, more)
  }
})
test('a quick answer is met with a reminder each time, and then left to the chat', () => {
  for (const shape of ['named', 'interrupt', 'speech'] as const) {
    const c = call(card())
    c.wait(100)
    c.hear({ kind: 'output', text: c.shown!.speech })
    c.wait(3000, true)
    for (let i = 1; i < 4; i++) {
      c.wait(500)
      speaks(c, shape, 'Yes.')
      c.wait(4500)
      assert.deepEqual(c.lines(), [c.shown!.speech, ...Array<string>(i).fill(stillOpen)], shape)
      c.hear({ kind: 'output', text: stillOpen })
      c.wait(2500, true)
    }
    c.wait(500)
    speaks(c, shape, 'Yes.')
    c.wait(4500)
    assert.equal(c.lines().at(-1), 'I need your approval in the chat.')
    assert.equal(c.lines().length, 5)
    assert.equal(c.voice.state(c.shown), 'chat')
    assert.equal(c.kinds().includes('once'), false)
  }
})
test('a yes that ran into other words is met with a reminder', () => {
  for (const [shape, first, then] of [['named', 'What was that', 'Yes'], ['interrupt', 'What was that', 'Yes, go ahead'],
    ['speech', 'Hold on', 'Okay']] as const) {
    const c = call(card())
    c.asks()
    c.wait(1300)
    const item = (name: string) => (shape === 'named' ? { item: name, final: true } : {})
    const start = (name: string) => c.hear(shape === 'speech' ? { kind: 'speech' } : { kind: 'interrupt', speech: true, item: item(name).item })
    start('a1')
    c.wait(2200)
    c.hear({ kind: 'input', text: first, ...item('a1') })
    c.wait(500)
    start('a2')
    c.wait(1700)
    c.hear({ kind: 'input', text: then, ...item('a2') })
    c.wait(9000)
    assert.deepEqual(c.lines(), [c.shown!.speech, stillOpen], shape)
    assert.equal(c.kinds().includes('once'), false)
  }
})
test('noise holds the question back for a while only, and people talking longer', () => {
  const noisy = call(card())
  for (let i = 0; i < 6; i++) {
    begins(noisy, 'speech')
    noisy.wait(1000)
  }
  noisy.wait(200)
  assert.deepEqual(noisy.lines(), [noisy.shown!.speech])
  const steady = call(card())
  for (let i = 0; i < 70; i++) {
    steady.hear({ kind: 'speech', is: 'on' })
    steady.wait(100)
  }
  assert.deepEqual(steady.lines(), [steady.shown!.speech])
  // Someone is talking to it, in words.
  const busy = call()
  busy.says('Check the weather')
  busy.shown = card()
  busy.wait(1000)
  assert.deepEqual(busy.kinds(), [])
  busy.says(' in Paris')
  busy.wait(1000)
  assert.deepEqual(busy.kinds(), [])
  busy.wait(1000)
  assert.deepEqual(busy.kinds(), ['other', 'say'])
  // What was said before the question went out is not an answer to a question that was not heard.
  busy.says('And')
  assert.equal(busy.lines().length, 1)
})
test('the engines say when the person begins to speak', () => {
  assert.deepEqual(voiceEvent('{"type":"input_audio_buffer.speech_started","item_id":"i1"}', 'grok-live'), { kind: 'interrupt', speech: true, item: 'i1' })
  assert.deepEqual(voiceEvent('{"type":"response.cancelled"}', 'grok-live'), { kind: 'interrupt' })
})
test('the spoken lines have the same Chinese on every device', () => {
  assert.equal(uiText('I need your approval in the chat.', 'zh-Hans'), '请在聊天中批准。')
  for (const line of [unconfirmed, 'Hermes wants to %@. Should it go ahead? Say yes or no.', 'Allowed once.', 'Denied.',
    'The approval is still open. Say yes or no.', 'That request is waiting for you in the chat.'])
    for (const lang of ['zh-Hans', 'zh-Hant'] as const) assert.notEqual(uiText(line, lang), line)
  assert.equal(unconfirmed, 'I could not confirm that. Check the approval in the chat.')
})
test('GPT-Live speaks a card without tying it to a request', () => {
  assert.deepEqual(liveSay('Say yes or no.').map((f) => JSON.parse(f)), [
    { type: 'session.commentary.append', delegation_id: null, content: 'Say yes or no.' },
  ])
  assert.deepEqual(JSON.parse(liveSay('Say yes or no.', 'frameless_bidi')[0]), {
    type: 'session.context.append', channel: 'speakable', content: [{ type: 'input_text', text: 'Say yes or no.' }],
  })
  assert.deepEqual(liveSay('  '), [])
})
