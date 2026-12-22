import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chatFrame,
  messageText,
  preview,
  reply,
  textOf,
  toolArguments,
  toolProgress,
  toolResult,
} from '../electron/openClawText'

test('OpenClaw replies hide inline, repeated and streaming routing tags while preserving examples', () => {
  const raw = '[[reply_to_current]] First [[reply_to: last]] next [[ REPLY_TO_CURRENT ]] last.'
  assert.equal(reply(raw), 'First next last.')
  assert.equal(preview({ lastMessagePreview: raw }), 'First next last.')
  for (const suffix of ['[', '[[', '[[reply_to_c', '[[reply_to: last]']) {
    assert.equal(reply('First ' + suffix, true).trimEnd(), 'First')
  }
  assert.equal(
    reply('Example: `[[reply_to_current]]`. [[reply_to: here]]Continue.'),
    'Example: `[[reply_to_current]]`. Continue.',
  )
  const example = '```txt\n[[reply_to_current]] example\n```'
  assert.equal(reply(example + '\n[[reply_to_current]] Reply.'), example + '\nReply.')
  assert.equal(
    messageText({ content: 'Can you check?\n<memory-context>private</memory-context>' }, true),
    'Can you check?',
  )
  assert.equal(messageText({ content: 'MEDIA:/tmp/private/report.pdf' }, false), 'report.pdf')
})

test('OpenClaw history and tools honor even an empty display selection at every level', () => {
  for (const value of ['', [], null]) {
    const row = { content: 'private', text: 'private', openclawDisplayContent: value }
    assert.equal(textOf(row), '')
    assert.equal(preview({ lastMessage: row }), '')
    assert.equal(chatFrame({ ...row, message: 'private', state: 'final' }, 'run')?.snapshot, '')
  }
  assert.equal(textOf({ text: 'private', display_content: '' }), '')
  assert.equal(
    textOf({
      content: [
        { type: 'text', text: 'private', openclawDisplayContent: '' },
        { type: 'text', text: 'private', openclawDisplayContent: [{ type: 'text', text: 'Public answer' }] },
        { type: 'analysis', text: 'private' },
        { type: 'attachment', text: 'private', openclawDisplayContent: [] },
      ],
    }),
    'Public answer',
  )
  const tool = {
    summary: 'private',
    args: 'private',
    error: 'private',
    result: 'private',
    openclawDisplayContent: '',
  }
  assert.equal(toolArguments(tool), undefined)
  assert.equal(toolProgress(tool), '')
  assert.deepEqual(toolResult(tool), { is_error: true, summary: '', result_text: 'Tool failed.' })
  assert.equal(
    toolResult({ result: { content: 'private', display_content: 'Finished.' } }).result_text,
    'Finished.',
  )
})

test('only the matching active or submitted OpenClaw turn can receive an empty hidden completion', () => {
  for (const state of ['final', 'error', 'aborted']) {
    const payload = { state, modelOnly: true, message: 'private MEDIA:/tmp/private.png' }
    assert.equal(chatFrame(payload, 'other', 'run'), undefined)
    assert.equal(chatFrame(payload, 'run'), undefined)
    const expected = { state, partial: false, withheld: true, snapshot: '' }
    assert.deepEqual(chatFrame(payload, 'run', 'run'), expected)
    assert.deepEqual(
      chatFrame({ state, message: { modelOnly: true, content: 'private' } }, 'run', undefined, 'run'),
      expected,
    )
  }
  assert.equal(chatFrame({ state: 'delta', modelOnly: true, deltaText: 'private' }, 'run', 'run'), undefined)
  assert.equal(
    chatFrame({ state: 'delta', deltaText: 'private', openclawDisplayContent: 'Writing.' }, 'run')?.snapshot,
    'Writing.',
  )
  assert.equal(chatFrame({ state: 'final' }, 'run')?.snapshot, undefined)
})

test('OpenClaw hides __openclaw.silentTurnActivity rows across text, preview and frames while keeping normal rows visible', () => {
  const silent = {
    role: 'assistant',
    content: 'silent heartbeat commentary',
    __openclaw: { silentTurnActivity: true },
  }
  const restored = {
    role: 'assistant',
    content: 'Visible follow-up',
    __openclaw: { silentTurnActivity: false },
  }
  assert.equal(textOf(silent), '')
  assert.equal(preview({ lastMessage: silent }), '')
  assert.equal(chatFrame({ state: 'delta', message: silent }, 'run', 'run'), undefined)
  assert.deepEqual(chatFrame({ state: 'final', message: silent }, 'run', 'run'), {
    state: 'final',
    partial: false,
    withheld: true,
    snapshot: '',
  })
  assert.equal(textOf(restored), 'Visible follow-up')
  assert.equal(preview({ lastMessage: restored }), 'Visible follow-up')
})
