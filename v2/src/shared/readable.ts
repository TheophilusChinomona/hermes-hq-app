import { folderParts } from './folderPath'
// A Bot often writes a list as one long paragraph: "Elm & Oak: …. Copper Kettle: …. To check: a; b; c." Shown as lines
// it can be read. Text that already has lines of its own is left alone. The same rules as the iPhone.

/** Markdown for a note. The same text when nothing reads better split. */
export function readable(text: string) {
  const clean = text.trim()
  if (clean.includes('\n') || clean.length <= 120) return clean
  const parts = sentences(clean)
  if (parts.filter((part) => label(part)).length >= 2)
    return parts
      .map((part) => {
        const name = label(part)
        return name ? '- **' + name + ':** ' + part.slice(name.length + 1).trim() : listed(part)
      })
      .join('\n')
  const lists = parts.map(listed)
  return lists.every((part, index) => part === parts[index]) ? clean : lists.join('\n\n')
}

// Cut only before a short "Name:", so initials and titles stay whole.
function sentences(text: string) {
  const out: string[] = []
  let from = 0
  for (let at = text.indexOf('. '); at >= 0; at = text.indexOf('. ', at + 1)) {
    if (at + 2 >= text.length || !label(text.slice(at + 2, at + 62))) continue
    out.push(text.slice(from, at + 1).trim())
    from = at + 2
  }
  const rest = text.slice(from).trim()
  return rest ? [...out, rest] : out
}

/** "Elm & Oak" in "Elm & Oak: 4 Example Road…": a capitalised name of up to five words. */
function label(sentence: string) {
  const colon = sentence.indexOf(': ')
  const head = colon < 0 ? '' : sentence.slice(0, colon)
  return /^[\p{Lu}\p{N}]/u.test(head) &&
    head.length <= 40 &&
    !/[.(,]/.test(head) &&
    head.split(' ').filter(Boolean).length <= 5
    ? head
    : ''
}

/** "To check: a; b; c." becomes its lead and a list of three or more. */
function listed(sentence: string) {
  const colon = sentence.indexOf(': ')
  if (colon < 0) return sentence
  const items = sentence
    .slice(colon + 2)
    .split('; ')
    .map((item) => item.trim())
  if (items.length < 3 || items.some((item) => !item || item.length > 160)) return sentence
  const last = items.length - 1
  return (
    sentence.slice(0, colon) +
    ':\n' +
    items.map((item, i) => '- ' + (i === last ? item.replace(/\.$/, '') : item)).join('\n')
  )
}

// A path in plain words opens its file. One already inside a link, code or an address stays as it is.
const path =
  /(^|[\s(“"'])((?:~|\/(?:Users|home|root|tmp|private|var|opt|srv|mnt|data|workspace))\/[^\s)”"'`<>\]]*[^\s)”"'`<>\].,;:!?]|[A-Za-z]:\\[^\s)”"'`<>\]]*[^\s)”"'`<>\].,;:!?])/g
export function linkPaths(markdown: string) {
  return markdown
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\))/)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(path, (whole, lead: string, file: string) => {
            const name = folderParts(file).at(-1)
            return name?.includes('.')
              ? lead +
                  '[' +
                  name.replace(/[\\[\]*_~]/g, '\\$&') +
                  '](' +
                  encodeURI(file).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29')) +
                  ')'
              : whole
          }),
    )
    .join('')
}
