import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// The menu shares its actions with the sidebar, which brings its styles and pictures along.
registerHooks({
  load: (url, context, next) =>
    /\.(css|svg|png|webp|jpe?g|woff2?)(\?|$)|\?url/.test(url)
      ? { format: 'module', source: 'export default ""', shortCircuit: true }
      : next(url, context),
})

// The store reads these at import time. Every name is fictional.
const saved = new Map<string, string>()
const page = Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => {
      saved.set(k, v)
    },
    removeItem: (k: string) => {
      saved.delete(k)
    },
  } as unknown as Storage,
  hq: { call: async () => undefined, rpc: async () => ({}), windowAction: async () => undefined },
  addEventListener() {},
  innerWidth: 1280,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  document: {
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    activeElement: null,
    hasFocus: () => true,
    visibilityState: 'visible',
    addEventListener() {},
    documentElement: { dataset: {}, style: {} },
  },
})
Object.assign(page, { window: page })
const { useHQ } = await import('../src/store')
const { chatMenuState } = await import('../src/chatMenu')
type State = ReturnType<typeof useHQ.getState>
type Listed = NonNullable<Parameters<typeof chatMenuState>[1]>

const state = (thread: object, extra: object = {}) =>
  ({
    ...useHQ.getState(),
    status: 'online',
    host: { engine: 'hermes', primary: 'default' },
    active: 'ivy',
    key: 'ivy',
    bots: [{ id: 'ivy', name: 'Ivy', pinned: true }],
    threads: { ivy: { profile: 'ivy', rows: [], files: [], ...thread } },
    ...extra,
  }) as unknown as State
const menu = (thread: object, extra?: object, listed: object = {}) =>
  chatMenuState(state(thread, extra), listed as Listed)

test('a side chat never lends the Chat menu its Bot’s pin or unread mark', () => {
  assert(menu({ sid: 'main' })?.can.includes('pin'))
  assert.equal(menu({ sid: 'main' })?.pinned, true)
  // Still opening: asked for, but no chat id yet. Then open, but not found in the list.
  for (const thread of [{ requested: 'side' }, { requested: 'side', sid: 'side' }]) {
    const opening = menu(thread)!
    assert(!opening.can.includes('pin') && !opening.can.includes('unread'))
    assert.deepEqual([opening.pinned, opening.unread], [false, false])
  }
  assert(!menu({ requested: 'side' })!.can.includes('rename'))
  assert(menu({ requested: 'side', sid: 'side' })!.can.includes('rename'))
  const row = { id: 'side', title: 'Cover ideas', pinned: false, unread: true }
  const listed = menu({ requested: 'side', sid: 'side' }, {}, { key: 'ivy', row })!
  assert(listed.can.includes('pin') && listed.can.includes('unread'))
  assert.deepEqual([listed.pinned, listed.unread], [false, true])
  // A row kept from the chat shown before is not this chat's.
  assert(!menu({ requested: 'side', sid: 'side' }, {}, { key: 'otto', row })!.can.includes('pin'))
})

test('the main Bot can be pinned, and a hidden pinned Bot reads as unpinned', () => {
  const main = menu(
    { sid: 'main' },
    {
      active: 'default',
      key: 'default',
      bots: [{ id: 'default', name: 'Otto', pinned: false }],
      threads: { default: { profile: 'default', rows: [], files: [], sid: 'main' } },
    },
  )!
  assert(main.can.includes('pin'))
  assert.equal(main.pinned, false)
  assert.equal(
    menu({ sid: 'main' }, { bots: [{ id: 'ivy', name: 'Ivy', pinned: true, hidden: true }] })!.pinned,
    false,
  )
})

test('the Chat menu dims while a dialog or another window covers the chat', () => {
  assert(menu({ sid: 'main' }))
  assert.equal(menu({ sid: 'main' }, { modal: 'model' }), undefined)
  assert.equal(menu({ sid: 'main' }, { gatewayOpen: true }), undefined)
  assert.equal(menu({ sid: 'main' }, { noChat: true }), undefined)
})
