// Links a program prints in the terminal. Its text is untrusted, so only plain web addresses
// open, and only after the person has read where they go.

const hidden = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\ufeff\u200b-\u200f\u2028-\u202e\u2060-\u2069]/
const web = /https?:\/\/[^\s"'<>`{}|\\^]+/gi

/** The address to open, or undefined when it isn't a plain web link. */
export function terminalLink(raw: string) {
  if (!raw || new TextEncoder().encode(raw).length > 4096 || hidden.test(raw)) return
  const url = URL.parse(raw)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname)
    return
  return url.href
}

/** Where a link goes, as shown before it opens: the host first, then the address. */
export function linkDestination(href: string) {
  return { host: new URL(href).hostname.slice(0, 120), full: href.slice(0, 300) }
}

const pairs = [
  ['(', ')'],
  ['[', ']'],
] as const
const count = (text: string, mark: string) => text.split(mark).length - 1
/** Drop the sentence's punctuation after a link, but keep brackets the address opened itself. */
function trimmed(text: string) {
  let value = text
  for (;;) {
    const next = value.replace(/[.,;:!?…]+$/, '')
    const pair = pairs.find(([open, close]) => next.endsWith(close) && count(next, close) > count(next, open))
    value = pair ? next.slice(0, -1) : next
    if (!pair) return value
  }
}

export function linksIn(text: string) {
  return [...text.matchAll(web)].flatMap((match) => {
    const value = trimmed(match[0])
    return terminalLink(value) ? [{ text: value, start: match.index, end: match.index + value.length }] : []
  })
}

type Cell = { getWidth(): number; getChars(): string }
type Line = { isWrapped: boolean; length: number; getCell(x: number): Cell | undefined }
type Buffer = { getLine(y: number): Line | undefined }
export type LinkRange = { text: string; start: { x: number; y: number }; end: { x: number; y: number } }

/** Links touching buffer line `y` (from 1), joined across the rows a long address wraps over. */
export function linksAt(buffer: Buffer, y: number): LinkRange[] {
  const reach = 60
  let first = y - 1,
    last = y - 1
  while (first > 0 && y - first < reach && buffer.getLine(first)?.isWrapped) first--
  while (last - y < reach && buffer.getLine(last + 1)?.isWrapped) last++
  let text = ''
  // One entry per character, because wide characters take two cells and some take several code units.
  const cells: { x: number; y: number }[] = []
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row)
    if (!line) break
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)
      if (!cell || !cell.getWidth()) continue
      const chars = cell.getChars() || ' '
      text += chars
      for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: row + 1 })
    }
  }
  return linksIn(text).flatMap((link) => {
    const start = cells[link.start],
      end = cells[link.end - 1]
    return start.y <= y && end.y >= y ? [{ text: link.text, start, end }] : []
  })
}
