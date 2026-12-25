// What a question about a page or file, and a page's own hermes.send, put in
// the chat. The wording matches HQ on iPhone, so either app reads the same.

/** Model-only words around a visible message, or a prompt a page sent itself. */
export type PageRequest = { request: string; hidden?: boolean }
type Point = {
  selector?: string
  text?: string
  words?: boolean
  role?: string
  position?: string
  tag?: string
  version?: number
}

const parts: Record<string, string> = {
  P: 'Paragraph',
  BUTTON: 'Button',
  A: 'Link',
  IMG: 'Picture',
  SVG: 'Chart',
  CANVAS: 'Chart',
  TABLE: 'Table',
  TR: 'Row',
  TD: 'Cell',
  TH: 'Column',
  LI: 'List item',
  UL: 'List',
  OL: 'List',
  INPUT: 'Field',
  TEXTAREA: 'Field',
  SELECT: 'Menu',
  LABEL: 'Label',
  SECTION: 'Section',
  ARTICLE: 'Section',
  HEADER: 'Header',
  FOOTER: 'Footer',
  FORM: 'Form',
  BLOCKQUOTE: 'Quote',
  PRE: 'Code',
  CODE: 'Code',
  FIGURE: 'Figure',
  VIDEO: 'Video',
  NAV: 'Menu bar',
  SPAN: 'Text',
  STRONG: 'Text',
  EM: 'Text',
  B: 'Text',
  I: 'Text',
  SMALL: 'Text',
}
export function partLabel(tag = '', role?: string | null) {
  const name = tag.toUpperCase()
  return /^H[1-6]$/.test(name)
    ? 'Heading'
    : role === 'button'
      ? 'Button'
      : Object.hasOwn(parts, name)
        ? parts[name]
        : 'Part'
}

export function askMessage(ask: {
  question: string
  file: string
  path?: string
  page?: boolean
  point?: Point
}): { text: string; request: string } {
  const { file, page, point } = ask
  const question = ask.question.trim()
  const path = ask.path && ask.path !== file ? `\n(File path: ${ask.path})` : ''
  const version = point?.version ? `\n(Looking at saved version ${point.version}.)` : ''
  if (point?.selector) {
    const label = point.words ? 'words' : partLabel(point.tag, point.role).toLowerCase()
    const words = point.text?.trim().slice(0, 300)
    const text = `On ${file}, about the ${label}${words ? ` “${words}”` : ''}:\n${question}`
    return {
      text,
      request: `${text}${path}\n(In the page’s markup: ${point.selector})${version}\nChange the page’s file in place.`,
    }
  }
  const text = `On ${file}:\n${question}`
  return {
    text,
    request:
      text + path + version + (page ? '\nIf this asks to change the page, update the file in place.' : ''),
  }
}

export type PageSendError =
  'empty' | 'refused' | 'too_long' | 'busy' | 'throttled' | 'declined' | 'undelivered'
export type PageSendResult = { ok: true } | { ok: false; error: PageSendError }

export const pagePromptLimit = 500
export const pageSendGap = 1000
const hiddenEdge = /^[\s\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/
const joiner =
  /(?<=[\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])[\u200c\u200d](?=[\p{L}\p{Extended_Pictographic}])/gu
const wireMarker =
  /^\s*\[(?:hermes hq |system[:\]]|system note:|runtime note:|tool(?: result)?:|developer:|assistant:)/i

// A page can only ask in plain words. Anything that could read as an approval,
// a command, a file reference or an unseen instruction is refused, never cut.
// Joiners inside a word stay: emoji families and Persian are spelled with them.
export function pagePrompt(value: unknown): { text: string } | { error: PageSendError } {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text.replace(hiddenEdge, '')) return { error: 'empty' }
  if ([...text].length > pagePromptLimit) return { error: 'too_long' }
  // Read without the joiners, so they cannot break up a marker either.
  const plain = text.replace(joiner, '')
  if (/[\p{Cf}\x00-\x08\x0b-\x1f\x7f]/u.test(plain)) return { error: 'refused' }
  for (const line of plain.split('\n'))
    if (wireMarker.test(line) || /^\s*\//.test(line) || /(?:^|\s)@(?:file|image|folder|url):/i.test(line))
      return { error: 'refused' }
  return { text }
}

// Renderer input: the bubble must always be the start of what the Bot reads,
// and a hidden turn may carry only a prompt a page was allowed to send.
export function checkPageRequest(text: string, page: unknown): PageRequest | undefined {
  if (page === undefined) return
  const { request, hidden } = (page ?? {}) as PageRequest
  if (typeof request !== 'string' || request.length > 20_000)
    throw Error('Review this message before sending it.')
  if (hidden === true) {
    const prompt = pagePrompt(text)
    if ('error' in prompt || prompt.text !== text || request !== text)
      throw Error('This page can’t send that message.')
    return { request, hidden: true }
  }
  if (!text.trim() || !request.startsWith(text)) throw Error('Review this message before sending it.')
  return { request }
}
