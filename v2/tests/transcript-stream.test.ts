import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewWords, streamMarkdown } from '../src/components/streamMarkdown'

test('a partial link never exposes escaped or nested destinations on pause', () => {
  const start = '[A](https://fixture.invalid/a\\)private-token'
  assert.deepEqual(previewWords(start), { words: '[A]', partial: true })
  assert.deepEqual(previewWords(start + ') and [B](a(b)c)'), { words: '[A] and [B]', partial: false })
  assert.deepEqual(previewWords(start + ') [B](a(b)'), { words: '[A] [B]', partial: true })
})
import { transcriptScroll } from '../src/components/transcriptScroll'

test('blank lines and shorter or mismatched fence markers cannot commit a growing code block', () => {
  const intro = 'Café ☕️\r\n\r\n'
  const open = '~~~~js\n'
  const first = streamMarkdown(intro + open + 'const a =')
  assert.equal(first.blocks[0].text, intro)
  let preview = first
  for (const delta of [' 1\n\n', '```\n', '~~~\n', '~~~~ suffix\n', 'b'.repeat(63000), '\n~~~~']) {
    preview = streamMarkdown(preview.text + delta, preview)
    assert.equal(preview.blocks, first.blocks)
    assert.equal(preview.fence, '~~~~')
    assert.equal(preview.start, intro.length)
  }
  const closed = streamMarkdown(preview.text + '~\r\nTail', preview)
  assert.equal(closed.blocks.length, 2)
  assert.equal(closed.blocks[0], first.blocks[0])
  assert.equal(closed.fence, '')
  assert.equal(closed.text.slice(closed.start), 'Tail')
  assert.equal(closed.blocks.map((b) => b.text).join(''), closed.text.slice(0, closed.start))
})

test('a revised public snapshot replaces every previous block and pending fence immediately', () => {
  const before = streamMarkdown('Old heading\n\n```python\nold')
  for (const text of ['', 'New heading\n\nNew tail', 'Old heading\n\n**Replacement**']) {
    const next = streamMarkdown(text, before)
    assert.deepEqual(next, streamMarkdown(text))
    assert.equal(next.fence, '')
  }
})

function viewport() {
  const el = {
    scrollTop: 0,
    scrollHeight: 1200,
    clientHeight: 300,
    getBoundingClientRect: () => ({ top: 120, height: 300 }),
    scrollTo({ top, behavior }: ScrollToOptions) {
      if (behavior === 'instant') el.scrollTop = top!
    },
  }
  return el as unknown as HTMLElement
}
const rows = Array.from({ length: 12 }, (_, i) => ({ id: 'sample-' + i }))
const tops = rows.map((_, i) => i * 100)
const quiet = () => {}

test('prepend, remount and late height corrections use the latest pane-relative reading position', () => {
  const pane = viewport()
  const scroll = transcriptScroll('chat', quiet)
  scroll.sync(pane, rows, tops, 76, 'layout')
  assert.equal(pane.scrollTop, 900)
  pane.scrollTop = 0
  assert.equal(scroll.sync(pane, rows, tops, 76, 'scroll'), true)
  pane.scrollTop = 348
  scroll.sync(pane, rows, tops, 76, 'scroll')
  const loaded = [{ id: 'earlier' }, ...rows]
  const measured = [0, ...tops.map((n) => n + 173)]
  scroll.sync(pane, loaded, measured, 76, 'layout')
  assert.equal(pane.scrollTop, 521)
  scroll.save()
  const other = viewport()
  transcriptScroll('other', quiet).sync(other, rows, tops, 76, 'layout')
  assert.equal(other.scrollTop, 900)
  const back = viewport()
  const returned = transcriptScroll('chat', quiet)
  returned.sync(back, rows, tops, 76, 'layout')
  assert.equal(back.scrollTop, 348)
  const resized = tops.map((top, i) => (i < 4 ? top : top + 90))
  returned.sync(back, rows, resized, 76, 'layout')
  assert.equal(back.scrollTop, 438)
  // Find wins even before the browser delivers the corresponding scroll event.
  const target = {
    getBoundingClientRect: () => ({ top: 352, height: 16 }),
    closest: () => ({ dataset: { history: 'sample-6' }, getBoundingClientRect: () => ({ top: 282 }) }),
  }
  returned.center(back, target as unknown as HTMLElement)
  assert.equal(back.scrollTop, 528)
  returned.sync(
    back,
    rows,
    resized.map((top) => top + 20),
    76,
    'layout',
  )
  assert.equal(back.scrollTop, 548)
})

test('a small manual scroll stops follow, and interrupting a smooth jump never snaps to a growing tail', () => {
  const pane = viewport()
  const scroll = transcriptScroll('reply', quiet)
  scroll.sync(pane, rows, tops, 0, 'layout')
  pane.scrollTop -= 5
  scroll.sync(pane, rows, tops, 0, 'scroll')
  const grow = () => {
    Reflect.set(pane, 'scrollHeight', pane.scrollHeight + 120)
    scroll.sync(pane, rows, tops, 0, 'layout')
  }
  grow()
  assert.equal(pane.scrollTop, 895)
  const media = globalThis.matchMedia
  try {
    let reduced = false
    globalThis.matchMedia = () => ({ matches: reduced }) as MediaQueryList
    scroll.bottom(pane)
    pane.scrollTop = 936
    scroll.sync(pane, rows, tops, 0, 'scroll')
    scroll.interrupt(pane)
    scroll.sync(pane, rows, tops, 0, 'end')
    grow()
    assert.equal(pane.scrollTop, 936)
    reduced = true
    scroll.bottom(pane)
    grow()
    assert.equal(pane.scrollTop, pane.scrollHeight - pane.clientHeight)
  } finally {
    if (media) globalThis.matchMedia = media
    else Reflect.deleteProperty(globalThis, 'matchMedia')
  }
})

test('a regrouped first step or activity bundle restores the following message including manual movement', () => {
  for (const prefix of ['', 'activity:']) {
    const pane = viewport()
    const scroll = transcriptScroll('regroup-' + prefix, quiet)
    const group = (id: number) => ({ id: prefix + 'tool:' + id })
    const initial = [group(5), ...rows.slice(1)]
    scroll.sync(pane, initial, tops, 0, 'layout')
    pane.scrollTop = 0
    scroll.sync(pane, initial, tops, 0, 'scroll')
    pane.scrollTop = 11
    const loaded = [{ id: 'new' }, group(2), ...rows.slice(1)]
    scroll.sync(pane, loaded, [0, 200, ...tops.slice(1).map(y => y + 240)], 0, 'layout')
    assert.equal(pane.scrollTop, 251)
  }
})
