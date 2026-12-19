// Inline code shows every character as written. Set it aside while `change` handles the formatting around it.
// A span may wrap onto the next line, but not past a blank line or into a new list item, heading, quote or table row.
const span = /(?<!`)(`+)(?!`)((?:.|\n(?!\s*\n|\s{0,3}(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\|)))+?)(?<!`)\1(?!`)/g
const unpadded = (code: string) => code.replace(/^ (.*\S.*) $/, '$1')

export function aroundCode(text: string, change: (text: string) => string, show = unpadded) {
  const code: string[] = []
  const marked = text
    .replace(/\0/g, '')
    .replace(span, (_, _ticks, words: string) => '\0' + (code.push(words.replace(/\n/g, ' ')) - 1) + '\0')
  return change(marked).replace(/\0(\d+)\0/g, (_, i: string) => show(code[Number(i)]))
}
