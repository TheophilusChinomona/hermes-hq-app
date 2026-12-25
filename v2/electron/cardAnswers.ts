import { createHash } from 'node:crypto'
import { cardId, cardsFor, paymentApproval, reviewDetails } from '../src/shared/chatCards'
import {
  bookings,
  cardChoices,
  cardMessage,
  cardReceipt,
  decisionState,
  expiresAt,
  productOrder,
  reviewWindow,
} from '../src/shared/cardActions'
import { noPayments, paymentsAvailable } from '../src/shared/payments'
import type { Chat, Message, Ops, Receipt } from '../src/shared/types'
import type { Hermes } from './gateway'
import type { Suggestions } from './suggestions'
import type { Recovery } from './recovery'
import type { CardCapabilities } from './cardCapabilities'

// Find the exact card a person reviewed in the latest messages.
export async function reviewedCard(rows: Message[], q: { source?: string; token: string; review: string }) {
  const { source, token } = q
  const at = rows.findLastIndex(
    (m) =>
      (m.role === 'tool' || m.id.startsWith('row:')) && (m.callId ? 'call:' + m.callId : m.id) === source,
  )
  if (at >= 0 && rows.slice(0, at).some((m) => (m.callId ? 'call:' + m.callId : m.id) === source))
    throw Error('This result cannot be identified uniquely. Ask for a new card.')
  if (at < 0) throw Error('This result is no longer in the latest messages. Refresh and review it first.')
  const options = cardsFor(rows[at])
  const ids = await Promise.all(options.map(cardId))
  const index = ids.indexOf(token)
  const card = options[index]
  if (!card || ids.lastIndexOf(token) !== index || reviewDetails(card) !== q.review)
    throw Error('The result changed. Review the updated details first.')
  const later = rows.slice(at + 1)
  return { card, ids, options, later }
}

// Hermes and OpenClaw chats answer the same way: the reply is an ordinary message.
type CardChat = Pick<Hermes, 'hasChat' | 'open' | 'send'>

async function currentCard(hermes: CardChat, q: Ops['orderCheckout'][0]) {
  const { profile, sid, source, token } = q
  if (!sid || !source || !token || !hermes.hasChat(profile, sid) || profile.startsWith('room:'))
    throw Error('Reopen this conversation and review the card.')
  const chat = await hermes.open({ profile, sid })
  if (
    chat.sid !== sid ||
    chat.readonly ||
    chat.archived ||
    chat.generation !== q.generation ||
    chat.prompts.length ||
    chat.held
  )
    throw Error('The conversation changed. Refresh before answering.')
  return { chat, ...(await reviewedCard(chat.rows, q)) }
}

// A receipt is not permission to launch an arbitrary URL. Resolve the
// destination again from this exact result and its own accepted reply.
export async function orderCheckout(hermes: CardChat, q: Ops['orderCheckout'][0]) {
  return checkoutURL(await currentCard(hermes, q), q.token)
}
export function checkoutURL(
  { card, later, chat }: { chat: Chat } & Pick<Awaited<ReturnType<typeof reviewedCard>>, 'card' | 'later'>,
  token: string,
) {
  if (!paymentsAvailable()) throw Error(noPayments)
  const approval = paymentApproval(card.approval?.url)
  const answers = later.filter(
    (m) => m.role === 'user' && m.decision?.id === token && m.delivery !== 'failed',
  )
  if (
    card.kind !== 'order' ||
    chat.queued.length ||
    !approval ||
    card.readOnly ||
    expiresAt(card) <= Date.now() ||
    reviewWindow(card, later).replaced ||
    answers.length !== 1 ||
    answers[0].delivery ||
    answers[0].decision?.choice !== 'pay' ||
    answers[0].text !== 'Sent to ' + approval.service + ' for approval'
  )
    throw Error('Review the latest order and request a new total before continuing.')
  return approval.url
}

// The words and the admission id for one answer, or the reason it can no longer be given.
export async function cardDecision(
  q: {
    profile: string
    sid: string
    source?: string
    token: string
    action: string
    entry: string
    previous?: string
  },
  { chat, card, ids, options, later }: { chat: Chat } & Awaited<ReturnType<typeof reviewedCard>>,
) {
  const { profile, sid, source, token, action, entry } = q
  const row = productOrder(card, chat.rows)
  const order = row && cardsFor(row)[0]
  const orderId = order ? await cardId(order) : undefined
  if (
    decisionState(
      card,
      token,
      later,
      chat.queued.map((item) => item.text),
      Date.now(),
      { orderId, rows: chat.rows, ids },
    )
  )
    throw Error('This request expired, changed or was already answered. Refresh the chat.')
  const booked = bookings(
    options,
    ids,
    later,
    chat.queued.map((r) => r.text),
  )
  const prior = booked.at(-1)
  const previous = prior ? options[ids.indexOf(prior)] : undefined
  if ((prior || '') !== (q.previous || ''))
    throw Error('The selected option changed. Check it before switching.')
  const choice = cardChoices(card, previous).find((c) => c.action === action)
  if (!choice) throw Error('This option is no longer available.')
  if ((card.kind === 'order' || action === 'book') && (chat.running || chat.queued.length))
    throw Error('Wait for current work and queued messages before confirming.')
  const text = cardMessage(card, token, choice, entry, previous)
  const label = cardReceipt(text)
  // The same claim on two windows shares an admission id. Include the
  // choice and the earlier selection for distinct, deliberate switches.
  const claim = JSON.stringify([profile, sid, source, token, action, q.previous || '', booked.length, text])
  const id = 'card-' + createHash('sha256').update(claim).digest('hex').slice(0, 32)
  return { text, label, id }
}

// Use the conversation the person reviewed. Re-read the stored call and the
// queue before submission. No command, draft, file grant or model override from
// another composer can hitch a ride on the decision.
export function cardAnswers(
  hermes: CardChat,
  recovery: Recovery,
  warn: () => void,
  suggestions?: Suggestions,
  writable: () => boolean = () => true,
  capabilities?: CardCapabilities,
) {
  const inFlight = new Set<string>()
  return async (q: Ops['answerCard'][0]): Promise<Receipt & { label: string; mark: string }> => {
    const { profile, sid, source, token, entry } = q
    const key = JSON.stringify([profile, sid, source])
    if (!sid || !source || !token || !hermes.hasChat(profile, sid) || profile.startsWith('room:'))
      throw Error('Reopen this conversation and review the card.')
    if (!writable()) throw Error('Reopen the original account before answering.')
    if (inFlight.has(key)) throw Error('This answer is already being submitted.')
    if (typeof entry !== 'string' || entry.length > 256000) throw Error('The answer is too long.')
    inFlight.add(key)
    try {
      const { chat, card, ids, options, later } = await currentCard(hermes, q)
      await capabilities?.verify(profile, card.kind)
      const { text, label, id } = await cardDecision(
        { ...q, profile, sid },
        { chat, card, ids, options, later },
      )
      const duplicate = recovery
        .list()
        .some((item) => item.profile === profile && item.sid === sid && item.cardSource === source)
      if (duplicate)
        throw Error('A previous answer has unconfirmed delivery. Check Unconfirmed messages first.')
      const outgoing = { id, profile, sid, text, files: [], queued: chat.running }
      const deliver = () => {
        if (!writable() || !hermes.hasChat(profile, sid))
          throw Error('Reopen the original account before answering.')
        return recovery.track(
          { ...outgoing, text: label, cardSource: source },
          (assigned) => hermes.send(outgoing, assigned),
          warn,
        )
      }
      const receipt =
        card.kind === 'proactive' && suggestions
          ? await suggestions.start(profile, token, deliver)
          : await deliver()
      return { ...receipt, label, mark: text.split('\n', 1)[0] }
    } finally {
      inFlight.delete(key)
    }
  }
}
