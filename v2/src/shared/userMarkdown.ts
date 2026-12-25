// Your own message: bold, italic, strikethrough, inline code, links, quotes and fenced code
// are drawn. Headings, lists, tables and rules stay as you typed them, as on iPhone.
const limit = 200_000
const quoteLine = /^>(?:[ \t]|$)/

/** Whether a message has anything to format. The rest is drawn exactly as typed. */
export const hasMarkup = (text: string) =>
  text.length <= limit && (/[*_~`[]|http/.test(text) || text.split('\n').some((line) => quoteLine.test(line)))

function fenceOf(line: string) {
  const ticks = /^`{3,}/.exec(line)?.[0]
  if (ticks) return line.slice(ticks.length).includes('`') ? undefined : ticks
  return /^~{3,}/.exec(line)?.[0]
}
function escapeLine(line: string) {
  if (!line) return line
  if (
    /^(?:[-*_=]\s*)+$/.test(line) ||
    /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/.test(line) ||
    /^\[[^\]]+\]:/.test(line) ||
    /^[#>|:<]/.test(line) ||
    /^[-+*](?:[ \t]|$)/.test(line)
  )
    return '\\' + line
  return line.replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
}

/** The message with every line marker escaped, so only words within a line, quotes and fences are left to format. */
export function escapeBlocks(text: string) {
  let fence = ''
  return text
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((raw) => {
      const line = raw.trim()
      if (fence) {
        if (line.startsWith(fence) && !line.replaceAll(fence[0], '')) fence = ''
        return raw
      }
      if (quoteLine.test(raw)) return '> ' + escapeLine(raw.slice(1).trim())
      const opened = fenceOf(line)
      if (opened) {
        fence = opened
        return line
      }
      // Typed indentation stays, and never turns into a code block.
      const indent = /^[ \t]*/.exec(raw)![0].replaceAll('\t', '    ').length
      return ' '.repeat(indent) + escapeLine(line)
    })
    .join('\n')
}
