import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { cleanPicture, withOrientation } from '../electron/cleanPicture'
import { cleanCopy, locationKept, unreadablePhoto } from '../electron/cleanMedia'
import { cleanVideo } from '../electron/cleanVideo'
import { Files } from '../electron/files'

const u16 = (n: number) => Buffer.from([n >> 8, n & 255])
const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const text = (value: string) => Buffer.from(value, 'latin1')
const secret = 'GPS 10.5,20.25'
/** An Exif block with a way up and a private note. */
const exif = (orientation: number) =>
  Buffer.concat([
    text('MM\0*'),
    u32(8),
    u16(2),
    u16(0x0112),
    u16(3),
    u32(1),
    u16(orientation),
    u16(0),
    u16(0x010f),
    u16(2),
    u32(secret.length),
    u32(38),
    u32(0),
    text(secret),
  ])
const segment = (marker: number, body: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), body])
/** A real 1-pixel gray JPEG scan is not needed: the cleaner copies the scan without decoding it. */
const jpeg = (orientation: number, extra: Buffer[] = [], width = 40) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, text('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    ...extra,
    segment(0xe1, Buffer.concat([text('Exif\0\0'), exif(orientation)])),
    segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0' + secret)),
    segment(0xe2, text('ICC_PROFILE\0\x01\x01profile')),
    segment(0xe2, text('MPF\0' + secret)),
    segment(0xfe, text(secret)),
    segment(0xc0, Buffer.concat([Buffer.from([8]), u16(20), u16(width), Buffer.from([1, 1, 0x11, 0])])),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xd9]),
  ])
const chunk = (type: string, body: Buffer) =>
  Buffer.concat([u32(body.length), text(type), body, u32(crc32(Buffer.concat([text(type), body])))])
const png = (width: number, height: number, notes: Buffer[] = []) =>
  Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])])),
    ...notes,
    chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height, 0x66))),
    chunk('IEND', Buffer.alloc(0)),
  ])
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), text(type), body])
}
const full = (type: string, ...parts: Buffer[]) => box(type, u32(0), ...parts)
const track = (handler: string, offset: number, bytes: number) =>
  box(
    'trak',
    full('tkhd', Buffer.alloc(80)),
    box(
      'mdia',
      full('hdlr', u32(0), text(handler), Buffer.alloc(12)),
      box(
        'minf',
        box(
          'stbl',
          full('stsz', u32(0), u32(2), u32(bytes - 1), u32(1)),
          full('stsc', u32(1), u32(1), u32(2), u32(1)),
          full('stco', u32(1), u32(offset)),
        ),
      ),
    ),
  )
const frames = text('PICTURE FRAMES')
/** ftyp, then the samples, then the index, as an iPhone writes it. */
const movie = (notes: Buffer[], camera = false) => {
  const ftyp = box('ftyp', text('qt  '), u32(0))
  const start = ftyp.length + 8
  return Buffer.concat([
    ftyp,
    box('mdat', frames, text(secret)),
    box(
      'moov',
      full('mvhd', Buffer.alloc(96)),
      track('vide', start, frames.length),
      ...(camera ? [track('meta', start + frames.length, secret.length)] : []),
      ...notes,
    ),
  ])
}
const place = box('udta', box('\xa9xyz', text(secret)))

async function folder(run: (root: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-clean-')))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('A photo loses its notes and keeps its pixels, color profile and way up', () => {
  const dirty = Buffer.concat([jpeg(6), text('second picture ' + secret)])
  const clean = cleanPicture(dirty)!
  assert.equal(clean.data.includes(secret), false)
  assert.equal(clean.data.includes('ICC_PROFILE'), true)
  assert.equal(clean.data.includes('JFIF'), true)
  assert.deepEqual([clean.width, clean.height, clean.orientation, clean.unchanged], [40, 20, 6, false])
  assert.deepEqual(clean.data.subarray(-9), Buffer.from([1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xd9]))
  const again = cleanPicture(clean.data)!
  assert.equal(again.unchanged, true)
  assert.deepEqual(again.data, clean.data)
  assert.equal(cleanPicture(withOrientation(clean.data, 6))!.orientation, 6)
})
test('A screenshot loses its text notes. A picture without notes is not touched', () => {
  const plain = png(3, 2)
  assert.equal(cleanPicture(plain)!.unchanged, true)
  const clean = cleanPicture(
    png(3, 2, [
      chunk('eXIf', exif(1)),
      chunk('iTXt', text('XML:com.adobe.xmp\0' + secret)),
      chunk('tEXt', text(secret)),
    ]),
  )!
  assert.deepEqual(clean.data, plain)
  assert.equal(clean.unchanged, false)
})
test('A WebP picture loses its notes and the flags that name them', () => {
  const little = (n: number) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(n)
    return b
  }
  const part = (type: string, body: Buffer) =>
    Buffer.concat([text(type), little(body.length), body, Buffer.alloc(body.length & 1)])
  const body = Buffer.concat([
    part('VP8X', Buffer.from([0x0c, 0, 0, 0, 9, 0, 0, 4, 0, 0])),
    part('VP8L', text('pixel')),
    part('EXIF', exif(1)),
    part('XMP ', text(secret)),
  ])
  const clean = cleanPicture(Buffer.concat([text('RIFF'), little(body.length + 4), text('WEBP'), body]))!
  assert.equal(clean.data.includes(secret), false)
  assert.equal(clean.data[20], 0)
  assert.equal(clean.data.readUInt32LE(4), clean.data.length - 8)
  assert.deepEqual([clean.width, clean.height], [10, 5])
})
test('Other files are not pictures, and a damaged picture is refused', () =>
  folder(async (root) => {
    assert.equal(cleanPicture(text('Notes for Friday, with no picture')), undefined)
    const notes = join(root, 'notes.txt'),
      fake = join(root, 'fake.jpg'),
      broken = join(root, 'broken.jpg')
    await writeFile(notes, 'Notes for Friday, with no picture')
    await writeFile(fake, 'Only named like a picture')
    await writeFile(broken, jpeg(1).subarray(0, 80))
    assert.equal(await cleanCopy(notes, root), undefined)
    assert.equal(await cleanCopy(fake, root), undefined)
    await assert.rejects(cleanCopy(broken, root), { message: unreadablePhoto })
  }))
test(
  'A photo is cleaned by what it is, not by its name, and a cut-off one can still go',
  { skip: process.platform !== 'darwin' },
  () =>
    folder(async (root) => {
      const plain = join(root, 'plain.png')
      await writeFile(plain, png(64, 48))
      const make = (format: string, name: string) => {
        const path = join(root, name)
        execFileSync(
          '/usr/bin/sips',
          ['-s', 'format', format, '-s', 'description', secret, plain, '--out', path],
          { stdio: 'ignore' },
        )
        return path
      }
      // A HEIC photo that something saved as .jpg, and a camera's RAW file, which starts like a TIFF.
      for (const path of [make('heic', 'garden.jpg'), make('tiff', 'field.dng')]) {
        assert.equal((await readFile(path)).includes(secret), true)
        const copy = (await cleanCopy(path, root))!
        const data = await readFile(copy)
        assert.equal(basename(copy), basename(path).replace(/\.\w+$/, '.jpg'))
        assert.equal(data.includes(secret), false)
        assert.deepEqual([cleanPicture(data)!.width, cleanPicture(data)!.height], [64, 48])
      }
      const short = make('jpeg', 'short.jpg')
      await writeFile(short, (await readFile(short)).subarray(0, -2))
      const copy = await readFile((await cleanCopy(short, root))!)
      assert.equal(copy.includes(secret), false)
      assert.equal(cleanPicture(copy)!.width, 64)
    }),
)
test('A video loses its place and the camera’s own track, and no frame moves', () =>
  folder(async (root) => {
    const path = join(root, 'garden.mov')
    const original = movie([place, box('meta', text(secret))], true)
    await writeFile(path, original)
    const copy = (await cleanCopy(path, root))!
    assert.notEqual(copy, path)
    assert.equal(basename(copy), 'garden.mov')
    const clean = await readFile(copy)
    assert.equal(clean.length, original.length)
    assert.equal(clean.includes(secret), false)
    assert.equal(clean.indexOf(frames), original.indexOf(frames))
    assert.deepEqual(await readFile(path), original)
    assert.equal(await cleanVideo(copy, false), false)
  }))
test('A video without notes goes as it is. One that cannot be checked is refused', () =>
  folder(async (root) => {
    const path = join(root, 'clip.mp4')
    await writeFile(path, movie([]))
    assert.equal(await cleanCopy(path, root), undefined)
    await writeFile(path, movie([place]).subarray(0, -6))
    await assert.rejects(cleanCopy(path, root), { message: locationKept })
  }))
test('A chosen photo is granted as its clean copy. A chosen document keeps its path', () =>
  folder(async (root) => {
    const files = new Files(root)
    const photo = join(root, 'bench.png'),
      plan = join(root, 'plan.pdf')
    await writeFile(photo, png(3, 2, [chunk('tEXt', text(secret))]))
    await writeFile(plan, '%PDF-1.4 ' + secret)
    const chosen = await files.choose(photo)
    assert.notEqual(chosen.path, photo)
    assert.deepEqual(await files.bytesFor(chosen), png(3, 2))
    assert.equal((await files.choose(plan)).path, plan)
    const pasted = await files.stagePicked(
      'pasted.png',
      new Uint8Array(png(3, 2, [chunk('tEXt', text(secret))])).buffer,
    )
    assert.deepEqual(await files.bytesFor(pasted), png(3, 2))
  }))
test(
  'A Mac turns a photo upright, fits it in 3072 pixels and converts an iPhone photo',
  { skip: process.platform !== 'darwin' },
  () =>
    folder(async (root) => {
      const size = (path: string) =>
        execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-1', path])
          .toString()
          .match(/\d+(?=\||$)/g)
          ?.map(Number)
      const flat = join(root, 'flat.jpg'),
        wide = join(root, 'wide.png'),
        phone = join(root, 'phone.heic')
      await writeFile(wide, png(4000, 1000, [chunk('tEXt', text(secret))]))
      const small = (await cleanCopy(wide, root))!
      assert.deepEqual(size(small), [3072, 768])
      assert.equal(basename(small), 'wide.png')
      assert.equal((await readFile(small)).includes(secret), false)
      await writeFile(wide, png(40, 20))
      execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', wide, '--out', flat], { stdio: 'ignore' })
      const turned = join(root, 'turned.jpg')
      await writeFile(turned, withOrientation(cleanPicture(await readFile(flat))!.data, 6))
      const upright = (await cleanCopy(turned, root))!
      assert.deepEqual(size(upright), [20, 40])
      assert.equal(cleanPicture(await readFile(upright))!.orientation, 1)
      execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', turned, '--out', phone], { stdio: 'ignore' })
      if (!existsSync(phone)) return
      const converted = (await cleanCopy(phone, root))!
      assert.equal(basename(converted), 'phone.jpg')
      assert.deepEqual(size(converted), [20, 40])
      assert.equal(cleanPicture(await readFile(converted))!.kind, 'jpeg')
    }),
)
