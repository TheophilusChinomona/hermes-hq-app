import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

const main = 'agent:main:main'
async function widen(app: ElectronApplication, page: Page) {
  const win = await app.browserWindow(page)
  await win.evaluate((w) => w.setSize(1280, 860))
  await win.dispose()
  await expect(page.locator('.sidebar')).toBeVisible()
}

test('an OpenClaw chat says how full it is, makes room, and a lone Bot’s sidebar offers another', async ({ hq }) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  const list = studio.methods['sessions.list']
  let used = 150_000
  const at = Date.now()
  studio.methods['sessions.list'] = (q) => {
    const answer = list(q) as { sessions: { key: string }[] }
    return { ...answer, sessions: answer.sessions.map((s) => (s.key === main ? { ...s, updatedAt: at, totalTokens: used, contextTokens: 200_000 } : s)) }
  }
  studio.methods['sessions.compact'] = ({ key }) => ((used = 20_000), { key, ok: true, compacted: true })
  const roster = studio.methods['agents.list']
  studio.methods['agents.list'] = (q) => {
    const answer = roster(q) as { agents: { id: string }[] }
    return { ...answer, agents: answer.agents.filter((a) => a.id === 'main') }
  }
  studio.methods['agents.create'] = () => ({ ok: true })
  try {
    const page = await openStudio(hq, studio, true)
    await widen(hq.app, page)
    const details = page.getByRole('button', { name: 'Inspector', exact: true }).first()
    if ((await details.getAttribute('aria-expanded')) !== 'true') await details.click()
    const context = page.locator('.inspector .row').filter({ hasText: 'Context' })
    await expect(context).toContainText('75% full')
    await context.getByRole('button', { name: 'Make room' }).click()
    await expect(context).toContainText('10% full')
    expect(studio.calls.filter((c) => c.method === 'sessions.compact')).toHaveLength(1)
    await page.locator('.sidebar').getByRole('button', { name: 'New Bot', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Settings' }).getByText('New agent', { exact: true })).toBeVisible()
  } finally {
    studio.close()
  }
})

test('Sessions headings line up with the chats under them after an OpenClaw page has opened', async ({ hq }) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    const page = await openStudio(hq, studio)
    await widen(hq.app, page)
    const heading = page.locator('.claw-fold').first()
    await page.locator('.place-bar').getByRole('button', { name: 'Sessions', exact: true }).click()
    await expect(heading).toBeVisible()
    // Load the pages’ own styles, which must not reach this list.
    await toolbox(page).open('Gateway status')
    await expect(page.locator('.claw-head')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(heading).toHaveCSS('margin-left', '0px')
    await expect(heading).toHaveCSS('margin-bottom', '0px')
  } finally {
    studio.close()
  }
})

test('a side chat’s own menu copies it, history and all', async ({ hq }) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  const list = studio.methods['sessions.list']
  const copy = { agentId: 'main', key: 'agent:main:copy', sessionId: 'copy', label: 'Studio notes copy', updatedAt: Date.now() }
  let made = false
  studio.methods['sessions.list'] = (q) => {
    const answer = list(q) as { sessions: object[] }
    return made ? { ...answer, sessions: [...answer.sessions, copy] } : answer
  }
  const history = studio.methods['chat.history']
  studio.methods['chat.history'] = (q) => (q.sessionKey === copy.key ? { sessionKey: copy.key, sessionId: 'copy', messages: [], sessionInfo: copy } : history(q))
  studio.methods['sessions.create'] = () => ((made = true), { key: copy.key, sessionId: copy.sessionId })
  try {
    const page = await openStudio(hq, studio, true)
    await widen(hq.app, page)
    const more = page.getByRole('button', { name: 'Chat actions', exact: true })
    await more.click()
    await expect(page.getByRole('menuitem', { name: 'Fork chat' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByText('Studio notes', { exact: true }).first().click()
    await expect(page.locator('.chat-title')).toContainText('Studio notes')
    await more.click()
    await page.getByRole('menuitem', { name: 'Fork chat' }).click()
    await expect.poll(() => studio.calls.filter((c) => c.method === 'sessions.create').map((c) => [c.params.parentSessionKey, c.params.fork])).toEqual([[expect.stringMatching(/^agent:main:/), true]])
    await expect(page.locator('.chat-title')).toContainText('Studio notes copy')
  } finally {
    studio.close()
  }
})
