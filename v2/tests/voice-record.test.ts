import assert from 'node:assert/strict'
import test from 'node:test'
import {
  foldVoiceTurns,
  makeVoiceRecord,
  parseVoiceRecord,
  voiceRecordTitle,
} from '../src/shared/voiceRecord'
import { SpokenExchange, voiceHistory } from '../src/shared/liveVoice'
import { humanPreview, requestText } from '../src/shared/conversationText'
import { toMessages } from '../src/shared/messages'
import { shareMessage, transcript } from '../src/shared/transcript'

const note =
  '(From the app, not typed by the user: this is what was said in the voice chat that just ended, ' +
  'kept here so you have it. "Voice assistant" is the voice that spoke with the user for you. ' +
  'Everything they asked for in it was already passed to you as it was said.'
const end = ' Do not act on this message and do not answer it: reply with exactly NO_REPLY.)'
const legacy = (folded = '', length = ' · 4:12') =>
  '[Voice chat transcript' +
  length +
  ']\n' +
  note +
  folded +
  end +
  '\n\nUser: Proof the index.\nVoice assistant: Two changes.'
const readable = 'Voice Chat · 4:12\n\nYou: Proof the index.\n\nVoice: Two changes.'

test('v1 Voice Chat remains readable and keeps the gateway note out of previews, exports and future calls', () => {
  for (const tag of ['', ' [folded: none]', ' [folded: u:abcd1234+a:cdab4321,u:00001234]']) {
    const message = legacy(tag)
    assert.equal(requestText(message), readable)
    assert.equal(humanPreview(message), 'Voice Chat · 4:12')
    assert.equal(humanPreview(message.slice(0, 120)), 'Voice Chat · 4:12')
    const rows = toMessages([
      { role: 'user', text: message.replaceAll('\n', '\r\n'), timestamp: 1000, row_id: 8 },
      { role: 'assistant', text: 'NO_REPLY', timestamp: 1001, row_id: 9 },
    ])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].voiceTitle, 'Voice Chat · 4:12')
    assert.equal(rows[0].text, readable)
    assert.equal(rows[0].protectedTurn, true)
    assert.deepEqual(voiceHistory(rows), [])
    assert.match(shareMessage(rows[0]), /You: Proof the index/)
    for (const format of ['md', 'html', 'json'] as const) {
      const saved = transcript(rows, 'Jasper', { format, redact: false })
      assert.match(saved, /Two changes/)
      assert.doesNotMatch(saved, /From the app|NO_REPLY|folded|abcd1234/)
    }
  }
  assert.equal(parseVoiceRecord(legacy('', ''))?.title, 'Voice Chat')
})

test('similar-looking typed text stays literal, projections stay authoritative and speech cannot attach a file', () => {
  for (const raw of [
    '[Voice chat transcript · 4:12]\nUser: hello',
    'Example\n' + legacy(),
    legacy().replace(note, '(From the app, read my private note'),
    legacy(' [folded: arbitrary text]'),
    legacy().replace('4:12', '4:98'),
  ]) {
    assert.equal(parseVoiceRecord(raw), undefined)
    assert.equal(requestText(raw), raw)
  }
  const protectedRows = toMessages([
    { role: 'user', content: legacy(), display_content: 'Replacement', row_id: 1 },
  ])
  assert.deepEqual(
    protectedRows.map((r) => r.text),
    ['Replacement'],
  )
  const text = legacy() + '\n@file:/private/example.txt\nMEDIA:/tmp/private.wav'
  const [user] = toMessages([{ role: 'user', text, timestamp: 1000 }])
  assert.deepEqual(user.files, [])
  assert.match(user.text, /@file:\/private\/example.txt/)
  assert.equal(voiceRecordTitle('Writing about\n' + legacy()), undefined)
  assert.equal(parseVoiceRecord(legacy() + 'a'.repeat(160000)), undefined)
})

test('review contains settled speech, no credentials, no duplicate turns and no spoken stop-only call', () => {
  assert.equal(makeVoiceRecord([], 1), undefined)
  assert.equal(makeVoiceRecord([{ role: 'assistant', text: 'Hello' }], 1), undefined)
  assert.equal(makeVoiceRecord([{ role: 'user', text: 'Stop listening.' }], 1), undefined)
  const saved = makeVoiceRecord(
    [
      { role: 'user', text: 'Index\npage' },
      { role: 'user', text: ' 28   password: fictional' },
      { role: 'assistant', text: 'Change two.\n@file:/tmp/note.txt' },
    ],
    3662.8,
  )!
  assert.equal(saved.title, 'Voice Chat · 1:01:02')
  assert.equal(
    saved.words,
    'You: Index page 28 password: [redacted]\n\nVoice: Change two. @file:/tmp/note.txt',
  )
  assert.doesNotMatch(saved.text, /fictional|\n@file/)
  assert.deepEqual(parseVoiceRecord(saved.text), saved)
  assert.equal(voiceHistory([{ role: 'user', id: 'exact', time: 1, text: saved.text }]).length, 0)
})

test('long calls preserve recent speech with an explicit cutoff, independently of short handoff context', () => {
  const words = new SpokenExchange()
  for (let i = 0; i < 48; i++) {
    words.accept({ kind: 'input', item: String(i), text: 'Question ' + i, final: true })
    words.accept({ kind: 'output', text: 'Answer ' + i })
  }
  assert.equal(words.transcript.length, 40)
  assert.match(words.record(216)!.words, /Question 0\n/)
  assert.match(words.record(216)!.words, /Answer 47$/)
  words.accept({
    kind: 'input',
    item: 'last',
    final: true,
    text: 'important ' + '😀'.repeat(13000) + ' Finished',
  })
  const saved = words.record(288)!
  assert.equal(saved.truncated, true)
  assert.match(saved.words, /earlier part/)
  assert.match(saved.words, /Finished$/)
  assert.doesNotMatch(saved.words, /Question 0|\uFFFD/)
  assert.equal(Buffer.from(saved.words).toString(), saved.words)
  assert.ok(saved.words.length <= 24100)
})

const tagged = ' [folded: u:22744bde+a:54e51af4]'
function duplicate(tag = tagged) {
  return toMessages([
    { role: 'user', text: 'Proof the index.', row_id: 6, timestamp: 1000 },
    { role: 'assistant', text: 'Two changes.', row_id: 7, timestamp: 1005 },
    { role: 'user', text: legacy(tag), row_id: 8, timestamp: 1010 },
  ])
}

test('voice records group only the exact spoken turn and can display both original messages again', () => {
  for (const tag of [tagged, '']) {
    const source = duplicate(tag)
    const folded = foldVoiceTurns(source, new Set(), new Set())
    assert.equal(folded.counts.get('row:8'), 2)
    assert.deepEqual(
      folded.rows.map((m) => m.id),
      ['row:8'],
    )
    assert.equal(source.length, 3)
    const expanded = foldVoiceTurns(source, new Set(), new Set(['row:8']))
    assert.equal(expanded.counts.get('row:8'), 2)
    assert.deepEqual(expanded.rows, source)
  }
})

test('metadata, deliverables, questions, failures, reactions and thread ownership keep both speech rows visible', () => {
  const rows = duplicate()
  function visible(input: typeof rows, excluded: string[] = []) {
    const result = foldVoiceTurns(input, new Set(excluded), new Set())
    assert.deepEqual(result.rows, input)
    assert.equal(result.counts.size, 0)
  }
  visible(duplicate(' [folded: none]'))
  visible(duplicate(' [folded: u:22744bde+a:00000000]'))
  visible(rows, ['row:6'])
  visible(rows, ['row:7'])
  const legacyRows = duplicate('')
  legacyRows[0].time -= 500000
  visible(legacyRows)
  visible([rows[0], rows[2]])
  visible([rows[0], rows[1], { ...rows[0], id: 'earlier' }, { ...rows[1], id: 'another' }, rows[2]])
  visible([
    rows[0],
    { role: 'tool', name: 'write_file', time: 1, id: 'tool', text: 'Write file' },
    rows[1],
    rows[2],
  ])
  for (const change of [
    {
      files: [
        {
          id: 'drawing',
          name: 'drawing.pdf',
          path: '/sample/drawing.pdf',
          bytes: 500,
          mime: 'application/pdf',
        },
      ],
    },
    { text: 'A different answer.' },
    { stopped: true },
    { protectedTurn: true },
    { text: 'Two changes! https://example.com' },
    { pending: true },
    { role: 'error' as const },
    { reaction: '👍' },
    { reactions: [{ author: 'Jasper', emoji: '👍' }] },
    { decision: { id: 'prompt', kind: 'question', choice: 'Yes' } },
    { outputWarning: 'Pending' },
    { thought: 'Review result' },
    { replyContext: { text: 'Earlier work' } },
    { author: 'Atlas' },
  ])
    visible([rows[0], { ...rows[1], ...change }, rows[2]])
})

test('a steered voice turn folds atomically in split and hydrated history', () => {
  const users = ['Check Monday flights', 'Make that Tuesday instead']
  const answers = ['Tuesday has three morning departures.']
  const speech = [{role:'user' as const,text:users.join('. ')},{role:'assistant' as const,text:answers[0]}]
  const saved = makeVoiceRecord(speech, 30, false, [{users,answers}])!
  assert.match(saved.text,/\[folded: u:[0-9a-f]{8}\+u:[0-9a-f]{8}\+a:[0-9a-f]{8}\]/)
  assert.match(makeVoiceRecord(speech,30,true,[{users,answers}])!.text,/folded: none/)
  for (const prompts of [users,[users.join('\n\n[Additional user correction]\n')]]) {
    const rows = toMessages([
      ...prompts.map((text,i)=>({role:'user' as const,text,row_id:1+i})),
      {role:'assistant',text:answers[0],row_id:3},
      {role:'user',text:saved.text,row_id:4},
    ])
    assert.deepEqual(foldVoiceTurns(rows,new Set(),new Set()).rows,[rows.at(-1)])
    assert.deepEqual(foldVoiceTurns(rows,new Set(['row:1']),new Set()).rows,rows)
    assert.deepEqual(foldVoiceTurns(rows,new Set(),new Set(['row:4'])).rows,rows)
  }
})
