import assert from 'node:assert/strict'
import test from 'node:test'
import { cardsFor } from '../src/shared/chatCards'
import { chunks } from '../src/shared/chat-steps'
import { displayExtras } from '../src/shared/changedFiles'
import { generatedImage } from '../src/shared/generatedImage'
import { attachmentOf, emptyThread, eventIn, toMessages } from '../src/shared/messages'
import { messageArtifacts } from '../src/shared/artifacts'
import type { Message } from '../src/shared/types'

const host = '/home/bot/oak.png'
const remote = '/app/oak.png'
const image = 'https://example.invalid/oak.png'
const data = { host_image: host, image, agent_visible_image: remote, pixel_size: '600x900' }
const call: Message = {
  id: 'tool',
  role: 'tool',
  run: 'one',
  name: 'image_generate',
  time: 1,
  text: 'Image',
  args: '{"aspect_ratio":"square"}',
  result: JSON.stringify(data),
}
const answer: Message = {
  id: 'answer',
  role: 'assistant',
  time: 2,
  run: 'one',
  text: 'Done.\n![Oak](' + image + ')\n[Open](#media:' + remote + ')',
  files: [attachmentOf(host), attachmentOf(remote)],
}

test('host files win over agent aliases, with a single card and unrelated files intact', () => {
  const csv = attachmentOf('/home/bot/notes.csv')
  const both = { ...answer, files: [...answer.files!, csv] }
  const result = chunks([call, both], true)
  assert.equal(result.groups.length, 2)
  assert.equal(result.groups[0].cards?.[0].image?.source, host)
  assert.equal(result.groups[0].cards?.[0].image?.aspect, 2 / 3)
  assert.deepEqual(result.groups[1].message?.files, [csv])
  assert.equal(result.groups[1].message?.text, 'Done.')
  assert.equal(both.files.length, 3)
  assert.deepEqual(
    messageArtifacts(call).map((f) => f.path),
    [host],
  )
  assert.equal(chunks([call, { ...answer, text: '' }], false).groups.length, 1)
  assert.equal(chunks([call, answer], false, undefined, { showCards: false }).groups.at(-1)?.message, answer)
})

test('echo filtering is scoped to a successful image in one ordinary assistant turn', () => {
  const user: Message = { ...answer, role: 'user' }
  const code = { ...answer, files: [], text: ['`![Oak](' + image + ')`', '```md', remote, '```'].join('\n') }
  for (const rows of [
    [call, user],
    [call, user, answer],
    [call, code],
    [call, { ...answer, run: 'other' }],
    [call, { ...answer, protectedTurn: true }],
    [call, { ...answer, author: 'Member' }],
    [{ ...call, toolFailed: true }, answer],
    [{ ...call, pending: true }, answer],
  ])
    assert.equal(chunks(rows, true).groups.at(-1)?.message, rows.at(-1))
  for (const result of [
    { success: false, image },
    { status: 'failed', image },
    { image: 'javascript:alert(1)' },
    { image: 'https://account:pass@example.invalid/oak.png' },
    { image: '/home/../oak.png' },
    { agent_visible_image: host },
  ]) {
    assert.equal(cardsFor({ ...call, result: JSON.stringify(result) }).length, 0)
  }
  assert.equal(cardsFor({ ...call, result: JSON.stringify({ image }) })[0].link, image)
})

test('live, stored and projected image completions agree without reading unprojected fields', () => {
  let thread = emptyThread('sample')
  const emit = (type: string, seq: number, payload: Record<string, unknown>) => {
    thread = eventIn(
      thread,
      { kind: 'chat', type, seq, payload, profile: 'sample', sid: 'a', run: 'one' },
      seq,
    )
  }
  emit('message.start', 1, {})
  emit('tool.start', 2, { tool_id: 'p', name: 'image_generate', args: { aspect_ratio: 'portrait' } })
  const pending = cardsFor(thread.rows.at(-1)!)[0]
  assert.equal(pending.image?.aspect, 9 / 16)
  assert.equal(pending.image?.pending, true)
  emit('tool.complete', 3, { tool_id: 'p', name: 'image_generate', result: JSON.stringify(data) })
  const stored = toMessages([
    { row_id: 1, role: 'tool', name: 'image_generate', text: JSON.stringify(data) },
  ])[0]
  for (const row of [thread.rows.at(-1)!, stored]) {
    assert.equal(row.imagePath, host)
    assert.equal(generatedImage(row)?.source, host)
    assert.deepEqual(generatedImage(row)?.aliases, [host, image, remote])
  }
  assert.deepEqual(
    displayExtras('image_generate', { display_content: 'Done', result: data, image_path: host }),
    {},
  )
  assert.deepEqual(displayExtras('image_generate', { result: { success: false, host_image: host } }), {})
})
