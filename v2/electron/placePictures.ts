import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { AttachmentQueue } from '../src/shared/attachmentQueue'
import { placeView, type PlaceView } from '../src/shared/placeMap'

type Draw = (args: string[]) => Promise<Buffer>
type Tile = (path: string) => Promise<Buffer>
const keep = 40

/** MapKit runs in its own small program, compiled into the packaged app like the other Mac helpers. */
export function mapPicture(packaged: boolean): Draw | undefined {
  if (process.platform !== 'darwin') return
  const [bin, ...first] = packaged
    ? [join(process.resourcesPath, 'HQMapPicture')]
    : ['/usr/bin/xcrun', 'swift', join(__dirname, 'MapPicture.swift')]
  return (args) =>
    new Promise((resolve, reject) =>
      execFile(
        bin,
        [...first, ...args],
        { encoding: 'buffer', timeout: 20_000, maxBuffer: 24 * 1024 * 1024 },
        (error, out) => (error ? reject(error) : resolve(out)),
      ),
    )
}

const tile = 256
const png = (data: Buffer) =>
  data.toString('latin1', 1, 4) === 'PNG' ? 'data:image/png;base64,' + data.toString('base64') : undefined

/** OpenStreetMap's picture of a place, for a computer without Apple's maps: only the squares in view, side by side. */
export async function streetPicture({ x, y, per, width, height, dark }: PlaceView, get: Tile): Promise<string> {
  const level = Math.max(0, Math.min(19, Math.round(-Math.log2(per * tile))))
  const across = 2 ** level
  const size = 1 / across / per
  const [left, top] = [x * across * size - width / 2, y * across * size - height / 2]
  const squares: Promise<string>[] = []
  for (let row = Math.max(0, Math.floor(top / size)); row < Math.min(across, (top + height) / size); row++)
    for (let column = Math.floor(left / size); column < (left + width) / size; column++) {
      // The map goes around the world, so a square past its edge is one from the other side.
      const path = `${level}/${((column % across) + across) % across}/${row}`
      squares.push(get(path).then((data) => {
        const url = png(data)
        if (!url) throw Error('not a map')
        // A hair wider, so no line shows between two squares.
        return `<image x="${(column * size - left).toFixed(2)}" y="${(row * size - top).toFixed(2)}" width="${(size + 0.4).toFixed(2)}" height="${(size + 0.4).toFixed(2)}" href="${url}"/>`
      }))
    }
  const drawn = (await Promise.all(squares)).join('')
  // OpenStreetMap has no dark map. Turning the light one over keeps its colors close.
  const night = dark
    ? '<filter id="n" color-interpolation-filters="sRGB"><feColorMatrix values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0"/><feColorMatrix type="hueRotate" values="180"/><feColorMatrix type="saturate" values=".6"/></filter>'
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${night}<g${dark ? ' filter="url(#n)"' : ''}>${drawn}</g></svg>`
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
}

/** Maps on hotel cards. The window sends numbers only, and gets a finished picture back. */
export class PlacePictures {
  private queue = new AttachmentQueue(2)
  private drawn = new Map<string, Promise<string | undefined>>()
  constructor(
    private draw?: Draw,
    private tiles?: Tile,
  ) {}
  get(view: PlaceView): Promise<string | undefined> {
    const v = placeView(view)
    const { draw, tiles } = this
    if (!v || (!draw && !tiles)) return Promise.resolve(undefined)
    const args = [
      v.x.toFixed(12),
      v.y.toFixed(12),
      v.per.toFixed(16),
      String(v.width),
      String(v.height),
      '2',
      v.dark ? 'dark' : 'light',
    ]
    const key = args.join(' ')
    const found = this.drawn.get(key)
    if (found) return found
    const work = this.queue
      .run(async () => (draw ? png(await draw(args)) : streetPicture(v, tiles!)))
      .catch(() => undefined)
    this.drawn.set(key, work)
    // One that couldn't be drawn, such as offline, is tried again the next time.
    void work.then((url) => {
      if (!url) this.drawn.delete(key)
    })
    while (this.drawn.size > keep) this.drawn.delete(this.drawn.keys().next().value!)
    return work
  }
}
