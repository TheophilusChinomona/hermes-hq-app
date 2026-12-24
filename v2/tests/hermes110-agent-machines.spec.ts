import { expect, test } from './support/fixture'
import { settingsButton, settingsGateway } from './support/settings-gateway'
import { base } from './support/studio'

test('Bots get a machine only after a confirmation, and no list means no page', async ({ hq }) => {
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(({}, base) => {
        const next = globalThis.fetch
        const machine: Record<string, unknown> = {
          id: 'lab', kind: 'ssh', label: 'Lab', host: 'lab.example.com', user: 'ivy', keyPath: '/Users/me/.ssh/lab', remoteProfile: 'wren', agentExec: false,
        }
        const list = [machine]
        const state = globalThis as typeof globalThis & { machinesOff: boolean; machine: Record<string, unknown>; machineSaves: Record<string, unknown>[] }
        state.machine = machine
        state.machinesOff = false
        state.machineSaves = []
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !url.pathname.startsWith('/api/gateway-connections')) return next(input, init)
          if (state.machinesOff) return Response.json({ detail: 'Not Found' }, { status: 404 })
          if (init?.method === 'POST') {
            const sent = JSON.parse(String(init.body))
            state.machineSaves.push(sent)
            const saved = { ...sent, id: sent.id ?? sent.label.toLowerCase() }
            const at = list.findIndex((row) => row.id === saved.id)
            if (at < 0) list.push(saved)
            else list[at] = saved
            return Response.json({ ok: true, connection: saved, registry: { connections: list } })
          }
          return Response.json({ connections: list })
        }
      }, base)
    },
    async (page) => {
      const saves = () => hq.app.evaluate(() => (globalThis as typeof globalThis & { machineSaves: Record<string, unknown>[] }).machineSaves)
      // The settings list sits beside the page only in a wider window.
      const shell = await hq.app.browserWindow(page)
      await shell.evaluate((win) => win.setSize(1000, 720))
      await shell.dispose()
      await page.waitForFunction(() => innerWidth === 1000)
      await settingsButton(page, 'Settings').click()
      const nav = page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('navigation')
      const open = (name: string) => nav.getByRole('button', { name, exact: true }).click()
      await open('System status')
      await page.getByRole('button', { name: /^Machines Bots can use/ }).click()
      await expect(page.locator('.agent-top h2')).toHaveText('Machines Bots can use')
      const lab = page.getByRole('switch', { name: 'Let Bots use Lab' })
      await expect(lab).not.toBeChecked()
      await lab.click()
      const dialog = page.getByRole('dialog', { name: 'Let Bots use Lab?' })
      await expect(dialog).toContainText('ivy@lab.example.com')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      expect(await saves()).toHaveLength(0)
      // Moved from another app while the question is open: nothing is allowed, and the list shows where it is now.
      const move = (host: string) => hq.app.evaluate(({}, host) => { (globalThis as typeof globalThis & { machine: Record<string, unknown> }).machine.host = host }, host)
      await lab.click()
      await move('other.example.com')
      await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
      await expect(page.getByRole('alert')).toContainText('This machine changed on the gateway')
      await expect(page.getByText('ivy@other.example.com')).toBeVisible()
      await expect(lab).not.toBeChecked()
      expect(await saves()).toHaveLength(0)
      // The same while its form is open: the form closes, because it shows the old address.
      await page.getByRole('button', { name: 'Edit Lab' }).click()
      await page.getByLabel('User', { exact: true }).fill('wren')
      await move('lab.example.com')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page.getByRole('alert')).toContainText('This machine changed on the gateway')
      await expect(page.getByText('ivy@lab.example.com')).toBeVisible()
      expect(await saves()).toHaveLength(0)
      await lab.click()
      await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
      await expect(lab).toBeChecked()
      expect(await saves()).toMatchObject([{ id: 'lab', remoteProfile: 'wren', keyPath: '/Users/me/.ssh/lab', agentExec: true }])
      await page.screenshot({ path: 'test-results/agent-machines.png', scale: 'css' })

      await page.getByRole('button', { name: 'Add Machine…' }).click()
      await page.getByLabel('Name', { exact: true }).fill('agent')
      await page.getByLabel('Address', { exact: true }).fill('den.example.com')
      await expect(page.getByRole('alert')).toContainText('is a name Hermes keeps for itself')
      await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
      await page.getByLabel('Name', { exact: true }).fill('Den')
      await page.screenshot({ path: 'test-results/agent-machines-form.png', scale: 'css' })
      await page.getByRole('button', { name: 'Add', exact: true }).click()
      await expect(page.getByRole('switch', { name: 'Let Bots use Den' })).not.toBeChecked()

      await hq.app.evaluate(() => { (globalThis as typeof globalThis & { machinesOff: boolean }).machinesOff = true })
      await open('Usage')
      await open('System status')
      await expect(page.getByRole('button', { name: /^Tool rules/ })).toBeVisible()
      await expect(page.getByRole('button', { name: /^Machines Bots can use/ })).toHaveCount(0)
    },
  )
})
