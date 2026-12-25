import test from 'node:test'
import assert from 'node:assert/strict'
import { PlacePictures, streetPicture } from '../electron/placePictures'
import { scaleFor, spotAt, startSpan } from '../src/shared/placeMap'

const png = Buffer.from('\x89PNG....', 'latin1')
const read = (url: string) => Buffer.from(url.split(',')[1], 'base64').toString()
const view = (latitude: number, longitude: number, width = 460) => ({
  ...spotAt(latitude, longitude), per: scaleFor(latitude, startSpan, 190), width, height: 190,
})

test('a PC draws the map from the few squares in view, and covers all of the picture', async () => {
  for (const width of [80, 460, 1000]) {
    const asked: string[] = []
    const svg = read(await streetPicture(view(51.5, -0.12, width), async (path) => { asked.push(path); return png }))
    assert(asked.length <= 24, String(asked.length))
    assert.equal(new Set(asked).size, asked.length)
    const squares = [...svg.matchAll(/<image x="([^"]+)" y="([^"]+)" width="([^"]+)"/g)].map((m) => m.slice(1).map(Number))
    assert.equal(squares.length, asked.length)
    const edge = (at: 0 | 1, far: boolean) => (far ? Math.max : Math.min)(...squares.map((s) => s[at] + (far ? s[2] : 0)))
    assert(edge(0, false) <= 0 && edge(1, false) <= 0 && edge(0, true) >= width && edge(1, true) >= 190)
    assert(!svg.includes('filter'))
  }
})

test('the map goes on across the edge of the world, and never asks for a square that does not exist', async () => {
  const asked: string[] = []
  await streetPicture({ ...view(-17, 179.9999), dark: true }, async (path) => { asked.push(path); return png })
  const columns = new Set(asked.map((path) => path.split('/')[1]))
  assert(columns.has('0'))
  asked.length = 0
  await streetPicture({ x: 0.5, y: 0, per: 1e-2, width: 1000, height: 600 }, async (path) => { asked.push(path); return png })
  assert.deepEqual([...new Set(asked)], ['0/0/0'])
})

test('a map that could not be loaded is tried again, and a page that is not a picture is never shown', async () => {
  let ready = false
  const pictures = new PlacePictures(undefined, async () => (ready ? png : Buffer.from('<html>')))
  assert.equal(await pictures.get(view(51.5, -0.12)), undefined)
  ready = true
  assert.match((await pictures.get(view(51.5, -0.12)))!, /^data:image\/svg\+xml;base64,/)
})
