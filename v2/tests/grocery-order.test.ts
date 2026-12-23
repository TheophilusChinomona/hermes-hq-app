import assert from 'node:assert/strict'
import test from 'node:test'
import { cardId, cardsFor } from '../src/shared/chatCards'
import { cardChoices, cardMessage, cardReceipt } from '../src/shared/cardActions'
import { groceryOrder } from '../src/shared/groceryOrder'
import type { Message } from '../src/shared/types'
import { groceryArgs } from './support/grocery'

const tool = (args: object, result: object = { ok: true }): Message => ({
  id: 'row:1', role: 'tool', name: 'order_card', text: '', time: Date.now(), args: JSON.stringify(args), result: JSON.stringify(result),
})
const read = (patch = {}, result?: object) => cardsFor(tool({ ...groceryArgs, ...patch }, result))[0]
const wire = async (card: ReturnType<typeof read>, action: string, entry = '') =>
  cardMessage(card, await cardId(card), cardChoices(card).find((c) => c.action === action)!, entry)

test('groups every item, with subtotals that add up to the estimate', () => {
  const card = read()
  const grocery = groceryOrder(card)!
  assert.equal(grocery.count, 32)
  assert.deepEqual(grocery.groups.map((g) => [g.name, g.lines.length, g.subtotal]), [
    ['Taco night', 3, '$21.50'], ['Veggie soup', 7, '$26.25'], ['My usual', 22, '$132.00'],
  ])
  assert.equal(grocery.groups[0].lines[0].backup, 'store brand')
  assert.equal(cardChoices(card)[0].label, 'Approve about $189.35')
})

test('unit prices become line amounts only when that reading adds up', () => {
  const items = [{ title: 'Milk', qty: 2, price: 3, group: 'Weekly' }, { title: 'Bread', price: 4 }]
  assert.deepEqual(groceryOrder(read({ items, charges: [], total: 10 }))!.groups.map((g) => [g.name, g.subtotal]),
    [['Weekly', '$6.00'], ['Other items', '$4.00']])
  assert.equal(groceryOrder(read({ items, charges: [], total: 7 }))!.groups[0].subtotal, '$3.00')
  assert.equal(groceryOrder(read({ items: [{ title: 'Milk', group: 'Weekly' }], charges: [], total: 7 }))!.groups[0].subtotal, '')
})

test('ordinary orders keep their review and their words', async () => {
  const card = read({ items: [{ title: 'Paper', price: 8 }], charges: [], total: 8, estimated: undefined, pickup: undefined })
  assert.equal(groceryOrder(card), undefined)
  assert.match(await wire(card, 'pay'), /total \$8\.00\. Pay exactly this total\./)
  await assert.rejects(wire(card, 'cancel', '{"0":2}'), /Review the cart/)
})

test('a long order is payable only when the add-on accepted every line', async () => {
  const id = await cardId(read())
  assert.equal(cardChoices(read({}, { order: 'waiting', id })).length, 2)
  const short = await cardId(read({ items: groceryArgs.items.slice(0, 20), charges: [] }))
  assert.equal(cardChoices(read({}, { order: 'waiting', id: short })).length, 0)
})

test('an estimate has no cushion: any other checkout total needs a new card', async () => {
  const text = await wire(read(), 'pay')
  assert.match(text, /estimated total \$189\.35\. Place it only if the checkout still shows exactly this estimated total/)
  assert.equal(cardReceipt(text), 'Approve about $189.35')
})

test('changed quantities never pay, name both amounts and ask for a new card', async () => {
  const card = read()
  const text = await wire(card, 'cancel', '{"0":2,"2":0}')
  assert.match(text, /^\[Hermes HQ order o-[a-f0-9]{8}: cancel\]\nDon't place this order yet\. Nothing should be charged\./)
  assert.match(text, /- Black beans \(15 oz can\): 2 instead of 1\n- Remove Tortillas \(Pack of 10\)$/)
  assert.equal(cardReceipt(text), 'Cart changes sent')
  assert.equal(cardReceipt(await wire(card, 'cancel')), 'Cancel the order')
  for (const entry of ['{"0":1}', '{"0":-1}', '{"0":1.5}', '{"0":100}', '{"99":2}', '{"x":2}', '{"0":"2"}', '{}', 'no'])
    await assert.rejects(wire(card, 'cancel', entry), /Review the cart/, entry)
  const all = JSON.stringify(Object.fromEntries(groceryArgs.items.map((_, i) => [i, 0])))
  await assert.rejects(wire(card, 'cancel', all), /Cancel the order/)
})

test('unclear grocery terms cannot be approved', () => {
  for (const patch of [{ pickup: 'Main\nStreet' }, { pickup: 4 }, { estimated: 'yes' }, { items: [{ title: 'Milk', group: 'A\u202eB' }], charges: [] },
    { items: [{ title: 'Milk', backup: ['Oat'] }], charges: [] }])
    assert.deepEqual(cardChoices(read(patch)), [])
})
