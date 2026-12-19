import test from 'node:test'
import assert from 'node:assert/strict'
import { routines } from '../src/hq/heads/motion'
import motion from '../src/hq/heads/hq-motion.json' with { type: 'json' }
import { defaultHead, HQ_FORMS } from '../src/hq/heads/head'
import { headMarkup } from '../src/hq/heads/render'
import type { FaceActivity } from '../src/shared/faceActivity'

const activities: FaceActivity[] = [
  'thinking', 'reading', 'searching', 'running', 'writing', 'browsing', 'messaging',
  'creating', 'replying', 'asking', 'success', 'failure',
]

test('all 39 Shapes routines have synchronized body and eye tracks, including distinct one-shot reactions', () => {
  let count = 0
  for (const activity of activities) {
    const clips = motion[activity]
    const next = routines(activity, 73)
    const sameBot = routines(activity, 73)
    const seen = new Set<Keyframe[][]>()
    for (const clip of clips) {
      const { tracks, duration } = next()
      assert.equal(sameBot().tracks, tracks)
      assert.equal(tracks.length, 3)
      assert.equal(new Set(tracks.map((frames) => frames.length)).size, 1)
      assert.doesNotMatch(JSON.stringify(tracks), /NaN|Infinity|undefined/)
      if (activity === 'success') assert.equal(duration, 2400)
      if (activity === 'failure') assert.equal(duration, 1900)
      assert.ok(clip.body.length > 1 && clip.eyes.length > 1)
      seen.add(tracks)
      count++
    }
    assert.equal(seen.size, clips.length)
  }
  assert.equal(count, 39)
})

test('all HQ silhouettes keep the two capsule eyes, shell and dot through each activity', () => {
  for (const form of HQ_FORMS) {
    const head = { ...defaultHead('default'), form }
    const neutral = headMarkup(head, 'sample', { size: 108, front: true })
    for (const pose of activities) {
      const svg = headMarkup(head, 'sample', { size: 108, pose })
      assert.equal(svg, neutral)
      assert.equal(svg.match(/<rect [^>]*rx="30"/g)?.length, 2)
      assert.equal(svg.match(/<path /g)?.length, 1)
      assert.match(svg, /dh-accent/)
    }
  }
})
