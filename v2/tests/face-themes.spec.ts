import { test, expect, jasper } from './support/fixture'
import { HEAD_KEY, HQ_COLORS, OFFERED_THEMES, defaultHead, storedHead, themed } from '../src/hq/heads/head'
import { COLOR_LABELS, THEME_LABELS } from '../src/hq/heads/labels'

test('saved native faces open in Mac chat, pins and Bot Info, with all eight themes editable', async ({
  hq: { page, server, resize },
}, info) => {
  // It draws and photographs many animated faces, which takes a PC without a graphics card longer.
  if (process.platform === 'win32') test.setTimeout(120_000)
  const row = server.profiles.find((bot) => bot.name === 'jasper')!
  row.ui_meta[HEAD_KEY] = storedHead({
    ...themed(defaultHead('jasper'), 'matrix'),
    form: 'leaf',
    color: 'teal',
  })
  row.ui_meta_revisions[HEAD_KEY] = 3
  row.ui_meta['hermes-bots'].pinned = true
  row.has_avatar = true
  row.ui_meta['hermes-bots'].imageKind = 'photo'
  server.avatars.set(
    'jasper',
    await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 288
      return canvas.toDataURL()
    }),
  )
  await page.reload()
  await jasper(page)
  const face = page.locator('.chat-title .face')
  await expect(face).toHaveAttribute('data-theme', 'matrix')
  await expect(page.locator('.pin-grid .face[data-theme=matrix]').first()).toBeVisible()
  await expect
    .poll(() => server.calls.some((c) => c.method === 'profiles.get_asset' && c.params.name === 'jasper'))
    .toBe(true)
  await page.locator('#composer').fill('Unsent fixture notes')
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const edit = page
    .getByRole('main', { name: 'Bot Info' })
    .getByRole('button', { name: 'Edit Bot', exact: true })
  await expect(edit.locator('.face')).toHaveAttribute('data-theme', 'matrix')
  const dialog = page.getByRole('dialog', { name: 'Edit Bot' })
  const preview = dialog.locator('.face-preview .face')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await resize(1440, 900)
    await edit.press('Enter')
    await expect(button('Leaf')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Teal')).toHaveAttribute('aria-pressed', 'true')
    await dialog.screenshot({ path: info.outputPath('matrix-' + colorScheme + '.png') })
    await resize(520, 500)
    for (const theme of OFFERED_THEMES) {
      await button(THEME_LABELS[theme]).press('Enter')
      await expect(preview).toHaveAttribute('data-theme', theme)
      expect(
        await dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2)
      await expect(button('Save')).toBeInViewport()
      if (theme === 'hq') {
        await button('Star').press('Space')
        await expect(button('Star')).toHaveAttribute('aria-pressed', 'true')
        await expect(button('Star')).toBeInViewport()
        await expect(preview).toBeInViewport()
        await dialog.screenshot({ path: info.outputPath('hq-compact-' + colorScheme + '.png') })
      }
      if (theme === 'robot') {
        await button('Cat').press('Space')
        await dialog.getByLabel('Ears', { exact: true }).selectOption('fins')
        await expect(preview).toBeInViewport()
        await dialog.screenshot({ path: info.outputPath('robot-compact-' + colorScheme + '.png') })
      }
    }
    await dialog.getByLabel('Emoji or letters').fill('🦉')
    await expect(preview).toContainText('🦉')
    await button('Shuffle face').click()
    await button('Undo face change').click()
    await expect(preview).toContainText('🦉')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(edit.locator('.face')).toHaveAttribute('data-theme', 'matrix')
  }
  expect(server.calls.some((c) => c.method === 'profiles.configure')).toBe(false)
  await resize(1440, 900)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await edit.click()
  await button('Robot').click()
  await button('Ghost').click()
  await button('Mint').click()
  await button('Preview animation').click()
  await expect(preview).toHaveAttribute('data-activity', 'thinking')
  await button('Stop animation').click()
  await dialog.screenshot({ path: info.outputPath('robot.png') })
  await button('Save').click()
  await expect(dialog).toHaveCount(0)
  await expect(edit.locator('.face')).toHaveAttribute('data-theme', 'robot')
  expect(row.ui_meta[HEAD_KEY]).toMatchObject({ v: 6, theme: 'robot', shape: 'ghost', color: 'mint' })
  expect(row.ui_meta_revisions[HEAD_KEY]).toBe(4)
  await page.getByRole('button', { name: 'Close Bot Info' }).click()
  await expect(page.locator('#composer')).toHaveValue('Unsent fixture notes')
  await page.reload()
  await expect(face).toHaveAttribute('data-theme', 'robot')
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  await expect(button('Ghost')).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByLabel('Bot name').fill('Jasper studio')
  await button('Save').click()
  await expect(dialog).toHaveCount(0)
  expect(row.ui_meta_revisions[HEAD_KEY]).toBe(4)
  // A phone saved another face while Mac was in the background.
  row.ui_meta[HEAD_KEY] = storedHead(themed(defaultHead('jasper'), 'pixel'))
  row.ui_meta_revisions[HEAD_KEY]++
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(face).toHaveAttribute('data-theme', 'pixel')
  await expect(page.locator('#composer')).toHaveValue('Unsent fixture notes')
})

test('create, describe, duplicate, reset and protect a face edited by another device', async ({
  hq: { page, server },
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.locator('.bot-editor')
  await button('New Bot').click()
  await dialog.getByLabel('Bot name').fill('Meadow')
  await dialog.locator('summary').click()
  await dialog.getByLabel('Describe a face').fill('Teal matrix leaf')
  await button('Try it').click()
  await expect(button('Leaf')).toHaveAttribute('aria-pressed', 'true')
  await button('Set as My Style').click()
  await button('Orb').click()
  await button('Use My Style').click()
  await expect(button('Matrix')).toHaveAttribute('aria-pressed', 'true')
  await button('Create').click()
  await expect(dialog).toHaveCount(0)
  const row = server.profiles.find((b) => b.name === 'meadow')!
  expect(row.ui_meta[HEAD_KEY]).toMatchObject({ theme: 'matrix', color: 'teal', form: 'leaf' })
  await button('Edit Bot').click()
  await button('Duplicate Bot…').click()
  await dialog.getByLabel('Bot name').fill('Grove')
  await dialog.getByLabel('Handle', { exact: true }).fill('grove')
  await button('Duplicate').click()
  await expect(dialog).toHaveCount(0)
  const copy = server.profiles.find((b) => b.name === 'grove')!
  expect(copy.ui_meta[HEAD_KEY]).toEqual(row.ui_meta[HEAD_KEY])
  await button('Edit Bot').click()
  await button('Reset face').click()
  await button('Save').click()
  await expect(dialog).toHaveCount(0)
  expect(copy.ui_meta[HEAD_KEY]).toBeNull()
  await expect(page.locator('.chat-title .face')).toHaveAttribute('data-theme', 'hq')
  await button('Edit Bot').click()
  await button('Pixel').click()
  copy.ui_meta[HEAD_KEY] = storedHead(themed(defaultHead('grove'), 'orb'))
  copy.ui_meta_revisions[HEAD_KEY]++
  await button('Save').click()
  await expect(dialog.getByRole('alert')).toContainText('changed this Bot’s face')
  await expect(dialog.getByRole('alert')).toBeInViewport()
  expect(copy.ui_meta[HEAD_KEY].theme).toBe('orb')
  await expect(dialog.locator('.face-preview .face')).toHaveAttribute('data-theme', 'pixel')
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-title .face')).toHaveAttribute('data-theme', 'orb')
  await button('Edit Bot').click()
  await expect(button('Orb')).toHaveAttribute('aria-pressed', 'true')
})

test('the default HQ accent follows Set as Main Bot without writing either profile', async ({
  hq: { page, server },
}) => {
  // The fixture normally gives these Bots saved Basic shapes. Start with unsaved HQ faces.
  for (const id of ['default', 'atlas']) {
    const row = server.profiles.find((bot) => bot.name === id)!
    delete row.ui_meta['hq-bot'].shape
    delete row.ui_meta['hermes-bots'].shape
  }
  await page.reload()
  await jasper(page)
  const row = (id: string) => page.locator(`.bot-button[data-profile="${id}"]`)
  const dialog = page.getByRole('dialog', { name: 'Edit Bot' })
  async function checkDefault(id: string, enabled: boolean) {
    await row(id).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit Bot', exact: true }).click()
    await expect(dialog.locator('.face-preview .face')).toHaveAttribute('data-theme', 'hq')
    await expect(dialog.getByRole('switch', { name: 'Accent dot' })).toBeChecked({ checked: enabled })
    await expect(dialog.locator('.face-preview .dh-accent')).toHaveCount(enabled ? 1 : 0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  await expect(row('default')).toContainText('Main Bot')
  await checkDefault('default', true)
  await checkDefault('atlas', false)
  await row('atlas').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Set as Main Bot' }).click()
  await expect(row('atlas')).toContainText('Main Bot')
  await checkDefault('default', false)
  await checkDefault('atlas', true)
  expect(server.calls.some((call) => call.method === 'profiles.configure')).toBe(false)
})

test('new Bots start in HQ, Ink follows appearance and V1 Shapes and Dots remain editable', async ({
  hq: { page, server, resize },
}, info) => {
  await resize(1440, 960)
  await page.getByRole('button', { name: 'New Bot', exact: true }).click()
  const dialog = page.locator('.bot-editor')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const preview = dialog.locator('.face-preview .face')
  const shapes = dialog.getByRole('group', { name: 'Shape', exact: true })
  const accent = dialog.getByRole('switch', { name: 'Accent dot' })
  await expect(accent).not.toBeChecked()
  await dialog.getByLabel('Bot name').fill('Indigo')
  await expect(button('HQ')).toHaveAttribute('aria-pressed', 'true')
  await expect(shapes.getByRole('button')).toHaveCount(23)
  for (const name of ['Cat', 'Bear', 'Bunny', 'Ghost', 'Crown', 'Flame', 'Leaf', 'Mushroom', 'Blob', 'Star']) {
    await button(name).press('Enter')
    await expect(button(name)).toHaveAttribute('aria-pressed', 'true')
    const outline = await button(name).locator('.dh-shell').getAttribute('d')
    await expect(preview.locator('.dh-shell')).toHaveAttribute('d', outline!)
  }
  await button('Shapes').click()
  await expect(button('Star')).toHaveAttribute('aria-pressed', 'true')
  await button('Blob').click()
  await button('HQ').click()
  await expect(button('Blob')).toHaveAttribute('aria-pressed', 'true')
  await expect(shapes.locator('.dh-accent')).toHaveCount(0)
  await expect(dialog.getByRole('group', { name: 'Face color' }).getByRole('button')).toHaveCount(7)
  await button('Heart').press('Enter')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await button('Teal').press('Space')
    await expect(preview.locator('.dh-accent')).toHaveCount(0)
    await dialog.screenshot({ path: info.outputPath('hq-' + colorScheme + '.png') })
    await button('Ink').press('Space')
    const black = 'rgb(0, 0, 0)'
    const white = 'rgb(255, 255, 255)'
    const stops = preview.locator('linearGradient[id$=body] stop')
    const center = colorScheme === 'light' ? black : white
    await expect(stops).toHaveCount(4)
    await expect(stops.nth(1)).toHaveCSS('stop-color', center)
    await expect(stops.nth(2)).toHaveCSS('stop-color', center)
    await expect(stops.first()).not.toHaveCSS('stop-color', center)
    await expect(stops.last()).not.toHaveCSS('stop-color', center)
    await expect(button('Ink')).toHaveCSS('background-image', /linear-gradient/)
    await expect(preview.locator('.dh-face')).toHaveCSS('fill', colorScheme === 'light' ? white : black)
    await dialog.screenshot({ path: info.outputPath('ink-' + colorScheme + '.png') })
    await button('Shapes').click()
    await expect(button('Heart')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Blob')).toBeVisible()
    await expect(button('Clover')).toHaveCount(0)
    await button('Dots').click()
    await button('Happy').press('Enter')
    await expect(preview.locator('.dh-face')).toBeVisible()
    await expect(dialog.getByRole('group', { name: 'Expression' }).getByRole('button')).toHaveCount(6)
    await dialog.screenshot({ path: info.outputPath('dots-' + colorScheme + '.png') })
    await button('HQ').click()
  }
  await expect(accent).not.toBeChecked()
  await accent.press('Space')
  await expect(accent).toBeChecked()
  await expect(preview.locator('.dh-accent')).toBeVisible()
  await expect(shapes.locator('.dh-accent')).toHaveCount(1)
  await expect(button('Heart').locator('.dh-accent')).toBeVisible()
  await accent.press('Space')
  await expect(accent).not.toBeChecked()
  await expect(preview.locator('.dh-accent')).toHaveCount(0)
  await expect(shapes.locator('.dh-accent')).toHaveCount(0)
  await accent.press('Space')
  await button('Bunny').press('Enter')
  await expect(button('Bunny').locator('.dh-accent')).toBeVisible()
  await dialog.screenshot({ path: info.outputPath('hq-bunny.png') })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await button('Preview animation').click()
  await expect(preview).toHaveAttribute('data-activity', 'thinking')
  await button('Stop animation').click()
  await button('Create').click()
  await expect(dialog).toHaveCount(0)
  const bot = server.profiles.find((row) => row.name === 'indigo')!
  expect(bot.ui_meta[HEAD_KEY]).toMatchObject({ theme: 'hq', form: 'bunny', color: 'ink', accentDot: true })
  await page.reload()
  await page.getByRole('tab', { name: 'Indigo', exact: true }).click()
  await expect(page.locator('.chat-title .face')).toHaveAttribute('data-theme', 'hq')
  await page.getByRole('button', { name: 'Edit Bot', exact: true }).click()
  await expect(button('Bunny')).toHaveAttribute('aria-pressed', 'true')
  await expect(accent).toBeChecked()
  await expect(preview.locator('.dh-accent')).toBeVisible()
  await expect(shapes.locator('.dh-accent')).toHaveCount(1)
})

test('saved Ink follows the app in pins, chat and Edit Bot even inside an opposite-scheme control', async ({
  hq: { page, server, app, resize },
}, info) => {
  const row = server.profiles.find((bot) => bot.name === 'jasper')!
  row.ui_meta[HEAD_KEY] = storedHead({ ...defaultHead('jasper'), color: 'ink', accentDot: true })
  row.ui_meta_revisions[HEAD_KEY] = 4
  row.ui_meta['hermes-bots'].pinned = true
  const atlas = server.profiles.find((bot) => bot.name === 'atlas')!
  atlas.ui_meta['hermes-bots'].color = '#0A0A0A'
  const tulip = server.profiles.find((bot) => bot.name === 'tulip')!
  tulip.ui_meta['hermes-bots'].color = '#fcfcfc'
  await page.reload()
  await jasper(page)
  await resize(1440, 900)
  const draft = page.locator('#composer')
  await draft.fill('Keep the unsent color notes')
  const pin = page.locator('.pin-grid [data-profile="jasper"] .face')
  const hermes = page.locator('.pin-grid [data-profile="default"] .face')
  const chosenWhite = page.locator('.bot-button[data-profile="tulip"] .face')
  const header = page.locator('.chat-title .face')
  const classic = page.locator('.bot-button[data-profile="atlas"] .face')
  const black = 'rgb(0, 0, 0)'
  const white = 'rgb(255, 255, 255)'
  for (const theme of ['light', 'dark', 'light'] as const) {
    const opposite = theme === 'light' ? 'dark' : 'light'
    const body = theme === 'light' ? black : white
    const eyes = theme === 'light' ? white : black
    await page.emulateMedia({ colorScheme: opposite, reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
    await settings.getByLabel('Theme', { exact: true }).selectOption(theme)
    await page.keyboard.press('Escape')
    await expect(settings).toBeHidden()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    // Simulate a host control that forces its own local appearance.
    await page.evaluate((scheme) => {
      for (const node of document.querySelectorAll<HTMLElement>('.bot-portrait,.chat-title')) {
        node.style.colorScheme = scheme
      }
    }, opposite)
    for (const face of [pin, header]) {
      await expect(face.locator('linearGradient[id$=body] stop').nth(1)).toHaveCSS('stop-color', body)
      await expect(face.locator('.dh-face')).toHaveCSS('fill', eyes)
    }
    await expect(classic.locator('stop').first()).toHaveCSS('stop-color', body)
    await expect(classic.locator('.eyes')).toHaveCSS('fill', eyes)
    await expect(hermes.locator('stop').first()).toHaveCSS('stop-color', body)
    await expect(hermes.locator('.eyes')).toHaveCSS('fill', eyes)
    await expect(chosenWhite.locator('stop').first()).toHaveCSS('stop-color', 'rgb(252, 252, 252)')
    await expect(chosenWhite.locator('.eyes')).toHaveCSS('fill', 'rgb(12, 12, 12)')
    await expect(pin.locator('.dh-accent')).toBeVisible()
    const png = await pin.screenshot({ path: info.outputPath('saved-ink-' + theme + '.png'), scale: 'css' })
    const coverage = await app.evaluate(({ nativeImage }, { data, value }) => {
      const pixels = nativeImage.createFromBuffer(Buffer.from(data, 'base64')).toBitmap()
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === value && pixels[i + 1] === value && pixels[i + 2] === value) count++
      }
      return (4 * count) / pixels.length
    }, { data: png.toString('base64'), value: theme === 'light' ? 0 : 255 })
    expect(coverage).toBeGreaterThan(0.15)
    await expect(draft).toHaveValue('Keep the unsent color notes')
  }
  await page.getByRole('button', { name: 'Manage Bot' }).press('Enter')
  const edit = page.getByRole('main', { name: 'Bot Info' }).getByRole('button', { name: 'Edit Bot', exact: true })
  await edit.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Edit Bot' })
  await resize(520, 500)
  await dialog.evaluate((node) => { node.style.colorScheme = 'dark' })
  const palette = dialog.getByRole('group', { name: 'Face color' })
  const ink = palette.getByRole('button', { name: 'Ink', exact: true })
  await expect(ink).toHaveAttribute('aria-pressed', 'true')
  await expect(ink).toHaveCSS('background-image', /rgb\(0, 0, 0\)/)
  const preview = dialog.locator('.face-preview .face')
  const middle = preview.locator('linearGradient[id$=body] stop').nth(1)
  await expect(middle).toHaveCSS('stop-color', black)
  for (const color of HQ_COLORS) {
    if (color === 'ink') continue
    await palette.getByRole('button', { name: COLOR_LABELS[color], exact: true }).press('Space')
    await expect(preview).toHaveAttribute('data-face-color', color)
    await expect(middle).not.toHaveCSS('stop-color', black)
    await expect(middle).not.toHaveCSS('stop-color', white)
  }
  await ink.press('Space')
  await expect(middle).toHaveCSS('stop-color', black)
  await expect(preview.locator('.dh-face')).toHaveCSS('fill', white)
  await page.keyboard.press('Escape')
  expect(row.ui_meta[HEAD_KEY].color).toBe('ink')
})

test('a native photo stays above a saved face until explicitly removed', async ({
  hq: { page, server, resize },
}) => {
  const row = server.profiles.find((bot) => bot.name === 'jasper')!
  const head = storedHead(themed(defaultHead('jasper'), 'dots'))
  row.ui_meta[HEAD_KEY] = head
  row.ui_meta_revisions[HEAD_KEY] = 5
  row.has_avatar = true
  server.avatars.set(
    'jasper',
    await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      return canvas.toDataURL()
    }),
  )
  await page.reload()
  await jasper(page)
  await expect(page.locator('.chat-title img.face')).toBeVisible()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Edit Bot').click()
  await resize(520, 500)
  await button('Robot').click()
  await expect(page.getByText('Saving this face will remove the current Bot photo.')).toBeInViewport()
  await button('Undo face change').click()
  await expect(page.locator('.face-preview img')).toBeVisible()
  await button('Remove photo').click()
  await expect(page.locator('.face-preview .face')).toHaveAttribute('data-theme', 'dots')
  await button('Save').click()
  await expect(page.locator('.bot-editor')).toHaveCount(0)
  expect(server.avatars.has('jasper')).toBe(false)
  expect(row.ui_meta[HEAD_KEY]).toEqual(head)
  expect(row.ui_meta_revisions[HEAD_KEY]).toBe(5)
  await page.reload()
  await expect(page.locator('.chat-title .face')).toHaveAttribute('data-theme', 'dots')
})
