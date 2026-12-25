import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { inlinePageShell } from '../electron/inlinePage'

class FakeEvent {
  defaultPrevented = false
  constructor(
    private path: unknown[] = [],
    public isTrusted = true,
  ) {}
  preventDefault() {
    this.defaultPrevented = true
  }
  stopImmediatePropagation() {}
  composedPath() {
    return this.path
  }
}
class FakeElement {
  constructor(private href: string) {}
  matches(selector: string) {
    return selector.includes('a[href]')
  }
  querySelector() {
    return null
  }
  getAttribute(name: string) {
    return name === 'href' ? this.href : null
  }
}

// The shell runs as the page does: HQ hands it a source, then the reader clicks.
function shell(payload: unknown) {
  const listeners = new Map<string, ((e: unknown) => void)[]>()
  const posted: { hqOpen?: string; links?: string }[] = []
  const parent = { postMessage: (data: { hqOpen?: string }) => void posted.push(data) }
  const document = { open: () => listeners.clear(), write() {}, close() {}, body: null }
  const window: Record<string, unknown> = {
    parent,
    document,
    Event: FakeEvent,
    Element: FakeElement,
    setTimeout,
    addEventListener: (type: string, fn: (e: unknown) => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener() {},
  }
  window.window = window
  vm.runInContext(inlinePageShell.match(/<script>([\s\S]*)<\/script>/)![1], vm.createContext(window))
  const send = (type: string, e: unknown) => {
    for (const fn of listeners.get(type) ?? []) fn(e)
  }
  send('message', { source: parent, data: payload })
  return {
    posted,
    click(href: string, trusted = true) {
      const event = new FakeEvent([new FakeElement(href)], trusted)
      send('click', event)
      return event.defaultPrevented
    },
  }
}

test('a link the reader clicks in a running page is handed to HQ with its proof', () => {
  const { click, posted } = shell({ page: '<a href="https://example.com/guide">Guide</a>', links: 'proof-1' })
  assert(click('https://example.com/guide'))
  assert.deepEqual(
    posted.map((p) => [p.hqOpen, p.links]),
    [['https://example.com/guide', 'proof-1']],
  )
})

test('a click made by the page itself, or a page given no proof, opens nothing and still never navigates', () => {
  const page = shell({ page: '<a>Guide</a>', links: 'proof-1' })
  assert(page.click('https://example.com/guide', false))
  assert.deepEqual(page.posted, [])
  for (const payload of ['<a>Guide</a>', { tile: '<a>Guide</a>' }]) {
    const plain = shell(payload)
    assert(plain.click('https://example.com/guide'))
    assert.deepEqual(plain.posted, [])
  }
})
