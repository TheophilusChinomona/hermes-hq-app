import SSH from 'ssh2'
import { checkedSSHKey } from '../electron/sshIdentity'
import { once } from 'node:events'
import { expect, jasper, test } from './support/fixture'
test.skip(process.platform !== 'darwin', 'Private connections on macOS')
test('SSH host review precedes credentials and closing it preserves the chat', async ({
  hq: { page, resize },
}) => {
  const server = new SSH.Server({ hostKeys: [checkedSSHKey().privateKey] }, (peer) => {
    peer.on('error', () => {})
    peer.on('authentication', (auth) => {
      auth.reject()
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await jasper(page)
    await page.locator('#composer').fill('A local draft')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('button', { name: 'Gateways', exact: true }).click()
    await page.getByRole('button', { name: /Connect with SSH/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Connect with SSH' })
    await expect(dialog.getByLabel('One-time SSH password')).toHaveCount(0)
    await dialog.getByLabel('SSH host').fill('127.0.0.1')
    await dialog.getByLabel('SSH user').fill('artist')
    await dialog.getByLabel('SSH port').fill(String((server.address() as { port: number }).port))
    await dialog.getByLabel('Hermes port').press('Enter')
    await expect(dialog.locator('code')).toHaveText(/^SHA256:/)
    const trust = dialog.getByLabel('I verified this host key')
    const add = dialog.getByLabel(/using SFTP/)
    await expect(add).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled()
    await resize(690, 540)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      expect(
        await dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    }
    await trust.press('Space')
    await add.check()
    await dialog.getByLabel('One-time SSH password').fill('fictional')
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('one-time password')
    await expect(dialog.getByLabel('One-time SSH password')).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(dialog.getByLabel('SSH host')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Gateways', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('A local draft')
  } finally {
    server.close()
  }
})
