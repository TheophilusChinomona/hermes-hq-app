import { absoluteFolder, climbs, joinFolder } from './folderPath'
import { isLoopbackHost, isLocalModelAPI } from './browser'
import { editTools, plainDiff } from './changedFiles'
import { record, string } from './identity'
import type { Message } from './types'

/** A page a finished tool opened or made. Finding one never contacts a server or opens a file. Same rules as the iPhone. */
export type PreviewSuggestion = { kind: 'web' | 'html'; target: string }
export const maxPreviews = 4

export const previewLabel = ({ kind, target }: PreviewSuggestion) =>
  kind === 'web' ? target.replace(/^http:\/\//, '') : target.split(/[\\/]/).at(-1)!

const ignored = new Set([
  'read_file',
  'list_files',
  'search_files',
  'web_search',
  'web_extract',
  'session_search',
  'session_search_recall',
  'drive_preview',
  'annotate_preview',
  'gui_tour',
  'browser_vault',
])
// A URL by itself is not evidence of a page. Be conservative about what counts as starting a server.
const serverCommand =
  /(?:^|&&|;)[ \t]*(?:exec[ \t]+)?(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:run[ \t]+)?(?:dev|start|serve|preview)\b|(?:npx[ \t]+)?(?:vite|next[ \t]+dev|http-server|serve|uvicorn|flask[ \t]+run)\b|python(?:3(?:\.\d+)?)?[ \t]+-m[ \t]+(?:http\.server|uvicorn|flask)\b)/m
const announcement =
  /^\s*(?:[➜>*-]\s*)?(?:local\s*:|(?:server\s+|uvicorn\s+)?(?:listening|running|serving|available|started|ready)\s+(?:on|at)\s*:?)\s*(https?:\/\/[^\s<>"'`\x00-\x1f]+)/i
const ansi = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g

function parse(raw: string): PreviewSuggestion | undefined {
  const text = raw.trim()
  if (!text || raw.length > 4096 || /[…\x00-\x1f\x7f-\x9f]/.test(text)) return
  let path = text
  if (text.includes('://')) {
    if (text.includes('\\')) return
    const url = URL.parse(text)
    if (!url || url.username || url.password) return
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (
        /\s/.test(text) ||
        !isLoopbackHost(url.hostname) ||
        url.port === '0' ||
        url.port === '9222' ||
        isLocalModelAPI(url.href)
      )
        return
      // Browser control endpoints are not pages.
      if (['json', 'devtools'].includes(url.pathname.toLowerCase().split('/').filter(Boolean)[0])) return
      return { kind: 'web', target: url.href }
    }
    if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost')) return
    try {
      path = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, '')
    } catch {
      return
    }
  }
  if (path.startsWith('//') || /[:\x00-\x1f]/.test(path.replace(/^[a-z]:[\\/]/i, '')) || !/\.html?$/i.test(path)) return
  return { kind: 'html', target: path }
}

/** Joined to the chat's folder, never to this app's own. */
function place(path: string, folder?: string) {
  if (/^[a-z]:[\\/]/i.test(path)) return climbs(path) ? undefined : path
  if (folder && !folder.startsWith('/') && absoluteFolder(folder)) {
    const parts = path.split(/[\\/]/).filter((part) => part && part !== '.')
    return /^[~\\/]/.test(path) || parts.includes('..') ? undefined : joinFolder(folder, ...parts)
  }
  if (path.includes('\\')) return
  if (/^~?\//.test(path)) return path.split('/').includes('..') ? undefined : path
  if (!folder || !/^~?\//.test(folder)) return
  const parts = folder.replace(/\/+$/, '').split('/')
  for (const part of path.split('/')) {
    if (part === '..') return
    if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

function startsServer(tool: string, args: Record<string, unknown>) {
  // A polling result may be the first time a background server announces its address.
  if (tool === 'process' || tool === 'process_manage')
    return ['poll', 'log', 'wait'].includes(string(args.action))
  const command = string(args.command)
  if (tool !== 'terminal' || !command || command.length > 8192 || command.includes('<<')) return false
  // Drop quoted words, comments and escapes. An unclear launch can still be opened on purpose.
  let plain = '',
    quote = '',
    escaped = false,
    comment = false
  for (const c of command) {
    if (comment) {
      if (c === '\n') {
        comment = false
        plain += c
      }
    } else if (escaped) {
      escaped = false
      plain += ' '
    } else if (c === '\\' && quote !== "'") {
      escaped = true
      plain += ' '
    } else if (quote) {
      if (c === quote) quote = ''
      plain += ' '
    } else if (c === "'" || c === '"') {
      quote = c
      plain += ' '
    } else if (c === '#') comment = true
    else plain += c
  }
  return !quote && !escaped && serverCommand.test(plain)
}

function json(text?: string): unknown {
  if (!text || text.length > 262144) return
  try {
    return JSON.parse(text)
  } catch {
    return
  }
}

/** What one finished tool call offers, oldest first. */
export function toolPreviews(
  call: Pick<
    Message,
    | 'role'
    | 'name'
    | 'args'
    | 'result'
    | 'inlineDiff'
    | 'pending'
    | 'toolFailed'
    | 'stopped'
    | 'outcomeUnavailable'
    | 'outputWarning'
  >,
): PreviewSuggestion[] {
  const tool = call.name ?? ''
  if (
    call.role !== 'tool' ||
    !tool ||
    call.pending ||
    call.toolFailed ||
    call.stopped ||
    call.outcomeUnavailable ||
    call.outputWarning ||
    ignored.has(tool)
  )
    return []
  const args = record(json(call.args))
  if (tool === 'desktop_preview' && args.action !== 'open') return []
  const raw = call.result
  const parsed = json(raw)
  const result = record(parsed)
  if (
    (!raw && !call.inlineDiff) ||
    parsed === false ||
    parsed === null ||
    result.success === false ||
    result.ok === false ||
    (result.exit_code !== undefined && result.exit_code !== 0)
  )
    return []
  const found: PreviewSuggestion[] = []
  const add = (value: unknown) => {
    const item = typeof value === 'string' ? parse(value) : undefined
    if (!item || found.some((old) => old.target === item.target)) return
    found.push(item)
    if (found.length > maxPreviews) found.shift()
  }
  const names = editTools.has(tool) || tool === 'desktop_preview' || tool === 'browser_navigate'
  for (const source of names ? [args, result] : tool === 'dev_server' ? [result] : [])
    for (const key of ['url', 'preview', 'target', 'path', 'file_path', 'file', 'filepath', 'target_file'])
      add(source[key])
  if (!found.length && editTools.has(tool) && call.inlineDiff)
    add(/^\+\+\+ (?!\/dev\/null)(?:b\/)?([^\t\n]+)/m.exec(plainDiff(call.inlineDiff))?.[1])
  if (startsServer(tool, args)) {
    const output =
      ([result.stdout, result.output].find((value) => typeof value === 'string') as string | undefined) ??
      (parsed === undefined ? raw : '')
    if (output && output.length <= 8192)
      for (const line of output.replace(ansi, '').split(/\r?\n/))
        add(announcement.exec(line)?.[1].replace(/[.,;)}>]+$/, ''))
  }
  return found
}

/** HTML files the finished call wrote, where they really are. */
export const madePages = (call: Message, folder?: string) =>
  toolPreviews(call).flatMap(({ kind, target }) => (kind === 'html' ? (place(target, folder) ?? []) : []))

// Rows keep their identity between updates, so a finished call is read once.
const read = new WeakMap<Message, PreviewSuggestion[]>()
/** The newest pages of this chat, newest first. */
export function recentPreviews(
  rows: Message[],
  folder: string | undefined,
  loopback: boolean | ((url: string) => boolean),
): PreviewSuggestion[] {
  const items: PreviewSuggestion[] = []
  for (let i = rows.length - 1, messages = 0; i >= 0 && messages < 64; i--) {
    const row = rows[i]
    if (row.role !== 'tool') {
      messages++
      continue
    }
    let offers = read.get(row)
    if (!offers) read.set(row, (offers = toolPreviews(row)))
    for (const { kind, target } of offers.toReversed()) {
      if (kind === 'web' && !(typeof loopback === 'function' ? loopback(target) : loopback)) continue
      const real = kind === 'web' ? target : place(target, folder)
      if (!real || items.some((item) => item.target === real)) continue
      items.push({ kind, target: real })
      if (items.length === maxPreviews) return items
    }
  }
  return items
}
