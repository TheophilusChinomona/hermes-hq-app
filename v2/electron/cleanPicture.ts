// Removes what a camera writes into a picture: where and when it was taken, the camera, and any note. The pixels, the
// color profile and the way up stay. The bytes of the picture itself are copied, never encoded again.
export type PictureKind = 'jpeg' | 'png' | 'webp'
export type CleanPicture = {
  kind: PictureKind
  data: Buffer
  /** Nothing had to go, so the original file can be sent as it is. */
  unchanged: boolean
  width: number
  height: number
  /** 1 to 8, as cameras write it. Anything but 1 has to be turned to look right. */
  orientation: number
  animated: boolean
}

const damaged = () => Error('damaged picture')
/** The way up from an Exif block that starts with its TIFF header. */
function exifOrientation(tiff: Buffer) {
  try {
    const little = tiff.toString('latin1', 0, 2) === 'II'
    const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
    const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at))
    const start = u32(4)
    for (let i = 0; i < u16(start); i++) {
      const at = start + 2 + i * 12
      if (u16(at) !== 0x0112) continue
      const value = u16(at + 8)
      return value >= 1 && value <= 8 ? value : 1
    }
  } catch {
    // A damaged block says nothing. It is removed either way.
  }
  return 1
}

const exifMark = Buffer.from('Exif\0\0', 'latin1')
const iccMark = Buffer.from('ICC_PROFILE\0', 'latin1')
function jpeg(data: Buffer): CleanPicture {
  const parts: Buffer[] = [data.subarray(0, 2)]
  let at = 2,
    width = 0,
    height = 0,
    orientation = 1,
    removed = false
  for (;;) {
    if (data[at] !== 0xff) throw damaged()
    while (data[at + 1] === 0xff) at++
    const marker = data[at + 1]
    if (marker === undefined) throw damaged()
    if (marker === 0xd9) {
      parts.push(Buffer.from([0xff, 0xd9]))
      // Phones append a second picture with its own location here.
      if (at + 2 < data.length) removed = true
      break
    }
    const length = data.readUInt16BE(at + 2)
    const end = at + 2 + length
    if (length < 2 || end > data.length) throw damaged()
    const body = data.subarray(at + 4, end)
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (frame) {
      height = body.readUInt16BE(1)
      width = body.readUInt16BE(3)
    }
    if (marker === 0xe1 && body.subarray(0, 6).equals(exifMark))
      orientation = exifOrientation(body.subarray(6))
    const note = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)
    // JFIF, the color profile and Adobe's color transform change how the picture is drawn.
    const drawn =
      marker === 0xe0
        ? body.toString('latin1', 0, 5) === 'JFIF\0'
        : marker === 0xe2
          ? body.subarray(0, 12).equals(iccMark)
          : marker === 0xee
    if (note && !drawn) removed = true
    else parts.push(data.subarray(at, end))
    at = end
    if (marker !== 0xda) continue
    // The scan runs to the next marker. Inside it, FF is followed by 00 or a restart marker.
    const start = at
    for (;;) {
      at = data.indexOf(0xff, at)
      if (at < 0 || at + 1 >= data.length) throw damaged()
      const next = data[at + 1]
      if (next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break
      at += next === 0xff ? 1 : 2
    }
    parts.push(data.subarray(start, at))
  }
  if (!width || !height) throw damaged()
  return {
    kind: 'jpeg',
    data: Buffer.concat(parts),
    unchanged: !removed,
    width,
    height,
    orientation,
    animated: false,
  }
}

const pngDrawn = new Set([
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'pHYs',
  'tRNS',
  'bKGD',
  'cICP',
  'mDCV',
  'cLLI',
  'acTL',
  'fcTL',
  'fdAT',
])
function png(data: Buffer): CleanPicture {
  const parts: Buffer[] = [data.subarray(0, 8)]
  let at = 8,
    orientation = 1,
    removed = false,
    animated = false
  for (;;) {
    if (at + 12 > data.length) throw damaged()
    const length = data.readUInt32BE(at)
    const type = data.toString('latin1', at + 4, at + 8)
    const end = at + 12 + length
    if (end > data.length) throw damaged()
    if (type === 'eXIf') orientation = exifOrientation(data.subarray(at + 8, end - 4))
    if (type === 'acTL') animated = true
    // Chunks named with a capital letter are the picture itself.
    if (/^[A-Z]/.test(type) || pngDrawn.has(type)) parts.push(data.subarray(at, end))
    else removed = true
    at = end
    if (type !== 'IEND') continue
    if (at < data.length) removed = true
    break
  }
  return {
    kind: 'png',
    data: Buffer.concat(parts),
    unchanged: !removed,
    orientation,
    animated,
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
  }
}

function webp(data: Buffer): CleanPicture {
  const parts: Buffer[] = []
  const end = Math.min(data.length, 8 + data.readUInt32LE(4))
  let at = 12,
    orientation = 1,
    removed = end < data.length,
    animated = false,
    width = 0,
    height = 0
  while (at + 8 <= end) {
    const type = data.toString('latin1', at, at + 4)
    const length = data.readUInt32LE(at + 4)
    const next = at + 8 + length + (length & 1)
    if (at + 8 + length > end) throw damaged()
    let chunk = data.subarray(at, Math.min(next, end))
    if (type === 'VP8X') {
      chunk = Buffer.from(chunk)
      if (chunk[8] & 0x0c) removed = true
      chunk[8] &= ~0x0c
      animated = !!(chunk[8] & 0x02)
      width = 1 + chunk.readUIntLE(12, 3)
      height = 1 + chunk.readUIntLE(15, 3)
    }
    if (type === 'EXIF') {
      const body = data.subarray(at + 8, at + 8 + length)
      orientation = exifOrientation(body.subarray(0, 6).equals(exifMark) ? body.subarray(6) : body)
    }
    if (['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ICCP', 'ANIM', 'ANMF'].includes(type)) parts.push(chunk)
    else removed = true
    at = next
  }
  if (!parts.length) throw damaged()
  const body = Buffer.concat(parts)
  const head = Buffer.from(data.subarray(0, 12))
  head.writeUInt32LE(4 + body.length, 4)
  return {
    kind: 'webp',
    data: Buffer.concat([head, body]),
    unchanged: !removed,
    orientation,
    animated,
    width,
    height,
  }
}

const pngHead = Buffer.from('89504e470d0a1a0a', 'hex')
/** Undefined when this is no JPEG, PNG or WebP, whatever its name says. Throws when it is one but cannot be read. */
export function cleanPicture(data: Buffer): CleanPicture | undefined {
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return jpeg(data)
  if (data.subarray(0, 8).equals(pngHead)) return png(data)
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return webp(data)
}

/** Keep a JPEG the right way up without its other notes, for a computer that cannot turn the pixels. */
export function withOrientation(data: Buffer, orientation: number) {
  const tiff = Buffer.from('4d4d002a00000008000101120003000000010000000000000000', 'hex')
  tiff.writeUInt16BE(orientation, 18)
  const body = Buffer.concat([exifMark, tiff])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([data.subarray(0, 2), head, body, data.subarray(2)])
}
