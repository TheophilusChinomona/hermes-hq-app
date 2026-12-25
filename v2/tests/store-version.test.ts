import assert from 'node:assert/strict'
import test from 'node:test'
import { checkoutURL } from '../electron/cardAnswers'
import { CardCapabilities } from '../electron/cardCapabilities'
import { McpAccounts } from '../electron/mcpAccounts'
import { hermesProgram, startLine, startOutsideStore, untilAnswered } from '../electron/storeStart'
import { storeUpdates } from '../electron/storeUpdates'
import { vaultManager } from '../electron/vault'
import { canOpenAgent } from '../src/shared/availability'
import { cardChoices, cardMessage } from '../src/shared/cardActions'
import type { Card } from '../src/shared/chatCards'
import { leaveOutPayments } from '../src/shared/payments'
import { railAvailable } from '../src/shared/rail'

const order = { kind: 'order', title: 'Studio', amount: '$25.00', data: {} } as unknown as Card
const product = { kind: 'shopping', title: 'Paper', overline: 'Studio', amount: '$25.00', data: {} } as unknown as Card
const actions = (card: Card) => cardChoices(card).map((choice) => choice.action)
const pay = cardChoices(order).find((choice) => choice.action === 'pay')!
const paid = cardMessage(order, 'o-12345678', pay, '')

function vault(items: Record<string, unknown>[]) {
  const calls: string[] = []
  const run = vaultManager(async (_profile, method) => {
    calls.push(method)
    return method === 'vault.list' ? { items } : { sources: [] }
  }, () => 'owner', () => {})
  return { calls, run }
}
const shopping = () => {
  const asked: string[] = []
  const cards = new CardCapabilities(async ({ path }) => {
    asked.push(path)
    return path.endsWith('/status') ? { ok: true, draftCards: true, shoppingCards: true, shoppingLongOrders: true } : { ok: true }
  }, () => 'owner')
  return cards.announce('jasper').then(() => asked.filter((path) => path.endsWith('/cards')))
}

test('every other version keeps payments', async () => {
  assert.deepEqual(actions(order), ['pay', 'cancel'])
  assert.deepEqual(actions(product), ['buy', 'watch price'])
  assert.equal(canOpenAgent(undefined, 'extensions', 'shopping'), true)
  assert.equal((await shopping()).filter((path) => path.includes('/shopping')).length, 2)
  assert.equal((await vault([{ id: 'a', backend: 'local', kind: 'payment' }]).run({ profile: 'jasper' })).items.length, 1)
})

test('the Microsoft Store version cannot save a card, connect a wallet or pay', async () => {
  leaveOutPayments()
  assert.deepEqual(actions(order), ['cancel'])
  assert.deepEqual(actions(product), ['watch price'])
  // An order approved on another device still reads as approved.
  assert.equal(cardMessage(order, 'o-12345678', pay, ''), paid)
  assert.throws(() => checkoutURL({ card: order, later: [], chat: {} as never }, 'o-12345678'), /Microsoft Store/)
  assert.equal(canOpenAgent(undefined, 'extensions', 'shopping'), false)
  assert.equal(canOpenAgent(undefined, 'extensions', 'mcp'), true)
  assert.equal(railAvailable('shopping', undefined), false)

  const { calls, run } = vault([{ id: 'a', backend: 'local', kind: 'payment' }, { id: 'b', backend: 'local', kind: 'login' }])
  const view = await run({ profile: 'jasper' })
  assert.deepEqual(view.items.map((item) => item.kind), ['login'])
  await assert.rejects(run({ profile: 'jasper', edit: { action: 'add', revision: view.revision,
    record: { kind: 'payment', label: 'Card', origin: '', secret: { card_number: '1' } } } }), /Microsoft Store/)
  assert.ok(!calls.includes('vault.add'))

  const asked = await shopping()
  assert.ok(asked.some((path) => path.includes('/drafts/')))
  assert.ok(!asked.some((path) => path.includes('/shopping')))

  const accounts = new McpAccounts(async (_profile, method) => {
    assert.equal(method, 'mcp.servers.list')
    return { servers: [{ name: 'shop', url: 'https://mcp.shop.com/', source: 'config', auth: 'oauth', enabled: true }] }
  }, async () => { throw Error('No request expected.') }, () => 'owner', async () => {})
  const { index } = await accounts.run({ profile: 'default', action: 'list' })
  await assert.rejects(accounts.run({ profile: 'default', action: 'shop', revision: index!.revision }), /Microsoft Store/)
  await assert.rejects(accounts.run({ profile: 'default', action: 'start', name: 'shop', revision: index!.revision }), /Microsoft Store/)
})

test('Check for Updates opens the Microsoft Store', async () => {
  const opened: string[] = []
  const updates = storeUpdates(async (url) => void opened.push(url), () => assert.fail())
  assert.equal(updates.menuItem().label, 'Check for Updates…')
  ;(updates.menuItem().click as () => void)()
  updates.check(false)
  assert.deepEqual(opened, ['ms-windows-store://downloadsandupdates'])
})

test('Hermes starts by its full path, with every value kept out of the script', async () => {
  const file = 'C:\\Users\\Sam Lee\\AppData\\Local\\hermes\\bin\\hermes.exe'
  const exists = (path: string) => path === file
  assert.equal(hermesProgram('hermes', 'relative;C:\\Windows;"C:\\Users\\Sam Lee\\AppData\\Local\\hermes\\bin"', exists), file)
  assert.equal(hermesProgram('hermes', 'C:\\Windows', exists), undefined)
  assert.equal(hermesProgram(file, '', exists), file)
  let ran: [string, Record<string, string>] | undefined
  await startOutsideStore(file, 'scout', 'C:\\Users\\Sam Lee', async (script, values) => { ran = [script, values]; return '' })
  assert.equal(ran![1].HQ_START, `"${file}" --profile scout gateway attach --json --start`)
  assert.equal(ran![1].HQ_START, startLine(file, 'scout'))
  assert.ok(!ran![0].includes('Sam Lee') && !ran![0].includes('scout'))
})

test('waiting for Hermes ends with an answer, the deadline or a cancel', async () => {
  let asked = 0
  const pause = async () => {}
  assert.equal(await untilAnswered(async () => { if (++asked < 3) throw Error('Not yet'); return 'ready' }, Date.now() + 60_000, undefined, pause), 'ready')
  await assert.rejects(untilAnswered(async () => { throw Error('Not yet') }, Date.now() + 100, undefined, pause), /Not yet/)
  await assert.rejects(untilAnswered(async () => 'late', Date.now() + 60_000, AbortSignal.abort(Error('Stopped')), pause), /Stopped/)
})
