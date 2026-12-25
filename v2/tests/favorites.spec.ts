import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import { actionNames, quickSizes, type QuickKind } from '../src/shared/quickActions'
import { test, expect, jasper, Fixture } from './support/fixture'
import { base, installStudio } from './support/studio'
import { studioFiles } from './support/remote-library'
import { nativeID } from './support/native-history'
import {
  button,
  card,
  dialog,
  favorites,
  item,
  pinned,
  searchFavorites,
  seed,
  sent,
  stored,
} from './support/favorites'

test.use({ withAgent: true })

test('G15 exact remote ID can open and edit, a same-named Bot on another gateway requires a reviewed copy', async ({
  hq: { app, page, server },
}) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await jasper(page)
    const local = await page.evaluate(() => window.hq.call('host', undefined))
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const gatewayId = await remote.evaluate(
      async () => (await window.hq.call('gatewayList', undefined)).active,
    )
    expect(gatewayId).toBeTruthy()
    expect(gatewayId).not.toBe(local.gatewayId)
    const owner = {
      ...item('open-chat', 'Studio chat', { gatewayId, wide: true }),
      future: { style: 'compact' },
    }
    delete owner.size // Native v1 writes just the wide bit for this size.
    const foreign = item('send', 'Studio review', { message: 'Review print', gatewayId })
    const native = item('open-chat', 'Native chat', { gatewayId: nativeID })
    const other = item('send', 'Other account', { gatewayId: nativeID + '1', message: 'Other' })
    const fromMac = (Object.keys(actionNames) as QuickKind[]).map((kind) =>
      item(kind, 'From Mac ' + kind, {
        gatewayId: local.gatewayId,
        bot: 'jasper',
        message: 'Private local text',
      }),
    )
    await seed(remote, [owner, foreign, native, other, ...fromMac])
    await expect(favorites(remote).getByText(/Assigned to another gateway/)).toHaveCount(fromMac.length + 1)
    await expect(favorites(remote)).not.toContainText('Private local text')
    await expect(button(card(remote, native.name), native.name)).toBeEnabled()
    await expect(button(card(remote, other.name), other.name)).toBeDisabled()
    await button(card(remote, native.name), native.name).click()
    await expect(remote.locator('.chat-title')).toContainText('Jasper')
    await pinned(remote)
    await button(card(remote, owner.name), 'Edit Studio chat').click()
    const edit = dialog(remote, 'Edit Open Bot Chat')
    await expect(edit).toContainText('Studio')
    await expect(edit.getByLabel('Size', { exact: true })).toHaveValue('wide')
    await edit.getByLabel('Action name').fill('Studio Jasper')
    await button(edit, 'Save action').click()
    await expect
      .poll(() => stored(remote))
      .toMatchObject([{ ...owner, name: 'Studio Jasper' }, foreign, native, other, ...fromMac])
    await button(card(remote, 'Studio Jasper'), 'Studio Jasper').click()
    await expect(remote.locator('.chat-title')).toContainText('Jasper')
    await seed(page, [owner, foreign])
    await expect(button(card(page, owner.name), owner.name)).toBeDisabled()
    await expect(button(card(page, foreign.name), foreign.name)).toBeDisabled()
    await button(card(page, foreign.name), 'Edit Studio review').click()
    await button(dialog(page, 'Review gateway'), 'Cancel').click()
    expect(await stored(page)).toEqual([owner, foreign])
    await button(card(page, foreign.name), 'Edit Studio review').click()
    await button(dialog(page, 'Review gateway'), 'Review a copy').click()
    const editor = dialog(page, 'Edit Send Message')
    await expect(editor.getByLabel('Bot', { exact: true })).toHaveValue('')
    await button(editor, 'Save action').click()
    await expect(editor).toContainText('Choose an available Bot')
    await editor.getByLabel('Bot', { exact: true }).selectOption('atlas')
    await button(editor, 'Save action').click()
    await expect(card(page, 'Studio review copy')).toBeVisible()
    const result = await stored(page)
    expect(result.slice(0, 2)).toEqual([owner, foreign])
    expect(result[2]).toMatchObject({ gatewayId: local.gatewayId, bot: 'atlas', message: 'Review print' })
    await button(card(page, result[2].name), result[2].name).click()
    await expect(dialog(page, 'Review Studio review copy')).toContainText('Atlas · @atlas')
    await button(dialog(page, 'Review Studio review copy'), 'Cancel').click()
    expect(sent(studio)).toEqual([])
    expect(sent(server)).toEqual([])
  } finally {
    for (const ws of studio.gateway.clients) ws.terminate()
    studio.gateway.close()
  }
})

test('G19 and G28 use authenticated Studio status and the chosen remote folder, with scoped consent and no local fallback', async ({
  hq: { app, page, server },
}) => {
  const studio = new Fixture()
  type State = typeof globalThis & {
    opens: string[]
    remoteConsent: boolean
    reads: string[]
    pickerCount: number
  }
  try {
    await installStudio(app, studio)
    await studioFiles(app, base)
    await app.evaluate(({ dialog }, base) => {
      const state = globalThis as State
      state.opens = []
      state.reads = []
      state.pickerCount = 0
      dialog.showOpenDialog = async () => {
        state.pickerCount++
        return { canceled: true, filePaths: [] }
      }
      dialog.showMessageBox = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.MessageBoxOptions
        if (options.cancelId !== 0 || options.defaultId !== 0) throw Error('Consent must default to Cancel')
        state.opens.push(options.message + ' ' + options.detail?.split('\n')[0])
        return { response: state.remoteConsent ? 1 : 0, checkboxChecked: false }
      }
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (
          url.origin === base &&
          new Headers(init?.headers).get('authorization') === 'Bearer fixture-access'
        ) {
          if (url.pathname === '/api/status' && !url.searchParams.has('profile'))
            return Response.json({
              gateway_running: true,
              gateway_platforms: { Print: { state: 'disconnected' } },
              active_sessions: 3,
            })
          if (url.pathname === '/api/fs/list')
            state.reads.push(url.searchParams.get('profile') + '|' + url.searchParams.get('path'))
        }
        return next(input, init)
      }
    }, base)
    const events = () =>
      app.evaluate(() => {
        const { opens, reads, pickerCount } = globalThis as State
        return { opens, reads, pickerCount }
      })
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await seed(remote, [
      item('files-folder', 'Design', { folderPath: '/Studio/Design' }),
      item('files-folder', 'Removed', { folderPath: '/Studio/Removed' }),
      item('gateway-status', 'Studio health'),
    ])
    const health = card(remote, 'Studio health')
    await expect(health).toContainText('Degraded · 1 down')
    await expect(health).toContainText('Print · disconnected')
    await expect(health).toContainText('3 active chats')
    await expect(health).toContainText('Partial report')
    const browse = button(card(remote, 'Design'), 'Design')
    await browse.click()
    await expect.poll(events).toEqual({
      opens: ['Open this folder on Studio for @jasper? /Studio/Design'],
      reads: [],
      pickerCount: 0,
    })
    await expect(favorites(remote)).toBeVisible()
    await app.evaluate(() => {
      ;(globalThis as State).remoteConsent = true
    })
    for (let index = 0; index < 2; index++) {
      await browse.click()
      await expect(button(remote.locator('.workspace-files'), 'Notes.md')).toBeVisible()
      await pinned(remote)
    }
    const checks = await events()
    expect(checks.opens).toHaveLength(2)
    expect(checks.reads.length).toBeGreaterThanOrEqual(2)
    expect(new Set(checks.reads)).toEqual(new Set(['jasper|/Studio/Design']))
    await button(card(remote, 'Removed'), 'Removed').click()
    await expect(card(remote, 'Removed')).toContainText('gateway folder is unavailable')
    await expect(favorites(remote)).toBeVisible()
    expect((await events()).pickerCount).toBe(0)
    expect(sent(studio)).toEqual([])
    expect(sent(server)).toEqual([])
  } finally {
    for (const ws of studio.gateway.clients) ws.terminate()
    studio.gateway.close()
  }
})

test('G16 editor saves Bot and project, preserves both existing drafts, and rejects archived or missing projects', async ({
  hq: { page, server },
}) => {
  const book = {
    id: 'book',
    name: 'Book release',
    slug: 'book',
    created_at: 200,
    primary_path: '/Studio/Book/',
  }
  server.projectLists.set('atlas', [book])
  await jasper(page)
  await seed(page, [
    item('new-chat', 'Book draft', { message: 'Proof the new book' }),
    item('new-chat', 'Existing', {
      bot: 'atlas',
      project: 'book',
      projectName: book.name,
      message: 'Do not replace',
    }),
    item('new-chat', 'Missing', { bot: 'atlas', project: 'removed' }),
  ])
  await button(card(page, 'Book draft'), 'Edit Book draft').click()
  const edit = dialog(page, 'Edit New Chat')
  await edit.getByLabel('Bot', { exact: true }).selectOption('atlas')
  await edit.getByLabel('Project', { exact: true }).selectOption('book')
  await expect(edit.getByLabel('Review and send the first message')).not.toBeChecked()
  await button(edit, 'Save action').click()
  await expect
    .poll(async () => (await stored(page))[0])
    .toMatchObject({
      bot: 'atlas',
      project: '/Studio/Book',
      projectId: 'book',
      projectName: book.name,
      flag: false,
    })
  await button(card(page, 'Missing'), 'Missing').click()
  await expect(card(page, 'Missing')).toContainText('missing')
  await button(card(page, 'Book draft'), 'Book draft').click()
  await expect(page.locator('.chat-title')).toContainText(book.name)
  await expect(page.locator('#composer')).toHaveValue('Proof the new book')
  await page.locator('#composer').fill('Unfinished cover notes')
  await pinned(page)
  await button(card(page, 'Existing'), 'Existing').click()
  await expect(card(page, 'Existing')).toContainText('existing new chat draft')
  server.projectLists.set('atlas', [{ ...book, archived: true }])
  await button(card(page, 'Book draft'), 'Book draft').click()
  await expect(card(page, 'Book draft')).toContainText('archived')
  expect(sent(server)).toEqual([])
  expect(server.calls.filter((c) => c.method === 'session.create' && c.params.project_id)).toEqual([])
  await page.reload()
  await expect(page.locator('#composer')).toHaveValue('Unfinished cover notes')
})

test('G16 reviewed project sends exactly once to the selected Bot, cancel stays on the saved page', async ({
  hq: { page, server },
}) => {
  server.projectLists.set('jasper', [
    { id: 'book', slug: 'book', name: 'Book release', primary_path: '/Studio/Book/', created_at: 10 },
  ])
  await jasper(page)
  await seed(page, [
    item('new-chat', 'Start proof', {
      flag: true,
      project: 'book',
      projectName: 'Book release',
      message: 'Review chapter one',
    }),
  ])
  const tile = button(card(page, 'Start proof'), 'Start proof')
  await tile.click()
  const review = dialog(page, 'Review Start proof')
  await expect(review).toContainText('Book release')
  await expect(review).toContainText('Review chapter one')
  await expect(review).toContainText('Jasper · @jasper')
  await page.keyboard.press('Escape')
  await expect(button(favorites(page), 'Proofs')).toHaveAttribute('aria-pressed', 'true')
  expect(sent(server)).toEqual([])
  await tile.press('Enter')
  await button(review, 'Send').click()
  await expect.poll(() => sent(server)).toEqual([['jasper', 'Review chapter one']])
  expect(server.calls.filter((c) => c.method === 'session.create' && c.params.project_id)).toMatchObject([
    { profile: 'jasper', params: { project_id: 'book', cwd: '/Studio/Book', cwd_explicit: true } },
  ])
  await expect(page.locator('.message').last()).toContainText('Received')
  expect(sent(server)).toHaveLength(1)
})

test('G17 preset and live prompt review the precise recipient, filled text and delivery, preserving the main draft', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('Private main draft')
  const current = { id: 'proof', title: 'Proof notes', text: 'New text for {{paper}} and {{paper}}' }
  await seed(
    page,
    [
      item('send', 'Letter', { message: 'Send {{ topic }}', flag: false }),
      item('prompt', 'Proof', { promptId: 'PROOF', message: 'Old prompt', flag: true }),
      item('prompt', 'Removed', { promptId: 'gone', message: 'Stale text', flag: true }),
      item('prompt', 'Custom', { message: 'Draft for {{item}}', bot: 'atlas' }),
    ],
    { snippets: [current] },
  )
  await button(card(page, 'Letter'), 'Letter').click()
  const letter = dialog(page, 'Review Letter')
  await expect(letter).toContainText('Jasper · @jasper')
  await expect(letter).toContainText('stay in Favorites')
  await expect(button(letter, 'Send')).toBeDisabled()
  await letter.getByLabel('topic').fill('sample sizes')
  await expect(letter).toContainText('Send sample sizes')
  await button(letter, 'Send').click()
  await expect(card(page, 'Letter')).toContainText('Submitted to @jasper')
  expect(sent(server)).toEqual([['jasper', 'Send sample sizes']])
  await button(card(page, 'Removed'), 'Removed').click()
  const missing = dialog(page, 'Review Removed')
  await expect(missing).toContainText('missing or empty')
  await expect(button(missing, 'Send')).toBeDisabled()
  await expect(missing).not.toContainText('Stale text')
  await button(missing, 'Cancel').click()
  await button(card(page, 'Proof'), 'Proof').click()
  const review = dialog(page, 'Review Proof')
  await expect(review).toContainText('saved prompt changed')
  await expect(review).toContainText('open this Bot’s chat')
  await review.getByLabel('paper').fill('linen')
  await expect(review).toContainText('New text for linen and linen')
  await button(review, 'Send').press('Enter')
  await expect(page.locator('#composer')).toHaveValue('Private main draft')
  await expect(page.locator('.message').last()).toContainText('New text for linen and linen')
  await pinned(page)
  await button(card(page, 'Custom'), 'Custom').click()
  const draft = dialog(page, 'Review Custom')
  await draft.getByLabel('item').fill('print run')
  await button(draft, 'Open draft').click()
  await expect(page.locator('#composer')).toHaveValue('Draft for print run')
  expect(sent(server)).toEqual([
    ['jasper', 'Send sample sizes'],
    ['jasper', 'New text for linen and linen'],
  ])
})

test('G17 and G20 an unconfirmed message blocks resubmission and keeps the separate draft and question intact', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('Separate first draft')
  await seed(page, [
    item('send', 'Delayed', { message: 'Proof tomorrow', flag: true }),
    item('quick-ask', 'Question', { flag: true, message: 'Keep these words' }),
  ])
  const delayed = card(page, 'Delayed')
  const submit = async () => {
    await button(delayed, 'Delayed').click()
    await button(dialog(page, 'Review Delayed'), 'Send').evaluate((el: HTMLButtonElement) => {
      el.click()
      el.click()
    })
    await expect(delayed).toContainText('Delivery unconfirmed')
    await expect(favorites(page)).toBeVisible()
    expect(sent(server)).toEqual([['jasper', 'Proof tomorrow']])
  }
  server.interruptSubmit = 'before'
  await submit()
  await submit()
  await button(card(page, 'Question'), 'Question').click()
  const ask = dialog(page, 'Quick Ask')
  await button(ask, 'Ask Bot').click()
  await expect(ask.getByRole('alert')).toContainText('Delivery unconfirmed')
  await expect(ask.getByRole('textbox')).toHaveValue('Keep these words')
  await page.keyboard.press('Escape')
  await button(page.locator('.place-bar'), 'Chat').click()
  await expect(page.locator('#composer')).toHaveValue('Separate first draft')
  await expect(page.locator('.delivery')).toContainText('Delivery unconfirmed')
  expect(sent(server)).toHaveLength(1)
})

test('G20 find chats from Favorites, return on Escape, then Quick Ask preserves typed text after a failed attempt', async ({
  hq: { page, server },
}) => {
  server.threads.set('atlas-proof', [{ role: 'assistant', text: 'Exact proof thread', row_id: 1001 }])
  server.titles.set('atlas-proof', 'Ink proof review')
  await jasper(page)
  await page.locator('#composer').fill('Unsent Jasper notes')
  await seed(page, [
    item('search', 'Find chats'),
    item('quick-ask', 'Ask Atlas', { bot: 'atlas', flag: false, message: 'What' }),
  ])
  const find = button(card(page, 'Find chats'), 'Find chats')
  await find.press('Enter')
  const search = dialog(page, 'Search all chats')
  await expect(search.getByRole('searchbox')).toBeFocused()
  await search.getByRole('searchbox').fill('Ink proof')
  await expect(search).toContainText('Ink proof review')
  await page.keyboard.press('Escape')
  await expect(search.getByRole('searchbox')).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()
  await expect(button(favorites(page), 'Proofs')).toHaveAttribute('aria-pressed', 'true')
  await expect(find).toBeFocused()
  const ask = button(card(page, 'Ask Atlas'), 'Ask Atlas')
  await ask.click()
  const panel = dialog(page, 'Quick Ask')
  const question = panel.getByRole('textbox', { name: 'Question for Atlas' })
  await expect(panel.getByLabel('Open chat after sending')).not.toBeChecked()
  await expect(question).toHaveValue('What')
  await question.fill('Which cover?')
  await page.keyboard.press('Escape')
  await ask.click()
  await expect(question).toHaveValue('Which cover?')
  server.failNext = true
  await question.press('Enter')
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(question).toHaveValue('Which cover?')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await button(card(page, 'Ask Atlas'), 'Edit Ask Atlas').click()
  const editor = dialog(page, 'Edit Quick Ask')
  await editor.getByLabel('Open chat by default').check()
  await button(editor, 'Save action').click()
  await ask.click()
  await expect(panel.getByLabel('Open chat after sending')).toBeChecked()
  await question.fill('Which cover is ready?')
  await question.press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(page.locator('.message').last()).toContainText('Which cover is ready?')
  await searchFavorites(page)
  await find.click()
  await search.getByRole('searchbox').fill('Ink proof')
  await search.getByText('Ink proof review', { exact: true }).first().click()
  await expect(page.locator('.message')).toContainText('Exact proof thread')
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Unsent Jasper notes')
  expect(sent(server)).toEqual([
    ['atlas', 'Which cover?'],
    ['atlas', 'Which cover is ready?'],
  ])
})

test('G21 cold card resolves exact chat identity, branch and safe preview, then detects deletion and scheduled rows', async ({
  hq: { page, server },
}) => {
  const target = 'jasper-proof'
  const newer = target + '-new'
  server.threads.set(newer, [{ role: 'assistant', text: 'Other conversation', row_id: 2001 }])
  server.threads.set(target, [{ role: 'assistant', text: 'Archived paper sample', row_id: 2002 }])
  server.titles.set(target, 'Review binding')
  server.titles.set(newer, 'More recent conversation')
  server.sessionPreviews.set(target, '[System: hidden note] **Proof notes** a@example.invalid')
  server.sessionPreviews.set(newer, 'Other conversation')
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const response = answer(profile, method, params)
    if (method === 'session.list') {
      const result = response as { sessions: { id: string; git_branch?: string }[] }
      const found = result.sessions.find((s) => s.id === target)
      if (found) found.git_branch = 'book/proof'
    }
    return response
  }
  await jasper(page)
  await seed(page, [item('chat-session', 'Saved proof', { sessionId: target, sessionTitle: 'Old title' })])
  const tile = card(page, 'Saved proof')
  await expect(tile).toContainText('Jasper · @jasper')
  await expect(tile).toContainText('Branch · book/proof')
  await expect(tile).toContainText('Review binding')
  await expect(tile).toContainText('Proof notes')
  await expect(tile).not.toContainText(/hidden note|a@example|Other conversation|Old title/)
  await button(tile, 'Open chat').click()
  await expect(page.locator('.message')).toContainText('Archived paper sample')
  await pinned(page)
  await expect(button(tile, 'Open chat')).toBeEnabled()
  server.sessionSources.set(target, 'cron')
  await button(favorites(page), 'Refresh cards').click()
  await expect(tile).toContainText('conversation is unavailable')
  await expect(button(tile, 'Open chat')).toHaveCount(0)
  server.sessionSources.delete(target)
  server.threads.delete(target)
  await button(favorites(page), 'Refresh cards').click()
  await expect(tile).toContainText('conversation is unavailable')
  await expect(tile).not.toContainText('Archived paper sample')
  expect(sent(server)).toEqual([])
})

test('G28 degraded platform with healthy chats and nested helpers outside the window, partial report and recovery', async ({
  hq: { page, dir, server },
}) => {
  const side = 'jasper-running'
  server.threads.set(side, [{ row_id: 230, role: 'assistant', text: 'Previous printing output' }])
  server.titles.set(side, 'Background print')
  server.liveSessions.add(side)
  server.active.set(side, 'working-11')
  let active = true
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'delegation.status'
      ? {
          active:
            profile === 'jasper' && active
              ? [
                  { subagent_id: 'one', goal: 'Sort plates', owner_agent_session_id: side },
                  { subagent_id: 'two', parent_id: 'one', goal: 'Verify paper' },
                ]
              : [],
        }
      : answer(profile, method, params)
  const report = async (state: string, updated_at = Date.now()) => {
    // Jasper's own file is healthy. The gateway reports a different outage.
    await writeFile(
      join(dir, '.hermes', 'gateway_state.json'),
      JSON.stringify({
        gateway_state: 'running',
        updated_at,
        platforms: { sample_channel: { state }, mail: 'connected' },
      }),
    )
  }
  await report('disconnected')
  await jasper(page)
  await seed(page, [item('gateway-status', 'Studio health'), item('active-runs', 'Live runs')])
  const health = card(page, 'Studio health')
  const runs = card(page, 'Live runs')
  const refresh = button(favorites(page), 'Refresh cards')
  await expect(health).toContainText('Degraded · 1 down')
  await expect(health).toContainText('sample_channel · disconnected')
  await expect(health).toContainText('1 active chat · 2 helpers')
  await expect(runs).toContainText('1 running · 2 helpers')
  await expect(runs).toContainText('Background print')
  await expect(runs).not.toContainText('Partial report')
  await button(runs, 'Helper · Jasper · Verify paper').click()
  await expect(page.locator('.message')).toContainText('Previous printing output')
  await pinned(page)
  await expect(runs).toContainText('1 running · 2 helpers')
  server.failLiveList = true
  await report('failed', Date.now() - 15 * 60_000)
  await refresh.click()
  await expect(health).toContainText('Stale gateway report')
  await expect(health).toContainText('Partial report')
  await expect(health).toContainText('sample_channel · failed')
  server.failLiveList = false
  active = false
  await report('connected')
  await refresh.click()
  await expect(health).toContainText('Connected')
  await expect(health).not.toContainText(/Partial report|Stale|down/)
  await expect(runs).toContainText('1 running · 0 helpers')
  await expect(runs).not.toContainText('Verify paper')
  await button(runs, 'Jasper · Background print').click()
  await expect(page.locator('.message')).toContainText('Previous printing output')
  expect(sent(server)).toEqual([])
})

test('G17 and G20 keyboard editors, delivery choices, both appearances and reduced motion down to 520 × 500', async ({
  hq: { page, resize, server },
}, info) => {
  await jasper(page)
  await seed(page, [
    item('send', 'Cover review', { message: 'Review {{topic}}', flag: false }),
    item('prompt', 'Color proof', { message: 'Check print quality' }),
    item('quick-ask', 'Ask Jasper'),
    item('search', 'Find a chat'),
    item('new-chat', 'New design'),
    item('bot-card', 'Jasper status', { size: 'wide' }),
  ])
  const edit = dialog(page, 'Edit Send Message')
  const panel = favorites(page)
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect
        .poll(() =>
          panel.evaluate((el) =>
            [el, ...el.querySelectorAll('.qa-card,.qa-grid,.qa-launch')].every(
              (item) => item.scrollWidth <= item.clientWidth + 1,
            ),
          ),
        )
        .toBe(true)
      await page.screenshot({
        path: info.outputPath('favorites-' + colorScheme + '-' + width + '.png'),
        scale: 'css',
      })
      await button(card(page, 'Cover review'), 'Edit Cover review').press('Enter')
      await expect(edit.getByLabel('Action name')).toBeFocused()
      await expect(edit.getByLabel('Delivery')).toHaveValue('stay')
      await edit.getByLabel('Delivery').selectOption('draft')
      await expect(button(edit, 'Save action')).toBeInViewport()
      await expect
        .poll(() =>
          edit.evaluate((el) =>
            [el, ...el.querySelectorAll('.dialog-body,.qa-pair')].every(
              (item) => item.scrollWidth <= item.clientWidth + 1,
            ),
          ),
        )
        .toBe(true)
      await page.screenshot({
        path: info.outputPath('delivery-' + colorScheme + '-' + width + '.png'),
        scale: 'css',
      })
      await page.keyboard.press('Escape')
      await expect(edit).toBeHidden()
    }
  }
  await button(card(page, 'Color proof'), 'Edit Color proof').press('Enter')
  const prompt = dialog(page, 'Edit Saved Prompt')
  await expect(prompt.getByLabel('Delivery')).toHaveValue('draft')
  await prompt.getByLabel('Delivery').selectOption('open')
  await button(prompt, 'Save action').press('Enter')
  await expect.poll(async () => (await stored(page))[1]).toMatchObject({ flag: true, draftOnly: false })
  await button(card(page, 'Cover review'), 'Edit Cover review').press('Enter')
  await edit.getByLabel('Delivery').selectOption('draft')
  await button(edit, 'Save action').press('Enter')
  await expect.poll(async () => (await stored(page))[0]).toMatchObject({ flag: false, draftOnly: true })
  const scan = await new AxeBuilder({ page }).setLegacyMode().include('.quick-actions').analyze()
  expect(scan.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([])
  expect(sent(server)).toEqual([])
})

test('Limits follows the current Bot and opens its plan without displacing Usage or the draft', async ({
  hq: { page, server, resize },
}) => {
  let sessionUsed = 40
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'model.options') return answer(profile, method, params)
    const current = profile === 'jasper'
    const slug = current ? 'openai-codex' : 'anthropic'
    return { provider: slug, providers: [
      { slug, name: current ? 'OpenAI Codex' : 'Claude', is_current: true, authenticated: true, models: ['demo'],
        usage: { windows: [
          { label: 'Session', used_percent: current ? sessionUsed : 80 },
          { label: 'Weekly', used_percent: 10, resets_at: new Date(Date.now()+3600000).toISOString() },
          { label: 'Expired', used_percent: 99, resets_at: new Date(Date.now()-60000).toISOString() },
        ] } },
      { slug: 'nous', name: 'Nous', authenticated: true, models: ['other'],
        usage: { windows: [{ label: 'Other plan', used_percent: 98 }] } },
    ] }
  }
  await resize(1320, 820)
  await jasper(page)
  await page.locator('#composer').fill('Keep this draft')
  await button(page.getByRole('navigation', { name: 'Workspace' }), 'More').click()
  const more = page.getByRole('group', { name: 'More destinations' })
  await button(more, 'Pin Favorites').click()
  await button(more, 'Favorites').press('Enter')
  await button(favorites(page), 'Add action').click()
  const gallery = dialog(page, 'Add to Favorites')
  await expect(button(gallery,'Token Usage')).toBeVisible()
  await gallery.getByLabel('Find an action').fill('allowance')
  await button(gallery,'Limits').click()
  const editor = dialog(page,'Edit Limits')
  await editor.getByLabel('Size', {exact:true}).selectOption('wide')
  await button(editor,'Save action').click()
  const tile = card(page,'Limits')
  await expect(tile).toContainText('60% left')
  await expect(tile).toContainText('90% left')
  await expect(tile).not.toContainText('Expired')
  await expect(tile).not.toContainText('Other plan')
  await tile.scrollIntoViewIfNeeded()
  await page.screenshot({path:'test-results/limits-desktop.png',scale:'css'})
  const open = tile.getByRole('button',{name:/60% left/})
  await open.press('Enter')
  const sheet = dialog(page,'Limits')
  await expect(sheet).toContainText('Jasper')
  await expect(sheet).toContainText('60% left')
  await page.screenshot({path:'test-results/limits-details.png',scale:'css'})
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  sessionUsed = 43
  await button(favorites(page), 'Refresh cards').click()
  await expect(tile).toContainText('57% left')
  await button(page.getByRole('navigation', { name: 'Workspace' }), 'Chat').click()
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  await page.getByTitle('Atlas',{exact:true}).click()
  await pinned(page)
  await expect(tile).toContainText('20% left')
  await expect(tile).not.toContainText('57% left')
  await resize(520,500)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await tile.scrollIntoViewIfNeeded()
  await page.screenshot({path:'test-results/limits-compact.png',scale:'css'})
})

test('Usage Bars updates every Limits card, keeping its warning, reset and tightest window first', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  server.answer = (profile, method, params) => method === 'model.options' ? {
    provider: 'anthropic',
    providers: [{
      slug: 'anthropic', name: 'Claude', authenticated: true, is_current: true, models: ['demo'],
      usage: { windows: [
        { label: 'Session', used_percent: 16 },
        { label: 'Weekly', used_percent: 94, resets_at: reset },
      ] },
    }],
  } : answer(profile, method, params)

  await resize(1440, 900)
  await jasper(page)
  const sizes = Object.keys(quickSizes) as (keyof typeof quickSizes)[]
  await seed(page, sizes.map(size => item('limits', quickSizes[size], { size })))
  const weeklyReset = card(page, 'Wide').getByText(/^Resets /)
  await expect(weeklyReset).toBeVisible()
  const originalReset = await weeklyReset.innerText()

  for (const direction of ['left', 'used'] as const) {
    const used = direction === 'used'
    if (used) {
      await button(page, 'Settings').click()
      const settings = dialog(page, 'Settings')
      await button(settings, 'Appearance').click()
      await settings.getByLabel('Usage Bars', { exact: true }).selectOption('used')
      await page.keyboard.press('Escape')
    }
    for (const size of sizes) {
      const tile = card(page, quickSizes[size])
      const open = tile.getByRole('button', { name: /Weekly/ })
      const compact = size === 'mini' || size === 'small'
      await expect(open).toHaveAccessibleName(used ? /Weekly 94% used/ : /Weekly 6% left/)
      await expect(open).not.toContainText(used ? '% left' : '% used')
      await expect(open.getByText(originalReset, { exact: true })).toHaveCount(1)
      const readings = open.locator('span[data-tone]')
      await expect(readings).toHaveCount(compact ? 1 : 2)
      await expect(readings.first()).toContainText('Weekly')
      await expect(readings.first()).toHaveAttribute('data-tone', 'low')
      await expect(readings.first().locator('progress')).toHaveJSProperty('value', used ? 94 : 6)
      if (!compact) {
        await expect(open).toHaveAccessibleName(used ? /Session 16% used/ : /Session 84% left/)
        await expect(readings.last()).toHaveAttribute('data-tone', 'normal')
        await expect(readings.last().locator('progress')).toHaveJSProperty('value', used ? 16 : 84)
      }
    }
    await card(page, 'Wide').screenshot({ path: 'test-results/limits-' + direction + '.png', scale: 'css' })
    const open = card(page, 'Wide').getByRole('button', { name: /Weekly/ })
    await open.click()
    const sheet = dialog(page, 'Wide')
    const weekly = sheet.locator('.limit-window').filter({ hasText: 'Weekly' })
    await expect(weekly).toContainText(used ? '94% used' : '6% left')
    await expect(weekly).not.toContainText(used ? '% left' : '% used')
    await expect(weekly.getByRole('progressbar')).toHaveJSProperty('value', used ? 94 : 6)
    await expect(weekly.getByRole('progressbar')).toHaveAttribute('title', used ? '94% used' : '6% left')
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
  }
})
