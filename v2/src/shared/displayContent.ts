import { record, string } from './identity'
import { displayMetadata } from './reactions'
import { responseText } from './conversationText'

type Fields = Record<string, unknown>

function phase(row: Fields) {
  return string(row.phase).trim().toLowerCase()
}

export function commentary(row: Fields) {
  return phase(row) === 'commentary' || row.channel === 'commentary' || row.display_kind === 'commentary'
}

export function hiddenMessage(row: Fields, interim = false) {
  const meta = displayMetadata(row.display_metadata)
  return (
    ['hidden', 'internal', 'auto_continue'].includes(string(row.display_kind)) ||
    !!meta.model_only ||
    row.model_only === true ||
    row.modelOnly === true ||
    record(row.__openclaw).silentTurnActivity === true ||
    row.channel === 'analysis' ||
    phase(row) === 'analysis' ||
    ((interim || commentary(row)) && (meta.commentary_withheld === true || row.commentary_withheld === true))
  )
}

// A refused or failed turn may produce a fixed notice, never its original body.
export function hiddenBody(row: Fields, interim = false) {
  return (
    hiddenMessage(row, interim) ||
    row.display_kind === 'content_refused' ||
    row.display_kind === 'failed_turn'
  )
}

function publicPart(row: Fields) {
  return !hiddenBody(row) && !commentary(row) && row.role !== 'system'
}

const nonText = new Set([
  'analysis',
  'reasoning',
  'thinking',
  'redacted_thinking',
  'encrypted',
  'signature',
  'input_image',
  'image_url',
  'image',
])
export function contentText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value
    .map((part) => {
      if (typeof part === 'string') return part
      const item = record(part)
      if (nonText.has(string(item.type)) || !publicPart(item)) return ''
      return string(Object.hasOwn(item, 'display_content') ? item.display_content : item.text)
    })
    .filter(Boolean)
    .join('\n')
}

// An empty public projection is a deliberate omission. Never fill it with the
// original prompt, a stream buffer or an alternative model representation.
export function displayText(row: Fields, fallback = '') {
  if (Object.hasOwn(row, 'display_content')) return contentText(row.display_content)
  return contentText(row.text) || contentText(row.content) || fallback
}

// The only commentary suitable for history is the gateway's public selection.
// Raw Responses items can be the only copy of the final answer in older chats.
export function publicCommentary(row: Fields) {
  if (
    row.role !== 'assistant' ||
    !Array.isArray(row.display_commentary) ||
    hiddenMessage(row, true) ||
    (row.display_kind &&
      !['normal', 'message', 'assistant', 'reply', 'text'].includes(string(row.display_kind)))
  )
    return ''
  return row.display_commentary
    .map((v) => responseText(string(v)).trim())
    .filter(Boolean)
    .join('\n\n')
}

export function assistantText(row: Fields, text: string) {
  if (text || Object.hasOwn(row, 'display_content')) return text
  let items = row.codex_message_items
  if (typeof items === 'string' && items.length <= 1_000_000) {
    try {
      items = JSON.parse(items)
    } catch {
      return ''
    }
  }
  if (!Array.isArray(items)) return ''
  const replies: string[] = []
  for (const item of items) {
    const part = record(item)
    if (
      part.type !== 'message' ||
      part.role !== 'assistant' ||
      !publicPart(part) ||
      !Array.isArray(part.content)
    )
      continue
    if (Object.hasOwn(part, 'display_content')) {
      replies.push(contentText(part.display_content))
      continue
    }
    const body = part.content
      .map((raw) => {
        const chunk = record(raw)
        return (chunk.type === 'output_text' || chunk.type === 'text') && publicPart(chunk)
          ? string(Object.hasOwn(chunk, 'display_content') ? chunk.display_content : chunk.text)
          : ''
      })
      .join('')
    if (body) replies.push(body)
  }
  return replies.join('')
}

// A typed_ask stamp may remove plugin context only at a complete part boundary.
// A quoted prefix of ordinary prose or a merged turn is not such a boundary.
export function typedRequest(row: Fields, text: string, meta: Fields) {
  const typed = meta.typed_ask ?? row.typed_ask
  if (typeof typed !== 'string' || Object.hasOwn(row, 'display_content')) return text
  if (Array.isArray(row.content)) {
    let prefix = ''
    let image = false
    for (const value of row.content) {
      const part = record(value)
      if (['image_url', 'input_image', 'image'].includes(string(part.type)) || part.image_url != null) {
        image = true
        continue
      }
      if (!publicPart(part) || nonText.has(string(part.type))) return text
      const words =
        typeof value === 'string'
          ? value
          : Object.hasOwn(part, 'display_content')
            ? part.display_content
            : part.text
      if (typeof words !== 'string') return text
      if (words) prefix += (prefix ? '\n' : '') + words
      if (typed && prefix === typed) return text === typed || text.startsWith(typed + '\n') ? typed : text
      if (typed && prefix.length > typed.length) return text
    }
    return !typed && image ? 'Photo' : text
  }
  if (typed && !text.startsWith(typed + '\n')) return text
  const extra = text.slice(typed.length).replace(/^\n+/, '')
  const placeholder =
    /^(?:\[(?:screenshot(?: detail=(?:low|high|auto))?|image)\]|data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]{64,})/.exec(
      extra,
    )
  if (
    !placeholder ||
    !extra.slice(placeholder[0].length).trim() ||
    /@image:|\[Image attached at:|MEDIA:/.test(extra)
  )
    return text
  return typed || 'Photo'
}
