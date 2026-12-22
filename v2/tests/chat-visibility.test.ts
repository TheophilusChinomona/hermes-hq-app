import assert from 'node:assert/strict'
import test from 'node:test'
import { chunks } from '../src/shared/chat-steps'
import { assistantMedia, mediaWords, replyParts } from '../src/shared/mediaText'
import { fitsPage, htmlDocument, pageReply } from '../src/shared/inlinePage'
import { withoutImageEcho } from '../src/shared/generatedImage'
import { emptyThread, eventIn, extractFiles, toMessages } from '../src/shared/messages'
import type { Message } from '../src/shared/types'

const assistant = (text: string, extra: Partial<Message> = {}): Message => ({
  id: text,
  role: 'assistant',
  text,
  time: 10,
  ...extra,
})
const person = (text: string): Message => ({ ...assistant(text), role: 'user' })
const result = (name: string, args: Record<string, unknown>) =>
  toMessages([{ role: 'tool', name, args, tool_call_id: 'call', content: '{"ok":true}' }])[0]
const draft = result('draft_message', { app: 'Slack', to: '#demo', body: 'Hello.' })
const ask = result('ask_to_act', {
  question: 'Which color?',
  then: 'Prepare a draft.',
  choices: ['Blue', 'Green'],
})
const alert = result('notify_message', {
  app: 'Slack',
  from: 'Ivy',
  where: '#demo',
  body: 'Review the example.',
})

test('a valid visible card replaces only its own stock line on either side', () => {
  for (const [card, lines] of [
    [
      draft,
      [
        "Your draft is ready to review. Nothing's been sent.",
        'Your updated email to Ivy is ready!',
        'Nothing has been sent yet.',
      ],
    ],
    [
      ask,
      [
        'Waiting for your approval.',
        'The decision card is ready below.',
        'Let me know how you’d like to proceed.',
      ],
    ],
    [
      alert,
      ['New Slack notification.', "Here's the new GitHub alert.", "I've posted your Gmail update below."],
    ],
  ] as const) {
    for (const line of lines) {
      const lead = assistant(line)
      for (const rows of [
        [card, lead],
        [lead, card],
      ]) {
        const { groups } = chunks(rows, true)
        assert.equal(groups.length, 1, line)
        assert.equal(groups[0].source, card)
        assert.ok(groups[0].cards?.length)
      }
      for (const keep of [
        assistant(line + ' Check the date first.'),
        person(line),
        assistant(line, { pending: true }),
        assistant(line, { files: extractFiles('MEDIA:/tmp/work.pdf').files }),
        assistant(line, { reaction: '👍' }),
      ]) {
        assert.equal(chunks([card, keep], true).groups.at(-1)?.message, keep)
      }
      assert.equal(chunks([{ ...card, toolFailed: true }, lead], true).groups[1].message, lead)
      assert.equal(chunks([card, lead], true, undefined, { showCards: false }).groups[1].message, lead)
      assert.equal(
        chunks(
          [
            { ...card, run: 'old' },
            { ...lead, run: 'new' },
          ],
          true,
        ).groups.length,
        2,
      )
    }
  }
  assert.equal(chunks([draft, assistant('Waiting for your approval.')], true).groups.length, 2)
})

test('replies between completed tasks fold in order only once there is a later answer', () => {
  const work = (id: string, helper = false): Message => ({
    id,
    role: 'note',
    time: 10,
    text: 'Report',
    update: {
      kind: helper ? 'helper' : 'process',
      title: helper ? '3 helpers finished' : 'Background process finished',
    },
  })
  const first = assistant('I started three checks.')
  const one = assistant('First check passed.'),
    two = assistant('Two complete.')
  const last = assistant('Everything passed.')
  const rows = [
    person('Run the checks.'),
    first,
    work('a'),
    one,
    work('b', true),
    two,
    work('c'),
    last,
    person('Thanks.'),
  ]
  const groups = chunks(rows, true).groups
  assert.deepEqual(
    groups.map((g) => g.message),
    [rows[0], first, undefined, last, rows[8]],
  )
  assert.deepEqual(
    groups[2].activity?.map((g) => g.message),
    rows.slice(2, 7),
  )
  assert.equal(chunks(rows, true, undefined, { reveal: true }).groups.length, rows.length)
  assert.equal(chunks(rows, true, undefined, { busy: true }).groups.length, rows.length)
  assert.equal(chunks(rows.slice(0, 4), true).groups.at(-1)?.message, one)
  assert.ok(chunks(rows.slice(0, 7), true).groups.some((g) => g.message === two))
  const report = assistant('Final summary. '.repeat(60))
  const completed = chunks([...rows.slice(0, 7), report], true).groups
  assert.equal(completed.at(-1)?.message, report)
  assert.equal(completed.at(-2)?.activity?.length, 5)
  for (const boundary of [
    person('New question'),
    ask,
    { ...work('warning'), update: { kind: 'process' as const, title: 'Failed', attention: true } },
    { ...one, role: 'tool' as const, toolFailed: true },
    { ...one, role: 'error' as const },
    { ...work('u'), update: { kind: 'helper' as const, title: 'Background update' } },
  ]) {
    assert.ok(chunks([work('a'), one, boundary, work('b'), last], true).groups.some((g) => g.message === one))
  }
  assert.ok(
    chunks([work('a'), one, { ...work('b'), time: 20 }, last], true, undefined, { day: String }).groups.some(
      (g) => g.message === one,
    ),
  )
})

test('a reply to another bot stays with its message, while a report back to the person survives', () => {
  const [peer] = toMessages([{ role: 'user', display_kind: 'internal_notification', text: "Message from agent 'Ivy': Review this batch." }])
  const reply = assistant('Thanks, Ivy. I will check it.')
  const sent = result('message_agent', { target: '@ivy', message: 'Check this batch.' })
  assert.deepEqual(
    chunks([peer, reply], true).groups[0].activity?.map((g) => g.message),
    [peer, reply],
  )
  const report = assistant('Ivy confirmed the new batch.')
  assert.equal(chunks([sent, peer, report], false).groups.at(-1)?.message, report)
  assert.equal(chunks([peer, person('How did it go?'), report], true).groups.at(-1)?.message, report)
  assert.equal(chunks([{ ...peer, roomThread: 'room' }, reply], true).groups.length, 2)
})

test('only complete Bot replies can run HTML and page limits count UTF-8 bytes', () => {
  const html = '<!doctype html>\n<HTML lang="en"><canvas></canvas></HTML>'
  assert.ok(pageReply(assistant(html)) && htmlDocument(html))
  assert.ok(!pageReply(person(html)))
  for (const extra of [{ pending: true }, { protectedTurn: true }, { stopped: true }, { author: 'Ivy' },
    { commentary: true }, { partialOutput: true }])
    assert.ok(!pageReply(assistant(html, extra)))
  for (const example of ['<button>Example</button>', '<html>unfinished', 'prefix\n<html></html>'])
    assert.ok(!htmlDocument(example))
  assert.ok(fitsPage('a'.repeat(2 * 1024 * 1024 - 1)))
  assert.ok(!fitsPage('é'.repeat(1024 * 1024)))
})

test('assistant media and page directives become attached files, never raw paths or preview labels', () => {
  const source = [
    'File [Preview: hidden label](#preview:demo)',
    'Review this MEDIA:/tmp/sample image.png before lunch.',
    '::preview{height="480" file="/tmp/Report page.html"}',
    'The video is /tmp/out.mov. See MEDIA:"/tmp/notes draft.md".',
    'MEDIA:/tmp/sample image.png',
  ].join('\n')
  const row = toMessages([{ role: 'assistant', text: source }])[0]
  assert.deepEqual(
    row.files?.map((f) => f.path),
    ['/tmp/sample image.png', '/tmp/Report page.html', '/tmp/out.mov', '/tmp/notes draft.md'],
  )
  assert.equal(row.files?.[1].mime, 'text/html')
  assert.match(row.text, /Review this sample image\.png before lunch\./)
  assert.match(row.text, /The video is out\.mov\. See notes draft\.md\./)
  assert.doesNotMatch(row.text, /hidden label|MEDIA:|\/tmp\/|preview/)
  const [user] = toMessages([
    {
      role: 'user',
      text: 'Review this MEDIA:/tmp/sample.png before lunch.\n::preview{file="/tmp/file.html"}',
    },
  ])
  assert.equal(user.files?.length, 0)
  assert.match(user.text, /MEDIA:\/tmp\/sample\.png/)
  assert.match(user.text, /::preview/)
  assert.equal(extractFiles('@folder:"/tmp/Shared Documents"').files[0].mime, 'inode/directory')
})

test('literal examples, ordinary links and unmatched preview text stay intact', () => {
  const code = '\x60'
  for (const text of [
    code + 'MEDIA:/tmp/example.png' + code,
    code + 'cp /tmp/one.png /tmp/two.png' + code,
    '~~~sh\nMEDIA:/tmp/one.png\n::preview{src=/tmp/preview.html}\n@file:/tmp/x.txt\n~~~',
    code.repeat(3) + '\n/tmp/a.png\n[Preview: example](#preview:demo)\n' + code.repeat(3),
    'social media: measure reach',
    'See https://example.test/img/a.png',
    'See https://example.test/view?path=/tmp/demo.png',
    'See [a local chart](/tmp/a.png "Chart")',
    '![foo](/tmp/file.png)',
    '[Preview: explanation](https://example.test/)',
    'Read /tmp/readme.md',
    'Example ::preview{file="/tmp/x.html"} in prose',
  ])
    assert.deepEqual(extractFiles(text), { text, files: [] })
  assert.deepEqual(assistantMedia('MEDIA:' + code + '/tmp/Test note.txt' + code).paths, [
    '/tmp/Test note.txt',
  ])
  assert.deepEqual(assistantMedia('MEDIA:/a.png MEDIA:/b.png'), { text: '', paths: ['/a.png', '/b.png'] })
})

test('delivered files keep their place without splitting code, lists or definitions', () => {
  // Show the cleaned text with each file name at its recorded offset.
  const layout = (source: string) => {
    const { text, files } = extractFiles(source)
    let out = '', start = 0
    for (const f of files) {
      out += text.slice(start, f.at).trim() + '<' + f.name + '>'
      start = f.at!
    }
    return out + text.slice(start).trim()
  }
  assert.equal(
    layout('\n\n**Ready.**\n\nMEDIA:/w/desktop.png\n\n**Website:**\n\nMEDIA:/w/index.html\n\n**Mobile:**\n\nMEDIA:/w/phone.png\n\nTested.'),
    '**Ready.**<desktop.png>**Website:**<index.html>**Mobile:**<phone.png>Tested.',
  )
  assert.equal(layout('MEDIA:/a.png\nDone'), '<a.png>Done')
  assert.equal(layout('Done\nMEDIA:/a.png'), 'Done<a.png>')
  assert.equal(layout('See MEDIA:/a.png here.\nMore.\n\nNext.'), 'See a.png here.\nMore.<a.png>Next.')
  assert.equal(layout('See MEDIA:/a.png\n~~~\none\n\ntwo\n~~~\n\nNext.'), 'See a.png\n~~~\none\n\ntwo\n~~~<a.png>Next.')
  assert.equal(layout('- one\nMEDIA:/a.png\n\n  still one\n\nNext.'), '- one\n\n\n  still one<a.png>Next.')
  assert.equal(layout('MEDIA:/a.png\n\nSee [it][x].\n\n[x]: https://example.test/'), 'See [it][x].\n\n[x]: https://example.test/<a.png>')
})

test('text-only transports keep file names without issuing any attachment or partial path', () => {
  assert.equal(mediaWords('MEDIA:/tmp/private/result.pdf'), 'result.pdf')
  assert.equal(mediaWords('::preview{file="/tmp/private/page.html"}'), 'page.html')
  assert.equal(mediaWords('Ready.\nMEDIA:"/tmp/private/first draft.md"'), 'Ready.\nfirst draft.md')
  assert.equal(mediaWords('MEDIA:/tmp/private/sam', true), '')
  assert.equal(mediaWords('MEDIA:/tmp/private folder/images/sam', true), '')
  assert.equal(mediaWords('MEDIA:https://example.test/private/example.jpg'), 'example.jpg')
  assert.deepEqual(assistantMedia('MEDIA:./files/preview.png').paths, ['./files/preview.png'])
  assert.deepEqual(assistantMedia('MEDIA:../private/preview.png').paths, [])
  assert.equal(mediaWords('MEDIA:"/tmp/private/sam', true), '')
  assert.equal(mediaWords('::preview{file="/tmp/private/pa', true), '')
  assert.equal(mediaWords('See MEDIA:/tmp/private/doc', true), 'See ')
  assert.deepEqual(extractFiles('MEDIA:https://example.test/result.png'), {
    text: '[result.png](<https://example.test/result.png>)',
    files: [],
  })
})

test('partial file paths stay out of a live bubble without disturbing offsets or final attachments', () => {
  const first = 'Review MEDIA:/tmp/private/fi'
  const second = 'le.jpg when ready.'
  let t = emptyThread('bot')
  let seq = 0
  const send = (type: string, payload: Record<string, unknown>) => {
    t = eventIn(t, { kind: 'chat', profile: 'bot', sid: 's', type, payload, seq: ++seq }, seq)
  }
  send('message.start', {})
  send('message.delta', { text: first, offset: 0 })
  assert.doesNotMatch(t.rows.at(-1)?.text ?? '', /MEDIA:|private/)
  send('message.delta', { text: second, offset: first.length })
  assert.equal(t.segmentBuffer?.source, first + second)
  send('message.complete', {})
  assert.equal(t.rows.at(-1)?.text, 'Review file.jpg when ready.')
  assert.equal(t.rows.at(-1)?.files?.[0].path, '/tmp/private/file.jpg')
})

test('legacy background completions fold with their replies and retain a visible nonzero exit count', () => {
  const completed = (code: number) => ({
    role: 'user',
    text:
      '[IMPORTANT: Background process proc_7 exited (exit code ' +
      code +
      ').\nCommand: check\nOutput: Sample]\n\n[INTERNAL NOTIFICATION — generated by the Hermes gateway, not written by a human user.]',
  })
  const rows = toMessages([
    person('Run the checks.'),
    assistant('Starting.'),
    completed(0),
    assistant('The first one passed.'),
    completed(65),
    assistant('An earlier attempt finished.'),
    completed(0),
    assistant('Everything passed on the latest run.'),
  ])
  const { groups } = chunks(rows, true)
  assert.equal(groups.length, 4)
  assert.equal(groups[2].activity?.length, 5)
  assert.match(groups[2].title!, /1 failed/)
  assert.match(groups[2].activity![2].message!.text, /exit code 65/)
  assert.doesNotMatch(JSON.stringify(groups), /INTERNAL NOTIFICATION/)
  assert.equal(groups[3].message?.text, 'Everything passed on the latest run.')
})

test('delivered files keep their place in the reply', () => {
  const layout = (text: string) => {
    const reply = extractFiles(text)
    return replyParts(reply.text, reply.files).map((p) => p.files?.map((f) => f.name) ?? p.text?.trim())
  }
  assert.deepEqual(
    layout(
      '**Ready.**\n\nMEDIA:/tmp/desktop.png\n\n**Open the page:**\n\nMEDIA:/tmp/index.html\n\n' +
        '**Phone:**\n\nMEDIA:/tmp/phone.png\n\nTested.',
    ),
    [
      '**Ready.**',
      ['desktop.png'],
      '**Open the page:**',
      ['index.html'],
      '**Phone:**',
      ['phone.png'],
      'Tested.',
    ],
  )
  assert.deepEqual(layout('\n\nMEDIA:/tmp/a.png\nFirst\nMEDIA:/tmp/b.png\nMEDIA:/tmp/c.png'), [
    ['a.png'],
    'First',
    ['b.png', 'c.png'],
  ])
  // A name inside a sentence stays there and its file follows the paragraph.
  assert.deepEqual(layout('See /tmp/a.png for\nthe finish.\n\nThen rest.'), [
    'See a.png for\nthe finish.',
    ['a.png'],
    'Then rest.',
  ])
  assert.deepEqual(layout('See /tmp/a.png now\n```\none\n\ntwo\n```'), [
    'See a.png now\n```\none\n\ntwo\n```',
    ['a.png'],
  ])
  // A spot of its own wins over an earlier mention.
  assert.deepEqual(layout('I saved /tmp/a.png.\n\nHere:\nMEDIA:/tmp/a.png\nDone.'), [
    'I saved a.png.\n\nHere:',
    ['a.png'],
    'Done.',
  ])
  // Definitions apply to the whole reply, so it stays in one piece.
  assert.deepEqual(layout('See [this][1].\nMEDIA:/tmp/a.png\n\n[1]: https://example.test/'), [
    'See [this][1].\n\n\n[1]: https://example.test/',
    ['a.png'],
  ])
  const [file] = extractFiles('MEDIA:/tmp/a.png').files
  for (const at of [-1, 1.5, 3, 99, NaN])
    assert.deepEqual(
      replyParts('First\nSecond', [{ ...file, at }]).map((p) => p.text),
      [undefined, 'First\nSecond'],
    )
})

test('removing a generated image echo keeps other files beside the same words', () => {
  const reply = extractFiles(
    'Made ![Oak](/tmp/oak.png) today.\n/tmp/oak.png\nNotes:\nMEDIA:/tmp/notes.pdf\nEnd.',
  )
  const row = withoutImageEcho({ id: 'a', role: 'assistant', time: 1, ...reply }, new Set(['/tmp/oak.png']))!
  assert.deepEqual(
    replyParts(row.text, row.files).map((p) => p.files?.map((f) => f.name) ?? p.text?.trim()),
    ['Made  today.\n\nNotes:', ['notes.pdf'], 'End.'],
  )
})
