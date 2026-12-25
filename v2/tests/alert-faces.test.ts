import test from 'node:test'
import assert from 'node:assert/strict'
import type { NativeImage } from 'electron'
import { AlertFaces } from '../electron/alertFaces'
import { alertGroup } from '../electron/alertGroup'

const png = (text: string) => 'data:image/png;base64,' + Buffer.from(text).toString('base64')
test('alert faces accept small pictures only and forget Bots that left', () => {
  let side = 128
  const faces = new AlertFaces(
    (url) =>
      ({
        url,
        isEmpty: () => false,
        getSize: () => ({ width: side, height: side }),
      }) as unknown as NativeImage,
  )
  faces.put([
    { profile: 'otto', png: png('one') },
    { profile: 'ivy', png: 'file:///Users/me/secret.png' },
    { profile: 4, png: png('x') },
    null,
  ])
  assert(faces.get('otto'))
  assert.equal(faces.get('ivy'), undefined)
  side = 4096
  faces.put([
    { profile: 'ivy', png: png('big') },
    { profile: 'wren', png: png('x'.repeat(400_000)) },
  ])
  assert.equal(faces.get('ivy') ?? faces.get('wren'), undefined)
  faces.put([{ profile: 'otto', png: null }])
  assert.equal(faces.get('otto'), undefined)
  assert.throws(() => faces.put('otto'))
})
test('alerts of one chat share a stack that names nothing', () => {
  const n = { profile: 'otto', sid: 'live-1', chat: 'stored-1', title: 'Otto', detail: '' }
  assert.equal(alertGroup(n, 'a'), alertGroup({ ...n, sid: 'live-2' }, 'a'))
  assert.notEqual(alertGroup(n, 'a'), alertGroup(n, 'b'))
  assert.notEqual(alertGroup(n, 'a'), alertGroup({ ...n, chat: 'stored-2' }, 'a'))
  assert.notEqual(alertGroup(n, 'a'), alertGroup({ ...n, task: 'task-1' }, 'a'))
  assert.doesNotMatch(alertGroup(n, 'a'), /otto|stored/)
})
