import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test, jasper } from './support/fixture'
import { localSource } from '../electron/connection'
import { openSettingsResult, settingsGateway } from './support/settings-gateway'
import { base } from './support/studio'
import type { Page } from '@playwright/test'

async function exercise(page: Page, remote: boolean) {
  const draft = page.locator('#composer')
  await draft.fill('Pair a print account')
  await openSettingsResult(page, 'Channels & pairing')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  await panel.getByRole('button', { name: /Direct message pairing/ }).click()
  if (remote) await expect(button('Pairing commands')).toHaveCount(0)
  await button('Approve').press('Enter', { timeout: 20000 })
  await expect(panel).toContainText('Telegram · 51427 · @jasper')
  await button('Cancel').press('Enter')
  await button('Approve').press('Enter')
  await button('Confirm approval').press('Enter')
  await expect(button('Revoke')).toBeVisible({ timeout: 20000 })
  await button('Revoke').press('Enter')
  await expect(panel).toContainText('Telegram · 51427 · @jasper')
  await button('Confirm revocation').press('Enter')
  await expect(panel.getByText('No approved accounts.')).toBeVisible({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Pair a print account')
}
test.describe('Local Hermes', () => {
  test.use({ withAgent: true })
  test('pairing approves and revokes only the chosen account in an isolated Hermes store', async ({
    hq: { page, dir },
  }) => {
    const local = localSource()
    if (!local) return test.skip(true, 'Requires installed Hermes')
    test.slow()
    const home = join(dir, '.hermes', 'profiles', 'jasper')
    execFileSync(
      local.python,
      [
        '-I',
        '-c',
        [
          'import sys',
          'sys.path.insert(0,sys.argv[1])',
          'import os',
          'os.environ["HERMES_DISABLE_LAZY_INSTALLS"]="1"',
          'import hermes_bootstrap',
          'os.environ["HOME"]=sys.argv[3]',
          'os.environ["HERMES_HOME"]=sys.argv[2]',
          'from gateway.pairing import PairingStore',
          'from pathlib import Path',
          'store=PairingStore()',
          'assert store._dir.resolve().is_relative_to(Path(sys.argv[2]).resolve())',
          'assert store.generate_code("telegram","51427","Sam Paper")',
        ].join('\n'),
        local.root,
        home,
        dir,
      ],
      { cwd: home, env: { HOME: join(local.base, '..'), PATH: '/bin:/usr/bin' }, timeout: 20000 },
    )
    await jasper(page)
    await exercise(page, false)
  })
})
test('the selected remote Bot uses a reviewed pairing request and never exposes its code', async ({ hq }) => {
  await settingsGateway(
    hq,
    async (app) =>
      app.evaluate((_, base) => {
        const next = globalThis.fetch
        let current = 'pending'
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !url.pathname.startsWith('/api/pairing')) return next(input, init)
          if (url.searchParams.get('profile') !== 'jasper') return new Response('', { status: 403 })
          const row = { platform: 'telegram', user_id: '51427', user_name: 'Sam Paper' }
          if (init?.method === 'POST') {
            const data = JSON.parse(String(init.body))
            if (data.profile !== 'jasper' || data.platform !== row.platform)
              return new Response('', { status: 403 })
            if (
              current === 'pending' &&
              url.pathname.endsWith('/approve') &&
              data.request_id === 'private-fixture-only'
            )
              current = 'approved'
            else if (
              current === 'approved' &&
              url.pathname.endsWith('/revoke') &&
              data.user_id === row.user_id
            )
              current = 'revoked'
            else return new Response('', { status: 409 })
            return Response.json({ ok: true })
          }
          return Response.json({
            pending: current === 'pending' ? [{ ...row, request_id: 'private-fixture-only' }] : [],
            approved: current === 'approved' ? [row] : [],
          })
        }
      }, base),
    async (page) => {
      const data = await page.evaluate(() => window.hq.call('agentPairing', { profile: 'jasper' }))
      expect(JSON.stringify(data)).not.toContain('private-fixture-only')
      await exercise(page, true)
    },
  )
})
