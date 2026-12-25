import { keysHere } from '../src/shared/computer'
import { mkdir } from 'node:fs/promises'
import { AxeBuilder } from '@axe-core/playwright'
import { test, expect, jasper } from './support/fixture'

const evidence = 'docs/evidence/bot-menu-new-chat'
test.use({ withWorkspace: true })

test('right-click Bot B while A is open starts B’s new chat and retains A’s draft across restart', async ({ hq: { page, server, resize, relaunch } }) => {
  await resize(1440, 900)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Jasper’s unsent sample list')
  const atlas = page.locator('.bot-button[data-profile="atlas"]')
  await atlas.click({ button: 'right' })
  await mkdir(evidence, { recursive: true })
  // before.png is preserved from the unchanged-base RED run.
  const menu = page.getByRole('menu')
  const items = menu.locator('[role^="menuitem"]')
  await expect(items.nth(0)).toContainText('Bot Info')
  await expect(items.nth(1)).toContainText('New chat')
  await expect(items.nth(1)).toContainText(keysHere('⌥ ⌘ N', process.platform))
  await page.screenshot({ path: evidence + '/menu-light.png', scale: 'css' })
  await items.nth(1).press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(page.locator('.chat')).toContainText('New chat')
  await expect(draft).toHaveValue('')
  await expect(draft).toBeFocused()
  await draft.fill('Atlas’s independent sketch')
  await jasper(page)
  await expect(draft).toHaveValue('Jasper’s unsent sample list')
  // Reopening the exact same new draft must preserve it as well.
  await atlas.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /New chat/ }).press('Enter')
  await expect(draft).toHaveValue('Atlas’s independent sketch')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', contrast: 'more' })
  await page.screenshot({ path: evidence + '/atlas-compact-dark.png', scale: 'css' })
  const next = await relaunch()
  await expect(next.page.locator('.chat-title')).toContainText('Atlas')
  await expect(next.page.locator('#composer')).toHaveValue('Atlas’s independent sketch')
  await jasper(next.page)
  await expect(next.page.locator('#composer')).toHaveValue('Jasper’s unsent sample list')
  expect(server.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(0)
})

test('group Bot menus omit New chat', async ({ hq: { page, server } }) => {
  await jasper(page)
  const room_id = 'menu-book-club'
  server.rooms.push({ room_id, name: 'Book club', revision: 1, latest_seq: 0,
    members: [{ profile: 'default', member_id: 'seat-a', handle: 'hermes', display_name: 'HQ' },
      { profile: 'jasper', member_id: 'seat-b', handle: 'jasper', display_name: 'Jasper' }],
    updated_at: Date.now() / 1000 })
  server.roomLogs.set(room_id, [])
  server.roomDrivers.set(room_id, { routing_modes: ['everyone'], working: false, blocked: false, pending_actions: [] })
  server.send('default', '', 'groups.changed', { room_ids: [room_id] })
  const room = page.locator('.bot-button[data-profile="room:menu-book-club"]')
  await expect(room).toBeVisible()
  await room.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: /New chat/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
})

test('compact enlarged-text Bot menus support keyboard dismissal and the target new-chat action', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await page.locator('#composer').fill('Keep the keyboard draft')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', contrast: 'more' })
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click()
  await page.addStyleTag({ content: ':root { --type-control: 18px; --type-body: 19px; --type-caption: 16px }' })
  const atlas = page.locator('.bot-button[data-profile="atlas"]')
  await atlas.press('Shift+F10')
  const menu = page.getByRole('menu')
  await expect(menu).toBeFocused()
  await expect(menu).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('menuitem', { name: /New chat/ })).toBeInViewport({ ratio: 1 })
  const last = menu.locator('[role^="menuitem"]').last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport({ ratio: 1 })
  await menu.evaluate(el => { el.scrollTop = 0 })
  const { violations } = await new AxeBuilder({ page }).include('[role="menu"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).setLegacyMode().analyze()
  expect(violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => v.id)).toEqual([])
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: evidence + '/menu-compact-dark.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await expect(atlas).toBeFocused()
  await atlas.press('Shift+F10')
  await page.getByRole('menuitem', { name: /New chat/ }).press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(page.locator('#composer')).toHaveValue('')
})
