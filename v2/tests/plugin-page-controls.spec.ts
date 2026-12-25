import type { Server } from 'node:http'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { services } from './support/services'

const bundle = `const sdk=window.__HERMES_PLUGIN_SDK__, e=sdk.React.createElement;
window.__HERMES_PLUGINS__.register('notes',function(){
 const [said,say]=sdk.React.useState('')
 const read=()=>sdk.fetchJSON('/api/plugins/notes/list').then(r=>say(r.title),()=>say('failed'))
 sdk.React.useEffect(()=>{void read()},[])
 return e('div',null,e('p',{id:'said'},said),
  e('button',{onClick:()=>say('confirm '+confirm('Delete this note?'))},'Delete'),
  e('button',{onClick:()=>say('prompt '+prompt('Name this note','Draft'))},'Rename'),
  e('button',{onClick:()=>{alert('Saved');say('alerted')}},'Save'),
  e('button',{onClick:read},'Read'),
  e('a',{href:'https://example.com/help'},'Help'),e('a',{href:'https://example.com/new',target:'_blank'},'New'),
  e('a',{href:'file:///etc/hosts'},'File'))
})`
type State = { api: 'ok' | 'missing' | 'down'; files: boolean }
/** Two Bots have the Notes page. Its files are text, so this answers beside the JSON services. */
function notes(server: Fixture, state: State) {
  const calls = services(server, ({ path, profile }) => {
    if (path === '/api/dashboard/plugins')
      return [
        { name: 'notes', label: 'Notes Board', tab: { path: '/notes' }, entry: 'index.js', has_api: true },
      ]
    if (path === '/api/plugins/notes/list') return { title: 'Notes of ' + profile }
    return 404
  })
  const http = (server.gateway as unknown as { _server: Server })._server
  const [json] = http.listeners('request') as ((...args: unknown[]) => void)[]
  http.removeAllListeners('request')
  http.on('request', (req, res) => {
    const { pathname } = new URL(req.url!, 'http://localhost')
    if (pathname.endsWith('/index.js')) {
      res.writeHead(state.files ? 200 : 404, { 'Content-Type': 'text/javascript' })
      return res.end(state.files ? bundle : '')
    }
    if (pathname === '/api/plugins/notes/list' && state.api !== 'ok') {
      res.writeHead(state.api === 'missing' ? 404 : 503, { 'Content-Type': 'application/json' })
      return res.end('{"detail":"Not Found"}')
    }
    json(req, res)
  })
  return calls
}
/** Answers the system's questions and keeps the words they used. */
const answers = (app: ElectronApplication) =>
  app.evaluate(({ dialog, shell }) => {
    const seen: { asked: string[]; opened: string[]; press: number } = { asked: [], opened: [], press: 1 }
    Object.assign(globalThis, { pageQuestions: seen })
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const q = args.at(-1) as Electron.MessageBoxOptions
      seen.asked.push(q.message + ' | ' + q.detail)
      return { response: Math.min(seen.press, q.buttons!.length - 1), checkboxChecked: false }
    }) as typeof dialog.showMessageBox
    shell.openExternal = async (url) => void seen.opened.push(url)
  })
const seen = (app: ElectronApplication) =>
  app.evaluate(
    () => (globalThis as unknown as { pageQuestions: { asked: string[]; opened: string[] } }).pageQuestions,
  )
const openMore = async (page: Page) => {
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  return page.getByRole('group', { name: 'More destinations' })
}

test('a plugin’s page is a place in More, with its own bar, questions, links and look', async ({
  hq: { app, page, server },
}, info) => {
  const state: State = { api: 'ok', files: true }
  notes(server, state)
  await answers(app)
  await jasper(page)
  await page.locator('#composer').fill('Keep my draft')
  const more = await openMore(page)
  const row = more.getByRole('button', { name: /^Notes Board/ })
  await expect(row).toBeVisible()
  await row.scrollIntoViewIfNeeded()
  await more.screenshot({ path: info.outputPath('more.png'), scale: 'css' })
  await more.getByRole('button', { name: 'Pin Notes Board' }).click()
  const waiting = app.waitForEvent('window')
  await row.click()
  let notesPage = await waiting
  await expect(notesPage.locator('#said')).toHaveText('Notes of jasper')
  await expect(notesPage.locator('.hq-bar')).toContainText('Notes Board')
  await notesPage.screenshot({ path: info.outputPath('page.png'), scale: 'css' })

  await notesPage.getByRole('button', { name: 'Delete' }).click()
  await expect(notesPage.locator('#said')).toHaveText('confirm true')
  await notesPage.getByRole('button', { name: 'Save' }).click()
  await expect(notesPage.locator('#said')).toHaveText('alerted')
  const asking = app.waitForEvent('window')
  // The page waits for the answer, so the click finishes only after it.
  const renaming = notesPage.getByRole('button', { name: 'Rename' }).click()
  const question = await asking
  await expect(question.getByLabel('Name this note')).toHaveValue('Draft')
  await question.screenshot({ path: info.outputPath('prompt.png'), scale: 'css' })
  await question.getByLabel('Name this note').fill('Garden')
  await question
    .getByRole('button', { name: 'OK' })
    .click()
    .catch(() => {})
  await renaming
  await expect(notesPage.locator('#said')).toHaveText('prompt Garden')
  const follow = (name: string) => notesPage.getByRole('link', { name, exact: true }).click()
  // The page's own code can't open links, reload or ask for a restart. Each needs a click.
  await expect
    .poll(() =>
      notesPage.evaluate(async () => {
        const send = (action: string) =>
          fetch('/__hq/' + action, {
            method: 'POST',
            body: JSON.stringify({ url: 'https://example.com/sneaky' }),
          }).then((r) => r.status)
        await send('link')
        return [await send('reload'), await send('restart')]
      }),
    )
    .toEqual([403, 403])
  await follow('Help')
  await expect.poll(async () => (await seen(app)).opened).toEqual(['https://example.com/help'])
  await follow('New')
  await expect.poll(async () => (await seen(app)).opened).toHaveLength(2)
  expect((await seen(app)).asked).toEqual([
    'Notes Board | Delete this note?',
    'Notes Board | Saved',
    'Open this link? | https://example.com/help',
    'Open this link? | https://example.com/new',
  ])

  // The page follows the app's look while both are open.
  await page.evaluate(() => document.documentElement.style.setProperty('--pane', 'rgb(1, 2, 3)'))
  await expect
    .poll(() => notesPage.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe('rgb(1, 2, 3)')

  // Another Bot with the same page takes its place.
  const picker = notesPage.getByLabel('Show For')
  await expect(picker).toHaveValue('jasper')
  const other = (
    await picker.locator('option').evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value))
  ).find((id) => id !== 'jasper')!
  const next = app.waitForEvent('window')
  await picker.press('Tab')
  await picker.selectOption(other)
  const replaced = await next
  await expect(replaced.locator('#said')).toHaveText('Notes of ' + other)
  await expect.poll(() => notesPage.isClosed()).toBe(true)
  notesPage = replaced

  state.api = 'down'
  await notesPage.getByRole('button', { name: 'Read' }).click()
  await expect(notesPage.getByRole('alert')).toContainText('Hermes had trouble answering this page.')
  state.api = 'missing'
  await notesPage.getByRole('alert').getByRole('button', { name: 'Try Again' }).click()
  await expect(notesPage.getByRole('heading', { name: 'Restart Hermes to Finish' })).toBeVisible()
  await expect(notesPage.locator('#said')).toBeHidden()
  await notesPage.screenshot({ path: info.outputPath('restart.png'), scale: 'css' })
  await notesPage.getByRole('button', { name: 'Ask Hermes to Restart' }).click()
  const asks = () => server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params)
  const confirm = page.getByRole('dialog', { name: 'Restart Hermes so Notes Board opens in HQ.' })
  await expect(confirm).toContainText(
    "Please restart Hermes so the notes plugin's page (Notes Board) works in HQ",
  )
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toHaveCount(0)
  expect(asks()).toHaveLength(0)
  // Send goes out by itself, and what was being written stays.
  await page.locator('#composer').fill('Keep my notes')
  const written = await page.locator('.chat-title .chat-name').textContent()
  await notesPage.getByRole('button', { name: 'Ask Hermes to Restart' }).click()
  await confirm.getByRole('button', { name: 'Send', exact: true }).click()
  await expect.poll(() => asks().length).toBe(1)
  expect(String(asks()[0].text)).toMatch(/^Please restart Hermes so the notes plugin's page/)
  await expect(page.locator('#composer')).toHaveValue('')
  await page.locator('.bot-button').filter({ hasText: written! }).first().click()
  await expect(page.locator('#composer')).toHaveValue('Keep my notes')

  state.api = 'ok'
  state.files = false
  await notesPage.getByRole('button', { name: 'Reload' }).click()
  await expect(notesPage.getByRole('heading', { name: 'Couldn’t Open Notes Board' })).toBeVisible()
  await expect(notesPage.getByRole('alert')).toContainText('Hermes didn’t send this page’s files.')
  state.files = true
  await notesPage.getByRole('button', { name: 'Try Again' }).click()
  await expect(notesPage.locator('#said')).toHaveText('Notes of ' + other)
  await notesPage.close()

  // The pin opens the same place, and search finds it.
  const pinned = app.waitForEvent('window')
  await page.locator('.place-bar').getByRole('button', { name: 'Notes Board' }).click()
  await (await pinned).close()
  await page.getByRole('button', { name: 'Search', exact: true }).first().click()
  await page.getByRole('dialog', { name: 'Search', exact: true }).getByRole('combobox').fill('Notes Board')
  await expect(page.getByRole('option', { name: /Notes Board/ }).first()).toContainText('Hermes, Jasper')
})

test('the Star Map filters skills and says who made them', async ({ hq: { page, server } }, info) => {
  services(server, ({ path }) =>
    path === '/api/learning/graph'
      ? {
          nodes: [
            {
              id: 'lamp',
              label: 'Lamp care',
              category: 'home-repair',
              useCount: 4,
              createdBy: 'user',
              state: 'active',
            },
            { id: 'tide', label: 'Tide tables', createdBy: 'agent', state: 'stale' },
          ],
          edges: [],
          memory: [{ title: 'Likes tea' }],
        }
      : path === '/api/learning/node'
        ? { ok: true, content: 'Read the tide first.' }
        : 404,
  )
  await jasper(page)
  await (await openMore(page)).getByRole('button', { name: 'Star Map', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Star Map' })
  const show = d.getByLabel('Show skills')
  await show.selectOption('used')
  await expect(d.locator('.row', { hasText: 'Lamp care' })).toBeVisible()
  await expect(d.locator('.row', { hasText: 'Tide tables' })).toHaveCount(0)
  await expect(d.getByText('Likes tea')).toHaveCount(0)
  await show.selectOption('learned')
  await d.locator('.row', { hasText: 'Tide tables' }).click()
  await expect(d.locator('.row', { hasText: 'Created By' })).toContainText('Hermes')
  await expect(d.locator('.row', { hasText: 'State' })).toContainText('Stale')
  await expect(d.getByText('General · Not used yet', { exact: true })).toBeVisible()
  await d.screenshot({ path: info.outputPath('star.png'), scale: 'css' })
})
