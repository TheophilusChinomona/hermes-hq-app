import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hqPlaces, frameCount, navigationArt } from '../src/navigationArt'

import { placeFor } from '../src/icons/catalog'
import { nativeGroups } from '../src/shared/native'
import { workPages } from '../src/workspace'

test('all built-in pins have artwork and aliases preserve feature identity', () => {
  const routes = nativeGroups.flatMap(({ entries }) => entries.map(({ id }) => id))
  for (const id of [...workPages, ...routes]) assert.ok(placeFor(id), id)
  assert.equal(placeFor('connect-apps'), 'apps')
  assert.equal(placeFor('kanban'), 'board')
  assert.equal(placeFor('openclaw:workboard'), 'board')
  assert.equal(placeFor('openclaw-logbook'), 'history')
  assert.equal(placeFor('openclaw-activity'), 'pulse')
  assert.equal(placeFor('activity'), 'activity')
  assert.equal(placeFor('unregistered'), undefined)
  assert.equal(new Set(hqPlaces.map((id) => JSON.stringify(navigationArt(id, false)))).size, hqPlaces.length)
})

test('Sessions keeps one closed bubble and three typing dots throughout a tap', () => {
  for (const selected of [false, true]) {
    for (let i = 0; i < frameCount; i++) {
      const art = navigationArt('sessions', selected, i / (frameCount - 1))
      // The unread cutout can split a second outline into disconnected strokes.
      const contours = art.flatMap(({ d }) => d.split('M').filter(Boolean))
      assert.equal(contours.length, 4)
      assert.ok(contours.every((contour) => contour.endsWith('Z')))
    }
  }
})

for (const id of hqPlaces) {
  test(`HQ ${id} has an active drawing and a complete tap sequence`, () => {
    assert.notDeepEqual(navigationArt(id, false), navigationArt(id, true))
    for (const selected of [false, true]) {
      const still = navigationArt(id, selected)
      const frames = Array.from({ length: frameCount }, (_, i) =>
        navigationArt(id, selected, i / (frameCount - 1)),
      )
      assert.deepEqual(frames.at(-1), still)
      assert.ok(new Set(frames.map((frame) => JSON.stringify(frame))).size > 20)
      for (const frame of frames) {
        assert.equal(frame.length, still.length)
        assert.doesNotMatch(JSON.stringify(frame), /NaN|Infinity/)
      }
    }
  })
}
