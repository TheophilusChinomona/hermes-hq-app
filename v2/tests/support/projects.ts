import type { Page } from '@playwright/test'
import { expect } from './fixture'

export async function projectOptions(page: Page, name: string) {
  await page.getByRole('button', { name: 'More', exact: true }).press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Projects', exact: true })
    .press('Enter')
  const projects = page.getByRole('main', { name: 'Projects' })
  await projects.locator('.project-directory .row').filter({ hasText: name }).press('Enter')
  await expect(projects.getByLabel('Default Bot', { exact: true })).toBeEnabled()
  return projects
}
