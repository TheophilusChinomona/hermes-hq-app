import { AxeBuilder } from '@axe-core/playwright'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultPins, destinations, workPages } from '../src/workspace'
import { expect, jasper, test } from './support/fixture'

const place = (page: Page, name: string) =>
  page.locator('.place-bar').getByRole('button', { name, exact: true })
const menu = (page: Page, name: string | RegExp) =>
  page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name, exact: true })
async function check(page: Page, target: string) {
  const result = await new AxeBuilder({ page })
    .include(target)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(
    result.violations
      .filter((v) => ['serious', 'critical'].includes(v.impact || ''))
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([])
}
test('Bots, More and work pages keep the active gateway under a leading page title', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await resize(1440, 900)
  const checkTitle = async (name: string) => {
    const title = page.getByRole('heading', { name, exact: true }).and(page.locator('.page-heading h2'))
    await expect(title).toBeVisible()
    const gateway = title.locator('..').locator(':scope > span')
    await expect(title.locator('..').locator('button, svg')).toHaveCount(0)
    await expect(gateway).toBeVisible()
    const [heading, subtitle] = await Promise.all([title.boundingBox(), gateway.boundingBox()])
    expect(subtitle!.x).toBeCloseTo(heading!.x)
    expect(subtitle!.y).toBeGreaterThanOrEqual(heading!.y + heading!.height)
    return gateway
  }
  const gateway = await (await checkTitle('Bots')).textContent()
  await place(page, 'More').press('Enter')
  await expect(await checkTitle('More')).toHaveText(gateway!)
  await menu(page, 'Tasks').press('Enter')
  await expect(await checkTitle('Tasks')).toHaveText(gateway!)
})

test('More tints every destination while the rail keeps its own colors', async ({ hq: { page, resize } }) => {
  await jasper(page)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      await place(page, 'More').press('Enter')
      await expect(menu(page, 'Connect Apps')).toBeFocused()
      await expect(menu(page, 'Skills & Plugins')).toBeInViewport({ ratio: 1 })
      await expect(page.locator('#workspace-more')).toBeInViewport({ ratio: 1 })
      const rowMetrics = (name: string) =>
        menu(page, name).evaluate((button) => {
          const icon = button.querySelector('svg')!.getBoundingClientRect()
          const style = getComputedStyle(button)
          return {
            row: button.parentElement!.offsetHeight,
            control: button.getBoundingClientRect().height,
            icon: [icon.x, icon.width],
            font: style.font,
            gap: style.gap,
          }
        })
      const workspace = await rowMetrics('Kanban')
      for (const name of ['Connect Apps', 'Skills & Plugins']) {
        await expect(menu(page, name)).toHaveText(name)
        expect(await rowMetrics(name)).toEqual(workspace)
      }
      const colors = await page.locator('.place-option > button:first-child > svg').evaluateAll((icons) =>
        icons.map((icon) => {
          const color = getComputedStyle(icon).color
          return color === getComputedStyle(icon.parentElement!).color ? null : color
        }),
      )
      expect(colors).not.toContain(null)
      expect(new Set(colors).size).toBeGreaterThanOrEqual(4)
      const jobs = place(page, 'Jobs')
      await expect(jobs.locator('svg')).toHaveCSS(
        'color',
        await jobs.evaluate((el) => getComputedStyle(el).color),
      )
      await page.screenshot({ path: `test-results/more-${colorScheme}-${width}.png`, scale: 'css' })
      await page.keyboard.press('Escape')
      await expect(place(page, 'More')).toBeFocused()
    }
  }
})

test('a destination keeps its More tint in search and its empty view', async ({ hq: { page } }) => {
  await jasper(page)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await place(page, 'More').press('Enter')
    const icon = menu(page, 'Tiles').locator('svg')
    await expect(icon).toHaveAttribute('data-hq-tone', 'teal')
    const ink = await icon.evaluate((svg) => getComputedStyle(svg).color)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Tile Model')
    const setting = page.getByRole('option').filter({ hasText: 'Tile Model' }).first()
    await expect(setting.locator('.setting-mark[data-hq-icon="tiles"]')).toHaveCSS('background-color', ink)
    await search.fill('Tiles')
    await expect(page.getByRole('option').first().locator('[data-hq-icon="tiles"]')).toHaveCSS('color', ink)
    await search.press('Enter')
    await expect(page.locator('.tiles-workspace .library-empty svg[data-hq-tone]')).toHaveCSS('color', ink)
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toBeVisible()
  }
})

test('rail activation animates the current icon and keeps the original artwork', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await resize(520, 500)
  const jobs = place(page, 'Jobs')
  const motion = page.locator('.place-bar .tab-motion')
  const original = await jobs.locator('svg').innerHTML()
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
  await jobs.press('Enter')
  await expect(motion).toHaveAttribute('data-hq-icon', 'jobs')
  await expect(motion.locator('[data-solid="true"] path').last()).toHaveAttribute('transform', /rotate\([1-9]/)
  await place(page, 'More').click()
  await expect(motion).toHaveAttribute('data-hq-icon', 'more')
  await expect(page.locator('.place-option svg:not([data-hq-icon])')).toHaveCount(0)
  await expect(page.locator('.place-option [data-hq-icon="tasks"]')).toBeVisible()
  await expect(motion.locator('[data-solid="true"] path')).toHaveCount(4)
  await expect(motion.locator('[data-solid="true"] path').first()).toHaveAttribute('transform', /rotate\(-?[1-9]/)
  await page.keyboard.press('Escape')
  await expect(motion).toHaveCount(0)
  await expect(jobs.locator('svg')).toBeVisible()
  expect(await jobs.locator('svg').innerHTML()).toBe(original)
  await jobs.click()
  await expect(motion).toHaveCount(1)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(motion).toHaveCount(0)
  await place(page, 'Chat').click()
  await expect(motion).toHaveCount(0)
  await expect(page.locator('#composer')).toBeVisible()
})

test('the rail preserves Bot pins, scroll, draft and inspector across workspace changes', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await expect(rail).toHaveCSS('width', '52px')
  await expect(place(page, 'Chat')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.pin-grid .tile')).toHaveCount(2)
  await page.getByRole('tab', { name: 'Tool calls' }).click()
  await page.locator('#composer').fill('Send the finish samples on Friday.')
  const transcript = page.locator('.chat .transcript')
  await transcript.evaluate((el) => el.scrollTo({ top: 10, behavior: 'instant' }))
  await expect.poll(() => transcript.evaluate((el) => el.scrollTop)).toBe(10)
  await place(page, 'Jobs').press('Enter')
  await expect(page.locator('.chat')).toBeHidden()
  await expect(page.locator('.work-scroll')).toContainText('Morning briefing')
  await expect(place(page, 'Jobs')).toHaveAttribute('aria-current', 'page')
  await place(page, 'More').press('Enter')
  await expect(menu(page, 'Connect Apps')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page, 'Skills & Plugins')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page, 'Kanban')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(menu(page, 'Unpin Jobs')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(place(page, 'Jobs')).toHaveCount(0)
  await expect(place(page, 'More')).toHaveAttribute('aria-current', 'page')
  await menu(page, 'Pin Projects').click()
  await check(page, '.workspace-rail')
  await page.keyboard.press('Escape')
  await expect(place(page, 'More')).toBeFocused()
  await place(page, 'Projects').click()
  await expect(page.locator('.work-scroll')).toContainText('Multi-folder workspaces for Jasper')
  await place(page, 'Chat').click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  await expect(page.locator('#composer')).toHaveValue('Send the finish samples on Friday.')
  await expect(page.getByRole('tab', { name: 'Tool calls' })).toHaveAttribute('aria-selected', 'true')
  expect(await transcript.evaluate((el) => el.scrollTop)).toBe(10)
  await page.reload()
  await expect(place(page, 'Projects')).toBeVisible()
  await expect(place(page, 'Jobs')).toHaveCount(0)
  await expect(page.locator('.pin-grid .tile')).toHaveCount(2)
  await place(page, 'More').click()
  await menu(page, 'Reset pins').click()
  await page.keyboard.press('Escape')
  await expect(place(page, 'Jobs')).toBeVisible()
  await expect(place(page, 'Projects')).toHaveCount(0)
})
test('Projects can choose dot folders during creation and when adding another folder', async ({
  hq: { page, app, dir, server, resize },
}) => {
  await jasper(page)
  const root = await realpath(dir)
  const first = join(root, '.studio')
  const second = join(first, '.drafts')
  await mkdir(second, { recursive: true })
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async (...args: unknown[]) => {
      const { properties } = args.at(-1) as Electron.OpenDialogOptions
      if (!properties?.includes('showHiddenFiles') || !properties.includes('openDirectory') ||
          !properties.includes('multiSelections') || properties.includes('openFile')) {
        throw Error('Expected a directory picker that shows hidden folders')
      }
      return { canceled: false, filePaths: [paths.shift()!] }
    }
  }, [first, second])
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'projects.create') {
      const project = { id: 'studio', name: params.name, folders: [{ path: first }] }
      server.projectLists.set(profile, [project])
      return { project }
    }
    if (method === 'projects.add_folder') return { ok: true }
    return answer(profile, method, params)
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await place(page, 'More').press('Enter')
  await menu(page, 'Projects').press('Enter')
  const button = (name: string) => page.locator('.work-page').getByRole('button', { name, exact: true })
  await button('New project').press('Enter')
  await page.getByLabel('Project name').fill('Studio')
  await button('Choose folders').press('Enter')
  await expect(button('Remove ' + first)).toBeVisible()
  await button('Create project').press('Enter')
  await expect(button('Add folder')).toBeVisible()
  expect(server.calls.find(c => c.method === 'projects.create')).toMatchObject({
    profile: 'jasper', params: { folders: [first] },
  })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await resize(520, 500)
  await button('Add folder').press('Enter')
  await expect.poll(() => server.calls.find(c => c.method === 'projects.add_folder')).toMatchObject({
    profile: 'jasper', params: { id: 'studio', path: second },
  })
})

test('More, search, edited forms and the profile picker route to the intended destination', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await place(page, 'More').click()
  await expect(menu(page, 'Projects')).toBeVisible()
  await page.mouse.move(390, 24)
  await page.screenshot({ path: 'test-results/workspace-more.png', scale: 'css' })
  await menu(page, 'Projects').click()
  await page.locator('.work-page').getByRole('button', { name: 'New project' }).click()
  const name = page.getByLabel('Project name')
  await name.fill('Friday review')
  await page.getByLabel('Workspace Bot').selectOption('atlas')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(name).toHaveValue('Friday review')
  const search = async (q: string) => {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await input.fill(q)
    await input.press('Enter')
  }
  await search('cron jobs')
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page.getByRole('main', { name: 'Jobs' })).toContainText('Morning briefing')
  await place(page, 'More').click()
  await menu(page, 'Inbox').click()
  await expect(page.locator('.work-scroll')).toContainText('Daily brief')
  await page.getByRole('button', { name: 'Manage jobs' }).click()
  await expect(page.locator('.work-scroll')).toContainText('Morning briefing')
  server.child = true
  await search('subagents')
  await expect(page.locator('.work-scroll')).toContainText('Check the files')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await place(page, 'More').click()
  await expect(menu(page, 'Pin Skills')).toBeInViewport()
  await page.screenshot({ path: 'test-results/workspace-more-narrow.png', scale: 'css' })
  await menu(page, 'Skills').click()
  await expect(page.locator('.apps-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('main', { name: 'Subagents' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-title')).toBeVisible()
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})
test('Files filters shared files in loaded chats for one Bot and opens the file viewer', async ({
  hq: { page, dir, server, resize },
}) => {
  const file = join(dir, 'agenda.txt')
  await writeFile(file, 'Friday review · studio')
  // Files draws a small picture of each image, and moves one it can't read to Unavailable.
  await writeFile(join(dir, 'Finish samples.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  const refs = [
    'agenda.txt',
    'Floor plan.pdf',
    'Finish samples.png',
    'Studio walk-through.mp4',
    'Review notes.md',
    'Materials.csv',
  ]
  const row = server.threads.get('jasper-main')!.at(-1)!
  row.text = refs.map((name) => '[' + name + '](' + encodeURI(join(dir, name)) + ')').join('\n')
  row.content = row.text
  await resize(1440, 900)
  await jasper(page)
  await place(page, 'Files').click()
  const panel = page.locator('.workspace-files')
  await expect(panel.locator('.row')).toHaveCount(6)
  await page.screenshot({ path: 'test-results/workspace-files.png', scale: 'css' })
  await check(page, '.work-page')
  await panel.getByLabel('File type').selectOption('Images')
  await expect(panel.locator('.row')).toHaveCount(1)
  await expect(panel.locator('.row')).toContainText('Finish samples.png')
  await panel.getByLabel('Search files').fill('agenda')
  await panel.getByRole('button', { name: 'Clear filters' }).click()
  await panel.getByRole('button', { name: /agenda.txt/ }).click()
  await expect(page.locator('.file-dialog')).toContainText('Friday review · studio')
  await page.keyboard.press('Escape')
  await place(page, 'Chat').click()
  server.threads.set('jasper-review', [
    { row_id: 606, role: 'assistant', text: '[Draft](' + join(dir, 'draft.txt') + ')' },
  ])
  server.titles.set('jasper-review', 'Review chat')
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await page.getByRole('button', { name: /Review chat/ }).click()
  await expect(page.locator('.chat-title')).toContainText('Review chat')
  await place(page, 'Files').click()
  await expect(panel.locator('.row')).toHaveCount(7)
  await panel.getByLabel('File scope').selectOption('current')
  await expect(panel.locator('.row')).toHaveCount(1)
  await expect(panel.locator('.row')).toContainText('draft.txt')
  await place(page, 'Chat').click()
  await page.getByTitle('Atlas', { exact: true }).click()
  await place(page, 'Files').click()
  await expect(panel).toContainText('No files yet')
  await expect(panel).not.toContainText('agenda.txt')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})
test('a reply received in Jobs stays unread until returning to Chat', async ({ hq: { page, server } }) => {
  await jasper(page)
  const input = page.locator('#composer')
  await input.fill('hold the reply')
  await input.press('Enter')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received')
  await place(page, 'Jobs').click()
  await expect(page.locator('.jobs-workspace')).toBeVisible()
  server.complete('jasper', 'The studio is booked.')
  await expect(place(page, 'Chat')).toHaveAttribute('aria-description', 'Unread messages')
  await place(page, 'Chat').click()
  await expect(place(page, 'Chat')).not.toHaveAttribute('aria-description', 'Unread messages')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('The studio is booked.')
})
test('all destinations stay reachable at minimum size and resetting keeps Bot pins', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  await place(page, 'More').click()
  for (const name of ['Tasks', 'Tiles', 'Projects', 'Subagents', 'Inbox', 'Memory', 'Skills'])
    await menu(page, 'Pin ' + name).click()
  await page.keyboard.press('Escape')
  for (const name of [
    'Chat',
    'Kanban',
    'Jobs',
    'Files',
    'Tasks',
    'Tiles',
    'Projects',
    'Subagents',
    'Inbox',
    'Memory',
    'Skills',
    'More',
  ]) {
    await expect(place(page, name)).toBeInViewport({ ratio: 1 })
  }
  await place(page, 'More').click()
  await menu(page, 'Reset pins').click()
  await page.keyboard.press('Escape')
  await expect(place(page, 'More')).toBeInViewport({ ratio: 1 })
})

// The apps with window tabs.
const mac = process.platform !== 'linux'

async function checkFrame(page: Page, app: ElectronApplication, name: string, chat = false) {
  await page.mouse.move(4, 4)
  const screenshot = await page.screenshot({ scale: 'css', path: `test-results/${name}.png` })
  // Electron leaves the traffic lights out of the capture, exposing the paint behind them.
  const pixels = await app.evaluate(({ nativeImage }, { data, top }) => {
    const image = nativeImage.createFromDataURL('data:image/png;base64,' + data)
    const { width, height } = image.getSize()
    const bytes = image.toBitmap()
    const pixel = (x: number, y: number) => bytes.readUInt32LE((y * width + x) * 4)
    const left = 52,
      inset = 8
    const right = width - inset - 1,
      bottom = height - inset - 1
    return {
      backdrop: [16, 35, 50, 51, 52, 68].map((x) => pixel(x, 21)),
      endOfHeader: [pixel(50, top - 1), pixel(51, top - 1)],
      divider: [pixel(50, top), pixel(51, top)],
      shell: [
        pixel(left - 1, 90),
        pixel(right + 1, 90),
        pixel(90, top - 1),
        pixel(90, bottom + 1),
        pixel(left + 2, top + 2),
        pixel(right - 2, top + 2),
        pixel(left + 2, bottom - 2),
        pixel(right - 2, bottom - 2),
      ],
      border: [pixel(left, 90), pixel(right, 90), pixel(90, top), pixel(90, bottom)],
      // Chromium can dither individual pixels at the flat start of the sidebar gradient.
      leading: [7, 8, 9].flatMap((x) => [7, 8, 9].map((y) => pixel(left + x, top + y))),
      pane: pixel(right - 8, top + 8),
    }
  }, { data: screenshot.toString('base64'), top: mac ? 44 : 60 })
  expect(new Set(pixels.backdrop).size).toBe(1)
  expect(pixels.endOfHeader[0]).toBe(pixels.endOfHeader[1])
  if (chat && !mac) {
    expect(pixels.divider[0]).not.toBe(pixels.divider[1])
    return
  }
  // One continuous stroke, with the window background visible outside all four arcs.
  expect(new Set([...pixels.backdrop, ...pixels.shell, ...pixels.divider]).size).toBe(1)
  expect(new Set(pixels.border).size).toBe(1)
  expect(new Set([pixels.shell[0], pixels.border[0], pixels.pane]).size).toBe(3)
  expect(pixels.leading.filter((color) => color === pixels.pane).length).toBeGreaterThan(4)
}

test('Chat clears the window controls and keeps the Mac frame with and without the Bot list', async ({
  hq: { page, app, resize },
}) => {
  await jasper(page)
  const inspector = page.getByRole('button', { name: 'Inspector', exact: true })
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      for (const view of width === 1440 ? ['Chat', 'Compact'] : ['Chat']) {
        if (view === 'Compact') await page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
        await expect(place(page, 'Chat')).toHaveAttribute('aria-current', 'page')
        const docked = width === 1440 && view === 'Chat'
        await expect(page.locator('.sidebar')).toBeVisible({ visible: docked })
        if (mac && docked) {
          const headers = page.locator('.side-top, .chat-header, .info-header')
          const tops = await headers.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top))
          expect(tops).toEqual([45, 45, 45])
        }
        await checkFrame(page, app, `controls-${view}-${width}-${theme}`, true)
        if (view === 'Compact') await page.getByRole('button', { name: 'Expand sidebar' }).click()
      }
      if (!mac) continue
      if (width === 1440) {
        await inspector.press('Enter')
        await expect(page.locator('.inspector')).toBeHidden()
        await checkFrame(page, app, `frame-chat-no-inspector-${width}-${theme}`, true)
      }
      await inspector.press('Enter')
      await page.getByRole('button', { name: 'Manage Bot' }).press('Enter')
      await expect(page.locator('.manage')).toBeVisible()
      await checkFrame(page, app, `frame-bot-info-${width}-${theme}`, true)
      await page.getByRole('button', { name: 'Close Bot Info' }).press('Enter')
      await expect(page.locator('.chat-title')).toContainText('Jasper')
    }
  }
})

test('loading Jobs keeps More open for a switch to Tasks', async ({ hq: { page } }) => {
  await jasper(page)
  // Open More and focus Tasks before the lazy work page finishes mounting.
  await page.locator('.workspace-rail').evaluate((rail) => {
    rail.querySelector<HTMLButtonElement>('[data-place="jobs"]')!.click()
    rail.querySelector<HTMLButtonElement>('[data-place="more"]')!.click()
    rail.querySelector<HTMLElement>('.place-option [data-hq-icon="tasks"]')!.closest('button')!.focus()
  })
  await expect(page.getByRole('button', { name: 'Filter jobs, All jobs' })).toBeAttached()
  await expect(menu(page, 'Tasks')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main', { name: 'Tasks' }).locator('h2').first()).toBeFocused()
})

test('a delayed More event keeps the destination chosen with the keyboard',async({hq:{page}})=>{
  await jasper(page)
  await place(page,'More').press('Enter')
  const destination=menu(page,'Subagents')
  await destination.focus()
  await page.locator('#workspace-more').evaluate(el=>{
    el.dispatchEvent(new ToggleEvent('toggle',{oldState:'closed',newState:'open'}))
  })
  await expect(destination).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main',{name:'Subagents'}).locator('h2').first()).toBeFocused()
})

test('all work pages keep one rounded border through navigation, scrolling and resizing', async ({
  hq: { page, app, resize },
}) => {
  test.slow()
  await jasper(page)
  await page.locator('#composer').fill('Keep this draft')
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({
        colorScheme,
        reducedMotion: colorScheme === 'light' ? 'reduce' : 'no-preference',
      })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      for (const id of workPages) {
        if (id === 'skills') continue // Skills opens a dialog over the current page.
        const { label } = destinations[id]
        await test.step(`${label} · ${width} · ${colorScheme}`, async () => {
          if (defaultPins.includes(id)) await place(page, label).click()
          else {
            await place(page, 'More').press('Enter')
            await menu(page, label).press('Enter')
          }
          const work = page.getByRole('main', { name: label, exact: true })
          await expect(work.locator('.work-header h2')).toBeFocused()
          await expect(work.locator('.page-heading > span')).toBeVisible()
          expect(await work.locator('.work-header').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
          const overflow = await work.locator('.work-scroll').evaluate((el) => {
            el.scrollTop = el.scrollHeight
            return el.scrollWidth - el.clientWidth
          })
          expect(overflow).toBe(0)
          await checkFrame(page, app, `frame-${id}-${width}-${colorScheme}`)
        })
      }
      await page.keyboard.press('Escape')
      await expect(page.locator('#composer')).toHaveValue('Keep this draft')
      await expect(page.locator('.work-page')).toHaveCount(0)
    }
  }
})

test('compact Chat keeps Bots in the drawer and preserves the active session', async ({
  hq: { page, resize, server },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const list = page.getByRole('complementary', { name: 'Bots' })
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const chat = place(page, 'Chat')
  const expand = page.getByRole('button', { name: 'Expand sidebar' })
  const collapse = page.getByRole('button', { name: 'Toggle compact sidebar' })
  const search = rail.getByRole('button', { name: 'Search' })
  const composer = page.locator('#composer')
  for (const [id, title] of [
    ['jasper-material', 'Brass finish samples'],
    ['jasper-notes', 'Studio walkthrough'],
  ]) {
    server.threads.set(id, [{ role: 'assistant', text: 'Notes for ' + title, row_id: 203 }])
    server.titles.set(id, title)
  }
  await page.getByRole('separator', { name: 'Resize sidebar' }).press('ArrowRight')
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await expect(page.getByRole('button', { name: /Studio walkthrough/ })).toBeVisible()
  await composer.fill('Save a sample for Friday.')
  await collapse.press('Enter')
  await expect(expand).toBeFocused()
  await expect(list).toBeHidden()
  await expect(rail).toHaveCSS('width', '52px')
  await expect(rail.locator('.face, [data-profile]')).toHaveCount(0)
  expect(
    await rail.getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
  ).toEqual(['Chat', 'Kanban', 'Jobs', 'Files', 'More', 'Search', 'Settings'])
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  await expect(page.locator('.chat-title .face')).toBeVisible()
  const compactBounds = (await expand.boundingBox())!
  expect(compactBounds.x).toBeGreaterThanOrEqual(process.platform === 'darwin' ? 84 : 8)
  await check(page, '.workspace-rail')
  await page.mouse.move(450, 280)
  await composer.click()
  await expect(expand).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(expand).toHaveCSS('border-width', '0px')
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.screenshot({
      path: 'test-results/compact-rail-' + theme + '.png',
      scale: 'css',
      caret: 'hide',
    })
  }
  await chat.press('Enter')
  await expect(list).toBeVisible()
  expect(await page.locator('.compact-toggle').boundingBox()).toEqual(compactBounds)
  await expect(list.getByTitle('Jasper', { exact: true })).toBeFocused()
  await expect(chat).toHaveAttribute('aria-expanded', 'true')
  await expect(search).toBeVisible()
  expect(
    await list.locator('.pin-grid [data-profile]').evaluateAll((els) => els.map((el) => el.dataset.profile)),
  ).toEqual(['default', 'scout'])
  expect((await page.locator('.chat').boundingBox())!.x).toBe(mac ? 53 : 52)
  await page.screenshot({ path: 'test-results/compact-drawer.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await expect(chat).toBeFocused()
  await expect(list).toBeHidden()
  await expect(chat).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: /Studio walkthrough/ }).click()
  await composer.fill('Keep my notes here.')
  await chat.click()
  await list.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Studio walkthrough')
  await expect(composer).toHaveValue('Keep my notes here.')
  const back = page.getByRole('button', { name: 'Back to Jasper' })
  for (const [w, h] of [
    [520, 500],
    [1440, 900],
  ]) {
    await resize(w, h)
    const toggle = (await page.locator('.compact-toggle').boundingBox())!
    const arrow = (await back.boundingBox())!
    if (mac) expect(arrow.y).toBeGreaterThan(toggle.y + toggle.height)
    else expect(arrow.x).toBeGreaterThan(toggle.x + toggle.width)
    expect(arrow.x + arrow.width).toBeLessThan((await page.locator('.chat-title').boundingBox())!.x)
  }
  await back.click()
  await place(page, 'Jobs').click()
  await expect(page.locator('.jobs-workspace')).toBeVisible()
  await expect(rail.locator('.face, [data-profile]')).toHaveCount(0)
  await chat.click()
  await expect(list).toBeHidden()
  await expect(composer).toHaveValue('Save a sample for Friday.')
  await expect(page.getByRole('tab', { name: 'Sessions' })).toHaveAttribute('aria-selected', 'true')
  await chat.click()
  await list.getByTitle('Atlas', { exact: true }).click()
  await expect(list).toBeHidden()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Atlas')
  await chat.press('Enter')
  await expect(list.getByTitle('Atlas', { exact: true })).toBeFocused()
  await list.getByTitle('Scout', { exact: true }).press('Enter')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Scout')
  await expect(list).toBeHidden()
  await expect(rail.locator('.face, [data-profile]')).toHaveCount(0)
  await search.press('Enter')
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('Jasper')
  await input.press('Enter')
  await expect(composer).toHaveValue('Save a sample for Friday.')
  await expand.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(list).toHaveCSS('width', '290px')
  await expect(list.locator('.pin-grid .tile')).toHaveCount(2)
})

test('compact mode respects the smallest drawer and stays usable with every workspace pinned', async ({
  hq: { app, page, resize },
}) => {
  await jasper(page)
  const shortcut = () =>
    app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()!
        .items.find((x) => x.label === 'View')!
        .submenu!.items.find((x) => x.label === 'Toggle compact sidebar')!
      item.click()
      return item.accelerator
    })
  await page.locator('#composer').fill('Hold this draft.')
  expect(await shortcut()).toBe('CmdOrCtrl+B')
  await expect(page.locator('#composer')).toBeFocused()
  await expect(page.locator('.sidebar')).toBeHidden()
  await resize(520, 500)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const chat = place(page, 'Chat')
  const search = rail.getByRole('button', { name: 'Search' })
  const settings = rail.getByRole('button', { name: 'Settings' })
  await expect(rail.locator('.face, [data-profile]')).toHaveCount(0)
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await chat.press('Enter')
    await expect(page.locator('.sidebar')).toBeVisible()
    await expect(search).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(chat).toBeFocused()
    await expect(page.locator('.sidebar')).toBeHidden()
    await page.getByRole('button', { name: 'Show sidebar' }).press('Enter')
    await expect(page.locator('.sidebar')).toHaveCSS('width', '280px')
    await expect(page.locator('.sidebar .bot-name').first()).toBeVisible()
    await page.screenshot({ path: 'test-results/compact-small-' + theme + '.png', scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeFocused()
    await expect(page.locator('#composer')).toHaveValue('Hold this draft.')
  }
  await place(page, 'More').click()
  for (const name of ['Tasks', 'Tiles', 'Projects', 'Subagents', 'Inbox', 'Memory', 'Skills'])
    await menu(page, 'Pin ' + name).click()
  await page.keyboard.press('Escape')
  for (const w of [520, 760]) {
    await resize(w, 500)
    await expect(rail.getByRole('button')).toHaveCount(14)
    for (const button of await rail.getByRole('button').all()) {
      await expect(button).toBeInViewport({ ratio: 1 })
    }
  }
  await place(page, 'More').focus()
  await page.keyboard.press('Tab')
  await expect(search).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(settings).toBeFocused()
  await page.screenshot({ path: 'test-results/compact-all-pins.png', scale: 'css' })
  await shortcut()
  await expect(page.locator('.sidebar')).toBeVisible()
})

test('compact Chat signals unread replies and preserves Bot pins in the drawer', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const input = page.locator('#composer')
  await input.fill('hold the reply')
  await input.press('Enter')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received')
  await page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
  const chat = place(page, 'Chat')
  const list = page.getByRole('complementary', { name: 'Bots' })
  const scout = list.getByTitle('Scout', { exact: true })
  const jasperBot = list.getByTitle('Jasper', { exact: true })
  await chat.click()
  await scout.click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Scout')
  server.complete('jasper', 'The studio is booked.')
  await expect(chat).toHaveAttribute('aria-description', 'Unread messages')
  await chat.click()
  await expect(jasperBot).toHaveAccessibleName(/Unread activity/)
  await chat.click()
  await expect(list).toBeHidden()
  await expect(chat).toHaveAttribute('aria-description', 'Unread messages')
  await chat.click()
  await jasperBot.click()
  await expect(chat).not.toHaveAttribute('aria-description', 'Unread messages')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('The studio is booked.')
  await chat.click()
  await jasperBot.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin Bot', exact: true }).click()
  const pinnedJasper = list.locator('.pin-grid').getByTitle('Jasper', { exact: true })
  await expect(pinnedJasper).toBeVisible()
  await scout.click()
  await expect(list).toBeHidden()
  await expect(page.locator('.workspace-rail .face')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Scout')
  await expect(list).toBeHidden()
  await expect(place(page, 'Jobs')).toBeVisible()
  await chat.click()
  await expect(pinnedJasper).toBeVisible()
  await expect(list.locator('.pin-grid .tile')).toHaveCount(3)
})

test('Chat receives the first keystroke before the next frame, including a reselected Bot', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  const prompt = page.locator('#composer')
  const chat = place(page, 'Chat')
  for (const [width, height, colorScheme, reducedMotion] of [
    [1440, 900, 'light', 'reduce'],
    [520, 500, 'dark', 'no-preference'],
  ] as const) {
    await resize(width, height)
    await page.emulateMedia({ colorScheme, reducedMotion })
    await prompt.fill('')
    await place(page, 'Jobs').press('Enter')
    await expect(prompt).toBeHidden()
    // Polling focus would miss the gap between the route commit and the next paint.
    const focus = await chat.evaluate(async (button: HTMLButtonElement) => {
      button.focus()
      button.click()
      await Promise.resolve()
      return document.activeElement?.id
    })
    expect(focus).toBe('composer')
    await page.keyboard.type('First')
    await expect(prompt).toHaveValue('First')
  }
  await chat.press('Enter')
  await page.locator('#bot-list [data-profile="jasper"][aria-current]').first().press('Enter')
  await page.keyboard.type(' draft')
  await expect(prompt).toHaveValue('First draft')
  await place(page, 'Files').press('Enter')
  await page.getByRole('button', { name: 'Search', exact: true }).press('Enter')
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Jasper')
  await search.press('Enter')
  await expect(prompt).toBeFocused()
  await expect(prompt).toHaveValue('First draft')
})

test('returning from work focuses the visible pane and never submits a covered draft', async ({
  hq: { page, resize, server },
}) => {
  await jasper(page)
  await resize(520, 500)
  const prompt = page.locator('#composer')
  const reply = page.locator('#reply-composer')
  const back = async () => {
    await place(page, 'Jobs').press('Enter')
    await expect(prompt).toBeHidden()
    await place(page, 'Chat').press('Enter')
  }
  await prompt.fill('Private main draft')
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  await reply.fill('Reply')
  await back()
  await page.keyboard.type(' here')
  await expect(reply).toHaveValue('Reply here')
  await page.getByRole('button', { name: 'Close thread' }).press('Enter')
  await expect(prompt).toBeFocused()
  await page.locator('#browser-toggle').press('Enter')
  await expect(page.locator('#browser-address')).toBeFocused()
  await back()
  await page.keyboard.type('example')
  await expect(page.locator('#browser-address')).toHaveValue('example')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Inspector', exact: true }).press('Enter')
  await expect(page.locator('.inspector [role="tab"][aria-selected="true"]')).toBeFocused()
  await back()
  await expect(page.locator('.chat')).toHaveAttribute('inert', '')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.locator('.inspector')).toBeHidden()
  await expect(prompt).toBeFocused()
  await expect(prompt).toHaveValue('Private main draft')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('Search hands typing back to an existing browser or a matching conversation', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  const prompt = page.locator('#composer')
  await prompt.fill('Keep this')
  const search = async (query: string) => {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await input.fill(query)
    await input.press('Enter')
  }
  await page.locator('#browser-toggle').click()
  const address = page.locator('#browser-address')
  await address.fill('old')
  await search('Browser')
  await page.keyboard.type('example')
  await expect(address).toHaveValue('example')
  await search('brass finish too')
  await page.keyboard.type(' draft')
  await expect(address).toBeHidden()
  await expect(prompt).toHaveValue('Keep this draft')
})

test('returning to chat respects a newer focus choice before the next frame', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const chat = place(page, 'Chat')
  const jobs = place(page, 'Jobs')
  const prompt = page.locator('#composer')
  await prompt.fill('Keep this draft here.')
  await jobs.click()
  await expect(prompt).toBeHidden()
  // Reproduce a rapid keyboard transition in the same frame as returning to Chat.
  await jobs.evaluate(async (button) => {
    const chat = button.closest('.place-bar')!.querySelector<HTMLButtonElement>('[aria-label="Chat"]')!
    chat.focus()
    chat.click()
    button.focus()
    await new Promise(requestAnimationFrame)
  })
  await expect(jobs).toBeFocused({ timeout: 1000 })
  await page.keyboard.press('Enter')
  await expect(jobs).toHaveAttribute('aria-current', 'page')
  await chat.click()
  await expect(prompt).toBeFocused()
  await expect(prompt).toHaveValue('Keep this draft here.')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})
