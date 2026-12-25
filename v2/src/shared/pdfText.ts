// Find in a PDF. A page's words arrive as separate pieces in reading order.
export type PagePiece = { str: string; hasEOL?: boolean }
export type PageText = { text: string; starts: number[]; pieces: number[] }
export type PDFMatch = { page: number; start: number; end: number }

// Each character keeps its place, so a match can be mapped back to its piece.
const fold = (value: string) =>
  Array.from({ length: value.length }, (_, i) => {
    const letter = value[i]
    if (/\s/.test(letter)) return ' '
    const small = letter.toLocaleLowerCase()
    return small.length === 1 ? small : letter
  }).join('')

export function pageText(pieces: PagePiece[]): PageText {
  let text = ''
  const starts: number[] = [],
    lengths: number[] = []
  for (const { str, hasEOL } of pieces) {
    starts.push(text.length)
    lengths.push(str.length)
    // The end of a line separates words that the page only wraps.
    text += fold(str) + (hasEOL && !/\s$/.test(str) ? ' ' : '')
  }
  return { text, starts, pieces: lengths }
}

export const matchLimit = 2000
export function pdfMatches(pages: (PageText | undefined)[], query: string): PDFMatch[] {
  const wanted = fold(query.trim()).replace(/ +/g, ' ')
  const found: PDFMatch[] = []
  if (!wanted) return found
  for (const [page, value] of pages.entries()) {
    if (!value) continue
    for (let at = value.text.indexOf(wanted); at >= 0; at = value.text.indexOf(wanted, at + wanted.length)) {
      found.push({ page, start: at, end: at + wanted.length })
      if (found.length >= matchLimit) return found
    }
  }
  return found
}

/** Where a match sits in the page's pieces: which piece, and from which character to which. */
export function matchParts({ starts, pieces }: PageText, { start, end }: Pick<PDFMatch, 'start' | 'end'>) {
  const parts: { piece: number; from: number; to: number }[] = []
  for (let i = 0; i < starts.length && starts[i] < end; i++) {
    const from = Math.max(0, start - starts[i]),
      to = Math.min(pieces[i], end - starts[i])
    if (from < to) parts.push({ piece: i, from, to })
  }
  return parts
}

export const pdfZoom = { min: 0.5, max: 4, step: 0.25 }
export const zoomTo = (value: number) =>
  Math.min(pdfZoom.max, Math.max(pdfZoom.min, Math.round(value * 100) / 100))
/** A typed page number, or nothing when the document has no such page. */
export function pageNumber(value: string, count: number) {
  const n = /^\s*\d{1,6}\s*$/.test(value) ? Number(value) : NaN
  return n >= 1 && n <= count ? n : undefined
}
