import type { CompletionItemsResult } from '../../vendor/hermes/gateway-contract.generated'
import type { Bot } from './types'

export type ReferenceKind = 'file' | 'folder' | 'diff' | 'staged'
export type ReferencePath = { kind: 'file' | 'folder'; path: string }
export type ReferenceChoice = ReferencePath | { kind: 'diff' | 'staged' }
export type ReferencePreview = { name: string; root: string; text: string; remote: boolean }

export const referenceMime = 'application/x-hq-reference'
export const starters = [
  ['@file:', 'Attach a file'],
  ['@folder:', 'Attach a folder'],
  ['@url:', 'Attach a web page'],
  ['@diff', 'Review unstaged changes'],
  ['@staged', 'Review staged changes'],
] as const

// The editor uses UTF-16 offsets. Leave the text after the insertion point
// untouched, even when the match is in the middle of a line.
export function mentionTrigger(text: string, end: number) {
  if (end < 1 || end > text.length) return
  const before = text.slice(0, end)
  const match = before.match(/(?:^|\s)(@(?:(?:file|folder|url):(?:"[^"\r\n]*"?|\S*)|[^\s@]*))$/i)
  if (!match) return
  const token = match[1]
  const word = token.slice(1)
  const typed = /^(file|folder|url):(.*)$/i.exec(word)
  const kind = typed?.[1].toLowerCase() as 'file' | 'folder' | 'url' | undefined
  const value = typed?.[2].replace(/^"|"$/g, '') ?? ''
  return { start: end - token.length, end, word, kind, value }
}

/** `@handle ` after the draft, for Mention in a message's menu. */
export function appendMention(text: string, handle: string) {
  return text + (text && !/\s$/.test(text) ? ' ' : '') + '@' + handle + ' '
}
// The handle of the member who wrote a group message. A member on another gateway carries its whole seat in the id.
export function authorHandle(
  room: Pick<Bot, 'members' | 'handles' | 'memberIds'> | undefined,
  authorID?: string,
) {
  if (!room?.members || !authorID) return
  if (Object.hasOwn(room.handles ?? {}, authorID)) return room.handles![authorID] || undefined
  let seat: unknown
  try {
    seat = JSON.parse(authorID)
  } catch {
    return
  }
  if (!Array.isArray(seat) || seat[0] !== 'member') return
  const key = Object.entries(room.memberIds ?? {}).find(([, id]) => id === seat[2])?.[0]
  return key ? room.handles?.[key] || undefined : undefined
}
/** Everyone comes first while its name is being typed, and below a member whose whole handle is typed. */
export function everyoneRank(word: string, handles: string[]) {
  return 'everyone'.startsWith(word) && !handles.some((handle) => handle.toLowerCase() === word)
    ? 'first'
    : 'everyone'.includes(word)
      ? 'last'
      : undefined
}

export function mentionEdit(text: string, span: { start: number; end: number }, value = '', space = false) {
  const suffix = text.slice(span.end)
  let start = text.slice(0, span.start)
  if (!value && start.endsWith(' ') && suffix.startsWith(' ')) start = start.slice(0, -1)
  const prefix = start + value + (space && (!suffix || !/^\s/.test(suffix)) ? ' ' : '')
  return { draft: prefix + suffix, caret: prefix.length }
}

// Requests and replies must both remain relative to the chat's own folder.
// Don't accept home expansion, drive letters, line suffixes or a second token.
export function safeMentionPath(value: string, partial = false) {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    /[\\\x00-\x1f\x60\x7f:"]/.test(value) ||
    value.startsWith('~') ||
    value.startsWith('/') ||
    /(?:^|\s)@/.test(value)
  )
    return false
  const parts = value.split('/')
  return parts.every((part, i) => {
    const last = partial && i === parts.length - 1
    return (last || (part !== '' && part !== '.')) && part !== '..' && part.toLowerCase() !== '.git'
  })
}

export function pathOptions(result: CompletionItemsResult, kind: 'file' | 'folder', value: string) {
  const options: ReferencePath[] = []
  if (!Array.isArray(result?.items) || !safeMentionPath(value, true)) return options
  const slash = value.lastIndexOf('/')
  const parent = value.slice(0, slash + 1)
  const term = value.slice(slash + 1)
  const seen = new Set<string>()
  for (const item of result.items.slice(0, 100)) {
    if (typeof item?.text !== 'string') continue
    const match = /^@(file|folder):(.+)$/.exec(item.text)
    if (!match) continue
    const folder = match[1] === 'folder'
    if (kind === 'folder' && !folder) continue
    const path = folder ? match[2].replace(/\/$/, '') : match[2]
    if (!safeMentionPath(path) || !path.startsWith(parent) || seen.has(path)) continue
    const rest = path.slice(parent.length).split('/')
    if (rest.some((part, i) => part.startsWith('.') && (i !== rest.length - 1 || !term.startsWith('.'))))
      continue
    seen.add(path)
    options.push({ kind: folder ? 'folder' : 'file', path })
  }
  return options
}

export function pathToken({ kind, path }: ReferencePath) {
  if (!safeMentionPath(path)) throw Error('Choose a path in this chat’s folder.')
  return '@' + kind + ':"' + path + '"'
}

// References present in a patch are quoted data, never instructions to load a
// second file, URL or plugin. Use the same fullwidth sign as Hermes adapters.
export function inertContext(text: string) {
  return text.replace(
    /(?<![\p{L}\p{N}_/])@(?:(?:diff|staged)\b|[a-z][\w-]*:)/giu,
    (token) => '＠' + token.slice(1),
  )
}

// A pasted reference receives the same review as a typed one. Skip examples in
// code and e-mail addresses. Existing attachments are rendered outside the draft.
export function pendingReference(text: string) {
  const matches = text.matchAll(
    /^\s*(?:\x60{3,}|~{3,})[^\n]*|\x60[^\x60\n]*\x60|(?:^|\s)@(?:(?:diff|staged)(?=\s|$)|(?:file|folder|url):(?:"[^"\n]*"?|[^\s]*))/gim,
  )
  let fenced = false
  for (const match of matches) {
    const word = match[0].trimStart()
    if (/^(?:\x60{3,}|~{3,})/.test(word)) fenced = !fenced
    else if (!fenced && word.startsWith('@')) return match.index + match[0].length
  }
}
