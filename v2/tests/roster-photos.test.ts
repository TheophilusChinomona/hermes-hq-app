import assert from 'node:assert/strict'
import test from 'node:test'
import { RosterPhotos } from '../electron/rosterPhotos'
import type { GatewayBot } from '../src/shared/gateways'
import type { Bot } from '../src/shared/types'

const one = 'data:image/webp;base64,AAAA'
const two = 'data:image/webp;base64,BBBB'
const row = (profile: string, image?: string, photoPending?: boolean): GatewayBot =>
  ({ profile, name: profile, unread: 0, working: false, face: { shape: 'blob', color: '#123456', image }, photoPending })
const closed = (id: string, avatarRevision?: string) => ({ id, hasAvatar: !!avatarRevision, avatarRevision }) as Bot

test('a reopened window keeps each photo until it has loaded again', () => {
  const photos = new RosterPhotos()
  photos.live('studio', 'a', [row('otto', one), row('ivy')])
  const opening = photos.live('studio', 'a', [row('otto', undefined, true), row('ivy', undefined, true)])
  assert.equal(opening[0].face?.image, one)
  assert.equal(opening[1].face?.image, undefined)
  // The same profile on another gateway, or after another sign-in, never borrows it.
  assert.equal(photos.live('shop', 'a', [row('otto', undefined, true)])[0].face?.image, undefined)
  assert.equal(photos.live('studio', 'b', [row('otto', undefined, true)])[0].face?.image, undefined)
  // A photo that was removed stays removed.
  photos.live('studio', 'b', [row('otto', two)])
  photos.live('studio', 'b', [row('otto')])
  assert.equal(photos.live('studio', 'b', [row('otto', undefined, true)])[0].face?.image, undefined)
})

test('a gateway without a window reads each changed photo once and never holds up its list', async () => {
  const photos = new RosterPhotos(20)
  const asked: string[] = []
  let data: unknown = one
  const load = async (profile: string) => { asked.push(profile); return { found: true, data } }
  const rows = [closed('otto', '1:1'), closed('ivy')]
  assert.deepEqual([...await photos.read('studio', 'a', rows, load)], [['otto', one]])
  await photos.read('studio', 'a', rows, load)
  assert.deepEqual(asked, ['otto'])
  data = two
  assert.equal((await photos.read('studio', 'a', [closed('otto', '2:1')], load)).get('otto'), two)
  // A failed or slow read leaves the last photo.
  assert.equal((await photos.read('studio', 'a', [closed('otto', '3:1')], async () => { throw Error('offline') })).get('otto'), two)
  assert.equal((await photos.read('studio', 'a', [closed('otto', '3:1')], () => new Promise(() => {}))).get('otto'), two)
  assert.equal((await photos.read('studio', 'a', [closed('otto')], load)).size, 0)
})
