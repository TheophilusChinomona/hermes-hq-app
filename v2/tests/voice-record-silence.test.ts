import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyFor } from '../src/shared/identity'
import { emptyThread, eventIn } from '../src/shared/messages'
import { makeVoiceRecord, voiceRecordMessage } from '../src/shared/voiceRecord'
import type { DesktopEvent, HostInfo, Thread } from '../src/shared/types'

// Hermes puts this, in the person's language, where a Bot answered a person's message with silence.
const notices = [
  '⚠️ The model returned only a silence marker for a message that needed a reply. Try again or rephrase.',
  '⚠️ El modelo devolvió solo un marcador de silencio para un mensaje que necesitaba respuesta. Inténtalo de nuevo o reformúlalo.',
]
const words = 'I also wrote down the greenhouse temperature.'
const record = makeVoiceRecord(
  [
    { role: 'user', text: 'Is the greenhouse warm?' },
    { role: 'assistant', text: 'Yes, 21 degrees.' },
  ],
  20,
)!.text

type Frame = [type: string, payload?: Record<string, unknown>]
const event = ([type, payload = {}]: Frame, seq = 1) =>
  ({
    kind: 'chat',
    profile: 'otto',
    sid: 'otto-main',
    type,
    payload,
    seq,
    generation: 1,
    epoch: 'one',
    run: 'run-1',
  }) as Extract<DesktopEvent, { kind: 'chat' }>
const asked = (text = record): Thread => ({
  ...emptyThread('otto'),
  sid: 'otto-main',
  running: true,
  rows: [{ id: 'asked', role: 'user', time: 1, run: 'run-1', ...(voiceRecordMessage(text) ?? { text }) }],
})
const complete = (text: string, more = {}): Frame => [
  'message.complete',
  { text, status: 'complete', ...more },
]
const finish = (frames: Frame[], chat = asked()) =>
  [['message.start'] as Frame, ...frames].reduce((now, frame, i) => eventIn(now, event(frame, i + 1)), chat)
const said = (chat: Thread) => chat.rows.filter((m) => m.role !== 'user').map((m) => [m.role, m.text])

test('a notice over the silent answer to a voice conversation is not shown', () => {
  for (const notice of notices) {
    // Hermes streams the marker itself and sends its notice as the final text.
    for (const marker of ['NO_REPLY', '[SILENT]'])
      assert.deepEqual(said(finish([['message.delta', { text: marker }], complete(notice)])), [])
    assert.deepEqual(said(finish([['reasoning.delta', { text: 'Nothing to add.' }], complete(notice)])), [])
    const chat = finish([complete(notice)])
    assert.deepEqual(said(chat), [])
    assert.equal(chat.running, false)
    assert.equal(chat.rows[0].voiceTitle, 'Voice Chat · 0:20')
  }
})

test('a voice conversation read back from the saved chat ends silent, and a later turn does not', () => {
  const saved = asked()
  saved.rows = saved.rows.map(({ run: _, ...row }) => ({ ...row, id: 'row:4' }))
  const ended = (user_row_id: number) =>
    finish([complete(notices[0], { persisted_turn: { user_row_id } })], saved)
  assert.deepEqual(said(ended(4)), [])
  assert.deepEqual(said(ended(6)), [['assistant', notices[0]]])
})

test('words, errors, unsaved replies and tool work after a voice conversation stay visible', () => {
  assert.deepEqual(said(finish([['message.delta', { text: words }], complete(words)])), [
    ['assistant', words],
  ])
  const failed = said(finish([complete('The provider is offline.', { status: 'error' })]))
  assert.deepEqual(failed[0], ['assistant', 'The provider is offline.'])
  assert.equal(failed[1][0], 'error')
  assert.deepEqual(said(finish([complete(words, { unsaved: 'disk' })]))[0], ['assistant', words])
  const tool = { tool_id: 'one', name: 'read_file', args: { path: 'notes.md' } }
  const worked = finish([
    ['tool.start', tool],
    ['tool.complete', { ...tool, result: 'ok' }],
    complete(notices[0]),
  ])
  assert.deepEqual(said(worked).at(-1), ['assistant', notices[0]])
})

test('the same notice after a typed message is still shown', () => {
  const frames: Frame[] = [['message.delta', { text: 'NO_REPLY' }], complete(notices[0])]
  assert.deepEqual(said(finish(frames, asked('Is it warm?'))), [['assistant', notices[0]]])
  const later = asked()
  later.rows.push({ id: 'typed', role: 'user', time: 2, run: 'run-1', text: 'And outside?' })
  assert.deepEqual(said(finish(frames, later)), [['assistant', notices[0]]])
})

test('an answer in words that was never streamed is read from the saved chat', async () => {
  const target = {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
    setTimeout,
    clearTimeout,
    hidden: false,
    hasFocus: () => true,
    documentElement: { dataset: {}, style: {} },
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  let opens = 0
  const hq = {
    listen: () => () => {},
    async call(name: string) {
      if (name !== 'open') return name === 'recoveryReview' ? { waiting: [], accepted: [] } : {}
      opens++
      const rows = [...asked().rows, { id: 'row:2', role: 'assistant', time: 2, text: words }]
      return { ...asked(), rows, running: false, seq: 1, generation: 1, epoch: 'one' }
    },
  }
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    document: target,
    window: { ...target, hq },
  })
  const { get, receive, set } = await import('../src/store')
  const key = keyFor('otto')
  const finishIn = async (chat: Thread) => {
    set({ status: 'online', host: { name: 'Studio' } as unknown as HostInfo, key, threads: { [key]: chat } })
    receive(event(complete(words)))
    const first = said(get().threads[key])
    await new Promise((done) => setTimeout(done, 20))
    return [first, said(get().threads[key])]
  }
  assert.deepEqual(await finishIn(asked()), [[], [['assistant', words]]])
  assert.equal(opens, 1)
  // A typed message shows its answer at once, without another read.
  assert.deepEqual(await finishIn(asked('Is it warm?')), [[['assistant', words]], [['assistant', words]]])
  assert.equal(opens, 1)
})
