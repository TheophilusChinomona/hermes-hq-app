import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { AttachmentQueue } from '../src/shared/attachmentQueue'
import { placeView, type PlaceView } from '../src/shared/placeMap'

type Draw = (args: string[]) => Promise<Buffer>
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

/** Maps on hotel cards. The window sends numbers only, and gets a finished picture back. */
export class PlacePictures {
  private queue = new AttachmentQueue(2)
  private drawn = new Map<string, Promise<string | undefined>>()
  constructor(private draw?: Draw) {}
  get(view: PlaceView): Promise<string | undefined> {
    const v = placeView(view)
    const { draw } = this
    if (!v || !draw) return Promise.resolve(undefined)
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
      .run(() => draw(args))
      .then((data) =>
        data.toString('latin1', 1, 4) === 'PNG'
          ? 'data:image/png;base64,' + data.toString('base64')
          : undefined,
      )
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
