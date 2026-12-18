import type { Message, Attachment } from '../src/shared/types'
import { maskSecrets } from '../src/shared/maskSecrets'

// HQ's HQT3…7 cache is a little-endian, length-prefixed stream. Walk every
// field even when the desktop deliberately excludes it from the offline copy.
// Never issue file grants or enable tools from an imported transcript.
const invalid = () => Error('This cached conversation is damaged or from an unsupported version.')
class Cursor {
  at = 4
  private decoder = new TextDecoder('utf-8', { fatal: true })
  constructor(readonly b: Buffer) {}
  byte() {
    if (this.at >= this.b.length) throw invalid()
    return this.b[this.at++]
  }
  take(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || n > this.b.length - this.at) throw invalid()
    const from = this.at
    this.at += n
    return this.b.subarray(from, this.at)
  }
  number() {
    const n = this.take(8).readDoubleLE()
    if (!Number.isFinite(n)) throw invalid()
    return n
  }
  integer() {
    let x = 0
    for (let i = 0; i < 10; i++) {
      const byte = this.byte()
      x += (byte & 127) * 2 ** (7 * i)
      if (byte < 128 && Number.isSafeInteger(x)) return x
    }
    throw invalid()
  }
  count(max: number) {
    const n = this.integer()
    if (n > max || n > this.b.length - this.at) throw invalid()
    return n
  }
  bool() {
    const b = this.byte()
    if (b > 1) throw invalid()
    return b === 1
  }
  text() {
    return this.decoder.decode(this.take(this.count(8 * 1024 * 1024)))
  }
  skip() {
    this.take(this.count(8 * 1024 * 1024))
  }
  optional() {
    if (this.bool()) this.skip()
  }
  int() {
    if (this.bool()) this.integer()
  }
  date() {
    return this.bool() ? this.number() : 0
  }
  refs() {
    for (let n = this.count(10000); n; n--) this.skip()
  }
  meta(hasLast: boolean, id: string) {
    if (!this.bool()) return
    this.integer()
    this.refs()
    this.bool()
    this.byte()
    this.optional()
    this.int()
    for (let n = this.count(10000); n; n--) {
      this.skip()
      for (let i = 0; i < 6; i++) this.optional()
      this.int()
      this.optional()
      this.optional()
      const flags = this.byte()
      if (this.bool()) {
        this.optional()
        this.int()
        this.int()
        this.byte()
        this.bool()
        this.refs()
      }
      if (flags & 4) {
        this.skip()
        if (flags & 16) this.number()
      }
    }
    const files: Attachment[] = []
    for (let n = this.count(64); n; n--) {
      this.byte()
      const type = this.byte()
      if (type > 3) throw invalid()
      if (type !== 3) this.skip()
      const name = this.text()
      this.int()
      this.int()
      const size = this.bool() ? Math.floor(this.integer() / 2) : 0
      files.push({
        id: 'cached:' + id + ':' + n,
        name: maskSecrets(name).slice(0, 180),
        mime: 'application/octet-stream',
        bytes: size,
        cached: true,
      })
    }
    if (hasLast) this.int()
    return files.length ? files : undefined
  }
}
export function hqTranscript(bytes: Buffer) {
  const magic = bytes.toString('ascii', 0, 4)
  if (!/^HQT[3-7]$/.test(magic)) throw invalid()
  const cursor = new Cursor(bytes)
  const savedAt = cursor.number() * 1000
  const state = cursor.byte()
  const rows: Message[] = []
  for (let n = cursor.count(10000); n; n--) {
    const id = cursor.text().slice(0, 512)
    const role = cursor.byte()
    const time = cursor.date() * 1000
    cursor.int()
    const flags = cursor.byte()
    cursor.optional()
    if (flags & 4) cursor.optional()
    if (flags & 16) cursor.number()
    if (flags & 2) {
      for (let i = cursor.count(4096); i; i--) {
        cursor.skip()
        cursor.skip()
        cursor.date()
      }
      cursor.int()
    }
    const segments: string[] = []
    for (let i = cursor.count(20000); i; i--) {
      const part = cursor.byte()
      if (part === 0) segments.push(cursor.text())
      else if (part === 1) cursor.skip()
      else if (part === 2) {
        cursor.skip()
        cursor.skip()
        cursor.skip()
        cursor.optional()
        cursor.optional()
        const tool = cursor.byte()
        cursor.date()
        if (tool & 128) cursor.optional()
      } else throw invalid()
    }
    const files = cursor.meta(magic !== 'HQT3' && magic !== 'HQT4', id)
    const text = maskSecrets(segments.join('\n'))
    if (role < 2 && (text || files))
      rows.push({ id, role: role === 0 ? 'user' : 'assistant', time, text, files, protectedTurn: true })
  }
  if (cursor.at !== bytes.length) throw invalid()
  return { savedAt, partial: !!(state & 3), rows }
}
