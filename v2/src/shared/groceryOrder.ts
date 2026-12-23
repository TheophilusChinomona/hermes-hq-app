import { ambiguousHeader, jsonRecord, money, priceNumber, values, word, type Card } from './chatCards'
import { string } from './identity'
import { uiText } from './localization'

export type GroceryLine = {
  index: number
  title: string
  detail: string
  qty: number
  price: string
  cents?: number
  backup: string
}
export type GroceryGroup = { name: string; lines: GroceryLine[]; subtotal: string }
export type Grocery = { groups: GroceryGroup[]; count: number; charges: { label: string; amount: string }[] }

export const isEstimate = (card: Card) => card.kind === 'order' && card.data.estimated === true

// Only a cart with grocery terms uses this layout. Every other order keeps
// the ordinary review.
export function groceryOrder(card: Card): Grocery | undefined {
  if (card.kind !== 'order') return
  const a = card.data
  const items = values(a.items)
  if (!isEstimate(card) && !word(a, 'pickup') && !items.some((i) => word(i, 'group') || word(i, 'backup'))) return
  const cents = (n: number) => Math.round(n * 100)
  const charges = values(a.charges)
  const total = cents(priceNumber(a.total) ?? 0)
  const fees = charges.reduce((sum, c) => {
    const raw = word(c, 'amount')
    return sum + cents(priceNumber(raw.replace(/^-/, '')) ?? 0) * (raw.startsWith('-') ? -1 : 1)
  }, 0)
  const quantity = (i: Record<string, unknown>) => Number(i.qty ?? 1)
  // A seller can list the price of one or of the whole line. Use the reading
  // which adds up to the total, and show line amounts throughout.
  const lines = items.reduce((sum, i) => sum + cents(priceNumber(i.price) ?? 0), 0)
  const units = items.reduce((sum, i) => sum + cents(priceNumber(i.price) ?? 0) * quantity(i), 0)
  const each = lines + fees !== total && units + fees === total
  const groups = new Map<string, GroceryLine[]>()
  items.forEach((item, index) => {
    const price = priceNumber(item.price)
    const amount = price == null ? undefined : cents(price) * (each ? quantity(item) : 1)
    const name = word(item, 'group')
    const line = {
      index,
      title: word(item, 'title'),
      detail: word(item, 'detail'),
      qty: quantity(item),
      price: amount == null ? '' : money(a, amount / 100),
      cents: amount,
      backup: word(item, 'backup'),
    }
    groups.set(name, [...(groups.get(name) || []), line])
  })
  const named = [...groups].some(([name]) => name)
  return {
    count: items.length,
    groups: [...groups].map(([name, rows]) => ({
      name: name || (named ? 'Other items' : ''),
      lines: rows,
      subtotal: rows.every((r) => r.cents != null)
        ? money(a, rows.reduce((sum, r) => sum + r.cents!, 0) / 100)
        : '',
    })),
    charges: charges.map((c) => {
      const raw = word(c, 'amount')
      const value = money(a, raw.replace(/^-/, ''))
      return { label: word(c, 'label'), amount: priceNumber(raw) === 0 ? uiText('Free') : value && raw.startsWith('-') ? '−' + value : value }
    }),
  }
}

export const maxQuantity = 99

// Quantities travel by position, so two lines with the same name stay apart.
export function quantityEntry(changes: Record<number, number>) {
  return Object.keys(changes).length ? JSON.stringify(changes) : ''
}

// The app never works out a new price. It releases this order without a
// charge and asks for a card with the store's own total.
export function quantityChanges(card: Card, entry: string) {
  const invalid = 'Review the cart again before changing it.'
  const raw = jsonRecord(entry)
  const items = values(card.data.items)
  const keys = Object.keys(raw)
  if (!groceryOrder(card) || !keys.length) throw Error(invalid)
  let left = items.length
  const lines = keys.map((key) => {
    const item = /^\d+$/.test(key) ? items[Number(key)] : undefined
    const next = raw[key]
    const now = Number(item?.qty ?? 1)
    if (
      !item ||
      typeof next !== 'number' ||
      !Number.isInteger(next) ||
      next < 0 ||
      next > Math.max(maxQuantity, now) ||
      next === now ||
      ambiguousHeader(string(item.title))
    )
      throw Error(invalid)
    if (!next) left--
    const detail = word(item, 'detail')
    const name = word(item, 'title') + (detail && !ambiguousHeader(detail) ? ' (' + detail + ')' : '')
    return next ? '- ' + name + ': ' + next + ' instead of ' + now : '- Remove ' + name
  })
  if (!left) throw Error('Cancel the order to remove every item.')
  return lines
}
