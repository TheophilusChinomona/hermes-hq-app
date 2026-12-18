import type { Locator, Page } from '@playwright/test'
import { expect, type Fixture } from './fixture'
import { createAction, type QuickAction, type QuickKind } from '../../src/shared/quickActions'

export const item = (kind: QuickKind, name: string, target: Partial<QuickAction> = {}): QuickAction => ({
  ...createAction(kind, 'proof', 'jasper', kind + '-' + name),
  name,
  ...target,
})
export const button = (page: Locator | Page, name: string) => page.getByRole('button', { name, exact: true })
export const favorites = (page: Page) => page.getByRole('main', { name: 'Favorites' })
export const card = (page: Page, name: string) => favorites(page).getByRole('article', { name, exact: true })
export const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
export const sent = (server: Fixture) =>
  server.calls.filter((c) => c.method === 'prompt.submit').map((c) => [c.profile, c.params.text])
export async function pinned(page: Page) {
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await button(rail, 'Favorites').press('Enter')
  await expect(favorites(page)).toBeVisible()
}
export async function seed(
  page: Page,
  tiles: QuickAction[],
  extra: Record<string, unknown> = {},
  pin = true,
) {
  await page.evaluate(
    ({ tiles, extra }) => {
      const p = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      p.quickBoard = {
        tiles,
        pages: [
          { id: 'main', name: 'Home' },
          { id: 'proof', name: 'Proofs' },
        ],
      }
      p.quickPage = 'proof'
      localStorage.setItem('hq.settings', JSON.stringify({ ...p, ...extra }))
    },
    { tiles, extra },
  )
  await page.reload()
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await button(rail, 'More').click()
  const more = page.getByRole('group', { name: 'More destinations' })
  if (pin) await button(more, 'Pin Favorites').click()
  await button(more, 'Favorites').press('Enter')
  await expect(button(favorites(page), 'Proofs')).toHaveAttribute('aria-pressed', 'true')
  await expect(card(page, tiles[0].name)).toBeVisible()
}
export async function stored(page: Page): Promise<QuickAction[]> {
  return await page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).quickBoard.tiles)
}
export async function searchFavorites(page: Page) {
  await button(page, 'Search').click()
  const search = dialog(page, 'Search')
  await search.getByRole('combobox').fill('Favorites')
  await search
    .getByRole('option', { name: /Favorites/ })
    .first()
    .press('Enter')
  await expect(favorites(page)).toBeVisible()
}
