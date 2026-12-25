import { createHash } from 'node:crypto'
import { cardsFor, reviewDetails, stableCardId, type Card } from '../src/shared/chatCards'
import { bookings, decisionState, productOrder } from '../src/shared/cardActions'
import { readableText } from '../src/shared/codeFiles'
import { attachmentOf } from '../src/shared/messages'
import { convertedPicture, vectorPicture } from '../src/shared/pictures'
import { composerMessage } from '../src/shared/backgroundText'
import type { LinkedRow } from '../src/shared/linkedBots'
import type { FilePreview, Message, Thread } from '../src/shared/types'
import { pictureURL, viewablePicture } from './convertPicture'

const MiB = 1024 * 1024
export const pdfLimit = 48 * MiB

/** Draw the bytes of one file from a linked chat. Whatever cannot be drawn here goes to Quick Look or Save a copy. */
export async function previewBytes(name: string, data: Buffer): Promise<FilePreview> {
  const { mime } = attachmentOf(name)
  const size = data.length
  const base = { name, size }
  const url = () => 'data:' + mime + ';base64,' + data.toString('base64')
  if (mime === 'application/pdf' && size <= pdfLimit)
    return { ...base, type: 'pdf', data: data.toString('base64') }
  if (size < 24 * MiB) {
    if (/\.xlsx$/i.test(name)) return { ...base, type: 'workbook', data: url() }
    if (convertedPicture(name) || vectorPicture(name)) {
      const picture = await viewablePicture(name, data)
      if (picture) return { ...base, type: 'image', data: pictureURL(picture) }
    }
    const kind = /^(image|audio|video)\//.exec(mime)?.[1] as 'image' | 'audio' | 'video' | undefined
    if (kind) return { ...base, type: kind, data: url() }
  }
  if (readableText(name) && size < 2 * MiB && !data.includes(0))
    return { ...base, type: 'text', data: data.toString('utf8') }
  return { ...base, type: 'other' }
}

// The same name for a message each time its chat opens, so a reader returns to the right place.
export const rowId = (sid: string | undefined, source: string) =>
  createHash('sha256')
    .update(JSON.stringify([sid ?? '', source]))
    .digest('hex')
    .slice(0, 20)

const brief = 400
/** A step without its longest output, which the reader asks for when it opens. */
export function readingStep(m: Message, id: string): Message {
  const long = !!m.outputToken || (m.result?.length ?? 0) > brief
  return {
    id,
    role: 'tool',
    text: m.text,
    time: m.time,
    ...(m.name && { name: m.name }),
    ...(m.args && { args: m.args }),
    ...(m.result && { result: long ? m.result.slice(0, brief) : m.result }),
    ...(long && { outputToken: id }),
    ...(m.partialOutput && !m.outputToken && { partialOutput: true }),
    ...(m.pending && { pending: true }),
    ...(m.toolFailed && { toolFailed: true }),
    ...(m.stopped && { stopped: true }),
    ...(m.outcomeUnavailable && { outcomeUnavailable: true }),
    ...(m.outputWarning && { outputWarning: m.outputWarning }),
  }
}

export type CardRef = { source: string; token: string; review: string; tokens: string[] }
type LinkedCard = NonNullable<LinkedRow['cards']>[number]
const refs = new WeakMap<Card, { token: string; review: string }>()
function reference(card: Card) {
  let ref = refs.get(card)
  if (!ref) refs.set(card, (ref = { token: stableCardId(card), review: reviewDetails(card) }))
  return ref
}

/** Each result in a message, with what has already been decided about it. */
export function readingCards(
  thread: Thread,
  message: Message,
  id: string,
  answers: boolean,
  remember: (id: string, ref: CardRef) => void,
): Pick<LinkedCard, 'card' | 'id' | 'status' | 'previous'>[] {
  const cards = cardsFor(message)
  const at = thread.rows.lastIndexOf(message)
  const later = thread.rows.slice(at + 1)
  const queued = thread.queued.filter(composerMessage).map((row) => row.text)
  const tokens = cards.map((card) => reference(card).token)
  const picked = bookings(cards, tokens, later, queued).at(-1)
  const source = message.callId ? 'call:' + message.callId : message.id
  return cards.map((card, i) => {
    const { token, review } = reference(card)
    const key = id + ':' + i
    if (!answers || !token || card.readOnly) return { card, id: key }
    remember(key, { source, token, review, tokens })
    const order = productOrder(card, thread.rows)
    const quote = order && cardsFor(order)[0]
    return {
      card,
      id: key,
      status: decisionState(card, token, later, queued, Date.now(), {
        ids: tokens,
        rows: thread.rows,
        orderId: quote && reference(quote).token,
      }),
      ...(picked && { previous: tokens.indexOf(picked) }),
    }
  })
}
