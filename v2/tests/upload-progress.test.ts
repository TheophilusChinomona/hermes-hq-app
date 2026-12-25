import { test } from 'node:test'
import assert from 'node:assert/strict'
import { errorText } from '../src/shared/identity'
import type { Message } from '../src/shared/types'
import { finishUploads, uploadProgress } from '../src/shared/uploadProgress'

function sending(): Message {
  return {
    id: 'turn',
    role: 'user',
    text: 'Compare',
    time: 0,
    delivery: 'sending',
    files: ['first', 'second'].map((id) => ({
      id,
      name: id + '.wav',
      mime: 'audio/wav',
      bytes: 120,
      upload: 'waiting',
    })),
  }
}
const event = { kind: 'upload', message: 'turn', file: 'first', state: 'failed' } as const

test('a file error survives either order of the send reply and the upload event', () => {
  for (const delivery of ['failed', 'unknown'] as const) {
    const source = sending()
    const fail = (row: Message): Message => ({ ...row, delivery, files: finishUploads(row.files, true) })
    const early = fail(uploadProgress([source], event)[0])
    const late = uploadProgress([fail(source)], event)[0]
    assert.deepEqual(early, late)
    assert.deepEqual(
      late.files?.map((f) => f.upload),
      ['failed', undefined],
    )
    const settled = [late]
    assert.equal(uploadProgress(settled, { ...event, state: 'uploading' }), settled)
    assert.equal(uploadProgress(settled, { ...event, state: 'uploaded' }), settled)
    assert.equal(source.files?.[0].upload, 'waiting')
  }
})

test('queued and completed messages ignore stale progress without changing unrelated attachments', () => {
  const first = [sending()]
  assert.equal(uploadProgress(first, { ...event, message: 'other' }), first)
  assert.equal(uploadProgress(first, { ...event, file: 'other' }), first)
  const rows = uploadProgress(first, { ...event, state: 'uploading' })
  assert.deepEqual(
    rows[0].files?.map((f) => f.upload),
    ['uploading', 'waiting'],
  )
  const sent = finishUploads(rows[0].files)
  assert.deepEqual(
    sent?.map((f) => f.upload),
    [undefined, undefined],
  )
  for (const delivery of ['queued', undefined] as const) {
    const settled: Message[] = [{ ...rows[0], files: sent, delivery }]
    assert.equal(uploadProgress(settled, event), settled)
  }
  assert.equal(finishUploads(undefined), undefined)
})

test('delivery errors show the reason without Electron or JSON-RPC exception names', () => {
  assert.equal(
    errorText(
      new Error(
        "Error invoking remote method 'hq:call': JsonRpcGatewayError: Error: Sample upload interrupted",
      ),
    ),
    'Sample upload interrupted',
  )
  assert.equal(errorText('Connection closed'), 'Connection closed')
  assert.equal(
    errorText('Keep JsonRpcGatewayError: in a sentence'),
    'Keep JsonRpcGatewayError: in a sentence',
  )
})

test('a percent shows only while its file uploads', () => {
  const during = uploadProgress([sending()], { ...event, state: 'uploading', percent: 42 })
  assert.deepEqual(
    during[0].files?.map((f) => f.uploadPercent),
    [42, undefined],
  )
  assert.equal(uploadProgress(during, { ...event, state: 'uploaded' })[0].files?.[0].uploadPercent, undefined)
  assert.equal(finishUploads(during[0].files)?.[0].uploadPercent, undefined)
})
