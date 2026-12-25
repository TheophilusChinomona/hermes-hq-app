import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stopPhrases, stopTalk } from '../src/shared/talk'
import { talkTiming } from '../src/shared/talkEndpoint'
import { SpokenExchange } from '../src/shared/liveVoice'
import { listenForTypedStop, typedStop } from '../src/typedStop'

test('a Bot’s stop phrases replace the usual ones, and an empty list turns them off', () => {
  assert.equal(stopPhrases(undefined), undefined)
  assert.equal(stopPhrases({ stop: true }), undefined)
  assert.equal(stopPhrases('Stop'), undefined)
  assert.equal(stopPhrases(['stop']), undefined)
  assert.deepEqual(stopPhrases([]), [])
  assert.deepEqual(stopPhrases([' ', null, true]), [])
  assert.deepEqual(stopPhrases([' That will do ', 7, true]), ['That will do', '7'])
  assert.ok(stopTalk('goodbye'))
  assert.ok(!stopTalk('stop', []))
  assert.ok(stopTalk('Hermes, that will do!', ['That will do']))
  assert.ok(stopTalk('Okay, then.', ['okay then']))
  assert.ok(!stopTalk('stop', ['that will do']))
  assert.ok(!stopTalk('...', ['!']))
  assert.deepEqual(talkTiming({ stop_phrases: ['that will do'] }).stopPhrases, ['that will do'])
  assert.ok(!('stopPhrases' in talkTiming({ stop_phrases: ['stop'] })))
})

test('a live call listens for the same phrases', () => {
  const words = new SpokenExchange()
  words.stopPhrases = ['that will do']
  assert.equal(words.accept({ kind: 'input', text: 'stop', final: true, item: 'a' }), undefined)
  assert.equal(words.accept({ kind: 'input', text: 'That will do.', final: true, item: 'b' }), 'finish')
})

test('typed words end a conversation only as a bare stop phrase without attachments', () => {
  let ended = 0
  assert.equal(typedStop('stop'), false)
  const close = listenForTypedStop(
    () => undefined,
    () => {
      ended++
    },
  )
  assert.equal(typedStop('stop the job'), false)
  assert.equal(typedStop('stop', 1), false)
  assert.equal(ended, 0)
  assert.equal(typedStop('Stop, please.'), true)
  assert.equal(ended, 1)
  // A conversation that took over keeps its own ending.
  const next = listenForTypedStop(
    () => [],
    () => {
      ended++
    },
  )
  close()
  assert.equal(typedStop('stop'), false)
  next()
  assert.equal(ended, 1)
})
