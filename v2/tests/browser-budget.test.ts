import assert from 'node:assert/strict'
import test from 'node:test'
import { createContext, runInContext } from 'node:vm'
import {
  idlePage,
  livePageLimit,
  resumeHistory,
  trackEdits,
  trimPages,
  type PageActivity,
} from '../electron/browserBudget'

type Page = PageActivity & { id: string; version: number }
function tabs() {
  const pages = new Map<string, Page>()
  for (let i = 0; i < 20; i++) {
    const id = (i % 2 ? 'jasper' : 'atlas') + i
    pages.set(id, { id, version: 1, token: 'ready' })
  }
  return pages
}

test('one budget spans 20 pages across chats and protects edits, shares and playing media under pressure', async () => {
  const pages = tabs()
  const [share, form, media, visible, preview, detached, loading] = [...pages.values()]
  share.sharing = true
  form.edited = true
  media.playing = true
  preview.preview = {}
  detached.detached = {}
  loading.token = undefined
  const suspended: string[] = []
  const trim = (limit: number) =>
    trimPages(
      pages,
      limit,
      (page) => page !== visible,
      async () => true,
      ({ id }) => {
        suspended.push(id)
        pages.delete(id)
      },
    )
  await trim(livePageLimit({ free: 10, available: 1024 * 1024 }))
  assert.equal(pages.size, 8)
  assert.deepEqual(suspended.slice(0, 2), ['jasper7', 'atlas8'])
  const low = livePageLimit({ free: 100, purgeable: 200 })
  await trim(low)
  assert.deepEqual([...pages.values()], [share, form, media, visible, preview, detached, loading])
  share.sharing = false
  media.playing = false
  loading.token = 'ready'
  await trim(low)
  assert.deepEqual([...pages.values()], [form, visible, preview, detached])
})

test('inspection races cannot remove a reselected, replaced or newly busy page', async () => {
  const pages = tabs()
  const [again, replacement, active, media, edited, failed, unsafe] = [...pages.values()]
  let selected: Page | undefined
  await trimPages(
    pages,
    8,
    (page) => page !== selected,
    async (page) => {
      if (page === again) page.version++
      if (page === replacement) pages.set(page.id, { ...page })
      if (page === active) selected = page
      if (page === media) media.playing = true
      if (page === edited) edited.edited = true
      if (page === failed) throw Error('unavailable')
      return page !== unsafe
    },
    (page) => pages.delete(page.id),
  )
  assert.equal(pages.size, 8)
  for (const page of [again, replacement, active, media, edited, failed, unsafe])
    assert.ok(pages.has(page.id))
})

test('sleeping pages retain safe Back and Forward entries without opaque form data or callbacks', () => {
  const rows = ['first', 'second', 'third'].map((title) => ({
    url: 'https://studio.test/' + title,
    title,
    pageState: 'fictional form state',
  }))
  assert.deepEqual(resumeHistory(rows, 1, rows[1].url), {
    index: 1,
    entries: rows.map(({ url, title }) => ({ url, title })),
  })
  assert.equal(resumeHistory(rows, 0, rows[1].url), undefined)
  for (const url of ['https://studio.test/logout', 'file:///invalid', 'https://studio.test/?code=fixture']) {
    assert.equal(resumeHistory([...rows, { url, title: 'unsafe' }], 1, rows[1].url), undefined)
  }
})

test('the isolated page probe protects autofill, edits, media and embedded content without returning their data', () => {
  const window = new EventTarget()
  const field = { value: '', defaultValue: '' }
  const player = { paused: true, ended: false }
  let embedded = false
  const context = createContext({
    window,
    HTMLOptionElement: class {},
    document: {
      designMode: 'off',
      querySelector: (selector: string) => embedded && selector.split(',').includes('canvas'),
      querySelectorAll: (selector: string) => (selector === 'audio,video' ? [player] : [field]),
    },
  })
  const inspect = () => runInContext(idlePage, context)
  assert.equal(inspect(), false)
  runInContext(trackEdits, context)
  assert.equal(inspect(), true)
  field.value = 'Unsaved notes'
  assert.equal(inspect(), false)
  field.value = ''
  player.paused = false
  assert.equal(inspect(), false)
  player.paused = true
  embedded = true
  assert.equal(inspect(), false)
  embedded = false
  assert.equal(inspect(), true)
  window.dispatchEvent(new Event('input'))
  runInContext(trackEdits, context)
  assert.equal(inspect(), false)
})
