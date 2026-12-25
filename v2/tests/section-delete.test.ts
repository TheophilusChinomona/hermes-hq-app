import assert from 'node:assert/strict'
import test from 'node:test'

// The store reads these at import time. Every name is fictional.
const saved = new Map<string, string>()
const writes: { profile: string; section: string }[] = []
let refuse = ''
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
  hq: {
    call: async (method: string, params: { profile: string; changes: { section: string } }) => {
      if (method !== 'edit') return
      if (params.profile === refuse) throw Error('Could not save.')
      writes.push({ profile: params.profile, section: params.changes.section })
      const bot = useHQ.getState().bots.find((b) => b.id === params.profile)!
      return { ...bot, section: params.changes.section }
    },
    rpc: async () => ({}),
    windowAction: async () => undefined,
  },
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
const {
  askDeleteSection,
  cancelDeleteSection,
  deleteSection,
  restoreSection,
  sectionDeleteMessage,
  undoDeleteSection,
  useSectionDelete,
} = await import('../src/sectionDelete')
type State = ReturnType<typeof useHQ.getState>
const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const bot = (id: string, section: string) => ({ id, name: id, section, shape: 'circle', color: '#113355' })
const sectionOf = (id: string) => useHQ.getState().bots.find((b) => b.id === id)?.section

function reset(host: object = { engine: 'hermes', primary: 'default' }) {
  writes.length = 0
  refuse = ''
  useSectionDelete.setState({ ask: undefined, pending: [], undo: undefined, failed: undefined })
  useHQ.setState((s) => ({
    status: 'online',
    host: host as State['host'],
    threads: {},
    bots: [bot('ivy', 'Studio'), bot('wren', 'Studio'), bot('otto', 'Home')] as State['bots'],
    prefs: { ...s.prefs, sections: ['Home', 'Studio', 'Garden'], collapsed: ['Studio'] },
  }))
}

test('the confirmation says where bots and group chats go', () => {
  assert.equal(sectionDeleteMessage(0, 0), undefined)
  assert.equal(sectionDeleteMessage(1, 0), 'Its bot moves to Unassigned.')
  assert.equal(sectionDeleteMessage(3, 0), 'Its 3 bots move to Unassigned.')
  assert.equal(sectionDeleteMessage(0, 1), 'Its group chat moves to Unassigned.')
  assert.equal(sectionDeleteMessage(2, 1), 'Its 2 bots and 1 group chat move to Unassigned.')
  assert.equal(sectionDeleteMessage(1, 2), 'Its 1 bot and 2 group chats move to Unassigned.')
  assert.deepEqual(restoreSection(['A', 'C'], 'B', 1), ['A', 'B', 'C'])
  assert.deepEqual(restoreSection(['A'], 'B', 7), ['A', 'B'])
  assert.deepEqual(restoreSection(['A', 'B'], 'B', 0), ['A', 'B'])
})

test('deleting asks, moves each bot, and Undo puts the section and its bots back', async () => {
  reset()
  askDeleteSection('Studio')
  assert.equal(useSectionDelete.getState().ask?.message, 'Its 2 bots move to Unassigned.')
  assert.equal(writes.length, 0)
  cancelDeleteSection()
  assert.equal(useSectionDelete.getState().ask, undefined)
  deleteSection('Studio')
  assert.deepEqual(useHQ.getState().prefs.sections, ['Home', 'Garden'])
  await settle()
  assert.deepEqual(
    writes.map((w) => w.section),
    ['Unassigned', 'Unassigned'],
  )
  assert.equal(sectionOf('ivy'), 'Unassigned')
  assert.equal(sectionOf('otto'), 'Home')
  await undoDeleteSection()
  assert.equal(sectionOf('ivy'), 'Studio')
  assert.equal(sectionOf('wren'), 'Studio')
  assert.deepEqual(useHQ.getState().prefs.sections, ['Home', 'Studio', 'Garden'])
  assert.deepEqual(useHQ.getState().prefs.collapsed, ['Studio'])
})

test('an empty section goes without a question', () => {
  reset()
  askDeleteSection('Garden')
  assert.equal(useSectionDelete.getState().ask, undefined)
  assert.deepEqual(useHQ.getState().prefs.sections, ['Home', 'Studio'])
})

test('a refused write brings the section back and says why', async () => {
  reset()
  refuse = 'wren'
  deleteSection('Studio')
  await settle()
  const { failed, undo, pending } = useSectionDelete.getState()
  assert.deepEqual(failed, { name: 'Studio', error: 'Could not save.' })
  assert.equal(undo, undefined)
  assert.deepEqual(pending, [])
  assert.deepEqual(useHQ.getState().prefs.sections, ['Home', 'Studio', 'Garden'])
})

test('a view-only gateway refuses before anything changes', () => {
  reset({ engine: 'hermes', primary: 'default', readOnly: true })
  deleteSection('Studio')
  assert.ok(useSectionDelete.getState().failed)
  assert.deepEqual(useHQ.getState().prefs.sections, ['Home', 'Studio', 'Garden'])
  assert.equal(writes.length, 0)
})
