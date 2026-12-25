import type { ElectronApplication } from '@playwright/test'
import { test, expect, jasper } from './support/fixture'

test.skip(process.platform !== 'darwin', 'Opens Mac links')
const follow = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ app }, value) => app.emit('open-url', { preventDefault() {} } as Electron.Event, value),
    url,
  )

test('links open a chat, a draft, a job and Favorites, and never send or talk by themselves', async ({
  hq: { app, page, server },
}) => {
  server.projectLists.set('jasper', [
    { id: 'site', name: 'Site', primary_path: '/Users/me/site', folders: [], archived: false },
    { id: 'other', name: 'Site', primary_path: '/Users/me/other', folders: [], archived: false },
  ] as never)
  server.jobs.set('jasper', [
    {
      job_id: 'job-1',
      name: 'Morning paper',
      schedule: '0 8 * * *',
      prompt_preview: 'Read',
      enabled: true,
      state: 'scheduled',
    },
    {
      job_id: 'job-2',
      name: 'Evening paper',
      schedule: '0 18 * * *',
      prompt_preview: 'Read',
      enabled: true,
      state: 'scheduled',
    },
  ] as never)
  await jasper(page)
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })

  await follow(app, 'hermes://new-chat?bot=JASPER&message=Plan%20the%20week&send=1')
  await expect(prompt).toHaveValue('Plan the week')
  await prompt.fill('')
  const problem = page.getByRole('dialog', { name: 'Couldn’t Start a New Chat' })
  await follow(app, 'hermes://new-chat?bot=nobody')
  await expect(problem).toContainText('HQ has no bot named “nobody”.')
  await problem.getByRole('button', { name: 'OK' }).click()
  await follow(app, 'hermes://new-chat?bot=jasper&project=%2FUsers%2Fme%2Funknown')
  await expect(problem).toContainText('Couldn’t identify that project.')
  await page.keyboard.press('Escape')
  await follow(app, 'hermes://new-chat?bot=jasper&project=site&message=Fix%20it')
  const choose = page.getByRole('dialog', { name: 'Choose a Project' })
  await choose.getByRole('button', { name: '/Users/me/other' }).click()
  await expect(prompt).toHaveValue('Fix it')
  await expect(page.getByRole('tab', { name: 'Site', exact: true })).toBeVisible()

  await follow(app, 'hermes://talk?bot=jasper')
  const talk = page.getByRole('dialog', { name: /^Start voice conversation with/ })
  await expect(talk).toContainText('A link asked to open your microphone')
  await talk.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  await follow(app, 'hermes://job/jasper%7Cjob-2')
  await expect(page.locator('.job [aria-expanded=true]')).toContainText('Evening paper')
  await follow(app, 'hermes://quick-actions')
  await expect(page.getByRole('heading', { name: 'Favorites' }).first()).toBeVisible()
  await follow(app, 'hermes://session/jasper-main')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await follow(app, 'hermes://phone-call?to=%2B12125550142&goal=Ask')
  await expect(page.getByText('Open this call suggestion in your HQ chat.')).toBeVisible()
  await follow(app, 'hermes://something-new/later')
  await expect(page.getByText('That isn’t available on Mac yet.')).toBeVisible()
  await follow(app, 'hermes://session/missing-chat')
  await expect(page.getByText('Couldn’t find this chat on the gateway.')).toBeVisible()
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
})

test('a project only another Bot has is added after a yes', async ({ hq: { app, page, server } }) => {
  server.projectLists.set('milo', [
    { id: 'garden', name: 'Garden', primary_path: '/Users/me/garden', folders: [], archived: false },
  ] as never)
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'projects.create'
      ? ({
          project: {
            id: 'made',
            name: params.name,
            primary_path: (params.folders as string[])[0],
            folders: [],
            archived: false,
          },
        } as never)
      : answer(profile, method, params)
  await jasper(page)
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  const made = () => server.calls.filter((call) => call.method === 'projects.create')
  const add = page.getByRole('dialog', { name: 'Add this project to Jasper?' })
  await follow(app, 'hermes://new-chat?bot=jasper&project=garden&message=Water%20it')
  await expect(add).toContainText('/Users/me/garden')
  await add.getByRole('button', { name: 'Cancel' }).click()
  expect(made()).toHaveLength(0)
  await follow(app, 'hermes://new-chat?bot=jasper&project=%2FUsers%2Fme%2Fgarden&message=Water%20it')
  await add.getByRole('button', { name: 'Add and Start Chat' }).click()
  await expect(prompt).toHaveValue('Water it')
  await expect(page.getByRole('tab', { name: 'Garden', exact: true })).toBeVisible()
  expect(made().map((call) => [call.profile, call.params.folders])).toEqual([
    ['jasper', ['/Users/me/garden']],
  ])
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
})

test.describe('Tasks', () => {
  test.use({ withTasks: 'sample' })
  test('a new-task link starts in the title', async ({ hq: { app, page } }) => {
    await jasper(page)
    await follow(app, 'hermes://widget/new-task')
    const title = page.getByRole('textbox', { name: 'Task title' })
    await expect(title).toBeFocused()
    await expect(title).toHaveValue('')
  })
})

test('an install link opens the reviewed entry and installs nothing', async ({
  hq: { app, page, server },
}) => {
  await app.evaluate(() => {
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (!['hermesagent.com', 'nousresearch.github.io', 'hermes-agent.nousresearch.com'].includes(url.hostname))
        return next(input, init)
      const plugins = [
        {
          name: 'notes',
          repo: 'https://example.com/plugins/notes',
          description: 'Keeps notes.',
          tier: 'official',
          maintainer: 'Example',
        },
      ]
      return url.pathname.endsWith('.json')
        ? Response.json(/skill/.test(url.pathname) ? [] : plugins)
        : new Response('', { status: 404 })
    }
  })
  await jasper(page)
  await follow(app, 'hermes://plugin/install?catalog=notes')
  const market = page.getByRole('dialog', { name: 'Skills & Plugins' })
  await expect(market).toContainText('Keeps notes.')
  await expect(market.getByRole('button', { name: 'Review plugin' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(market).toHaveCount(0)
  await follow(app, 'hermes://plugin/install?catalog=missing')
  await expect(market.getByText('“missing” isn’t in the Hermes Marketplace.')).toBeVisible()
  await page.keyboard.press('Escape')
  await follow(app, 'hermes://skill/install?identifier=example/tools/pdf')
  await expect(market.getByText('example/tools/pdf').first()).toBeVisible()
  await market.getByRole('button', { name: 'Back to catalog' }).click()
  await expect(market.getByText('example/tools/pdf')).toHaveCount(0)
  expect(server.calls.filter((call) => call.method === 'skills.manage')).toHaveLength(0)
})
