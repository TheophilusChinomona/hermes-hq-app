import type { default as Reader } from 'jsqr'

type Detector = { detect(image: ImageBitmap): Promise<{ rawValue: string }[]> }
// macOS reads the code with its own Vision framework. Windows has no reader, so HQ brings one. Nothing leaves this
// computer either way.
const Detect = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => Detector })
  .BarcodeDetector

type Pixels = { data: Uint8ClampedArray; width: number; height: number }
function part({ data, width }: Pixels, left: number, top: number, wide: number, high: number): Pixels {
  const piece = new Uint8ClampedArray(wide * high * 4)
  for (let y = 0; y < high; y++) {
    const from = ((top + y) * width + left) * 4
    piece.set(data.subarray(from, from + wide * 4), y * wide * 4)
  }
  return { data: piece, width: wide, height: high }
}
/** What each code in a picture says. The reader takes one at a time and mixes up neighbors, so thirds and halves of
 * the picture get a look of their own. */
export function codesIn(read: typeof Reader, picture: Pixels) {
  const { width, height } = picture
  const [wide, high] = [Math.ceil(width / 3), Math.ceil(height / 3)]
  const pieces = [picture]
  if (wide > 60) for (const at of [0, 1, 2]) pieces.push(part(picture, Math.min(at * wide, width - wide), 0, wide, height))
  if (high > 60) for (const at of [0, 1, 2]) pieces.push(part(picture, 0, Math.min(at * high, height - high), width, high))
  const halves = [[0, 0, width >> 1, height], [width >> 1, 0, width >> 1, height],
    [0, 0, width, height >> 1], [0, height >> 1, width, height >> 1]]
  for (const [x, y, w, h] of halves) if (w > 60 && h > 60) pieces.push(part(picture, x, y, w, h))
  return [...new Set(pieces.flatMap((piece) => read(piece.data, piece.width, piece.height)?.data || []))]
}

/** What each QR code in a picture says. */
export async function readQRCodes(bitmap: ImageBitmap): Promise<string[]> {
  if (Detect) return (await new Detect({ formats: ['qr_code'] }).detect(bitmap)).map((code) => code.rawValue)
  const { default: read } = await import('jsqr')
  // A small code on a large screen needs every pixel. A photo reads better, and faster, when it is smaller.
  const longest = Math.max(bitmap.width, bitmap.height)
  for (const size of new Set([Math.min(longest, 1200), Math.min(longest, 4000), Math.min(longest, 600)])) {
    const width = Math.max(1, Math.round((bitmap.width * size) / longest))
    const height = Math.max(1, Math.round((bitmap.height * size) / longest))
    const paper = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
    if (!paper) throw Error()
    // A clear background counts as white, as it looks on paper.
    paper.fillStyle = '#fff'
    paper.fillRect(0, 0, width, height)
    paper.drawImage(bitmap, 0, 0, width, height)
    const found = codesIn(read, paper.getImageData(0, 0, width, height))
    if (found.length) return found
  }
  return []
}
