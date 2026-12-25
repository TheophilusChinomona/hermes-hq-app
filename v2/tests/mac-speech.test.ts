import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { macSpeech } from '../electron/macSpeech'

test('a Mac voice is rendered as a clip from a private file that is removed afterwards', async () => {
  let words = '',
    sound = ''
  const clip = await macSpeech(
    { text: 'Hello there.', voice: 'Maple (Enhanced)', speed: 1.5 },
    async (file, args) => {
      assert.equal(file, '/usr/bin/say')
      const after = (flag: string) => args[args.indexOf(flag) + 1]
      assert.equal(after('-v'), 'Maple (Enhanced)')
      assert.equal(after('-r'), '263')
      words = after('-f')
      sound = after('-o')
      assert.equal(readFileSync(words, 'utf8'), 'Hello there.')
      writeFileSync(sound, 'RIFF')
    },
  )
  assert.equal(Buffer.from(clip).toString(), 'RIFF')
  assert.ok(!existsSync(words) && !existsSync(sound))
})

test('unsafe voices, empty text and odd speeds never reach the command', async () => {
  const run = async () => assert.fail('Unexpected command')
  const good = { text: 'Hi', voice: 'Maple', speed: 1 }
  for (const bad of [
    { voice: '-o /tmp/x' },
    { voice: '' },
    { voice: 'a\nb' },
    { voice: 7 },
    { text: ' ' },
    { text: 'x'.repeat(40001) },
    { speed: 0 },
    { speed: Number.NaN },
    { speed: 9 },
  ])
    await assert.rejects(macSpeech({ ...good, ...bad } as typeof good, run))
  await assert.rejects(macSpeech(undefined as unknown as typeof good, run))
  await assert.rejects(
    macSpeech(good, async () => {
      throw Error('/private/path failed')
    }),
    { message: 'Could not read this message aloud.' },
  )
})
