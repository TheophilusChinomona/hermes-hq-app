// A message's words as they are read: no Markdown marks, each line on its own.
function readableLines(markdown: string) {
  let fenced = false
  return markdown.split(/\r\n?|\n/).flatMap((raw) => {
    if (/^\s*(?:`{3,}|~{3,})/.test(raw)) {
      fenced = !fenced
      return []
    }
    if (fenced) return [raw]
    if (/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/.test(raw)) return []
    const code: string[] = []
    const line = raw
      .replaceAll('\0', '')
      .replace(/^(\s*)[-*+]\s+/, '$1• ')
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s{0,3}(?:>\s?)+/, '')
      .replace(
        /(`+)(?!`)(.+?)(?<!`)\1(?!`)/g,
        (_, _ticks, words: string) => '\0' + (code.push(words) - 1) + '\0',
      )
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, words: string, url: string) =>
        words === url ? words : words + ' (' + url + ')',
      )
      .replace(/(\*\*|__)(?=\S)(.+?)\1/g, '$2')
      .replace(/(^|[^\w*])\*(?=\S)([^*]+?)\*(?!\w)/g, '$1$2')
      .replace(/(^|\W)_(?=\S)([^_]+?)_(?!\w)/g, '$1$2')
      .replace(/~~(.+?)~~/g, '$1')
    return [line.replace(/\0(\d+)\0/g, (_, i) => code[Number(i)])]
  })
}

export type ReplyQuote = { user: boolean; excerpt: string; markdown: string }
/** The quote a reply goes out under, as on the iPhone: the first two lines with words, 160 characters at most. A
 * selection is quoted whole. */
export function replyQuote(role: string, text: string, selection?: string): ReplyQuote | undefined {
  const lines = (selection === undefined ? readableLines(text) : selection.split(/\r\n?|\n/))
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return
  const user = role === 'user'
  let kept = lines
  if (selection === undefined) {
    kept = []
    let room = 160
    for (const line of lines.slice(0, 2)) {
      if (room <= 0) break
      const chars = Array.from(line)
      kept.push(chars.length > room ? chars.slice(0, room).join('').trim() + '…' : line)
      room -= chars.length
    }
    const last = kept.length - 1
    if (lines.length > kept.length && !kept[last].endsWith('…')) kept[last] += ' …'
  }
  return {
    user,
    excerpt: kept.join(' '),
    markdown: (user ? '> My earlier message:\n' : '') + kept.map((line) => '> ' + line).join('\n'),
  }
}
/** Hermes has no reply-to field, so the quote tells the Bot which message is meant. */
export const underQuote = (quote: ReplyQuote | undefined, text: string) =>
  !quote ? text : text.trim() ? quote.markdown + '\n\n' + text : quote.markdown
