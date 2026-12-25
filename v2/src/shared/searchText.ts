// Compare the words people see. Keep the original UTF-16 offsets for DOM Range,
// including decomposed accents and multi-code-point emoji.
export function searchText(text: string) {
  return text.normalize('NFD').replace(/(?=\p{M})\p{Diacritic}/gu, '').normalize('NFC')
    .toLowerCase().replaceAll('ς','σ').replaceAll('ß','ss')
}
type Span = { from: number; to: number }
let segmenter: Intl.Segmenter | undefined

export function searchRanges(source: string, query: string, firstOnly = false) {
  const hits: Span[] = []
  const word = searchText(query)
  if (!word) return hits
  const haystack = searchText(source)
  for (let i = haystack.indexOf(word); i !== -1; i = haystack.indexOf(word, i + word.length)) {
    hits.push({ from:i, to:i+word.length })
    if (firstOnly) break
  }
  if (!hits.length || /^[\x00-\x7f]*$/.test(source)) return hits

  // Map just the matching positions, without allocating an index per character.
  segmenter ??= new Intl.Segmenter(undefined, {granularity:'grapheme'})
  let offset = 0, index = 0, from = 0
  const ranges: Span[] = []
  for (const part of segmenter.segment(source)) {
    const end = offset + searchText(part.segment).length
    while (index < hits.length && hits[index].from < end) {
      const hit = hits[index]
      if (hit.from >= offset) from = part.index
      if (hit.to > end) break
      const to = part.index + part.segment.length
      const previous = ranges.at(-1)
      if (previous && from < previous.to) previous.to = to
      else ranges.push({from, to})
      index++
    }
    if (index === hits.length) break
    offset = end
  }
  return ranges
}

/** Every word's matches as one ordered list. Overlapping words join into one mark. */
export function wordRanges(source: string, words: string[]) {
  const spans: Span[] = []
  for (const { from, to } of words.flatMap((word) => searchRanges(source, word)).sort((a, b) => a.from - b.from)) {
    const last = spans.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else spans.push({ from, to })
  }
  return spans
}

/** Which result Return opens on its own: the one called exactly what was typed, else the first. */
export function startRow(hits: { name: string; exact?: boolean }[], q: string) {
  if (!q || hits[0]?.exact) return 0
  return Math.max(0, hits.findIndex((hit) => searchText(hit.name) === q))
}
