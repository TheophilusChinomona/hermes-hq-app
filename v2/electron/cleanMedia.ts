import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { chmod, copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { cleanPicture, withOrientation, type CleanPicture } from './cleanPicture'
import { cleanVideo, isMovie } from './cleanVideo'
import { drawWindowsPicture } from './windowsPicture'

// Photos and videos leave as they do from the iPhone: without where they were taken, the right way up, and with a photo
// no larger than 3072 pixels. Any other file goes out as it is.
export const maxPixel = 3072
const maxSource = 512 * 1024 * 1024
export const unreadablePhoto = 'Couldn’t read the selected photo or video.'
export const locationKept = 'Couldn’t remove this video’s location, so it wasn’t attached.'

// ImageIO draws the picture upright at the wanted size and writes only its pixels. This is the iPhone's own path.
const draw = `ObjC.import('Foundation'); ObjC.import('ImageIO');
function run([source, target, size, pages]) {
  const image = $.CGImageSourceCreateWithURL($.NSURL.fileURLWithPath(source), $())
  const count = Number($.CGImageSourceGetCount(image))
  if (!count) throw Error('unreadable')
  if (pages === 'one' && count > 1) return 'pages'
  const info = ObjC.deepUnwrap(ObjC.castRefToObject($.CGImageSourceCopyPropertiesAtIndex(image, 0, $()))) || {}
  const clear = target.endsWith('.png') || info.HasAlpha === true || info.HasAlpha === 1
  const pixels = $.CGImageSourceCreateThumbnailAtIndex(image, 0, $({
    kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: Number(size) }))
  const out = $.CGImageDestinationCreateWithURL($.NSURL.fileURLWithPath(target), $(clear ? 'public.png' : 'public.jpeg'), 1, $())
  $.CGImageDestinationAddImage(out, pixels, $(clear ? {} : { kCGImageDestinationLossyCompressionQuality: 0.85 }))
  if (!$.CGImageDestinationFinalize(out)) throw Error('not saved')
  return clear ? 'png' : 'jpeg'
}`
let running = 0
const waiting: (() => void)[] = []
/** A large photo takes about 100 MB while it is drawn, so only two are at once. */
async function drawPicture(source: string, target: string, pages: 'one' | 'first', turn?: number) {
  if (running >= 2) await new Promise<void>((next) => waiting.push(next))
  running++
  try {
    if (process.platform === 'win32') return await drawWindowsPicture(source, target, maxPixel, pages, turn)
    return await new Promise<string>((resolve, reject) =>
      execFile(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', draw, source, target, String(maxPixel), pages],
        { timeout: 60_000, env: {} },
        (error, output) => (error ? reject(error) : resolve(output.trim())),
      ),
    )
  } finally {
    running--
    waiting.shift()?.()
  }
}

const stem = (path: string) => basename(path, extname(path))
/**
 * A copy of the photo or video at `path` that is safe to send, in a new folder inside `root`.
 * Undefined when the original can go as it is. Throws words for the person when it must not.
 */
export async function cleanCopy(path: string, root: string, draws = process.platform === 'darwin' || process.platform === 'win32') {
  const info = await stat(path)
  if (!info.isFile() || info.size < 16) return
  const handle = await open(path, 'r')
  const head = Buffer.alloc(16)
  try {
    await handle.read(head, 0, 16, 0)
  } finally {
    await handle.close()
  }
  const extension = extname(path).toLowerCase()
  // A HEIC photo is one whatever its name says. A camera's RAW file is drawn as a photo too, like on the iPhone.
  const phone =
    (head.toString('latin1', 4, 8) === 'ftyp' && !isMovie(head)) ||
    /^\.(?:dng|cr[23]|nef|nrw|arw|raf|orf|rw2|pef|srw)$/.test(extension)
  const scan = /^\.tiff?$/.test(extension) && ['49492a00', '4d4d002a'].includes(head.toString('hex', 0, 4))
  const picture =
    (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) ||
    head.toString('latin1', 1, 4) === 'PNG' ||
    head.toString('latin1', 8, 12) === 'WEBP'
  const movie = /^\.(?:mp4|m4v|mov|qt|3gp|3g2)$/.test(extension) && isMovie(head)
  if (!phone && !scan && !picture && !movie) return
  const folder = join(root, 'Attachments', randomUUID())
  const make = () => mkdir(folder, { recursive: true, mode: 0o700 })
  try {
    if (movie) {
      if (!(await cleanVideo(path, false))) return
      await make()
      const target = join(folder, basename(path))
      await copyFile(path, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      await chmod(target, 0o600)
      await cleanVideo(target, true)
      return target
    }
    if (info.size > maxSource) throw Error('too large')
    if (phone || scan) {
      // Linux reads none of these, and Windows only with the right extension. There they stay files, as before.
      if (!draws || (process.platform === 'win32' && !scan && !/^\.hei[cf]$/.test(extension))) return
      await make()
      const drawn = join(folder, stem(path) + '.jpg')
      const kind = await drawPicture(path, drawn, scan ? 'one' : 'first')
      if (kind === 'pages' || kind === 'unsupported') {
        await rm(folder, { recursive: true, force: true })
        return
      }
      const target = kind === 'png' ? join(folder, stem(path) + '.png') : drawn
      if (target !== drawn) await rename(drawn, target)
      return target
    }
    let clean: CleanPicture | undefined
    try {
      clean = cleanPicture(await readFile(path))
    } catch (error) {
      if (!draws) throw error
      // A cut-off picture can still open. Only the part the system can draw is sent.
      await make()
      const drawn = join(folder, stem(path) + '.jpg')
      const target = join(folder, stem(path) + '.png')
      const kind = await drawPicture(path, drawn, 'first')
      if (kind === 'unsupported') throw error
      if (kind !== 'png') return drawn
      await rename(drawn, target)
      return target
    }
    if (!clean) return
    const large = Math.max(clean.width, clean.height) > maxPixel
    if (draws && !clean.animated && (clean.orientation !== 1 || large)) {
      await make()
      const target = join(folder, stem(path) + (clean.kind === 'jpeg' ? '.jpg' : '.png'))
      // Windows refuses a whole picture over one odd note in it, so it gets the cleaned copy.
      const source = process.platform === 'win32' ? join(folder, 'source') : path
      if (source !== path) await writeFile(source, clean.data, { mode: 0o600, flag: 'wx' })
      const kind = await drawPicture(source, target, 'first', clean.orientation)
      if (source !== path) await rm(source, { force: true })
      // A PC without a WebP reader still sends the cleaned original.
      if (kind !== 'unsupported') return target
    }
    if (clean.unchanged) return
    await make()
    const target = join(folder, basename(path))
    await writeFile(
      target,
      clean.kind === 'jpeg' && clean.orientation !== 1
        ? withOrientation(clean.data, clean.orientation)
        : clean.data,
      { mode: 0o600, flag: 'wx' },
    )
    return target
  } catch {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
    throw Error(movie ? locationKept : unreadablePhoto)
  }
}
