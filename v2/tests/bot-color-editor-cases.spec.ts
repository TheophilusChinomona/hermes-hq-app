import { test, expect, jasper } from './support/fixture'
import { HEAD_KEY, defaultHead, storedHead } from '../src/hq/heads/head'

const warning = 'Saving this face will remove the current Bot photo.'

for (const kind of ['default', 'basic', 'saved'] as const) {
  test(`Edit Face color preserves ${kind} photo; shape, theme, shuffle and reset still replace it`, async ({ hq: { page, server, resize } }, info) => {
    const row = server.profiles.find(b => b.name === 'jasper')!
    if (kind === 'default') {
      delete row.ui_meta['hq-bot'].shape
      delete row.ui_meta['hermes-bots'].shape
    } else if (kind === 'saved') {
      row.ui_meta[HEAD_KEY] = storedHead({ ...defaultHead('jasper'), color: 'lilac' })
      row.ui_meta_revisions[HEAD_KEY] = 4
    }
    row.ui_meta['hermes-bots'].color = '#123456'
    row.has_avatar = true // An unmarked photo must work too.
    const photo = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 256
      const ctx = c.getContext('2d')!; ctx.fillStyle = '#d4a373'; ctx.fillRect(0, 0, 256, 256)
      return c.toDataURL()
    })
    server.avatars.set('jasper', photo)
    await page.reload(); await jasper(page)
    await expect(page.locator('.chat-title img.face')).toBeVisible()
    await page.locator('.bot-button[data-profile=jasper]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit Face', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit Face', exact: true })
    const button = (name: string) => dialog.getByRole('button', { name, exact: true })
    const photoView = dialog.locator('.face-preview img')
    await expect(dialog.getByLabel('Bot name')).toHaveCount(0)
    const palette = dialog.getByRole('group', { name: kind === 'basic' ? 'Bot color' : 'Face color', exact: true })
    await palette.getByRole('button', { name: kind === 'basic' ? 'Green' : 'Teal', exact: true }).click()
    await expect(photoView).toBeVisible()
    await expect(dialog.getByText(warning)).toHaveCount(0)
    await button('Undo face change').click()
    await expect(photoView).toBeVisible()
    await palette.getByRole('button', { name: kind === 'basic' ? 'Green' : 'Teal', exact: true }).click()
    const picked = await palette.locator('[aria-pressed=true]').getAttribute('aria-label')
    const replace = async (action: () => Promise<unknown>) => {
      await action()
      await expect(photoView).toHaveCount(0)
      await expect(dialog.getByText(warning)).toBeVisible()
      await button('Undo face change').click()
      await expect(photoView).toBeVisible()
      await expect(palette.getByRole('button', { name: picked!, exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(dialog.getByText(warning)).toHaveCount(0)
    }
    await replace(() => button('Shuffle face').click())
    await replace(() => button('Robot').click())
    await replace(() => button(kind === 'basic' ? 'square shape' : 'Star').click())
    if (kind !== 'basic') await replace(() => dialog.getByRole('switch', { name: 'Accent dot' }).click())
    await resize(520, 500)
    await palette.getByRole('button', { name: picked!, exact: true }).scrollIntoViewIfNeeded()
    await expect(palette).toBeInViewport()
    await expect(button('Save')).toBeInViewport()
    await expect(photoView).toBeInViewport()
    await dialog.screenshot({ path: info.outputPath(`edit-face-${kind}-compact.png`) })
    await button('Save').click()
    await expect(dialog).toHaveCount(0)
    expect(server.avatars.get('jasper')).toBe(photo)
    expect(server.calls.filter(c => c.method === 'profiles.set_asset')).toHaveLength(0)
    if (kind === 'basic') expect(row.ui_meta['hermes-bots'].color).not.toBe('#123456')
    else expect(row.ui_meta[HEAD_KEY]).toMatchObject({ color: 'teal' })
    await page.reload()
    await expect(page.locator('.chat-title img.face')).toBeVisible()
    await resize(1440, 900)
    // Reset stays a photo-replacement action, reached after choosing a face as before.
    await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
    const editor = page.locator('.bot-editor')
    await editor.getByRole('button', { name: 'Robot', exact: true }).click()
    await editor.getByRole('button', { name: 'Reset face', exact: true }).click()
    await expect(editor.getByText(warning)).toBeVisible()
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(server.avatars.has('jasper')).toBe(false)
    expect(row.ui_meta[HEAD_KEY]).toBeNull()
  })
}

test('Create with photo and color, Duplicate with another color, and a Bot without a photo', async ({ hq: { page, server } }) => {
  const photo = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = c.height = 256
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#32645a'; ctx.fillRect(0, 0, 256, 256)
    return c.toDataURL().split(',')[1]
  })
  await page.getByRole('button', { name: 'New Bot', exact: true }).click()
  const dialog = page.locator('.bot-editor')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  await dialog.getByLabel('Bot name').fill('Meadow')
  await dialog.locator('input[type=file]').setInputFiles({ name: 'fictional.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') })
  await expect(dialog.locator('.face-preview img')).toBeVisible()
  await button('Teal').click()
  await expect(dialog.locator('.face-preview img')).toBeVisible()
  await button('Create').click()
  await expect(dialog).toHaveCount(0)
  const row = server.profiles.find(b => b.name === 'meadow')!
  const savedPhoto = server.avatars.get('meadow')
  expect(savedPhoto).toBeTruthy()
  expect(row.ui_meta[HEAD_KEY]).toMatchObject({ color: 'teal' })
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  await button('Duplicate Bot…').click()
  await dialog.getByLabel('Bot name').fill('Grove')
  await dialog.getByLabel('Handle', { exact: true }).fill('grove')
  await button('Lilac').click()
  await expect(dialog.locator('.face-preview img')).toBeVisible()
  await button('Duplicate').click()
  await expect(dialog).toHaveCount(0)
  expect(server.avatars.get('grove')).toBe(savedPhoto)
  expect(server.avatars.get('meadow')).toBe(savedPhoto)
  expect(row.ui_meta[HEAD_KEY]).toMatchObject({ color: 'teal' })
  expect(server.profiles.find(b => b.name === 'grove')!.ui_meta[HEAD_KEY]).toMatchObject({ color: 'lilac' })
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  await button('Remove photo').click()
  await button('Save').click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  await button('Teal').click()
  await expect(dialog.locator('.face-preview img')).toHaveCount(0)
  await expect(dialog.getByText(warning)).toHaveCount(0)
  await button('Save').click()
  await expect(dialog).toHaveCount(0)
  expect(server.avatars.has('grove')).toBe(false)
})
