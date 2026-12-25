import { test, expect, jasper } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { HEAD_KEY, defaultHead, storedHead } from '../src/hq/heads/head'

const warning = 'Saving this face will remove the current Bot photo.'

for (const appearance of ['light', 'dark'] as const) {
  test(`existing face color keeps the photo, Undo and reload (${appearance})`, async ({ hq: { page, server, resize } }, info) => {
    const row = server.profiles.find(b => b.name === 'jasper')!
    row.ui_meta[HEAD_KEY] = storedHead({ ...defaultHead('jasper'), color: 'sky' })
    row.ui_meta_revisions[HEAD_KEY] = 4
    row.ui_meta['hermes-bots'].imageKind = 'photo'
    row.has_avatar = true
    const photo = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#e9c46a'; ctx.fillRect(0, 0, 256, 256)
      ctx.fillStyle = '#264653'; ctx.fillRect(48, 48, 160, 160)
      ctx.fillStyle = '#ffffff'; ctx.fillRect(80, 90, 24, 24); ctx.fillRect(150, 90, 24, 24)
      return canvas.toDataURL()
    })
    server.avatars.set('jasper', photo)
    await page.emulateMedia({ colorScheme: appearance, reducedMotion: 'reduce' })
    await page.reload()
    await jasper(page)
    await resize(1440, 900)
    await expect(page.locator('.chat-title img.face')).toBeVisible()
    const before = await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--accent'))
    await page.screenshot({ path: info.outputPath(`chat-before-${appearance}.png`) })
    await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
    const dialog = page.locator('.bot-editor')
    const button = (name: string) => dialog.getByRole('button', { name, exact: true })
    const preview = dialog.locator('.face-preview img')
    await expect(preview).toBeVisible()
    const src = await preview.getAttribute('src')
    await dialog.screenshot({ path: info.outputPath(`editor-before-${appearance}.png`) })
    await button('Teal').click()
    await expect(preview).toHaveAttribute('src', src!)
    await expect(button('Teal')).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.getByText(warning)).toHaveCount(0)
    await dialog.screenshot({ path: info.outputPath(`editor-color-${appearance}.png`) })
    await button('Undo face change').click()
    await expect(button('Sky')).toHaveAttribute('aria-pressed', 'true')
    await expect(preview).toHaveAttribute('src', src!)
    await button('Teal').click()
    await button('Save').click()
    await expect(dialog).toHaveCount(0)
    expect(server.avatars.get('jasper')).toBe(photo)
    expect(row.ui_meta[HEAD_KEY]).toMatchObject({ color: 'teal' })
    expect(row.ui_meta['hermes-bots'].imageKind).toBe('photo')
    expect(server.calls.filter(c => c.method === 'profiles.set_asset')).toHaveLength(0)
    await expect(page.locator('.chat-title img.face')).toHaveAttribute('src', src!)
    await expect.poll(() => page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--accent'))).not.toBe(before)
    await page.screenshot({ path: info.outputPath(`chat-after-${appearance}.png`) })
    await page.reload()
    await expect(page.locator('.chat-title img.face')).toHaveAttribute('src', src!)
    await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
    await expect(button('Teal')).toHaveAttribute('aria-pressed', 'true')
    await button('Star').click()
    await expect(dialog.getByText(warning)).toBeVisible()
    await expect(preview).toHaveCount(0)
    await dialog.screenshot({ path: info.outputPath(`editor-shape-${appearance}.png`) })
    // Returning to the original silhouette is still an explicit photo replacement.
    await button('Blob').click()
    await expect(dialog.getByText(warning)).toBeVisible()
    await button('Undo face change').click()
    await expect(dialog.getByText(warning)).toBeVisible()
    await button('Save').click()
    await expect(dialog).toHaveCount(0)
    expect(server.avatars.has('jasper')).toBe(false)
  })
}

test('color-only stale revision preserves the draft and photo', async ({ hq: { page, server } }) => {
  const row = server.profiles.find(b => b.name === 'jasper')!
  row.ui_meta[HEAD_KEY] = storedHead(defaultHead('jasper'))
  row.ui_meta_revisions[HEAD_KEY] = 2
  row.has_avatar = true
  server.avatars.set('jasper', await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64
    return canvas.toDataURL()
  }))
  await page.reload(); await jasper(page)
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  const dialog = page.locator('.bot-editor')
  await dialog.getByRole('button', { name: 'Teal', exact: true }).click()
  row.ui_meta_revisions[HEAD_KEY]++
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('changed this Bot’s face')
  await expect(dialog.locator('.face-preview img')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Teal', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(server.calls.filter(c => c.method === 'profiles.set_asset')).toHaveLength(0)
})

for (const management of [false, true]) {
  test(`OpenClaw color keeps shared photo with management=${management}`, async ({ hq }) => {
    const studio = await gateway(false)
    try {
      const photo = await hq.page.evaluate(() => {
        const c = document.createElement('canvas'); c.width = c.height = 256
        return c.toDataURL()
      })
      studio.methods['agents.list'] = () => ({ defaultId: 'main', mainKey: 'main', agents: [
        { id: 'main', identity: { name: 'Nova', avatar: photo } },
      ] })
      studio.methods['agents.update'] = () => ({ ok: true })
      const page = await openStudio(hq, studio, management)
      const openEdit = async () => {
        if (!(await page.getByRole('main', { name: 'Bot Info' }).isVisible())) {
          if (!(await page.getByRole('button', { name: 'Manage Bot', exact: true }).isVisible()))
            await page.getByRole('button', { name: 'Inspector', exact: true }).click()
          await page.getByRole('button', { name: 'Manage Bot', exact: true }).click()
        }
        await page.getByRole('main', { name: 'Bot Info' }).getByRole('button', { name: 'Edit Bot', exact: true }).click()
      }
      await expect(page.locator('.chat-title img.face')).toBeVisible()
      await openEdit()
      const dialog = page.locator('.bot-editor')
      await dialog.getByRole('button', { name: 'Teal', exact: true }).click()
      await expect(dialog.locator('.face-preview img')).toBeVisible()
      await dialog.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await page.getByRole('button', { name: 'Close Bot Info', exact: true }).click()
      await expect(page.locator('.chat-title img.face')).toBeVisible()
      await page.reload()
      await expect(page.locator('.chat-title img.face')).toBeVisible()
      await openEdit()
      await expect(dialog.getByRole('button', { name: 'Teal', exact: true })).toHaveAttribute('aria-pressed', 'true')
      expect(studio.calls.filter(c => c.method === 'agents.update')).toHaveLength(0)
    } finally { studio.close() }
  })
}
