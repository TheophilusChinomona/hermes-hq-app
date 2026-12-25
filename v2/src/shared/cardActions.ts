import { alertDestination, ambiguousHeader, draftHeaders, money, priceNumber, values, cardsFor, word, words, productOptions, jsonRecord, offerOutcome, type Card, type CardChoice } from './chatCards'
import { decisionMark } from './conversationText'
import { isEstimate, quantityChanges } from './groceryOrder'
import { record, string, millis } from './identity'
import { paymentsAvailable } from './payments'
import type { Message } from './types'

export { cardReceipt } from './conversationText'

function shopPay(card: Card) {
  return !card.approval && /\bshop\s*pay\b/i.test(word(card.data, 'pay_with', 'payWith'))
}

// An unavailable quote shows the same labels without exposing a choice
// to the submission code.
export function orderLabels(card: Card) {
  return {
    pay: card.approval ? 'Approve in ' + card.approval.service : (shopPay(card) ? 'Shop Pay ' : 'Approve ') + (isEstimate(card) ? 'about ' : '') + card.amount,
    cancel: 'Cancel order',
  }
}

function tripChoice(card: Card) {
  if (card.kind === 'hotel') return card.title
  const times = word(card.data, 'times')
  return card.overline + ' ' + card.title + (times ? ' (' + times + ')' : '')
}

export function selectedOptions(card: Card, entry: string) {
  const options = productOptions(card.data.options)
  const invalid = 'Review the available product options again.'
  if (!options) throw Error(invalid)
  if (!entry) return options
  let picks: unknown
  try {
    picks = JSON.parse(entry)
  } catch {
    throw Error(invalid)
  }
  if (!Array.isArray(picks) || picks.length !== options.length) throw Error(invalid)
  return options.map((option, i) => {
    const value: unknown = picks[i]
    if (typeof value !== 'string' || !option.values.includes(value)) throw Error(invalid)
    return { ...option, value }
  })
}

// A tool-provided restriction can remove Send, never grant access or attach a path.
export function slackDraft(card: Card) {
  if (card.kind !== 'draft' || !/^slack(?:$|[\s(:,])/i.test(word(card.data, 'app'))) return
  const file = word(card.data, 'file_name').slice(0, 160)
  const delivery = word(card.data, 'delivery')
  const note = delivery === 'read_only' ? 'Slack is read-only. Share this draft from your device.' :
    delivery === 'needs_access' ? 'Slack posting needs access. You can still share the draft yourself.' :
    file ? 'Choose the file on your device before sharing.' : ''
  return { file, note, shareOnly: !!note || !word(card.data, 'to') }
}

// An answer given on another device still counts, even one this version doesn't offer.
export function cardChoices(card: Card, previous?: Card): CardChoice[] {
  const choices = everyChoice(card, previous)
  if (paymentsAvailable()) return choices
  return choices.filter(({ action }) => !(card.kind === 'order' && action === 'pay') && action !== 'buy')
}

function everyChoice(card: Card, previous?: Card): CardChoice[] {
  const data = card.data
  if (card.readOnly) return []
  const option = (
    action: string,
    label: string,
    text: string,
    confirm: string,
    input?: string,
  ): CardChoice => ({ action, label, text, confirm, input })
  switch (card.kind) {
    case 'clarify':
      return [option('answer','Answer question','','Send answer','Your answer')]
    case 'draft':
      return [
        ...(draftHeaders(data).invalid || slackDraft(card)?.shareOnly ? [] :
          [option('send', 'Edit draft', card.body || '', 'Send', 'Message')]),
        option('skip', 'Don’t send', 'Tell the Bot to skip this draft.', 'Skip draft'),
      ]
    case 'ask': {
      const contact = record(data.reply_to)
      const choices = card.choices || []
      const proposals =
        Array.isArray(data.replies) && data.replies.length === choices.length && !draftHeaders(contact).invalid &&
        (word(contact, 'app') || word(data, 'app'))
          ? data.replies
          : []
      return [
        ...choices.map((value, i) => {
          const proposal = string(proposals[i]).trim()
          return proposal && proposal.length <= 20000
            ? option(i + 1 + ' send', value, proposal, 'Send reply', 'Prepared reply')
            : option(String(i + 1), value, value, 'Confirm choice')
        }),
        option('other', 'Something else…', '', 'Send answer', 'Your answer'),
      ]
    }
    case 'alert': {
      if (ambiguousHeader(alertDestination(data))) return []
      const action = word(data, 'action')
      const choice = (
        {
          respond: 'Respond',
          investigate: 'Investigate',
          follow_up: 'Follow up',
          action: word(data, 'action_label') || 'Follow up',
        } as Record<string, string>
      )[action]
      return [
        option(
          choice ? action : 'reply',
          choice || 'Reply',
          choice ? '' : word(data, 'suggested_reply', 'draft', 'reply'),
          choice || 'Send reply',
          choice ? 'Instructions' : 'Your reply',
        ),
      ]
    }
    case 'order': {
      const { pay, cancel: cancelLabel } = orderLabels(card)
      const cancel = option(
        'cancel',
        cancelLabel,
        'Tell the Bot to abandon this order without charging you.',
        cancelLabel,
      )
      if (card.totalMismatch) return [cancel]
      return [
        option(
          'pay',
          pay,
          card.approval
            ? 'Request approval for ' +
                card.amount +
                ' at ' +
                card.approval.target +
                '. Finish at the service. This does not confirm payment.'
            : (isEstimate(card) ? 'Authorize the estimated ' : 'Authorize exactly ') +
                card.amount +
                ' at ' +
                card.title +
                (shopPay(card) ? ' with Shop Pay' : '') +
                (isEstimate(card)
                  ? '. The Bot must ask again if the checkout total, items or payment method change. Items sold by weight and your listed backups can change the final charge.'
                  : '. The Bot must ask again if the items, options, payment method or total change.'),
          card.approval ? 'Request approval' : pay,
        ),
        cancel,
      ]
    }
    case 'shopping': {
      if (/^out$|out.of.stock|unavailable|sold.out/i.test(word(data, 'stock')) || data.in_stock === false)
        return [
          option(
            'watch stock',
            'Notify when available',
            'Ask the Bot to check ' + card.overline + ' every 6 hours and notify you once when available.',
            'Request alert',
          ),
        ]
      return [
        option(
          'buy',
          'Buy',
          'Have the Bot prepare checkout and ask again before paying.',
          'Prepare checkout',
        ),
        ...(card.amount
          ? [
              option(
                'watch price',
                'Watch price',
                'Ask the Bot to check every 6 hours and notify you once below ' + card.amount + '.',
                'Request alert',
              ),
            ]
          : []),
      ]
    }
    case 'hotel':
    case 'flight': {
      const change = previous && previous !== card
      const threshold = word(data, 'nightlyRate') || card.amount
      return [
        option(
          'book',
          change ? 'Book instead' : 'Book',
          (change ? 'Drop the earlier choice of ' + tripChoice(previous) + '. ' : '') +
            'Check availability and ask for your approval before making a reservation or paying.',
          change ? 'Switch selection' : 'Request booking',
        ),
        ...(card.amount
          ? [
              option(
                'watch price',
                card.kind === 'hotel' ? 'Watch rate' : 'Watch fare',
                'Ask for an alert below ' + threshold + '. This does not request a booking.',
                'Request alert',
              ),
            ]
          : []),
      ]
    }
    case 'proactive':
      return [option('start', 'Start', word(data, 'action_prompt') || card.body || card.title, 'Start task')]
    default:
      return []
  }
}

function sentence(value: string) {
  return /[.!?…]$/.test(value) ? value : value + '.'
}
function destination(a: Record<string, unknown>, fallback: string) {
  const who = word(a, 'to'),
    app = word(a, 'app') || fallback,
    from = word(a, 'from'),
    headers = draftHeaders(a)
  const target = who ? 'to ' + who + ' (' + app + ')' : 'on ' + app
  if (!app || headers.invalid || ambiguousHeader(app))
    throw Error('Ask for a draft with a single recipient and subject line.')
  return (
    'Send this ' +
    target +
    (from ? ' from ' + from : '') +
    ' exactly as written:' +
    headers.lines.map(line => '\n' + line).join('')
  )
}
/** A late answer to a question, as the same message on every device. Only answered questions are listed. */
export function clarifyMessage(id: string, answers: { question: string; answer: string }[]) {
  const header = '[Hermes HQ question ' + id + ': answer]\n'
  if (!decisionMark(header)) throw Error('This action is unavailable.')
  if (!answers.length || answers.some(({ answer }) => !answer.trim() || answer.includes('\n\nQ: ')))
    throw Error('Enter a separate answer for each question.')
  const lead = answers.length === 1 ? 'My answer to the question you asked earlier, which went unanswered:'
    : 'My answers to the questions you asked earlier, which went unanswered:'
  return header + lead + '\n\n' + answers.map(({ question, answer }) =>
    'Q: ' + question.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' ') + '\nA: ' + answer.trim()).join('\n\n')
}
export function cardMessage(card: Card, id: string, choice: CardChoice, entry: string, previous?: Card) {
  const travel = card.kind === 'flight' || card.kind === 'hotel'
  const { action } = choice
  const header = '[Hermes HQ ' + (travel ? 'travel' : card.kind==='clarify'?'question':card.kind) + ' ' + id + ': ' + action + ']\n'
  if (!decisionMark(header) || !everyChoice(card, previous).some((c) => c.action === action))
    throw Error('This action is unavailable.')
  const value = entry.trim()
  if (choice.input && !value) throw Error('Enter a message first.')
  const data = card.data
  switch (card.kind) {
    case 'clarify':{
      const questions=words(data.questions)
      const answers=questions.length===1 ? [value] : words(JSON.parse(value))
      if(!answers.length || answers.length!==questions.length)throw Error('Enter a separate answer for each question.')
      return clarifyMessage(id, questions.map((question, i) => ({ question, answer: answers[i] })))
    }
    case 'draft':
      return (
        header +
        (action === 'skip'
          ? "Don't send this draft."
          : (value === card.body ? '' : 'I edited it. ') + destination(data, '') + '\n\n' + value)
      )
    case 'ask': {
      const text = action === 'other' ? value : sentence(choice.label)
      if (action.endsWith(' send'))
        return (
          header +
          (value === choice.text ? '' : 'I edited it. ') +
          text +
          ' ' +
          destination(record(data.reply_to), word(data, 'app')) +
          '\n\n' +
          value
        )
      const then = action !== 'other' && card.note ? ' Go on as you said: ' + card.note : ''
      return header + text + '\n(Your question was: "' + card.title + '"' + then + ')'
    }
    case 'alert': {
      const where = alertDestination(data)
      const lead =
        (
          {
            reply: 'Replying to ',
            respond: 'Responding to ',
            investigate: 'Investigating ',
            follow_up: 'Following up on ',
          } as Record<string, string>
        )[action] || 'Acting on '
      const instruction =
        action === 'reply'
          ? 'send this reply exactly as written.'
          : 'handle this request for the alert. Do not send a message without my approval.'
      return header + value + '\n(' + lead + where + ' — ' + instruction + ')'
    }
    case 'order':
      if (/[\r\n\u0000]/.test(card.title)) throw Error('Ask for a new order with an unambiguous store name.')
      return (
        header +
        (action === 'cancel' && entry
          ? "Don't place this order yet. Nothing should be charged. Cancel any pending payment request for it. " +
            'Make these changes in the same cart, then show me a new order_card with the new total and wait for my approval:\n' +
            quantityChanges(card, entry).join('\n')
          : action === 'cancel'
          ? "Don't place this order. Nothing should be charged."
          : card.approval
            ? 'Approve this order in ' +
              card.approval.service +
              ': ' +
              card.title +
              ', total ' +
              card.amount +
              '. I will review it there. Do not pay separately. Wait for confirmed approval of exactly this order and total. If the offer changes or approval is refused or uncertain, stop. Never submit twice.'
            : 'Place this order now: ' +
              card.title +
              (isEstimate(card) ? ', estimated total ' : ', total ') +
              card.amount +
              (isEstimate(card)
                ? '. Place it only if the checkout still shows exactly this estimated total. If it is different now, stop and show me a new order card. After that, only items sold by weight and the backups on the card may change the final charge.'
                : '. Pay exactly this total. If the total on the page is different now, stop and show me a new order card.') +
              (shopPay(card) ? ' Use Shop Pay only.' : '') +
              ' Stop if the items, options, delivery or payment method change. Submit once and check the receipt before any retry.')
      )
    case 'shopping': {
      const options = selectedOptions(card, value).map((o) => o.name + ': ' + o.value)
      const product =
        card.title + (options.length ? ' (' + options.join(', ') + ')' : '') + ' from ' + card.overline
      const desc =
        action === 'buy'
          ? 'Prepare checkout for ' + product + (card.amount ? ' at ' + card.amount : '') + '.'
          : action === 'watch stock'
            ? 'Tell me when ' + product + ' is back in stock.'
            : 'Tell me when ' + product + ' drops below ' + card.amount + '.'
      return (
        header +
        desc +
        '\n' +
        card.link +
        '\n' +
        (action === 'buy'
          ? 'Check the selected options, price and stock. Do not substitute. Show me an order_card and wait for approval before payment.'
          : 'Check every 6 hours. Notify me once when this changes, then remove the watch. Do not purchase.')
      )
    }
    case 'flight':
    case 'hotel': {
      const item = tripChoice(card)
      const trip = word(data, 'trip')
      const threshold = word(data, 'nightlyRate') || card.amount
      const terms = [...card.details.filter((s) => s !== trip && s !== data.times), ...comparisonTerms(card)]
      if (terms.some(ambiguousHeader)) throw Error('Ask for a new offer with clear terms.')
      const replace =
        previous && action === 'book'
          ? '\nInstead of the ' + tripChoice(previous) + ' I asked for before: drop that one.'
          : ''
      return (
        header +
        (action === 'book' ? 'Book this ' + card.kind + ' for me: ' : 'Watch the price of ') +
        item +
        (action === 'watch price'
          ? ' and tell me if it drops below ' + threshold
          : card.amount
            ? ' for ' + card.amount
            : '') +
        '.' +
        replace +
        (trip ? '\nTrip: ' + trip : '') +
        (terms.length ? '\nOffer: ' + terms.join(' · ') : '') +
        '\n' +
        card.link +
        '\n' +
        (action === 'book'
          ? 'Verify availability and terms. Stop before payment and confirm the total with me. Do not make a reservation, including a pay-later booking, without my separate approval. If an earlier booking is uncertain, check it first.'
          : 'Notify me only if it drops. Do not book.')
      )
    }
    case 'proactive': {
      const plan = Array.from(word(data, 'action_prompt').replace(/\s+/g, ' ')).slice(0, 1600).join('')
      return header + card.title + (plan ? '\n[Plan: ' + plan + ']' : '')
    }
    default:
      throw Error('This result cannot be answered as a message.')
  }
}
export function expiresAt(card:Card){
 const raw=card.data.expires_at ?? card.data.deadline_at
 const explicit=millis(raw) || (typeof raw==='string' && raw.includes('T')?Date.parse(raw):0)
 return Math.min(explicit||Infinity,card.deadline??Infinity)
}
function sameIdentity(a?: string[], b?: string[]) {
  return a === b || (!!a && !!b && a.length === b.length && a.every((part, i) => part === b[i]))
}
export function reviewWindow(card:Card, later:Message[]) {
 if(!['order','shopping','flight','hotel','proactive','ask','draft','clarify'].includes(card.kind))return {later,replaced:false}
 const boundary=later.findIndex(row=>(card.kind==='order' && row.role==='tool' && row.name==='order_card') ||
   cardsFor(row).some(c=>c.kind===card.kind &&
   (card.kind==='draft'?c.target===card.target:
    card.kind==='shopping'?sameIdentity(c.identity,card.identity):
    card.kind==='clarify'?c.fixedId===card.fixedId:
    card.kind==='ask'?sameIdentity(c.identity,card.identity):true)))
 return boundary<0?{later,replaced:false}:{later:later.slice(0,boundary),replaced:true}
}
export function bookings(cards:Card[],ids:string[],later:Message[],queued:string[]) {
 if(!cards.length || !['flight','hotel'].includes(cards[0].kind)) return []
 const scope=reviewWindow(cards[0],later)
 const sent=scope.later.flatMap(r=>r.role==='user' && r.delivery!=='failed' && r.decision?.choice==='book' && ids.includes(r.decision.id)?[r.decision.id]:[])
 if (!scope.replaced)for(const raw of queued){
   const mark=decisionMark(raw)
   if(mark?.choice==='book' && ids.includes(mark.id) && mark.id!==sent.at(-1))sent.push(mark.id)
 }
 return sent
}

// Match the product across repeated listings. A newer order from another
// store cannot change the previous quote or release it with its own reply.
export function productOrder(card: Card, rows: Message[]) {
  if (card.kind !== 'shopping') return
  return rows.findLast((row) => {
    if (row.role !== 'tool' || row.name !== 'order_card') return false
    const data = cardsFor(row)[0]?.data || jsonRecord(row.args)
    return (
      word(data, 'store').toLowerCase() === card.overline.toLowerCase() &&
      values(data.items).some(
        (item) =>
          word(item, 'title').toLowerCase() === card.title.toLowerCase() ||
          (!!card.link && word(item, 'url') === card.link),
      )
    )
  })
}

// A cancellation counts only after delivery, and only for a verified
// order in the same review window. Some v1 tools omit the order ID.
function productCheckout(card: Card, rows: Message[], now: number, orderId?: string) {
  const row = productOrder(card, rows)
  if (!row) return
  const [order] = cardsFor(row)
  const data = order?.data || jsonRecord(row.args)
  const result = jsonRecord(row.result)
  const replies: Message[] = []
  for (let i = rows.lastIndexOf(row) + 1; i < rows.length; i++) {
    const reply = rows[i]
    if (reply.role === 'tool' && reply.name === 'order_card') break
    if (
      orderId &&
      reply.role === 'user' &&
      reply.delivery !== 'failed' &&
      reply.decision?.kind === 'order' &&
      reply.decision.id === orderId
    ) replies.push(reply)
  }
  const outcome = offerOutcome(data, result)
  if (outcome === 'check' || replies.some((r) => r.delivery || r.decision?.choice === 'pay'))
    return 'Check the existing order'
  if (
    outcome === 'released' ||
    row.toolFailed ||
    result.ok === false ||
    result.success === false ||
    replies.some((r) => r.decision?.choice === 'cancel')
  )
    return ''
  if (!order || order.readOnly) return 'Check the existing order'
  return expiresAt(order) <= now ? '' : 'Order awaiting approval'
}

export function decisionState(
  card: Card,
  id: string,
  later: Message[],
  queued: string[] = [],
  now = Date.now(),
  context: { rows?: Message[]; orderId?: string; ids?: string[] } = {},
) {
  const scope=reviewWindow(card,later)
  const matches = (token?: string) => !!token && (token === id || token === card.priorId)
  const laterAnswers = scope.later.filter(
    (row) => row.role === 'user' && matches(row.decision?.id) && row.delivery !== 'failed',
  )
  const answer = laterAnswers.at(-1)
  if (card.kind === 'shopping' && !answer?.delivery && (!answer || answer.decision?.choice === 'buy')) {
    if (!scope.replaced && queued.some((raw) => decisionMark(raw)?.id === id)) return 'Queued'
    if (scope.replaced) return 'Replaced'
    const after = answer ? scope.later.slice(scope.later.indexOf(answer) + 1) : context.rows ?? scope.later
    const checkout = productCheckout(card, after, now, context.orderId)
    if (checkout) return checkout
    // A conversational reply can arrive before the order or receipt.
    // Only an explicit failure, cancellation or lapse releases this request.
    if (answer?.decision?.choice === 'buy' && checkout === '') return expiresAt(card) <= now ? 'Expired' : ''
  }
  let changedPick = false
  if (card.kind === 'flight' || card.kind === 'hotel') {
    const included = (token: string) => context.ids ? context.ids.includes(token) : token[0] === id[0]
    const picks = scope.later.filter(
      (m) =>
        m.role === 'user' &&
        m.decision?.choice === 'book' &&
        included(m.decision.id) &&
        m.delivery !== 'failed',
    )
    if (picks.some((m) => m.delivery === 'unknown')) return 'Delivery unconfirmed'
    const pending = scope.replaced
      ? []
      : queued.map(decisionMark).filter((m) => m?.choice === 'book' && included(m.id))
    const latest = pending.at(-1)?.id ?? picks.at(-1)?.decision?.id
    if (pending.length && latest === id) return 'Queued'
    changedPick = answer?.decision?.choice === 'book' && latest !== id
    if (!scope.replaced && latest !== id && pending.some((m) => m?.id === id))
      return expiresAt(card) <= now ? 'Expired' : ''
  }
  if (answer && !changedPick)
    return answer.delivery === 'unknown'
      ? 'Delivery unconfirmed'
      : answer.delivery === 'sending'
        ? 'Sending…'
        : answer.delivery === 'queued'
          ? 'Queued'
          : answer.text
  if(scope.replaced)return expiresAt(card)<=now?'Expired':'Replaced'
  if (queued.some((value) => matches(decisionMark(value)?.id))) return 'Queued'
  if (expiresAt(card) <= now) return 'Expired'
  let humans = 0
  for (const row of later) {
    if (row.role === 'user' && !row.decision && !row.delivery && !row.protectedTurn) humans++
    for (const newer of cardsFor(row)) {
      if (card.kind === 'proactive' && newer.kind === card.kind) return 'Replaced'
      if (card.kind === 'order' && newer.kind === card.kind) return 'Replaced'
      if (
        humans > 0 &&
        newer.kind === card.kind &&
        (card.kind === 'ask' || (card.kind === 'draft' && card.target === newer.target))
      )
        return 'Replaced'
    }
  }
  if ((card.kind === 'draft' && humans >= 2) || (card.kind === 'ask' && humans >= 1)) return 'Earlier request'
  return ''
}
export function comparisonTerms(card: Card, selection?: string) {
  if (!['flight', 'hotel', 'shopping'].includes(card.kind)) return []
  const d = card.data
  const fields =
    card.kind === 'flight'
      ? [
          ['Flight', 'flight_number', 'flightNumber', 'number'],
          ['Fare', 'fare_tier', 'fareTier', 'fare_class', 'fare_type', 'fare'],
          ['Seat', 'seat', 'seat_class'],
          ['Carry-on', 'carry_on', 'carryOn'],
          ['Checked bags', 'checked_bag', 'checkedBag', 'checked_bags'],
          ['Changes', 'change_rule', 'changeRule', 'changes', 'change_policy'],
          ['Refunds', 'refund_rule', 'refundRule', 'refund_policy', 'refunds'],
          ['Cancellation', 'cancellation', 'cancellation_policy'],
          ['Operated by', 'operated_by'],
          ['Layover', 'layover'],
          ['Aircraft', 'aircraft'],
          ['Offer', 'badge'],
        ]
      : card.kind === 'hotel'
        ? [
            ['Reviews', 'reviews', 'review_count'],
            ['Neighborhood', 'neighborhood', 'area'],
            ['Distance', 'distance'],
            ['Check-in', 'check_in', 'checkIn'],
            ['Check-out', 'check_out', 'checkOut'],
            ['Guests', 'guests'],
            ['Nights', 'nights'],
            ['Beds', 'beds', 'bed_type'],
            ['Meals', 'meals', 'breakfast'],
            ['Rate', 'rate', 'rate_type'],
            ['Payment', 'payment', 'payment_terms'],
            ['Cancellation', 'cancellation_policy', 'cancel_by'],
            ['Refunds', 'refund_policy', 'refunds'],
            ['Offer', 'badge'],
          ]
        : [
            ['Brand', 'brand'],
            ['Rating', 'rating'],
            ['Reviews', 'reviews', 'review_count'],
            ['Condition', 'condition'],
            ['Returns', 'returns', 'return_policy'],
            ['Warranty', 'warranty'],
            ['Offer', 'badge'],
          ]
  const rows = fields.flatMap(([label, ...keys]) => {
    const value = word(d, ...keys)
    return value ? [label + ' · ' + value] : []
  })
  if (card.kind === 'hotel') {
    const stars = Number(word(d, 'stars')),
      rating = Number(word(d, 'rating'))
    if (rating > 0 && rating <= 10)
      rows.unshift('Guest rating · ' + (rating > 5 ? rating / 2 : rating).toFixed(1) + '/5')
    if (Number.isInteger(stars) && stars >= 1 && stars <= 5)
      rows.unshift('Hotel class · ' + stars + (stars === 1 ? ' star' : ' stars'))
  }
  for (const [key, label] of [
    ['refundable', 'Refundable'],
    ['breakfast_included', 'Breakfast included'],
    ['taxes_included', 'Taxes included'],
    ['free_cancellation', 'Free cancellation'],
    ['changeable', 'Changeable'],
  ]) {
    if (
      card.kind === 'hotel' &&
      key === 'free_cancellation' &&
      word(d, 'cancellation', 'cancellation_policy')
    )
      continue
    if (key === 'refundable' && d.refundable === true &&
        /\b(?:no refunds?|non[- ]?refundable)\b/i.test(word(d, 'cancellation', 'cancellation_policy'))) {
      rows.push('Refund terms conflict. Confirm with the provider.')
      continue
    }
    if (typeof d[key] === 'boolean') rows.push(label + ' · ' + (d[key] ? 'Yes' : 'No'))
  }
  for (const [key, label] of [
    ['was', 'Previously'],
    ['taxes', 'Taxes'],
    ['fees', 'Fees'],
    ['shipping', 'Shipping'],
    ['resort_fee', 'Resort fee'],
  ]) {
    if (key === 'was') {
      const price = card.kind === 'hotel' ? (d.price_per_night ?? d.pricePerNight ?? d.price) : d.price
      if (price != null && (priceNumber(d.was) ?? 0) <= (priceNumber(price) ?? 0)) continue
    }
    const price = money(d, d[key])
    if (price) rows.push(label + ' · ' + price)
  }
  for (const segment of values(d.segments).slice(0, 16)) {
    const line = [
      word(segment, 'airline', 'carrier'),
      word(segment, 'flight_number', 'flightNumber', 'number'),
      word(segment, 'origin', 'from'),
      word(segment, 'depart_time', 'departTime', 'depart', 'departure'),
      word(segment, 'destination', 'to'),
      word(segment, 'arrive_time', 'arriveTime', 'arrive', 'arrival'),
      word(segment, 'duration'),
      word(segment, 'layover'),
      word(segment, 'cabin'),
      word(segment, 'baggage', 'bags'),
    ]
      .filter(Boolean)
      .join(' · ')
    if (line) rows.push(line)
  }
  const supplied = card.kind === 'shopping' && productOptions(d.options)
  const options = !supplied ? values(d.options) : selection === undefined
    ? supplied.map(o => ({ name: o.name, value: o.values.join(' / ') }))
    : selectedOptions(card, selection)
  for (const item of [...options, ...values(d.specs)]) {
    const line = [word(item, 'label', 'name'), word(item, 'value')].filter(Boolean).join(' · ')
    if (line) rows.push(line)
  }
  return [...new Set(rows)].map((s) => s.slice(0, 600))
}
export function extraDetails(card: Card) {
  const data = card.data
  if (['shopping', 'flight', 'hotel'].includes(card.kind)) {
    const lines = (value: unknown) => typeof value === 'string' ? words([value]) : words(value)
    return [
      ...lines(data.why).map(text => 'Why · ' + text),
      ...lines(data.caution).map(text => 'Caution · ' + text),
      ...lines(data.features),
    ]
  }
  return [...words(data.why), ...words(data.caution), ...words(data.features)]
}
