import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PromptHistory } from '../electron/promptHistory'
import { mergePrompts, ownPrompts, pastPrompt, pastRest } from '../src/shared/pastPrompts'
import { acceptsPast, acceptsSuggestion, offeredSuggestion, trackSuggestion, type SuggestionTrack } from '../src/shared/promptSuggestion'
import type { Message } from '../src/shared/types'

const row = (text: string, extra: Partial<Message> = {}): Message => ({ id: text, role: 'user', text, time: 5, ...extra })
const rows = [row('Compare the samples')]
const feed = (...events: [string, Record<string, unknown>][]) =>
  events.reduce<SuggestionTrack | undefined>((track, [type, p]) => trackSuggestion(track, type, p, rows), undefined)
const chat = (suggestion?: SuggestionTrack, extra = {}) =>
  ({ suggestion, draft: '', files: [], running: false, queued: [], prompts: [], rows, ...extra }) as never
const press = (key: string, extra = {}) => ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra })

test('a suggestion belongs to the finished turn it names', () => {
  const start: [string, Record<string, unknown>] = ['message.start', { turn_id: 'a' }]
  const done: [string, Record<string, unknown>] = ['message.complete', {}]
  const idea = (turn_id: string): [string, Record<string, unknown>] => ['prompt.suggestion', { text: ' Order the first one ', turn_id }]
  assert.equal(offeredSuggestion(chat(feed(start, done, idea('a')))), 'Order the first one')
  assert.equal(offeredSuggestion(chat(feed(start, idea('a')))), undefined)
  assert.equal(offeredSuggestion(chat(feed(start, done, idea('b')))), undefined)
  assert.equal(offeredSuggestion(chat(feed(start, done, idea('a'), ['message.start', { turn_id: 'c' }], done))), undefined)
  // v1.0.8 and earlier name no turn and send no suggestion.
  assert.equal(feed(['message.start', {}], done, idea('a')), undefined)
})

test('a draft, a running reply, a question or a newer request hides the suggestion', () => {
  const ready = { turnId: 'a', done: true, text: 'Next', after: 'Compare the samples' }
  assert.equal(offeredSuggestion(chat(ready)), 'Next')
  for (const extra of [{ draft: 'x' }, { files: [{}] }, { quoted: {} }, { running: true }, { submitting: true }, { prompts: [{}] }, { queued: [{}] },
    { rows: [...rows, row('Something newer')] }]) assert.equal(offeredSuggestion(chat(ready, extra)), undefined, JSON.stringify(extra))
  assert.equal(offeredSuggestion(chat({ ...ready, dismissed: true })), undefined)
})

test('only plain keys accept, never while composing text', () => {
  assert.equal(acceptsSuggestion(press('Tab')), true)
  assert.equal(acceptsSuggestion(press('Tab', { shiftKey: true })), false)
  assert.equal(acceptsSuggestion(press('ArrowRight', { isComposing: true })), false)
  assert.equal(acceptsPast(press('End')), true)
  assert.equal(acceptsPast(press('Tab')), false)
})

test('past messages complete the newest match and leave out secrets, commands and other people', () => {
  const list = mergePrompts([{ text: 'Check the draft today', time: 1 }], [{ text: 'Check the draft again', time: 2 }]).map((p) => p.text)
  assert.equal(pastRest(list, 'Check'), ' the draft again')
  assert.equal(pastRest(list, 'Ch'), undefined)
  assert.equal(pastRest(list, 'Check the draft again'), undefined)
  for (const text of ['password: hunter22', '/goal Write', '> quoted line', 'abc', 'x'.repeat(2001)])
    assert.equal(pastPrompt(text), undefined, text.slice(0, 20))
  assert.deepEqual(ownPrompts([row('Mine to keep'), row('A teammate wrote this', { author: { name: 'ivy' } as never }), { ...row('Reply'), role: 'assistant' }]),
    [{ text: 'Mine to keep', time: 5 }])
  assert.equal(mergePrompts([], Array.from({ length: 1200 }, (_, i) => ({ text: 'Message ' + i, time: i }))).length, 1000)
})

test('past messages stay encrypted, separate for each Bot and account, and stay cleared', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hq-past-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  }
  let account = 'first'
  const make = () => new PromptHistory(() => account, root, cipher)
  const history = make()
  history.add('otto', [{ text: 'Plan the launch', time: 10 }])
  assert.equal(readFileSync(join(root, 'past-prompts.bin')).includes('Plan the launch'), false)
  assert.deepEqual(make().list('otto'), ['Plan the launch'])
  assert.deepEqual(make().list('wren'), [])
  account = 'second'
  assert.deepEqual(make().list('otto'), [])
  account = 'first'
  history.clear(100)
  assert.deepEqual(history.add('otto', [{ text: 'Plan the launch', time: 10 }, { text: 'Write the notes', time: 120 }]), ['Write the notes'])
  history.forget('otto')
  assert.deepEqual(make().list('otto'), [])
})
