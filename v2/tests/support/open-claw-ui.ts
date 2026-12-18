import type { Page } from '@playwright/test'
export function toolbox(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const item = (name: string) => page.locator('.claw-item').getByText(name, { exact: true })
  const view = async (key: string) => {
    await page.getByLabel('OpenClaw section').selectOption(key)
  }
  const open = async (query: string) => {
    await click('Search')
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill(query)
    await search.press('Enter')
  }
  const apply = async (name: string) => {
    await click(name)
    await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
    await click(name)
  }
  return { click, button, item, view, open, apply }
}

// macOS can move focus to the test runner or a different fixture while Chromium waits for a reply.
// The native Save sheet and the key-window state it owns are both simulated for these transfers.
export async function studioSave(
  app: import('@playwright/test').ElectronApplication,
  page: Page,
  filePath: string,
) {
  const window = await app.browserWindow(page)
  try {
    await window.evaluate((win) => {
      win.isFocused = () => true
    })
  } finally {
    await window.dispose()
  }
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false })
  }, filePath)
}
