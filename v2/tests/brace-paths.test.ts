import assert from 'node:assert/strict'
import test from 'node:test'
import { assistantMedia, placedMedia } from '../src/shared/mediaText'
import { extractFiles, toMessages } from '../src/shared/messages'

const path = '/opt/demo/allgw-{01-menu,02-bots,03-chat}.png'
test('brace-expansion examples never infer attachment chips, in prose or inline code', () => {
  for (const text of [
    'Keep ' + path + ' as an example.',
    'Use `' + path + '` as a naming example.',
    'Use /opt/demo/allgw-{01-menu,02-bots,…}.png later.',
    'Incomplete /opt/demo/allgw-{01-menu,02-bots.png',
  ]) {
    assert.deepEqual(extractFiles(text).files, [])
    assert.deepEqual(assistantMedia(text).paths, [])
    assert.deepEqual(placedMedia(text).paths, [])
    assert.equal(extractFiles(text).text, text)
    assert.equal(assistantMedia(text, true).text, text)
    assert.deepEqual(toMessages([{ role: 'assistant', text }])[0].files, [])
  }
})
test('explicitly delivered files, including literal brace names, retain their existing attachment path', () => {
  assert.equal(extractFiles('MEDIA:' + path).files[0].path, path)
  assert.equal(extractFiles('@file:' + path).files[0].path, path)
  assert.equal(
    extractFiles('The fictional image is /opt/demo/allgw-01-menu.png.').files[0].path,
    '/opt/demo/allgw-01-menu.png',
  )
})
