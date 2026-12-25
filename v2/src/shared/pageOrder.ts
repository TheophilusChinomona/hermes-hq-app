import { tileName, type Tile } from './tiles'
import type { Message } from './types'

// A Bot that changes its page hands the same file over again. The newest reply keeps its
// card, and the earlier ones fold to one line that says "Updated below".

function pages(message: Message) {
  if (message.role !== 'assistant' || message.update || !message.files?.length) return []
  return message.files.flatMap((file) => (file.mime === 'text/html' && file.path ? [file.path] : []))
}

const known = new WeakMap<readonly Message[], Map<string, string>>()

/** For each page in a chat, the id of the newest message that hands it over. */
export function latestPages(rows: readonly Message[]) {
  let latest = known.get(rows)
  if (!latest) {
    latest = new Map()
    for (const row of rows) for (const path of pages(row)) latest.set(path, row.id)
    known.set(rows, latest)
  }
  return latest
}

/** Whether a later message in the chat hands this page over again. */
export function updatedBelow(rows: readonly Message[], message: string, path: string) {
  const newest = latestPages(rows).get(path)
  return newest !== undefined && newest !== message && rows.some((row) => row.id === message)
}

const names: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
  nbsp: ' ',
  middot: '·',
  mdash: '—',
  ndash: '–',
}
const longest = 40

/** A page's own title as a short name on one line, or nothing when it has no words. */
export function pageTitle(html: string) {
  const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html.slice(0, 64_000))?.[1]
  let text = raw
    ?.replace(/&(amp|lt|gt|quot|#39|apos|nbsp|middot|mdash|ndash);/g, (_, name: string) => names[name])
    .trim()
    .replace(/\s+/g, ' ')
  if (text && /\.html?$/i.test(text)) {
    text = text.replace(/\.html?$/i, '').trim()
    // "revenue-week.html" as a title says no more than the file. Tidy it the way a tile's name is.
    if (text && !text.includes(' ')) text = tileName({ label: text } as Tile)
  }
  if (!text || !/[\p{L}\p{N}]/u.test(text)) return
  const chars = Array.from(text)
  if (chars.length <= longest) return text
  const cut = chars.slice(0, longest).join('')
  const word = cut.lastIndexOf(' ')
  return (word > 0 ? cut.slice(0, word) : cut).replace(/[ \-–—:·|,]+$/, '') + '…'
}
