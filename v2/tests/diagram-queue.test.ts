import assert from 'node:assert/strict'
import test from 'node:test'
import { DiagramQueue } from '../src/components/diagramQueue'
import { diagramTheme, observeTheme } from '../src/components/diagramTheme'
import { closedDiagramFence, diagramScale } from '../src/shared/diagram'

const colors = { bg: '#fff', fg: '#111', accent: '#36c', line: '#777' }

class WorkerStub {
  terminated = false
  onmessage?: (event: { data: string }) => void
  onerror?: (event: { preventDefault: () => void }) => void
  source = ''
  postMessage(message: { source: string }) {
    this.source = message.source
  }
  terminate() {
    this.terminated = true
  }
}

test('six diagrams share slots, cancellation and hung or malformed jobs do not block the rest', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const workers: WorkerStub[] = []
  const queue = new DiagramQueue(() => {
    const worker = new WorkerStub()
    workers.push(worker)
    assert.ok(workers.filter((w) => !w.terminated).length <= 2)
    return worker as unknown as Worker
  })
  const results: string[] = []
  const subscribe = (id: string) =>
    queue.request(id, id, colors, (url) => results.push(id + (url ? '+' : '-')))!
  const cancel = ['a', 'b', 'c', 'd', 'e', 'f'].map(subscribe)
  const second = subscribe('a')
  t.mock.timers.tick(139)
  assert.equal(workers.length, 0)
  t.mock.timers.tick(1)
  assert.deepEqual(
    workers.map((w) => w.source),
    ['a', 'b'],
  )
  cancel[0]()
  assert.equal(workers[0].terminated, false)
  cancel[2]()
  const stale = workers[1].onmessage!
  cancel[1]()
  stale({ data: '<svg/>' })
  assert.equal(workers[1].terminated, true)
  assert.equal(workers.at(-1)?.source, 'd')
  workers[0].onmessage!({ data: '<svg/>' })
  second()
  assert.equal(workers[0].source, 'e')
  workers[0].onerror!({ preventDefault() {} })
  assert.equal(workers.at(-1)?.source, 'f')
  workers.at(-1)!.onmessage!({ data: '<svg/>' })
  subscribe('a')
  t.mock.timers.tick(10000)
  assert.deepEqual(results, ['a+', 'e-', 'f+', 'a+', 'd-'])
  assert.ok(workers.every((w) => w.terminated))
  subscribe('d')
  t.mock.timers.tick(140)
  workers.at(-1)!.onmessage!({ data: '\ud800' })
  assert.equal(results.at(-1), 'd-')
  assert.ok(workers.every((w) => w.terminated))
})

test('an interrupted fence stays literal and a theme switch supersedes running and queued work', (t) => {
  const text = '~~~mermaid\nflowchart LR\nA --> B\n'
  for (const ending of ['', '~~', '```', '~~~ more', '~~~\nunfinished'])
    assert.equal(closedDiagramFence(text + ending, 0, text.length + ending.length), false)
  const quoted = '> ````mermaid\n> pie\n> "work": 1\n> `````'
  assert.equal(closedDiagramFence(quoted, 2, quoted.length), true)
  assert.ok(closedDiagramFence(text + '~~~~  ', 0, text.length + 6))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const workers: WorkerStub[] = []
  const queue = new DiagramQueue(() => {
    const worker = new WorkerStub()
    workers.push(worker)
    return worker as unknown as Worker
  })
  const old = ['a', 'b', 'c'].map((id) => queue.request(id, id, colors, () => assert.fail('stale result')))
  t.mock.timers.tick(140)
  const late = workers[0].onmessage!
  for (const cancel of old) cancel?.()
  assert.ok(workers.every((w) => w.terminated))
  let current = ''
  queue.request('dark', 'a', { ...colors, bg: '#111' }, (value) => {
    current = value
  })
  t.mock.timers.tick(140)
  late({ data: 'old' })
  workers.at(-1)!.onmessage!({ data: 'current' })
  assert.match(current, /current$/)
  t.mock.timers.tick(5000)
  assert.ok(workers.every((w) => w.terminated))
})

test('a single observer samples colors once per appearance for six mounted diagrams and tears down', (t) => {
  let observers = 0,
    disconnected = 0,
    reads = 0,
    notifications = 0
  let change!: () => void
  let tone = '#fff'
  const page = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: {},
    createElement: () => ({
      getContext: () => {
        reads++
        return {}
      },
    }),
  })
  const globals = {
    document: page,
    getComputedStyle: () => ({ getPropertyValue: () => tone }),
    MutationObserver: class {
      constructor(fn: () => void) {
        observers++
        change = fn
      }
      observe() {}
      disconnect() {
        disconnected++
      }
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const stop = Array.from({ length: 6 }, () => {
    assert.equal(diagramTheme()?.bg, tone)
    return observeTheme(() => {
      notifications++
      diagramTheme()
    })
  })
  assert.deepEqual([observers, reads], [1, 1])
  tone = '#111'
  change()
  assert.deepEqual([reads, notifications], [2, 6])
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  change()
  assert.equal(diagramTheme(), undefined)
  assert.equal(reads, 2)
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  for (const off of stop) off()
  page.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual([reads, notifications, disconnected], [3, 18, 1])
})

test('an exported diagram is three times its size until it would pass the pixel or canvas limits', () => {
  assert.equal(diagramScale(400, 200), 3)
  for (const [w, h] of [
    [2_000, 1_500],
    [9_000, 4_000],
    [12_000, 90],
    [80, 20_000],
  ]) {
    const scale = diagramScale(w, h)
    assert.ok(scale > 0 && scale < 3)
    assert.ok(w * h * scale * scale <= 16_000_001)
    assert.ok(Math.max(w, h) * scale <= 16_384.001)
  }
})
