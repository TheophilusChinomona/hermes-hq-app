import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { convertedPicture, vectorPicture } from '../src/shared/pictures'
import { drawWindowsPicture } from './windowsPicture'

const outputLimit = 64 * 1024 * 1024
export type ViewPicture = { mime: string; data: Buffer }

/** The bytes the viewer can draw for an iPhone photo, a TIFF or an SVG. Undefined when this computer cannot read it. */
export async function viewablePicture(name: string, data: Buffer): Promise<ViewPicture | undefined> {
  // Drawn only through an image element, an SVG runs no script and loads nothing.
  if (vectorPicture(name)) return { mime: 'image/svg+xml', data }
  const windows = process.platform === 'win32'
  if (!convertedPicture(name) || (process.platform !== 'darwin' && !windows)) return
  // A photo has no transparency and keeps its rotation in a JPEG. A TIFF may have both layers and clear areas.
  const photo = /\.hei[cf]$/i.test(name)
  const dir = await mkdtemp(join(tmpdir(), 'hq-picture-'))
  try {
    const source = join(dir, 'source' + extname(name).toLowerCase())
    const target = join(dir, photo ? 'view.jpg' : 'view.png')
    await writeFile(source, data, { mode: 0o600, flag: 'wx' })
    if (windows) {
      const kind = await drawWindowsPicture(source, target, 0, 'first')
      if (kind === 'unsupported' || kind === 'pages' || (await stat(target)).size > outputLimit) return
      return { mime: 'image/' + kind, data: await readFile(target) }
    }
    await new Promise<void>((resolve, reject) =>
      execFile(
        '/usr/bin/sips',
        [
          '-s',
          'format',
          photo ? 'jpeg' : 'png',
          ...(photo ? ['-s', 'formatOptions', '92'] : []),
          source,
          '--out',
          target,
        ],
        { timeout: 30_000, env: {} },
        (error) => (error ? reject(error) : resolve()),
      ),
    )
    if ((await stat(target)).size > outputLimit) return
    return { mime: photo ? 'image/jpeg' : 'image/png', data: await readFile(target) }
  } catch {
    // A damaged picture keeps the plain file view, with Quick Look and Save a copy.
    return
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
export const pictureURL = ({ mime, data }: ViewPicture) =>
  'data:' + mime + ';base64,' + data.toString('base64')

/** The first page of a document as macOS Quick Look draws it, in its own shape. */
export async function documentPage(path: string): Promise<string | undefined> {
  if (process.platform !== 'darwin') return
  const dir = await mkdtemp(join(tmpdir(), 'hq-page-'))
  try {
    // Quick Look can wait forever on a damaged document.
    await new Promise<void>((resolve, reject) =>
      execFile('/usr/bin/qlmanage', ['-t', '-s', '1200', '-o', dir, path], { timeout: 15_000 }, (error) =>
        error ? reject(error) : resolve(),
      ),
    )
    const target = join(dir, basename(path) + '.png')
    if ((await stat(target)).size > outputLimit) return
    return pictureURL({ mime: 'image/png', data: await readFile(target) })
  } catch {
    return
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
