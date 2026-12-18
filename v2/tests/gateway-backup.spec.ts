import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { test, expect, jasper, Fixture } from './support/fixture'
import { base, installStudio } from './support/studio'

type Demo = typeof globalThis & { studioAttempts: number; backupWrites: number; theme: string }
test('gateway backup previews and cancels tool removal independently of local layout and chat drafts', async ({
  hq: { page, app, dir },
}) => {
  test.setTimeout(115000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    const file = join(dir, 'export.json'),
      pick = join(dir, 'import.json')
    await writeFile(pick, JSON.stringify({ toolsets: [], display: { theme: 'dark' }, secret: 'from-file' }))
    await app.evaluate(
      ({ dialog }, { base, file, pick }) => {
        const demo = globalThis as Demo
        demo.studioAttempts = 1
        demo.backupWrites = 0
        demo.theme = 'system'
        const overrides = {
          toolsets: ['terminal', 'memory'],
          display: { theme: 'system' },
          api_key: 'private-test-main',
          mcp_servers: { demo: { args: ['--key=private-test-example'], env: { SVC: 'private-test-value' } } },
          secret: 'private-test-secret',
        }
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pick] })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const u = new URL(input instanceof Request ? input.url : input)
          if (u.origin !== base || !['/api/config', '/api/config/defaults'].includes(u.pathname))
            return next(input, init)
          if (
            u.searchParams.get('profile') !== 'jasper' ||
            new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access'
          )
            return new Response(null, { status: 403 })
          if (u.pathname.endsWith('defaults'))
            return Response.json({ toolsets: ['terminal'], display: { theme: 'light' }, secret: '' })
          if (init?.method === 'GET') return Response.json(overrides)
          const { config } = JSON.parse(String(init?.body))
          if (init?.method !== 'PUT' || Object.keys(config).some((k) => k !== 'display' && k !== 'toolsets'))
            throw Error('Unexpected change')
          Object.assign(overrides, config)
          demo.backupWrites++
          demo.theme = overrides.display.theme
          return Response.json({ ok: true })
        }
      },
      { base, file, pick },
    )
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const shell = await app.browserWindow(remote)
    try {
      await shell.evaluate((w) => w.setSize(520, 500))
    } finally {
      await shell.dispose()
    }
    await remote.waitForFunction(() => innerWidth === 520 && innerHeight === 500)
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await remote.locator('#composer').fill('Check this after backup')
    await remote.getByRole('button', { name: 'Search', exact: true }).click()
    const query = remote.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await query.fill('Gateway settings backup')
    await query.press('Enter')
    const launch = remote.getByRole('button', { name: 'Gateway settings backup', exact: true })
    await expect(launch).toBeFocused()
    await launch.press('Enter')
    const dialog = remote.getByRole('dialog', { name: 'Gateway settings backup' })
    const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
    const read = () => app.evaluate(() => [(globalThis as Demo).backupWrites, (globalThis as Demo).theme])
    await click('Export gateway settings')
    await expect(dialog.getByRole('status')).toContainText('Exported')
    expect(await readFile(file, 'utf8')).not.toContain('private-test')
    await click('Import gateway settings')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(dialog).toContainText('terminal, memory')
    const accept = dialog.getByRole('switch', { name: 'Approve access changes' })
    const remove = dialog.getByRole('switch', { name: 'Confirm tool removal' })
    const apply = dialog.getByRole('button', { name: 'Import settings', exact: true })
    await accept.click()
    await expect(apply).toBeDisabled()
    await expect(dialog).not.toContainText('private-test')
    await dialog.screenshot({ path: 'test-results/backup-dark.png', scale: 'css' })
    await click('Cancel')
    expect(await read()).toEqual([0, 'system'])
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await click('Import gateway settings')
    await expect(accept).toHaveAttribute('aria-checked', 'false')
    await accept.click()
    await remove.click()
    await apply.click()
    await expect(dialog.getByRole('status')).toContainText('Imported 2')
    expect(await read()).toEqual([1, 'dark'])
    await click('Reset gateway settings')
    await expect(dialog).toContainText('dark → light')
    await expect(remove).toHaveCount(0)
    await accept.click()
    await dialog.screenshot({ path: 'test-results/backup-light.png', scale: 'css' })
    await click('Reset to defaults')
    await expect(dialog.getByRole('status')).toContainText('Reset 2')
    expect(await read()).toEqual([2, 'light'])
    await remote.keyboard.press('Escape')
    await expect(launch).toBeFocused()
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Check this after backup')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
