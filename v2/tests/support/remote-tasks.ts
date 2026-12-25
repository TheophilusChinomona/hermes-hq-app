import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper } from './fixture'
import { base, installStudio } from './studio'

export type Row = Record<string, unknown> & { id: string; rev: number }
export type Store = {
  rev: number
  tasks: Row[]
  goals: Row[]
  sections: Row[]
  ideas: Row[]
  offers: Row[]
  pages: Record<string, string>
  ranAt: string
  looking: boolean
  writes: { path: string; method: string; body: Record<string, unknown> }[]
}
declare const globalThis: { fetch: typeof fetch; phoneTasks: Store; studioAttempts: number }

// The add-on's own routes over a small store in the main process.
export async function openTasks(
  app: ElectronApplication,
  page: Page,
  studio: Fixture,
  seed: Partial<Store> = {},
) {
  await installStudio(app, studio)
  await app.evaluate(
    (_, { origin, seed }) => {
      globalThis.studioAttempts = 1
      const root = '/api/plugins/hermes-hq-push'
      const old = new Date(Date.now() - 20 * 864e5).toISOString()
      const state: Store = (globalThis.phoneTasks = {
        rev: 1,
        writes: [],
        looking: false,
        ranAt: new Date(Date.now() - 3 * 36e5 - 6e4).toISOString(),
        sections: [
          { id: 'home', name: 'Home', color: 'blue', rev: 0 },
          { id: 'work', name: 'Work', rev: 0 },
          { id: 'shop', name: 'Shop', rev: 0 },
        ],
        goals: [
          {
            id: 'draw-goal',
            rev: 1,
            title: 'Draw every day',
            why: 'To relax',
            status: 'active',
            lead: 'jasper',
            helpers: [],
            milestones: [],
            created_at: old,
          },
          {
            id: 'book-goal',
            rev: 1,
            title: 'Bind a sample book',
            status: 'active',
            helpers: [],
            milestones: [
              { id: 'paper', title: 'Paper stock', done: false },
              { id: 'cover', title: 'Cover', done: false },
            ],
          },
        ],
        tasks: [
          { id: 'late', title: 'Print the labels', due: '2026-01-05', section: 'work', who: 'me' },
          { id: 'plain', title: 'Sort the drawer', who: 'me', created_by: 'you' },
          {
            id: 'stale',
            title: 'Compare three printers',
            who: 'me',
            created_by: 'jasper',
            created_at: old,
            updated_at: old,
          },
          { id: 'shared', title: 'Choose the thread', who: 'together', bot: 'jasper', created_by: 'you' },
          {
            id: 'swatch',
            title: 'Order swatches',
            who: 'me',
            goal: 'book-goal',
            milestone: 'paper',
            created_by: 'you',
          },
        ].map((t) => ({ rev: 1, status: 'open', ...t })),
        ideas: [
          {
            id: 'idea',
            rev: 0,
            title: 'Renew the pass',
            why: 'It runs out soon',
            who: 'me',
            bot: 'jasper',
            state: 'new',
          },
        ],
        offers: [],
        pages: {},
      })
      Object.assign(state, seed, { tasks: [...state.tasks, ...(seed.tasks ?? [])] })
      const previous = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || !url.pathname.startsWith(root)) return previous(input, init)
        const path = url.pathname.slice(root.length),
          method = init?.method ?? 'GET'
        const settings = { enabled: true, goals: true, ideas: true, ideas_bot: 'jasper' }
        if (path === '/tasks' && method === 'GET')
          return Response.json({
            rev: state.rev,
            tasks: state.tasks,
            goals: state.goals,
            sections: state.sections,
            fields: true,
            goal_bots: true,
            ...(state.tasks.some((t) => state.pages[String(t.id)]) && { pages: true }),
            settings,
            offers: state.offers,
            suggestions: state.ideas.filter((i) => i.state === 'new'),
          })
        if (path === '/tasks/settings') return Response.json(settings)
        if (path === '/tasks/ideas' && method === 'GET')
          return Response.json({ on: true, at: '07:30', ran_at: state.ranAt, looking: state.looking })
        const drawn = /^\/(?:goals|tasks)\/([\w-]+)\/page$/.exec(path)
        if (drawn)
          return state.pages[drawn[1]]
            ? new Response(state.pages[drawn[1]], { headers: { 'content-type': 'text/html; charset=utf-8' } })
            : Response.json({}, { status: 404 })
        const body = JSON.parse(String(init?.body || '{}'))
        state.writes.push({ path, method, body })
        state.rev++
        if (path === '/tasks/ideas/run') {
          state.looking = true
          return Response.json({ started: true })
        }
        const idea = /^\/tasks\/ideas\/(\w+)\/(dismiss|restore)$/.exec(path)
        if (idea) {
          state.ideas.find((i) => i.id === idea[1])!.state = idea[2] === 'dismiss' ? 'dismissed' : 'new'
          return Response.json({ idea: {} })
        }
        const offer = state.offers.find((o) => path === '/tasks/offers/' + o.id)
        if (offer) {
          const goal = state.goals.find((g) => g.id === offer.goal)!
          const accepted = body.action === 'accept' && body.plan !== false
          if (accepted) {
            goal.milestones = (offer.milestones as Row[]).map((m, i) => ({
              ...m,
              id: 'made-' + i,
              done: false,
            }))
            goal.rev++
          }
          Object.assign(offer, {
            state: accepted ? 'accepted' : 'declined',
            added: [],
            made_milestones: accepted ? (goal.milestones as Row[]).map((m) => m.id) : [],
          })
          return Response.json({ rev: state.rev, offer, goals: state.goals, sections: state.sections })
        }
        if (path === '/tasks/sections') {
          state.sections = body.sections.map((s: Row, i: number) => ({ ...s, id: s.id || 'made-' + i }))
          return Response.json({ sections: state.sections })
        }
        if (path === '/tasks' && method === 'POST') {
          const task = {
            ...body,
            id: 'new-' + state.rev,
            rev: 1,
            status: 'open',
            created_by: 'you',
            position: state.rev,
          }
          state.tasks.push(task)
          return Response.json(task)
        }
        const kind = path.startsWith('/goals/') ? 'goals' : 'tasks'
        const row = state[kind].find((r) => r.id === path.split('/')[2])
        if (row && kind === 'tasks' && method === 'DELETE') {
          state.tasks.splice(state.tasks.indexOf(row), 1)
          return Response.json({ rev: state.rev })
        }
        if (!row || method !== 'PATCH') return new Response(null, { status: 404 })
        if (row.rev !== body.rev) return new Response(null, { status: 409 })
        // The answers the add-on works out for itself.
        const { keep, offer_answer, ...sent } = body
        if (sent.measure) sent.measure = { ...(row.measure as object), ...sent.measure }
        if (keep) sent.kept_at = new Date().toISOString()
        if (offer_answer === 'keep') sent.offer = { ...(row.offer as object), kept: true }
        if (offer_answer === 'done') {
          const { what } = row.offer as { what: string }
          Object.assign(
            sent,
            { offer: null },
            what === 'goal'
              ? { status: 'achieved' }
              : {
                  milestones: (row.milestones as Row[]).map((m) =>
                    m.id === what ? { ...m, done: true } : m,
                  ),
                },
          )
        }
        return Response.json(
          Object.assign(row, sent, { rev: row.rev + 1, updated_at: new Date().toISOString() }),
        )
      }
    },
    { origin: base, seed },
  )
  await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
  await expect.poll(() => app.windows().length).toBe(2)
  const remote = app.windows().find((w) => w !== page)!
  remote.setDefaultTimeout(9000)
  await jasper(remote)
  await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await (await app.browserWindow(remote)).evaluate((win) => win.setContentSize(1280, 900))
  await remote
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await remote
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = remote.getByRole('main', { name: 'Tasks', exact: true })
  await expect(panel.getByText('Print the labels')).toBeVisible()
  return {
    remote,
    panel,
    store: () => app.evaluate(() => globalThis.phoneTasks),
    item: (name: string | RegExp) => remote.getByRole('menuitem', { name }),
    change: (values: Partial<Store>) =>
      app.evaluate((_, next) => {
        Object.assign(globalThis.phoneTasks, next)
      }, values),
  }
}
export function close(studio: Fixture) {
  for (const socket of studio.gateway.clients) socket.terminate()
  studio.gateway.close()
}
