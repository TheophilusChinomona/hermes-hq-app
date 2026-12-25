import { record, string } from './identity'
import type { Message } from './types'

/** The message a reply quotes. Hermes frames it for the Bot, and the saved text stays what the person typed. */
export type ReplyTo = { author: 'assistant' | 'user'; excerpt: string; row_id: number }

// Hermes puts the excerpt on one line for the Bot. A selection of code or a list needs its line breaks and
// indentation, so it goes out as a markdown quote instead.
const hasLayout = (quoted: Message) => !!quoted.excerpt && /\n|\t| {2}/.test(quoted.text)

// Only a saved row has an ID that Hermes can link back to.
export function replyTarget(quoted: Message | undefined): ReplyTo | undefined {
  const row = /^row:([1-9]\d{0,14})$/.exec(quoted?.id ?? '')?.[1]
  const excerpt = quoted?.text.trim().slice(0, 2000)
  if (!quoted || !row || !excerpt || hasLayout(quoted) || (quoted.role !== 'assistant' && quoted.role !== 'user')) return
  return { author: quoted.role, excerpt, row_id: Number(row) }
}
/** A reply target saved or passed on by another part of the app. Anything else is dropped. */
export function validReply(value: unknown): ReplyTo | undefined {
  const { author, excerpt, row_id } = record(value)
  if ((author !== 'assistant' && author !== 'user') || typeof excerpt !== 'string' || !excerpt.trim() ||
      excerpt.length > 2000 || !Number.isSafeInteger(row_id) || Number(row_id) < 1) return
  return { author, excerpt, row_id: Number(row_id) }
}
export const quoteMarkdown = (reply: ReplyTo) => '> ' + reply.excerpt.replace(/\n/g, '\n> ') + '\n\n'
export const replyRow = (reply: ReplyTo): Pick<Message, 'replyContext'> => ({
  replyContext: { id: String(reply.row_id), text: reply.excerpt.slice(0, 240) },
})
export function restoreQuote(reply: ReplyTo, rows: Message[]): Message {
  const id = 'row:' + reply.row_id
  const row = rows.find((m) => m.id === id)
  if (row?.text.trim() === reply.excerpt) return row
  return { id, time: 0, ...row, role: reply.author, text: reply.excerpt, excerpt: true, files: undefined }
}

/** Only these refusals mean the gateway has no `reply_to`. Anything else may have been accepted. */
export function refusesReply(error: unknown) {
  const { code, message, data } = record(error)
  const words = string(message) || (error instanceof Error ? error.message : '')
  return (code === 4000 && words.startsWith('invalid params for prompt.submit: reply_to:')) ||
    (code === 4001 && record(data).reason === 'invalid_params')
}
type ReplySubmit = { text: string; api_text?: string | null; reply_to?: unknown }
export async function submitReply<P extends ReplySubmit, R>(
  payload: P, reply: ReplyTo, send: (payload: P) => Promise<R>, plain: (text: string) => void = () => {},
): Promise<R> {
  try { return await send({ ...payload, reply_to: reply }) }
  catch (error) {
    if (!refusesReply(error)) throw error
    const quote = quoteMarkdown(reply)
    const next = { ...payload, text: quote + payload.text, ...(payload.api_text ? { api_text: quote + payload.api_text } : {}) }
    plain(next.text)
    return send(next)
  }
}
