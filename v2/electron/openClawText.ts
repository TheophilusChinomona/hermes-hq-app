import { cleanPreviewText } from '../src/hq/bot-preview'
import { requestDecision, requestText, responseText } from '../src/shared/conversationText'
import { mediaWords } from '../src/shared/mediaText'
import { hiddenMessage } from '../src/shared/displayContent'
import { record, string } from '../src/shared/identity'
import { short, shortResult } from '../src/shared/messages'

type Fields = Record<string, unknown>
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const label = (value: unknown) => string(value).trim()

// Treat display content as authoritative. Never fall back to a model-only
// representation when a gateway deliberately supplied an empty public view.
export function hidden(r: Fields) {
  return (
    hiddenMessage(r) ||
    r.display_kind === 'content_refused' ||
    ['thinking', 'reasoning', 'analysis', 'redacted_thinking'].includes(kindOf(r)) ||
    r.role === 'system'
  )
}
export const kindOf = (r: Fields) => string(r.type).toLowerCase()
export const projected = (r: Fields) =>
  Object.hasOwn(r, 'openclawDisplayContent') || Object.hasOwn(r, 'display_content')
export const display = (r: Fields) =>
  Object.hasOwn(r, 'openclawDisplayContent')
    ? r.openclawDisplayContent
    : Object.hasOwn(r, 'display_content')
      ? r.display_content
      : (r.content ?? r.text)
export function textOf(value: unknown, depth = 0): string {
  if (depth > 5) return ''
  if (typeof value === 'string') return value
  const r = record(value)
  if (hidden(r)) return ''
  if (projected(r)) return textOf(display(r), depth + 1)
  const parts = Array.isArray(value) ? value : display(r)
  if (typeof parts === 'string') return parts
  return list(parts)
    .flatMap((part) => {
      if (typeof part === 'string') return [part]
      const block = record(part)
      if (hidden(block) || !['text', 'input_text', 'output_text', ''].includes(kindOf(block))) return []
      return [projected(block) ? textOf(block, depth + 1) : string(block.text)]
    })
    .filter(Boolean)
    .join('\n')
}
// Consume only routing directives in prose. A literal in a code sample may be
// the very thing the person asked about. Keep offsets in the raw run buffer.
const routing =
  /(?<![\\`])(?<ticks>`+)(?!`).*?\k<ticks>(?!`)|[ \t]*\[\[\s*(?:reply_to_current|reply_to\s*:\s*[^\]\n]+?)\s*\]\][ \t]*/gi
function stripRouting(text: string, streaming: boolean) {
  if (!text.includes('[[') && !(streaming && text.endsWith('['))) return text
  let fence = ''
  const lines = text.split('\n')
  return lines
    .map((line, i) => {
      const edge = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence) {
        if (edge?.startsWith(fence) && line.trim() === edge) fence = ''
        return line
      }
      if (edge) fence = edge
      if (edge || /^(?:    |\t)/.test(line)) return line
      if (streaming && i === lines.length - 1) {
        const start = line.endsWith('[') && !line.endsWith('[[') ? line.length - 1 : line.lastIndexOf('[[')
        if (start >= 0 && line.length - start <= 512) {
          const suffix = line
            .slice(start + 2)
            .trimStart()
            .toLowerCase()
          if (
            'reply_to_current]]'.startsWith(suffix) ||
            /^reply_to(?:_current\s*\]?|\s*:[^\]\r\n]*\]?)$/.test(suffix)
          )
            line = line.slice(0, start)
        }
      }
      return line.replace(routing, (token, ticks, offset) =>
        ticks ? token : offset && offset + token.length < line.length ? ' ' : '',
      )
    })
    .join('\n')
}
export function reply(text: string, streaming = false) {
  const clean = stripRouting(text, streaming).trimStart()
  const body = mediaWords(responseText(clean, streaming), streaming)
  return streaming ? body : body.trim()
}

export function preview(row: Fields) {
  const message = row.lastMessagePreview || row.preview || row.lastAssistantMessage || row.lastMessage
  return short(cleanPreviewText(reply(textOf(message))), 200)
}

export function messageText(row: Fields, user: boolean) {
  return user ? requestText(textOf(row)) : reply(textOf(row))
}

export function messageDecision(row: Fields) {
  return requestDecision(textOf(row))
}

export function toolArguments(row: Fields) {
  return projected(row) ? undefined : (row.args ?? row.arguments ?? row.input)
}

export function toolProgress(row: Fields) {
  return short(projected(row) ? textOf(row) : label(row.summary || row.message))
}

export function toolResult(row: Fields) {
  const value = projected(row) ? display(row) : (row.result ?? row.output ?? display(row))
  const result = record(value)
  const limited = projected(row) || projected(result) || hidden(result)
  const body = hidden(result) ? '' : projected(result) ? display(result) : (result.content ?? value)
  const error = string(row.error) || string(result.error)
  const failed =
    !!error ||
    row.isError === true ||
    row.is_error === true ||
    result.isError === true ||
    result.success === false
  return {
    is_error: failed,
    summary: limited ? '' : label(row.summary),
    result_text: shortResult(
      (!limited && error) || (Array.isArray(body) ? textOf(body) : body) || (failed ? 'Tool failed.' : ''),
    ),
  }
}

// A hidden terminal frame may settle its own turn before the acknowledgement
// arrives. It must not start a new turn or restore text from the stream buffer.
export function chatFrame(payload: Fields, id: string, active?: string, submitting?: string) {
  const state = string(payload.state)
  if (!['status', 'delta', 'final', 'aborted', 'error'].includes(state)) return
  const partial = state === 'delta' || state === 'status'
  const withheld = hidden(payload) || hidden(record(payload.message))
  if (withheld && (partial || (active !== id && submitting !== id))) return
  const snapshot = withheld
    ? ''
    : projected(payload)
      ? textOf(payload)
      : payload.message == null
        ? undefined
        : textOf(payload.message)
  return { state, partial, withheld, snapshot }
}
