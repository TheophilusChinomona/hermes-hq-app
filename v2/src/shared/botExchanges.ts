import { backgroundResult, deliveryTarget, processNotice } from './backgroundText'
import { requestText, responseText } from './conversationText'
import { record, string } from './identity'
import { displayMetadata } from './reactions'

// Attribution is gateway data, never a header or “Reply needed” footer in text.
export function botAuthor(row: Record<string, unknown>) {
  const meta = displayMetadata(row.display_metadata)
  const author = record(row.turn_author ?? row.author ?? meta.turn_author ?? meta.author)
  const id = string(author.id)
  const profile = /^bot:([a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})$/.exec(id)?.[1]
  if (author.is_bot === false || (!profile && author.is_bot !== true)) return
  const name = string(author.name).trim().slice(0, 64) || profile
  if (!name) return
  return { author: name, authorID: profile || id || name.toLowerCase() }
}

// Only gateway-classified injections can become bot talk. The words, footer,
// origin header and HQ notes are not evidence that a person did not type them.
export function injectedBotRow(row: Record<string, unknown>, text: string) {
  const meta = displayMetadata(row.display_metadata)
  const kind = String(row.display_kind ?? '')
  const injected = ['internal_notification', 'process_complete', 'async_delegation_complete'].includes(kind)
  const declaredAuthor = record(row.turn_author ?? row.author ?? meta.turn_author ?? meta.author)
  const typed =
    typeof meta.typed_ask === 'string' || typeof row.typed_ask === 'string' || declaredAuthor.is_bot === false
  const attribution = botAuthor(row)
  const ordinary = ['', 'normal', 'message', 'user', 'steer', 'text'].includes(kind)
  const trusted = row.role === 'user' && (injected || (ordinary && attribution)) && !typed
  const candidate =
    /^(?:Message from |\[Message from agent |\[INTERNAL NOTIFICATION)/.test(text) ||
    (text.startsWith('[IMPORTANT:') && deliveryTarget(text) !== undefined)
  if (!trusted) {
    const human = ['', 'normal', 'message', 'user', 'steer', 'text'].includes(kind) || (injected && typed)
    return candidate && row.role === 'user' && human ? { role: 'user' as const, text } : undefined
  }
  if (!text) return null // An explicitly empty public projection stays empty.
  const body = requestText(text)
  const from =
    /^(?:Message from 🤖\s+([^:\n(]{1,64}?)\s+\(@([a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})(?:@[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})?\):\s*|Message from agent '([^'\n]{1,64})':\s*|\[Message from agent '([^'\n]{1,64})'\]\s*)([\s\S]*)$/.exec(
      body,
    )
  if (from) {
    const author = (from[1] || from[3] || from[4]).trim(),
      authorID = (from[2] || from[3] || from[4]).toLowerCase()
    const words = backgroundResult(from[5]).trim()
    return words
      ? { role: 'assistant' as const, text: words, author, authorID, ...attribution, protectedTurn: true }
      : null
  }
  if (attribution) {
    const words = responseText(body).trim()
    return words ? { role: 'assistant' as const, text: words, ...attribution, protectedTurn: true } : null
  }
  const target = deliveryTarget(body)
  if (target === undefined || !processNotice(body)) return
  const output = /\nOutput:[ \t]*\n?([\s\S]*?)(?:\n\](?:\n|$)|$)/.exec(body)?.[1]?.trim()
  if (output === undefined) return // Incomplete/unknown reports retain the existing failure disclosure.
  let reply: string | undefined, error: string | undefined
  try {
    const data = record(JSON.parse(output))
    if (typeof data.reply === 'string') reply = data.reply
    if (typeof data.error === 'string') error = data.error
    else if (typeof data.reason === 'string') error = data.reason
    else if (['failed', 'error', 'cancelled', 'timed_out'].includes(String(data.status)))
      error = String(data.status)
    if (reply === undefined && !error && !['settled', 'delivered', 'queued'].includes(String(data.status)))
      return
  } catch {
    reply = /^Reply from [^\n]*:\n([\s\S]+)$/.exec(output)?.[1]
    error = /^Delivery to [^\n]* failed[^:\n]*: *([^\n]*)/m.exec(output)?.[1]
    if (reply === undefined && !error) {
      if (/^No reply from /.test(output))
        return {
          role: 'note' as const,
          text: 'No reply from ' + (target || 'the other bot') + ' yet',
          protectedTurn: true,
        }
      return
    }
  }
  const author = target || 'Other bot'
  if (error)
    return {
      role: 'note' as const,
      text: responseText(error),
      protectedTurn: true,
      update: { kind: 'process' as const, title: 'Couldn’t reach ' + author, attention: true, failed: true },
    }
  const words = responseText(backgroundResult(reply || '')).trim()
  if (
    !words ||
    words === '(empty reply)' ||
    words.includes('Processing completed but no response was generated')
  )
    return null
  return {
    role: 'assistant' as const,
    text: words,
    author,
    authorID: target,
    protectedTurn: true,
    update: { kind: 'process' as const, title: 'From ' + author, deliveryTarget: target },
  }
}
