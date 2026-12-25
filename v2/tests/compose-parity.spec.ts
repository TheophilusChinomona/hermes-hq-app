import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { catalog } from './support/model-catalog'

const mirror = 'hermes-bots-groups'
const member = (server: Fixture, name: string) =>
  server.profiles.find((p) => p.name === name)!.ui_meta['hermes-bots'].groups ?? []
const clipboard = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          document.documentElement.dataset.copied = value
        },
      },
    })
  })
const picture = (page: Page) =>
  page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 600
    c.height = 400
    const ctx = c.getContext('2d')!
    for (let i = 0; i < 600; i += 4) {
      ctx.fillStyle = `hsl(${i} 80% ${30 + (i % 40)}%)`
      ctx.fillRect(i, 0, 4, 400)
    }
    return c.toDataURL().split(',')[1]
  })

test.describe('group chats', () => {
  test('a new app-run group takes a photo that its shared copy carries both ways', async ({
    hq: { page, server },
  }, info) => {
    server.hostedAvailable = false
    await jasper(page)
    const png = await picture(page)
    await page.getByRole('button', { name: 'Create chat or group' }).click()
    await page.getByRole('menuitem', { name: 'New group chat' }).click()
    const editor = page.locator('.group-editor')
    await editor.getByLabel('Group name').fill('Paper club')
    await editor.getByRole('button', { name: /Atlas/ }).click()
    await editor
      .locator('input[type=file]')
      .setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await expect(editor.getByRole('button', { name: 'Change Photo' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('new-group.png'), scale: 'css' })
    await editor.getByRole('button', { name: 'Create app-run group' }).click()
    const row = page.getByTitle('Paper club', { exact: true })
    await expect(row.locator('img.face.photo')).toHaveCount(1, { timeout: 30000 })
    const root = server.profiles.find((p) => p.name === 'default')!
    const room = () => Object.values(root.ui_meta[mirror].rooms)[0] as Record<string, any>
    expect(room().image).toMatch(/^data:image\/jpeg;base64,/)
    expect(room().image.length).toBeLessThanOrEqual(24000)
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('hq.group-photo'))),
    ).toEqual([])

    // Removed here, it is removed from the shared copy. Set on another device, it shows here.
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Group info', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Group info' })
    await dialog.locator('summary').filter({ hasText: 'Name and photo' }).click()
    await expect(dialog).toContainText('The group photo shows on your other devices too.')
    const image = room().image
    await dialog.getByRole('button', { name: 'Remove photo' }).click()
    await dialog.getByRole('button', { name: 'Save name and photo' }).click()
    await expect.poll(() => 'image' in room()).toBe(false)
    await expect(row.locator('img.face.photo')).toHaveCount(0)
    await page.keyboard.press('Escape')
    Object.assign(room(), { image, revision: room().revision + 1 })
    root.ui_meta_revisions[mirror]++
    server.send('default', '', 'groups.changed', {})
    await expect(row.locator('img.face.photo')).toHaveCount(1, { timeout: 30000 })
  })

  test('a Bot joins, starts and leaves group chats from its own menu', async ({
    hq: { page, server },
  }, info) => {
    server.hostedAvailable = false
    await jasper(page)
    for (const p of server.profiles.filter((p) => ['jasper', 'atlas', 'tulip'].includes(p.name)))
      p.ui_meta['hermes-bots'].groups = ['Studio notes']
    await page.reload()
    await expect(page.getByTitle('Studio notes', { exact: true })).toBeVisible({ timeout: 30000 })
    await page.locator('[data-profile="orbit"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Add to Group Chat…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Orbit · Groups' })
    await expect(dialog).toContainText(
      'Orbit isn’t in any of these group chats yet. Turn one on, or name a new one.',
    )
    const studio = dialog.getByRole('switch', { name: 'Studio notes' })
    await studio.click()
    await expect(studio).toHaveAttribute('aria-checked', 'true')
    await expect(dialog).toContainText('4 bots')
    expect(member(server, 'orbit')).toEqual(['Studio notes'])
    const name = dialog.getByRole('textbox', { name: 'New group chat…' })
    await name.fill('studio notes')
    await name.press('Enter')
    await expect(dialog.getByRole('alert')).toHaveText('A group named “studio notes” already exists.')
    await expect(dialog.getByRole('button', { name: 'Remove from All Group Chats' })).toBeVisible()
    await name.fill('Reading list')
    await dialog.getByRole('button', { name: 'Create and Join' }).click()
    await expect(dialog.getByRole('switch', { name: 'Reading list' })).toBeDisabled()
    await expect(name).toHaveValue('')
    expect(member(server, 'orbit')).toEqual(['Studio notes', 'Reading list'])
    // One group is at its floor, so leaving them all is not offered.
    await expect(dialog).toContainText('Needs at least 2 bots')
    await expect(dialog.getByRole('button', { name: 'Remove from All Group Chats' })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('add-to-group.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await page.locator('[data-profile="tulip"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Add to Group Chat…' }).click()
    const tulip = page.getByRole('dialog', { name: 'Tulip · Groups' })
    await tulip.getByRole('button', { name: 'Remove from All Group Chats' }).click()
    await page
      .getByRole('dialog', { name: 'Remove Tulip from all group chats?' })
      .getByRole('button', { name: 'Remove from All Group Chats' })
      .click()
    await expect(tulip.getByRole('switch', { name: 'Studio notes' })).toHaveAttribute('aria-checked', 'false')
    expect(member(server, 'tulip')).toEqual([])
  })

  test('a hosted group’s roster changes on the gateway, and everyone can be mentioned from the list or a message', async ({
    hq: { page, server, resize },
  }, info) => {
    await resize(1400, 850)
    await jasper(page)
    const room = {
      room_id: 'fixture-book',
      name: 'Book club',
      revision: 2,
      latest_seq: 1,
      updated_at: Date.now() / 1000 - 40,
      members: [
        { profile: 'default', member_id: 'seat-a', handle: 'hermes', display_name: 'HQ' },
        { profile: 'jasper', member_id: 'seat-b', handle: 'jas', display_name: 'Jasper' },
      ],
    }
    server.rooms.push(room)
    server.roomLogs.set(room.room_id, [
      {
        kind: 'message.member',
        event_id: 'one',
        seq: 1,
        created_at: Date.now() / 1000,
        actor: { kind: 'member', id: 'seat-b', profile: 'jasper' },
        payload: { text: 'The chapter is ready.' },
      },
    ])
    server.roomDrivers.set(room.room_id, { working: false, blocked: false, pending_actions: [] })
    server.send('default', '', 'groups.changed', { room_ids: [room.room_id] })
    const row = page.getByTitle('Book club', { exact: true })
    await expect(row).toBeVisible({ timeout: 30000 })
    await page.locator('[data-profile="atlas"]').click()
    await page.locator('.inspector').getByRole('button', { name: 'Add to Group Chat…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Atlas · Groups' })
    await dialog.getByRole('switch', { name: 'Book club' }).click()
    await expect(dialog.getByRole('switch', { name: 'Book club' })).toHaveAttribute('aria-checked', 'true')
    expect(
      server.calls
        .findLast((c) => c.method === 'groups.members.update')
        ?.params.members.map((m: { handle: string }) => m.handle),
    ).toEqual(['hermes', 'jas', 'atlas'])
    await page.keyboard.press('Escape')
    await row.click()
    const input = page.locator('#composer')
    await input.pressSequentially('@')
    await expect(page.getByRole('option').first()).toContainText('Every bot in this group chat')
    await page.screenshot({ path: info.outputPath('everyone.png'), scale: 'css' })
    await input.pressSequentially('ev')
    await input.press('Enter')
    await expect(input).toHaveValue('@everyone ')
    await page.locator('.message.assistant .bubble').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Mention', exact: true }).click()
    await expect(input).toHaveValue('@everyone @jas ')
    await expect(input).toBeFocused()
  })
})

test('files held over a chat in the list open it, and files let go on a row are attached there', async ({
  hq: { page, server, dir },
}, info) => {
  server.threads.set('jasper-paper', [{ role: 'assistant', text: 'Paper notes.', row_id: 1 }])
  server.titles.set('jasper-paper', 'Paper stock')
  server.threads.set('jasper-poster', [{ role: 'assistant', text: 'Poster notes.', row_id: 1 }])
  server.titles.set('jasper-poster', 'Poster print')
  server.projectLists.set('jasper', [
    { id: 'book', slug: 'book', name: 'Bookmark designs', primary_path: '/Studio/book', created_at: 100 },
  ])
  server.projectRows.set('jasper/book', [{ id: 'jasper-poster', title: 'Poster print' }])
  await jasper(page)
  await page.locator('#composer').fill('Keep my draft')
  const path = join(dir, 'proof.txt')
  await writeFile(path, 'Proof')
  const session = await page.context().newCDPSession(page)
  const drag = async (type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel', selector: string) => {
    const box = (await page.locator(selector).boundingBox())!
    await session.send('Input.dispatchDragEvent', {
      type,
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      data: { items: [], files: [path], dragOperationsMask: 1 },
    })
  }
  const atlas = '.bot-entry:has([data-profile="atlas"])'
  await drag('dragEnter', atlas)
  await drag('dragOver', atlas)
  await expect(page.locator(atlas)).toHaveAttribute('data-file-drop', 'over')
  await page.screenshot({ path: info.outputPath('file-over-row.png'), scale: 'css' })
  await expect(page.locator('.chat-name')).toHaveText('Jasper')
  await expect
    .poll(
      async () => {
        await drag('dragOver', atlas)
        return page.locator('.chat-name').textContent()
      },
      { intervals: [100] },
    )
    .toBe('Atlas')
  // The open chat takes the files itself.
  await drag('dragOver', '.transcript')
  await expect(page.locator('[data-file-drop]')).toHaveCount(0)
  await drag('drop', '.transcript')
  await expect(page.locator('.attachment-tray')).toContainText('proof.txt')

  // Let go on a row: that chat opens with the file, and other drafts stay as they were.
  await drag('dragEnter', '.bot-entry:has([data-profile="jasper"])')
  await drag('dragOver', '.bot-entry:has([data-profile="jasper"])')
  await drag('drop', '.bot-entry:has([data-profile="jasper"])')
  await expect(page.locator('.chat-name')).toHaveText('Jasper')
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  await expect(page.locator('.attachment-tray')).toContainText('proof.txt')
  const tab = '.chat-tab[data-chat="jasper-paper"]'
  await drag('dragEnter', tab)
  await drag('dragOver', tab)
  await drag('drop', tab)
  await expect(page.locator(tab)).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)

  // A chat listed under its project works the same way.
  await page.getByRole('button', { name: 'More', exact: true }).press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .press('Enter')
  const panel = page.getByRole('complementary', { name: 'Sessions' })
  await panel.getByRole('button', { name: 'Projects', exact: true }).press('Enter')
  await panel.getByRole('button', { name: /^Bookmark designs/ }).press('Enter')
  const row = '.project-conversation'
  await expect(page.locator(row)).toContainText('Poster print')
  await drag('dragEnter', row)
  await drag('dragOver', row)
  await drag('drop', row)
  await expect(page.locator('.chat-title')).toContainText('Poster print')
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
  await expect(page.locator('.toast')).toHaveCount(0)
  await session.detach()
})

test('saved prompts copy, move and come back after a delete', async ({ hq: { page } }, info) => {
  await jasper(page)
  await page.evaluate(() =>
    localStorage.setItem(
      'hq.settings',
      JSON.stringify({
        ...JSON.parse(localStorage.getItem('hq.settings') || '{}'),
        snippets: [
          { id: 'a', title: 'Agenda', text: 'Write an agenda.' },
          { id: 'b', title: '', text: 'Weekly note\nand more' },
          { id: 'c', title: 'Proof', text: 'Check the proof.' },
        ],
      }),
    ),
  )
  await page.reload()
  await jasper(page)
  await clipboard(page)
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Prompt library' }).click()
  const dialog = page.getByRole('dialog', { name: 'Prompt library' })
  const names = dialog.locator('.snippet-choice > span')
  await expect(names).toHaveText(['Agenda', 'Weekly note', 'Proof'])
  const pick = async (name: string, item: string) => {
    await dialog.getByRole('button', { name: 'Actions for ' + name }).click()
    await page.getByRole('menuitem', { name: item, exact: true }).click()
  }
  await pick('Agenda', 'Copy')
  expect(await page.evaluate(() => document.documentElement.dataset.copied)).toBe('Write an agenda.')
  await pick('Agenda', 'Move down')
  await expect(names).toHaveText(['Weekly note', 'Agenda', 'Proof'])
  await dialog.locator('.prompt-row').last().dragTo(dialog.locator('.prompt-row').first())
  await expect(names).toHaveText(['Proof', 'Weekly note', 'Agenda'])
  await pick('Weekly note', 'Delete')
  await expect(names).toHaveText(['Proof', 'Agenda'])
  await expect(dialog.locator('.session-undo')).toContainText('Deleted “Weekly note”')
  await page.screenshot({ path: info.outputPath('prompts.png'), scale: 'css' })
  await dialog.getByRole('button', { name: 'Undo' }).click()
  await expect(names).toHaveText(['Proof', 'Weekly note', 'Agenda'])
  await page.reload()
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('hq.settings')!).snippets.map((s: { id: string }) => s.id),
    ),
  ).toEqual(['c', 'b', 'a'])
})

test('dictation corrections are edited in place and removed together after a question', async ({
  hq: { page },
}, info) => {
  await jasper(page)
  await page.evaluate(() =>
    localStorage.setItem(
      'hq.settings',
      JSON.stringify({
        ...JSON.parse(localStorage.getItem('hq.settings') || '{}'),
        wordFixes: [
          { heard: 'har miss', meant: 'Hermes' },
          { heard: 'auto', meant: 'Oto' },
        ],
      }),
    ),
  )
  await page.reload()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('combobox').fill('Dictation corrections')
  await page.getByRole('combobox').press('Enter')
  await page.getByRole('button', { name: 'Edit correction for auto' }).click()
  const meant = page.getByRole('textbox', { name: 'Replace with · auto' })
  await meant.fill('Otto')
  await page.screenshot({ path: info.outputPath('corrections.png'), scale: 'css' })
  await meant.press('Enter')
  const fixes = () => page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).wordFixes)
  await expect.poll(fixes).toEqual([
    { heard: 'har miss', meant: 'Hermes' },
    { heard: 'auto', meant: 'Otto' },
  ])
  await page.getByRole('button', { name: 'Remove All Corrections…' }).click()
  const ask = page.getByRole('dialog', { name: 'Remove all 2 corrections?' })
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(await fixes()).toHaveLength(2)
  await page.getByRole('button', { name: 'Remove All Corrections…' }).click()
  await ask.getByRole('button', { name: 'Remove All' }).click()
  await expect.poll(fixes).toEqual([])
  await expect(page.getByRole('button', { name: 'Remove All Corrections…' })).toHaveCount(0)
})

test.describe('with a live reply', () => {
  test.use({ withAgent: true })
  test('Auto is suggested once after a follow-up joins the reply, and can be undone', async ({
    hq: { page, server },
  }, info) => {
    const answer = server.answer.bind(server)
    server.answer = (profile, verb, p) => {
      if (profile === 'jasper' && verb === 'session.resume') {
        const snap = answer(profile, verb, p) as { info: Record<string, unknown> }
        return { ...snap, queue_held: false, info: { ...snap.info, desktop_protocol: 'hermes-gateway-v1' } }
      }
      if (profile === 'jasper' && ['session.redirect', 'session.steer'].includes(verb))
        return { ...p, status: 'redirected' }
      return answer(profile, verb, p)
    }
    await jasper(page)
    await page.evaluate(() => localStorage.setItem('hq.busyInstallation', '"steer"'))
    await page.reload()
    await jasper(page)
    const input = page.locator('#composer')
    const send = async (text: string) => {
      await input.fill(text)
      await input.press('Enter')
      await expect(input).toHaveValue('')
    }
    const mode = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).appearance?.['hqn.sendWhileBusy'])
    await send('hold the print')
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    await send('Use blue ink')
    const tip = page.locator('.auto-tip')
    await expect(tip).toContainText('Keep chatting while Hermes works.')
    await page.screenshot({ path: info.outputPath('auto-tip.png'), scale: 'css' })
    await tip.getByRole('button', { name: 'Turn On Auto' }).click()
    await expect(tip).toContainText('Auto is on for future messages.')
    await expect.poll(mode).toBe('auto')
    await tip.getByRole('button', { name: 'Undo' }).click()
    await expect(tip).toHaveCount(0)
    await expect.poll(mode).toBe(undefined)
    await send('And a wider margin')
    await expect(page.locator('.toast')).toHaveText('Sent to the current reply')
    await expect(tip).toHaveCount(0)
  })
  test('the price list copies a model’s id and price', async ({ hq: { page, server } }) => {
    catalog(server)
    await jasper(page)
    await clipboard(page)
    await page.getByRole('button', { name: 'Model and controls for Jasper' }).click()
    const dialog = page.getByRole('dialog', { name: 'Model', exact: true })
    await dialog.getByRole('button', { name: 'Prices' }).click()
    const copied = () => page.evaluate(() => document.documentElement.dataset.copied)
    await dialog.locator('.model-entry').filter({ hasText: '$2 in' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy Model ID' }).click()
    await expect.poll(copied).toBe('studio')
    await dialog.locator('.model-entry').filter({ hasText: '$2 in' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy Price' }).click()
    await expect.poll(copied).toBe('Studio: $2 in · $8 out per 1M tokens')
    await dialog
      .locator('.model-entry')
      .filter({ hasText: 'Price unavailable' })
      .first()
      .click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Copy Model ID' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Copy Price' })).toHaveCount(0)
  })
})
