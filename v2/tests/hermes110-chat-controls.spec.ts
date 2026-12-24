import type { Page } from 'playwright'
import { test, expect, jasper, type Fixture } from './support/fixture'
import { catalog } from './support/model-catalog'

const model = (page: Page) => page.getByRole('dialog', { name: 'Model', exact: true })
const open = (page: Page) => page.getByRole('button', { name: 'Model and controls for Jasper' }).click()

function approvals(server: Fixture, offered: boolean) {
  const base = server.answer.bind(server)
  let on = false
  server.answer = (profile, method, params) => {
    if (method === 'commands.catalog')
      return { pairs: [['/approvals', 'Approval mode (usage: /approvals [manual|smart|off' + (offered ? '|preapproved' : '') + '])']] }
    if (method !== 'slash.exec' || !String(params.command).startsWith('/approvals')) return base(profile, method, params)
    if (params.command === '/approvals preapproved') on = true
    if (params.command === '/approvals manual') {
      on = false
      return { type: 'exec', output: 'Approval mode: manual\nSkipped while preapproved-only (1):\n  - command: make demo' }
    }
    return { type: 'exec', output: 'Approval mode: manual (persistent profile setting).' +
      (on ? '\nThis chat: preapproved-only (1 skipped so far). /approvals manual ends it.' : '') }
  }
}

test('one chat can run only what is approved and then list what it skipped', async ({ hq: { page, server } }) => {
  catalog(server)
  approvals(server, true)
  await jasper(page)
  await open(page)
  await model(page).getByRole('button', { name: 'Thinking & controls' }).click()
  const toggle = model(page).getByRole('switch', { name: 'Only what I already approved' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(model(page).getByText('make demo')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  expect(server.calls.some((c) => c.method === 'config.set')).toBe(false)
})

test('an older gateway shows no chat-only approval choice', async ({ hq: { page, server } }) => {
  catalog(server)
  approvals(server, false)
  await jasper(page)
  await open(page)
  await model(page).getByRole('button', { name: 'Thinking & controls' }).click()
  await expect(model(page).getByRole('switch', { name: 'Full access for this chat' })).toBeVisible()
  await expect(model(page).getByRole('switch', { name: 'Only what I already approved' })).toHaveCount(0)
  expect(server.calls.some((c) => c.method === 'slash.exec')).toBe(false)
})
