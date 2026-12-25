import { test, expect, jasper } from './support/fixture'
import { HEAD_KEY, defaultHead, storedHead } from '../src/hq/heads/head'

test('a color saved before the picture finishes loading never clears the photo', async ({ hq: { page, server } }) => {
  const row = server.profiles.find(b => b.name === 'jasper')!
  row.ui_meta[HEAD_KEY] = storedHead(defaultHead('jasper'))
  row.ui_meta_revisions[HEAD_KEY] = 2
  row.has_avatar = true
  row.ui_meta['hermes-bots'].imageKind = 'photo'
  const photo = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = c.height = 256
    return c.toDataURL()
  })
  server.avatars.set('jasper', photo)
  const answer = server.answer.bind(server)
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  server.answer = (profile, method, params) => method === 'profiles.get_asset'
    ? held.then(() => answer(profile, method, params)) : answer(profile, method, params)
  await page.reload(); await jasper(page)
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  const editor = page.locator('.bot-editor')
  await expect(editor.locator('.face-preview img')).toHaveCount(0)
  await editor.getByRole('button', { name: 'Teal', exact: true }).click()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor).toHaveCount(0)
  expect(server.calls.filter(c => c.method === 'profiles.set_asset')).toHaveLength(0)
  expect(server.avatars.get('jasper')).toBe(photo)
  release()
  await expect(page.locator('.chat-title img.face')).toBeVisible()
  await page.reload()
  await expect(page.locator('.chat-title img.face')).toBeVisible()
})
