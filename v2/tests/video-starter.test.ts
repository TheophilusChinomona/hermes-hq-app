import test from 'node:test'
import assert from 'node:assert/strict'
import { videoReady } from '../electron/serviceSettings'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { addToDraft, fitsSlot, videoKinds, videoMissing, videoPrompt } from '../src/shared/videoStarter'

const file = (name: string, mime = 'image/png') => ({ id: name, name, mime })
const idea = { text: 'A slow walk', files: {}, seconds: '', shape: '' }

test('each kind asks for its own files and names what each one is for', () => {
  for (const kind of videoKinds) {
    const files = Object.fromEntries(kind.slots.map((slot) => [slot.id, file(slot.id + '.png')]))
    if (kind.slots.length) assert.match(videoMissing({ ...idea, kind: kind.id })!, /file/)
    assert.equal(videoMissing({ ...idea, kind: kind.id, files }), undefined)
    const text = videoPrompt({ ...idea, kind: kind.id, files })
    for (const slot of kind.slots) assert.match(text, new RegExp('“' + slot.id + '.png”'))
    assert.doesNotMatch(text, /%@|undefined|video_generate/)
  }
  assert.match(videoPrompt({ ...idea, kind: 'frames', files: { first: file('a.png'), last: file('b.png') } }), /“a.png” as the first frame\.\n.*“b.png” as the last frame/)
})

test('length, shape and storyboard shots are written plainly', () => {
  assert.equal(videoPrompt({ ...idea, kind: 'words', seconds: '8', shape: '9:16' }), 'Make a video for me.\n\nA slow walk\n\nLength: about 8 seconds. Shape: tall (9:16).')
  assert.match(videoPrompt({ ...idea, kind: 'storyboard', text: '- A door\n\n2. A garden' }), /in order:\n\n1\. A door\n2\. A garden$/)
  assert.equal(videoMissing({ ...idea, kind: 'words', text: ' ' }), 'Describe the video.')
})

test('an existing draft stays, and the wrong kind of file is not accepted', () => {
  assert.equal(addToDraft('Hello there\n', 'Make a video for me.'), 'Hello there\n\nMake a video for me.')
  assert.equal(addToDraft('', 'Make a video for me.'), 'Make a video for me.')
  const [sound] = videoKinds.find((k) => k.id === 'talking')!.slots.filter((s) => s.media === 'audio')
  assert.equal(fitsSlot(sound, file('voice.mp3', 'application/octet-stream')), true)
  assert.equal(fitsSlot(sound, file('oak.png')), false)
})

test('the entry follows what the gateway says it can do', async () => {
  const ready = (rows: object[]) => videoReady(async () => ({ items: rows }), { profile: 'otto' })
  assert.equal(await ready([{ name: 'video_gen', enabled: true, configured: true }]), 'ready')
  assert.equal(await ready([{ name: 'video_gen', enabled: true, configured: false }]), 'setup')
  assert.equal(await ready([{ name: 'web', enabled: true, configured: true }]), undefined)
  assert.equal(await videoReady(async () => { throw new GatewayHttpError(404) }, { profile: 'otto' }), undefined)
})
