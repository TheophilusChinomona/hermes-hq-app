import { word, type Card } from './chatCards'
import type { Message } from './types'

export type CardWords = {
  /** The draft as edited on this Mac. */
  draft?: string
  /** The prepared reply on screen, edits included. */
  reply?: string
}
/** The reply that went with an answered question. */
export function sentReply(rows: readonly Message[], token: string) {
  const row = rows.findLast(
    (r) =>
      r.role === 'user' &&
      r.decision?.id === token &&
      r.delivery !== 'failed' &&
      r.decision.choice.endsWith(' send'),
  )
  const at = row ? row.text.indexOf('exactly as written:') : -1
  if (!row || at < 0) return ''
  const gap = row.text.indexOf('\n\n', at)
  return gap < 0 ? '' : row.text.slice(gap + 2).trim()
}
/** One part of a card at a time, with the iPhone menu's words. The whole card keeps its own button. */
export function cardCopies(card: Card, words: CardWords = {}) {
  const rows: [string, string | undefined][] = []
  if (card.kind === 'draft')
    rows.push(['Copy Text', words.draft || card.body], ['Copy Subject', word(card.data, 'subject')])
  else if (card.kind === 'ask')
    rows.push(['Copy Question', card.title], ['Copy Quote', card.body], ['Copy Reply', words.reply])
  else if (card.kind === 'alert')
    rows.push(
      [
        'Copy Message',
        [word(card.data, 'title', 'subject', 'headline', 'event', 'summary'), card.body || card.note]
          .filter(Boolean)
          .join('\n'),
      ],
      ['Copy Bot Note', card.body ? card.note : ''],
    )
  if (card.link && (rows.length || card.kind !== 'image')) rows.push(['Copy Link', card.link])
  return rows.flatMap(([label, text]) => (text?.trim() ? [{ label, text }] : []))
}
