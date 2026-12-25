import { record } from '../../src/shared/identity'
import { safe, text } from './fields'

export function browserAddress(raw: unknown, display = false) {
  const s = text(raw)
  if (!s || s === 'about:blank') return 'about:blank'
  const url = URL.parse(s)
  if (
    !url ||
    url.username ||
    url.password ||
    !['http:', 'https:'].includes(url.protocol) ||
    s.length > 8192 ||
    /[\\\x00-\x1f]/.test(s)
  ) {
    if (display) return ''
    throw Error('Use an HTTP or HTTPS address without credentials.')
  }
  if (display) {
    url.hash = ''
    url.search = ''
    return safe(url.href, 2048)
  }
  return url.href
}
// The whole address, for the clipboard and the person’s own browser. It never goes to the renderer.
export function browserLink(raw: unknown) {
  try {
    const link = browserAddress(raw)
    return link === 'about:blank' ? '' : link
  } catch {
    return ''
  }
}
const dimension = (n: unknown) => typeof n === 'number' && n > 0 && n <= 16384 && Number.isFinite(n)
export function imageSize(bytes: Buffer) {
  let width = 0,
    height = 0
  if (
    bytes.length >= 24 &&
    bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    bytes.toString('ascii', 12, 16) === 'IHDR'
  ) {
    width = bytes.readUInt32BE(16)
    height = bytes.readUInt32BE(20)
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let i = 2
    while (i + 8 < bytes.length && bytes[i] === 255) {
      while (bytes[i] === 255) i++
      if (i + 7 >= bytes.length) return
      const code = bytes[i++]
      if (code === 218 || code === 217) break
      if (code === 1 || (code >= 208 && code <= 216)) continue
      const size = bytes.readUInt16BE(i)
      if (size < 2 || i + size > bytes.length) return
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(code)) {
        height = bytes.readUInt16BE(i + 3)
        width = bytes.readUInt16BE(i + 5)
        break
      }
      i += size
    }
  }
  if (dimension(width) && dimension(height) && width * height <= 24_000_000) return { width, height }
}
export function browserFrame(bytes: Buffer) {
  if (bytes.length < 6 || bytes.length > 8 * 1024 * 1024) return
  const n = bytes.readUInt32BE(0)
  if (n < 2 || n > 65536 || n + 4 >= bytes.length) return
  const data = bytes.subarray(4 + n)
  if (!imageSize(data)) return
  try {
    const meta = record(JSON.parse(bytes.toString('utf8', 4, 4 + n)))
    return {
      width: dimension(meta.cssWidth) ? Number(meta.cssWidth) : 1280,
      height: dimension(meta.cssHeight) ? Number(meta.cssHeight) : 720,
      url: meta.url ? browserAddress(meta.url, true) : '',
      link: meta.url ? browserLink(meta.url) : undefined,
      data: new Uint8Array(data),
    }
  } catch {
    return
  }
}
