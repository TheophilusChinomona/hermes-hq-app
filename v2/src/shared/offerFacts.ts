import { comparisonTerms } from './cardActions'
import { uiText } from './localization'
import { fare, line, money, priceNumber, stockLabel, values, word, words, type Card } from './chatCards'

export type OfferKind = 'flight' | 'hotel' | 'shopping'
export const isOffer = (card: Card) =>
  card.kind === 'flight' || card.kind === 'hotel' || card.kind === 'shopping'
/** Two or more offers of one kind read as a short list. */
export const isOfferList = (cards: Card[]) =>
  cards.length > 1 &&
  isOffer(cards[0]) &&
  cards.every((card) => card.kind === cards[0].kind && !card.before && !card.after)

/** How many offers show at first: four flights, or five of a long list of products or stays. */
export const offersShown = (kind: Card['kind'], count: number) =>
  kind === 'flight' ? 4 : count >= 9 ? 5 : count

const lines = (value: unknown) => (typeof value === 'string' ? words([value]) : words(value))
const rule =
  /^(?:Carry-on|Checked bags|Changes|Refunds|Cancellation|Refundable|Changeable|Free cancellation|Refund terms conflict)\b/

/** Everything an offer's page lists, in the order it is read: the trip, the rules, the reasons, then the rest. */
export function offerFacts(card: Card) {
  const d = card.data
  const legs =
    card.kind !== 'flight'
      ? []
      : values(d.segments)
          .slice(0, 16)
          .flatMap((leg) => {
            const from = word(leg, 'origin', 'from'),
              to = word(leg, 'destination', 'to')
            if (!from || !to) return []
            return [
              {
                route: from + ' → ' + to,
                duration: word(leg, 'duration'),
                detail: line(
                  [
                    word(leg, 'depart_time', 'departTime', 'depart', 'departure'),
                    word(leg, 'arrive_time', 'arriveTime', 'arrive', 'arrival'),
                  ]
                    .filter(Boolean)
                    .join(' – '),
                  [word(leg, 'airline', 'carrier'), word(leg, 'flight_number', 'flightNumber', 'number')]
                    .filter(Boolean)
                    .join(' '),
                  word(leg, 'cabin'),
                  word(leg, 'baggage', 'bags'),
                ),
                layover: word(leg, 'layover'),
              },
            ]
          })
  const terms = comparisonTerms(legs.length ? { ...card, data: { ...d, segments: undefined } } : card)
  const rules = card.kind === 'flight' ? terms.filter((term) => rule.test(term)) : []
  return {
    legs,
    rules,
    why: lines(d.why),
    caution: lines(d.caution),
    details: [...terms.filter((term) => !rules.includes(term)), ...lines(d.features)],
  }
}

/** The line over a list of flights: the Bot's trip, else the route every flight shares. */
function sharedRoute(cards: Card[]) {
  return cards.every((card) => card.title === cards[0].title) ? cards[0].title : ''
}
export function offerHeader(cards: Card[]) {
  const trip = word(cards[0].data, 'trip')
  const same = cards.every((card) => word(card.data, 'trip') === trip)
  const relaxed = words(cards[0].data.relaxedFilters).slice(0, 4)
  const note = cards[0].note
  return {
    title: (same && trip) || (cards[0].kind === 'flight' ? sharedRoute(cards) : ''),
    note: note && cards.every((card) => card.note === note) ? note : '',
    relaxed: relaxed.length ? relaxed.join(', ') : '',
  }
}

/** One offer in the list: what tells it apart from the next one. */
export function offerRow(card: Card, cards: Card[]) {
  const d = card.data
  const price = card.kind === 'hotel' ? (d.price_per_night ?? d.pricePerNight ?? d.price) : d.price
  const cost = card.kind === 'hotel' ? fare(d, price) : ''
  const row = {
    price: cost ? cost + '/nt' : (card.amount ?? ''),
    was: (priceNumber(d.was) ?? 0) > (priceNumber(price) ?? 0) ? money(d, d.was) : '',
    badge: word(d, 'badge'),
  }
  if (card.kind === 'flight') {
    const times = word(d, 'times'),
      route = sharedRoute(cards)
    const header = offerHeader(cards).title
    const named = !!route && route.split(' → ').every((place) => header.includes(place))
    return {
      ...row,
      title: !times ? card.title : named ? times : times + '  ·  ' + card.title,
      detail: line(
        word(d, 'airline', 'carrier'),
        word(d, 'duration'),
        word(d, 'stopLabel'),
        word(d, 'fare_tier', 'fareTier', 'fare_class', 'fare_type') || word(d, 'cabin'),
      ),
      extra: line(word(d, 'carry_on', 'carryOn'), word(d, 'refund_rule', 'refundRule')),
    }
  }
  if (card.kind === 'hotel') {
    const rating = Number(word(d, 'rating')),
      stars = word(d, 'stars'),
      cancellation = word(d, 'cancellation', 'cancellation_policy')
    const known =
      line(
        rating > 0 && rating <= 10 ? (rating > 5 ? rating / 2 : rating).toFixed(1) + '/5' : '',
        word(d, 'neighborhood', 'area'),
      ) ||
      word(d, 'address') ||
      word(d, 'distance') ||
      (stars && stars + '-star')
    const free = /^free cancel/i.test(cancellation)
    return {
      ...row,
      title: card.title,
      detail: known
        ? line(known, free ? uiText('Free cancellation') : '')
        : cancellation || word(d, 'breakfast'),
      extra: '',
    }
  }
  const rating = word(d, 'rating')
  return {
    ...row,
    title: card.title,
    detail: line(card.overline, rating && '★ ' + rating, stockLabel(d), word(d, 'delivery')),
    extra: '',
  }
}
