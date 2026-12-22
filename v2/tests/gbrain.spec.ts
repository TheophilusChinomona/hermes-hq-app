import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, isolateTestPointer, test, type Fixture } from './support/fixture'
import { settingsGateway } from './support/settings-gateway'
import { base } from './support/studio'

const plugin = 'hermes-hq-gbrain'
const draft = 'Send the final schedule to the design team.'
const fact = 'The Atlas launch demo starts at 10 a.m. Central on May 21.'
const question = 'Why did we move the Atlas launch to May 21?'
const shots = process.env.HQ_GBRAIN_SHOTS

test('GBrain entry points require authenticated installation and refresh an already open composer menu', async ({ hq }) => {
  await settingsGateway(hq, async (app, server) => {
    await prepare(app, server)
    await app.evaluate(() => { (globalThis as State).brainStatus = 404 })
  }, async page => {
    const more = page.locator('.place-bar').getByRole('button', { name: 'More', exact: true })
    const menu = page.getByRole('group', { name: 'More destinations' })
    const change = async (code: number) => {
      await hq.app.evaluate(({}, code) => { (globalThis as State).brainStatus = code }, code)
      await page.evaluate(() => window.dispatchEvent(new Event('hq-gbrain-changed')))
    }
    await page.locator('#composer').fill('Keep this draft.')
    for (const code of [404, 401, 403, 503]) {
      await change(code)
      await more.click()
      await expect(menu.getByRole('button', { name: 'GBrain', exact: true })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Composer actions' }).click()
      await expect(page.getByRole('menuitem', { name: 'Ask GBrain', exact: true })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await page.getByRole('dialog', { name: 'Search' }).getByRole('combobox').fill('GBrain')
      await expect(page.locator('#result-list .result strong').filter({ hasText: /^GBrain$/ })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
    }
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await change(200)
    await expect(page.getByRole('menuitem', { name: 'Ask GBrain', exact: true })).toBeVisible()
    const probes = await hq.app.evaluate(() => (globalThis as State).brainProbes)
    expect(probes).toContain('jasper')
    expect(probes).not.toContain('atlas')
    await page.screenshot({ path: 'test-results/gbrain-installed-menu.png', animations: 'disabled' })
    await change(403)
    await expect(page.getByRole('menuitem', { name: 'Ask GBrain', exact: true })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/gbrain-unknown-menu.png', animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep this draft.')
  })
})
type State = typeof globalThis & {
  savedFacts: { fact: string; visibility: string }[]
  failSave: boolean
  brainStatus?: number
  brainProbes: string[]
}

async function prepare(app: ElectronApplication, studio: Fixture) {
  const original = studio.answer.bind(studio)
  studio.answer = (profile, method, args) =>
    method === 'plugins.list'
      ? { plugins: [{ name: plugin, key: plugin, enabled: true }] }
      : original(profile, method, args)
  const chat = studio.threads.get('jasper-main')!
  Object.assign(chat.at(-2)!, { text: fact, content: fact })
  const reply = 'I’ll include the demo in the launch schedule.'
  Object.assign(chat.at(-1)!, { text: reply, content: reply })
  const complete = studio.complete.bind(studio)
  studio.complete = (profile, text, sid) =>
    complete(
      profile,
      text.includes(question)
        ? 'The proof arrives May 14. Moving the launch to May 21 gives us a week to review it. ' +
            '[Launch decision](#gbrain/atlas/launch?source_id=studio)'
        : text,
      sid,
    )
  await app.evaluate(
    ({}, { base, plugin, question }) => {
      const state = globalThis as State
      state.savedFacts = []
      state.brainProbes = []
      state.failSave = false
      const next = globalThis.fetch
      const root = '/api/plugins/' + plugin
      const pages = [
        {
          slug: 'atlas/launch',
          title: 'Launch decision',
          type: 'decision',
          source_id: 'studio',
          snippet: 'Move the Atlas launch to May 21 to allow a full week for packaging review.',
        },
        {
          slug: 'atlas/print',
          title: 'Print schedule',
          type: 'note',
          source_id: 'studio',
          snippet: 'The printer confirmed that the packaging proof will arrive on May 14.',
        },
        {
          slug: 'atlas/checklist',
          title: 'Launch checklist',
          type: 'project',
          source_id: 'studio',
          snippet: 'Review the proof, sign off on packaging and schedule the launch announcement.',
        },
      ]
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        const path = decodeURIComponent(url.pathname)
        if (url.origin !== base || (!path.startsWith(root + '/') && path !== '/api/dashboard/plugins'))
          return next(input, init)
        const profile = url.searchParams.get('profile')
        if (
          !['jasper', 'atlas'].includes(profile || '') ||
          new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access'
        )
          return new Response(null, { status: 403 })
        if (path === '/api/dashboard/plugins')
          return Response.json([
            {
              name: plugin,
              label: 'GBrain',
              tab: { path: '/gbrain' },
              entry: 'dist/index.js',
              has_api: true,
            },
          ])
        if (path === root + '/status' && profile) state.brainProbes.push(profile)
        if (path === root + '/status' && state.brainStatus && state.brainStatus !== 200)
          return new Response(null, { status: state.brainStatus })
        if (path === root + '/status')
          return Response.json({
            installed: true,
            ready: profile === 'jasper',
            supports_private_facts: true,
            supports_fact_corrections: true,
            supports_brief: true,
            supports_ask: true,
            settings: { enabled: true, allow_writes: false, auto_recall: false },
            stats: { total_pages: pages.length },
          })
        if (profile !== 'jasper') return new Response(null, { status: 409 })
        const q = url.searchParams.get('q')
        if (path === root + '/pages') return Response.json({ ok: true, pages })
        if (path === root + '/search')
          return Response.json({ ok: true, results: q === 'Atlas' ? pages.slice(0, 2) : [], facts: [] })
        if (path === root + '/ask')
          return Response.json({ ok: true, results: q === question ? pages.slice(0, 2) : [], facts: [] })
        const page = pages.find((p) => path === root + '/pages/' + p.slug)
        if (page && url.searchParams.get('source_id') === page.source_id) {
          const brief = url.searchParams.get('brief') === 'true'
          return Response.json({
            ok: true,
            ...page,
            brief,
            compiled_truth: page.snippet,
            backlinks: [],
            neighbors: brief ? [] : [page === pages[0] ? pages[1] : pages[0]],
            timeline: brief ? [] : [{ date: '2026-05-02', text: 'The team approved the revised schedule.' }],
          })
        }
        if (path === root + '/facts' && init?.method === 'POST') {
          if (state.failSave) return new Response(null, { status: 409 })
          const { fact, visibility } = JSON.parse(String(init.body))
          state.savedFacts.push({ fact, visibility })
          return Response.json({ ok: true, fact, visibility })
        }
        if (path === root + '/facts/1' && init?.method === 'PATCH') {
          const { fact, visibility, source_id } = JSON.parse(String(init.body))
          if (source_id !== 'studio' || visibility !== 'private') return new Response(null, { status: 409 })
          state.savedFacts[0] = { fact, visibility }
          return Response.json({ ok: true })
        }
        if (path === root + '/facts')
          return Response.json({
            ok: true,
            facts: state.savedFacts.map((f, i) => ({
              ...f,
              entity: 'Atlas',
              source_id: 'studio',
              id: String(i + 1),
            })),
          })
        return new Response(null, { status: 404 })
      }
    },
    { base, plugin, question },
  )
}

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const shell = await app.browserWindow(page)
  try {
    await shell.evaluate((win, [w, h]) => win.setSize(w, h), [width, height])
  } finally {
    await shell.dispose()
  }
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height])
}

async function capture(page: Page, name: string) {
  if (!shots) return
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(4, 220)
  await page.screenshot({
    path: join(shots, name + '.png'),
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
  })
}

test.use({ visualReferences: true })

test('GBrain opens from More, pins and search and follows links in the selected source', async ({ hq }) => {
  await settingsGateway(hq, prepare, async (page) => {
    await isolateTestPointer(hq.app, page)
    await resize(hq.app, page, 960, 740)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    const bar = page.locator('.place-bar')
    const more = bar.getByRole('button', { name: 'More', exact: true })
    const menu = page.getByRole('group', { name: 'More destinations' })
    const brain = page.getByRole('dialog', { name: 'GBrain', exact: true })
    const search = brain.getByRole('searchbox', { name: 'Search GBrain' })
    const composer = page.locator('#composer')
    await composer.fill(draft)
    await more.click()
    await menu.getByRole('button', { name: 'GBrain', exact: true }).click()
    await expect(brain.getByRole('button', { name: /Launch checklist/ })).toBeVisible()
    await capture(page, 'browse')
    await search.fill('Atlas')
    await search.press('Enter')
    await expect(brain.getByRole('button', { name: /Launch checklist/ })).toHaveCount(0)
    await brain.getByRole('button', { name: /Launch decision/ }).click()
    await expect(brain).toContainText('a full week for packaging review')
    const link = brain.getByRole('button', { name: /Print schedule/ })
    await expect(link).toBeVisible()
    await capture(page, 'source')
    await link.click()
    await expect(brain.getByRole('heading', { name: 'Print schedule' })).toBeVisible()
    await expect(brain).toContainText('packaging proof will arrive on May 14')
    await brain.getByRole('button', { name: 'Close dialog' }).click()
    await expect(composer).toHaveValue(draft)

    await more.click()
    await menu.getByRole('button', { name: 'Pin GBrain', exact: true }).click()
    await page.keyboard.press('Escape')
    await bar.getByRole('button', { name: 'GBrain', exact: true }).click()
    await expect(search).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(brain).toBeHidden()
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const finder = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await finder.fill('GBrain')
    await page
      .locator('#result-list .result strong')
      .filter({ hasText: /^GBrain$/ })
      .click()
    await expect(search).toBeVisible()
    await resize(hq.app, page, 520, 500)
    await expect(brain.getByRole('button', { name: /Launch decision/ })).toBeVisible()
    expect(await brain.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await capture(page, 'compact')
    await brain.getByLabel('GBrain Bot').selectOption('atlas')
    await expect(brain).toContainText('Hermes could not read the GBrain database')
    await expect(brain.getByRole('button', { name: 'Check again' })).toBeVisible()
    await expect(brain).not.toContainText('Launch decision')
    await page.keyboard.press('Escape')
    await expect(composer).toHaveValue(draft)
    await expect(page.locator('.chat-title')).toContainText('Jasper')
  })
})

test('GBrain saves a reviewed fact and keeps the draft separate from a private chat request', async ({
  hq,
}) => {
  let server: Fixture
  await settingsGateway(
    hq,
    async (app, studio) => {
      server = studio
      await prepare(app, studio)
    },
    async (page) => {
      await isolateTestPointer(hq.app, page)
      await resize(hq.app, page, 960, 740)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      const composer = page.locator('#composer')
      await composer.fill(draft)
      const save = page.getByRole('dialog', { name: 'Save to GBrain' })
      const message = page.locator('.message.user .bubble').last()
      const edited = 'The Atlas launch demo starts at 10 a.m. Central.'
      for (const shared of [false, true]) {
        await message.press('Shift+F10')
        await page.getByRole('menuitem', { name: 'Save to GBrain' }).click()
        const input = save.getByRole('textbox', { name: 'Fact' })
        await expect(input).toHaveValue(fact)
        await expect(save.getByRole('radio', { name: /Private/ })).toBeChecked()
        if (shared) {
          await save.getByRole('radio', { name: /Shared with connected agents/ }).check()
          await save.getByRole('button', { name: 'Save and share' }).click()
          await expect(save.getByRole('status')).toContainText('Saved and shared in GBrain')
        } else {
          const submit = save.getByRole('button', { name: 'Save privately' })
          await expect(submit).toBeEnabled()
          await capture(page, 'save')
          await input.fill(edited)
          await hq.app.evaluate(() => {
            ;(globalThis as State).failSave = true
          })
          await submit.click()
          await expect(save.getByRole('alert')).toBeVisible()
          await expect(input).toHaveValue(edited)
          await hq.app.evaluate(() => {
            ;(globalThis as State).failSave = false
          })
          await submit.click()
          await expect(save.getByRole('status')).toContainText('Saved privately to GBrain')
        }
        await save.getByRole('button', { name: 'Done' }).click()
        await expect(composer).toHaveValue(draft)
      }
      expect(await hq.app.evaluate(() => (globalThis as State).savedFacts)).toEqual([
        { fact: edited, visibility: 'private' },
        { fact, visibility: 'world' },
      ])
      await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
      await page
        .getByRole('group', { name: 'More destinations' })
        .getByRole('button', { name: 'GBrain', exact: true })
        .click()
      const brain = page.getByRole('dialog', { name: 'GBrain', exact: true })
      await brain.getByRole('button', { name: 'Facts', exact: true }).click()
      await expect(brain).toContainText(edited)
      await expect(brain).toContainText(fact)
      await capture(page, 'facts')
      await brain.getByRole('button', { name: 'Correct fact' }).first().click()
      const correction = page.getByRole('dialog', { name: 'Correct fact' })
      await expect(correction.getByRole('textbox')).toHaveValue(edited)
      const corrected = 'The Atlas rehearsal is on May 20.'
      await correction.getByRole('textbox').fill(corrected)
      await expect(correction).toContainText('Private')
      await expect(correction.getByRole('radio')).toHaveCount(0)
      await capture(page, 'correct')
      await correction.getByRole('button', { name: 'Save correction' }).click()
      await expect(brain).toContainText(corrected)
      await page.keyboard.press('Escape')
      await expect(brain).toBeHidden()
      await page.getByRole('button', { name: 'Composer actions' }).click()
      await page.getByRole('menuitem', { name: 'Ask GBrain' }).click()
      const ask = page.getByRole('dialog', { name: 'Ask GBrain' })
      const field = ask.getByRole('textbox', { name: 'Question' })
      await field.fill(question)
      await expect(ask.getByRole('button', { name: 'Find sources' })).toBeEnabled()
      await field.press('Enter')
      await expect(ask.getByRole('button', { name: /Launch decision/ })).toBeVisible()
      await expect(ask.getByRole('button', { name: /Print schedule/ })).toBeVisible()
      await expect(ask).not.toContainText(corrected)
      await capture(page, 'ask')
      const sent = () => server.calls.filter((c) => c.method === 'prompt.submit')
      expect(sent()).toHaveLength(0)
      await ask.getByRole('button', { name: 'Add to draft' }).click()
      const prepared = 'Ask GBrain · ' + question + '\nPlease link the GBrain sources you used.'
      await expect(composer).toHaveValue(draft + '\n\n' + prepared)
      expect(sent()).toHaveLength(0)
      await composer.fill(prepared)
      await composer.press('Enter')
      await expect.poll(() => sent().length).toBe(1)
      expect(sent()[0].profile).toBe('jasper')
      expect(sent()[0].params.text).toContain(question)
      expect(sent()[0].params.text).not.toContain(draft)
      expect(sent()[0].params.text).not.toContain(corrected)
      const citation = page.getByRole('link', { name: 'Launch decision' })
      await expect(citation).toBeVisible()
      await expect(message).toContainText(question)
      await composer.fill(draft)
      await capture(page, 'answer')
      await citation.click()
      const source = page.getByRole('dialog', { name: 'GBrain source' })
      await expect(source).toContainText('a full week for packaging review')
      await page.keyboard.press('Escape')
      await expect(source).toBeHidden()
      await expect(composer).toHaveValue(draft)
    },
  )
})
