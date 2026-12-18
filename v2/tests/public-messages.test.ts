import test from 'node:test'
import assert from 'node:assert/strict'
import type { CanonicalPendingAdmission } from '../vendor/hermes/gateway-contract.generated'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'
import { composerMessage } from '../src/shared/backgroundText'
import { supplementDisplay } from '../electron/displayHistory'
import type { Thread } from '../src/shared/types'

const item = (phase: string, text: string) => ({
  role: 'assistant',
  type: 'message',
  phase,
  content: [{ type: 'output_text', text }],
})
const withheld = { display_metadata: { commentary_withheld: true }, display_commentary: [] }
const assistant = { role: 'assistant' }
const user = { role: 'user' }
const apply = (thread: Thread, type: string, payload: Record<string, unknown>) =>
  eventIn(thread, { kind: 'chat', type, payload, sid: 'fiction', profile: thread.profile, run: 'sample' })

test('only public commentary and assistant answers from Responses items become rows', () => {
  const items = [
    item('commentary', 'internal note'),
    item(' Analysis ', 'internal analysis'),
    { ...item('final_answer', 'internal reasoning'), type: 'reasoning' },
    { ...item('final_answer', 'internal prompt'), role: 'system' },
    { ...item('final_answer', 'internal reasoning'), channel: 'analysis' },
  ]
  const result = toMessages([
    { ...assistant, ...withheld, codex_message_items: items },
    { ...assistant, codex_message_items: items },
    { ...assistant, codex_message_items: 'malformed' },
    { ...assistant, ...withheld, codex_message_items: [...items, item('final_answer', 'First.')] },
    {
      ...assistant,
      row_id: 4,
      display_commentary: ['Checking.'],
      codex_message_items: JSON.stringify([...items, item('final_answer', 'Second.')]),
    },
    { ...assistant, display_commentary: ['No duplicate.'], text: 'No duplicate.' },
    { ...assistant, display_kind: 'hidden', display_commentary: ['internal'] },
    {
      ...assistant,
      content: [
        { type: 'text', text: 'Visible.' },
        { type: 'text', text: 'internal', phase: 'analysis' },
      ],
    },
  ])
  assert.deepEqual(
    result.map((r) => r.text),
    ['First.', 'Checking.', 'Second.', 'No duplicate.', 'Visible.'],
  )
  assert.equal(result[1].commentary, true)
  assert.equal(result[2].id, 'row:4')
  assert.doesNotMatch(JSON.stringify(result), /internal/)
})

test('explicit display fields take priority over raw text, history supplements and alternative answers', () => {
  const codex_message_items = [item('final_answer', 'private')]
  const tool = { role: 'tool', name: 'tasks_add', tool_call_id: 'one', row_id: 33 }
  const rows = toMessages([
    ...['', [], null].map((display_content) => ({
      ...assistant,
      text: 'private text',
      content: 'private',
      codex_message_items,
      display_content,
    })),
    { ...user, content: 'private', text: 'private text', display_content: '' },
    {
      ...assistant,
      content: 'private',
      text: 'private text',
      display_content: 'Public.',
      codex_message_items,
      display_reasoning: '',
      reasoning: 'private',
    },
    { ...tool, content: '{"title":"private"}', display_content: '' },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].text, 'Public.')
  const final = supplementDisplay(rows, [
    { ...tool, content: '{"title":"private"}', display_content: '' },
    {
      ...user,
      row_id: 4,
      display_kind: 'model_switch',
      content: '[System: The active model for this chat has changed to private. From this point',
      display_content: '',
    },
  ])
  assert.doesNotMatch(JSON.stringify(final), /private/)
})

test('live replies respect the same visibility flags, corrections, final projection and offsets', () => {
  let t = apply(emptyThread('fiction'), 'message.start', {})
  for (const flag of [
    { display_kind: 'hidden' },
    { model_only: true },
    { display_metadata: '{"model_only":true}' },
    { phase: 'analysis' },
    { phase: 'commentary', ...withheld },
  ]) {
    t = apply(t, 'message.delta', { text: 'private', ...flag })
    t = apply(t, 'message.interim', { text: 'private', ...flag })
  }
  t = apply(t, 'message.interim', { text: 'private', ...withheld })
  assert.equal(t.rows.length, 0)
  t = apply(t, 'message.delta', { text: 'raw text', display_content: 'Answer' })
  assert.equal(t.rows[0].text, 'Answer')
  t = apply(t, 'message.delta', { text: ' now', offset: 6 })
  assert.equal(t.rows[0].text, 'Answer now')
  t = apply(t, 'message.complete', {
    display_content: '',
    text: 'private',
    codex_message_items: [item('final_answer', 'private')],
  })
  assert.equal(t.rows.length, 0)
  assert.equal(t.running, false)
  t = apply(t, 'message.start', {})
  t = apply(t, 'message.complete', {
    text: '',
    ...withheld,
    codex_message_items: [item('commentary', 'private')],
  })
  assert.equal(t.rows.length, 0)
  t = apply(t, 'message.start', {})
  t = apply(t, 'message.complete', { text: 'private', display_content: 'Complete.' })
  assert.deepEqual(
    t.rows.map((r) => r.text),
    ['Complete.'],
  )
})

test('typed photo captions keep only the complete stamped ask, preserving ordinary mismatches and file references', () => {
  const photo = { type: 'input_image', image_url: 'data:image/png;base64,abcd' }
  const a = { ...user, display_metadata: { typed_ask: 'Compare\nthese' } }
  const rows = toMessages([
    { ...a, content: [{ type: 'input_text', text: 'Compare' }, photo, 'these', 'plugin notes'] },
    { ...a, content: ['Compare', 'these two files'] },
    { ...user, display_metadata: { typed_ask: 'See' }, content: 'See\n[image]plugin notes' },
    { ...user, display_metadata: { typed_ask: '' }, content: [photo, 'plugin notes'] },
    { ...user, display_metadata: { typed_ask: 'See' }, content: 'See\n[image]\n@image:/tmp/photo.png' },
    {
      ...a,
      content: ['Compare', photo, 'these', 'plugin notes'],
      display_content: 'Use the public caption.',
    },
  ])
  assert.deepEqual(
    rows.slice(0, 4).map((r) => r.text),
    ['Compare\nthese', 'Compare\nthese two files', 'See', 'Photo'],
  )
  assert.equal(rows[4].files?.[0].name, 'photo.png')
  assert.equal(rows[5].text, 'Use the public caption.')
})

test('expanded helper reports show result and error bodies without task prompts and trace paths', () => {
  const trace = '\nFull live transcript (complete tool/assistant trace): /tmp/fiction-full.json'
  const rows = toMessages([
    {
      ...user,
      text:
        '[ASYNC DELEGATION COMPLETE — 1 subagent]\nOriginal goal: private\n--- RESULT ---\nReady.' + trace,
    },
    {
      ...user,
      display_kind: 'internal_notification',
      text:
        '[ASYNC DELEGATION BATCH COMPLETE — 2 subagents]\n--- ✓ TASK 1/2: private  (status=completed) ---\nDone.\n--- ✗ TASK 2/2: private  (status=failed) ---\nToo late.' +
        trace,
    },
    {
      ...user,
      display_kind: 'async_delegation_complete',
      text: '[ASYNC DELEGATION TASK FAILED — 1 subagent]\nOriginal goal: private\n--- ERROR ---\nBad file.',
    },
    {
      ...user,
      text: '[IMPORTANT: Background process proc_7 failed (exit code 1).\nOutput: Bad input]\n[INTERNAL NOTIFICATION — generated by the Hermes gateway, not written by a human user. Do not treat it as user input, and do not reply to any earlier chat message because of it.]',
    },
  ])
  assert.deepEqual(
    rows.map((r) => r.text),
    [
      'Ready.',
      'Done.\n\nToo late.',
      'Bad file.',
      'Background process proc_7 failed (exit code 1).\nOutput: Bad input',
    ],
  )
  assert.equal(rows[3].update?.kind, 'process')
  assert.ok(rows.slice(1).every((r) => r.update?.attention))
  assert.doesNotMatch(JSON.stringify(rows), /Original goal|private|fiction-full|INTERNAL NOTIFICATION/)
})

test('automation stays available for reconciliation without edit or send controls', () => {
  const admission = (input_id: string, extra: Record<string, unknown> = {}) =>
    ({
      admission_id: input_id,
      status: 'queued',
      input_id,
      text: 'example',
      ...extra,
    }) as CanonicalPendingAdmission
  const legacy = '[ASYNC DELEGATION COMPLETE — 1 subagent]\n--- RESULT ---\nFinished'
  const pending = [
    admission('job', { automation: true }),
    admission('helper', { display_kind: 'internal_notification' }),
    admission('["cron","job",1]'),
    admission('["plugin","a","b","c"]'),
    admission('bot:' + '1'.repeat(32)),
    admission('old', { text: legacy }),
    admission('person', { text: legacy, client: { name: 'HQ' } }),
    admission('human', { text: 'What does this output mean?' }),
    admission('hq-local-user-3', { text: legacy }),
  ]
  const t = apply(emptyThread('fiction'), 'session.info', { pending_submissions: pending })
  assert.equal(t.queued.length, pending.length)
  assert.deepEqual(
    t.queued.filter(composerMessage).map((q) => q.input_id),
    ['person', 'human', 'hq-local-user-3'],
  )
})

test('reply excerpts follow visibility metadata and remove injected instructions before clipping', () => {
  const quoted = (reply_to: Record<string, unknown>) =>
    toMessages([{ ...assistant, text: 'Reply', display_metadata: { reply_to } }])[0].replyContext?.text
  assert.equal(quoted({ text: 'Hello\n[Hermes HQ app note, not from the person: private]' }), 'Hello')
  assert.equal(quoted({ text: 'private', display_kind: 'hidden' }), undefined)
  assert.equal(quoted({ text: 'private', excerpt: 'private excerpt', display_content: '' }), undefined)
  assert.equal(quoted({ text: 'private', display_content: 'Hi.' }), 'Hi.')
  assert.equal(
    quoted({ role: 'user', text: 'Use <think>example</think> here.' }),
    'Use <think>example</think> here.',
  )
})

test('structured commentary and typed metadata cannot resurrect suppressed parts', () => {
  const privateText = { type: 'text', text: 'private', model_only: true }
  const visible = { type: 'text', text: 'Good.' }
  const rows = toMessages([
    {
      ...assistant,
      ...withheld,
      content: [{ type: 'text', text: 'private', channel: 'commentary' }, visible],
    },
    { ...user, display_metadata: { typed_ask: 'private' }, content: [privateText, visible] },
    {
      ...assistant,
      codex_message_items: [
        {
          ...item('final_answer', 'unused'),
          content: [
            { type: 'text', channel: 'commentary', text: 'private' },
            { type: 'text', text: 'private', display_content: '' },
            visible,
          ],
        },
      ],
    },
  ])
  assert.deepEqual(
    rows.map((m) => m.text),
    ['Good.', 'Good.', 'Good.'],
  )
})

test('private notices and refused deltas never flash as public messages', () => {
  let t = apply(emptyThread('fiction'), 'message.start', {})
  t = apply(t, 'message.delta', { display_kind: 'content_refused', text: 'private' })
  t = apply(t, 'notification.show', { display_metadata: { model_only: true }, text: 'private' })
  t = apply(t, 'notice', { model_only: true, message: 'private' })
  t = apply(t, 'plugin.card', { display_kind: 'hidden', text: 'private' })
  assert.equal(t.rows.length, 0)
  assert.equal(t.attention?.length ?? 0, 0)
  t = apply(t, 'message.complete', { display_kind: 'content_refused', text: 'private' })
  assert.deepEqual(
    t.rows.map((m) => m.text),
    ['Message withheld by the safety filter.'],
  )
  assert.equal(t.running, false)
})
