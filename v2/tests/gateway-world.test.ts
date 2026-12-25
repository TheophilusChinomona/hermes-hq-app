import assert from 'node:assert/strict'
import test from 'node:test'
import { createAction } from '../src/shared/quickActions'

// The store reads this window's settings as it loads.
const values = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  localStorage: {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  },
})

test('only the lists that cards point at are read, and an unread list hides nothing', async () => {
  const { missingHere } = await import('../src/components/quick/launch')
  const { worldNeeds } = await import('../src/components/quick/gatewayWorld')
  const { set } = await import('../src/store')
  set({ bots: [{ id: 'otto', name: 'Otto' }] as never })
  const a = (kind: Parameters<typeof createAction>[0], extra: object) => ({
    ...createAction(kind, 'main', 'otto'),
    ...extra,
  })
  const goal = a('goal', { goalId: 'g' }),
    list = a('tasks', { taskView: 'list:l' }),
    today = a('tasks', {}),
    tile = a('dashboard-tile', { pin: 'p' })
  const page = a('dashboard-page', { dashboardPageId: 'q' }),
    job = a('job-card', { job: 'otto|j' }),
    board = a('kanban', { boardSlug: 'b' })
  assert.deepEqual(worldNeeds([goal, job, job, board, a('kanban', { boardSlug: undefined })]), {
    tasks: true,
    tiles: false,
    jobs: ['otto'],
    boards: ['otto'],
  })
  assert.deepEqual(worldNeeds([a('send', {})]), { tasks: false, tiles: false, jobs: [], boards: [] })
  const all = [goal, list, today, tile, page, job, board]
  for (const card of all) assert.equal(missingHere(card), false, card.kind)
  const here = {
    tasks: true,
    goals: ['g'],
    lists: ['l'],
    pins: ['p'],
    tilePages: ['q'],
    jobs: { otto: ['j'] },
    boards: { otto: ['b'] },
  }
  for (const card of all) assert.equal(missingHere(card, here), false, card.kind)
  const elsewhere = {
    tasks: true,
    goals: [],
    lists: [],
    pins: [],
    tilePages: [],
    jobs: { otto: [] },
    boards: { otto: [] },
  }
  assert.deepEqual(
    all.filter((card) => missingHere(card, elsewhere)),
    [goal, list, tile, page, job, board],
  )
  assert.equal(missingHere(today, { tasks: false }), true)
  assert.equal(missingHere(a('send', { bot: 'wren' })), true)
})
