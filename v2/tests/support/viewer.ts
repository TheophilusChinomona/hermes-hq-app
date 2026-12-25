import type { ElectronApplication, Page } from 'playwright'
import type { ViewerKind } from '../../src/shared/utilityWindows'
import { expect } from '@playwright/test'

export async function openViewer(
  app: ElectronApplication,
  owner: Page,
  kind: ViewerKind,
  action: () => Promise<unknown>,
) {
  const opened = process.platform === 'darwin' ? app.waitForEvent('window') : undefined
  await action()
  if (!opened) return owner
  const viewer = await opened
  await viewer.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect(viewer.locator('html')).toHaveAttribute('data-utility', kind)
  await expect(viewer.locator('#composer')).toHaveCount(0)
  await expect(owner.locator('.screen-dialog')).toHaveCount(0)
  return viewer
}

// macOS reports a window as hidden while another app covers it, and a viewer then pauses its picture. Test runs share
// this desktop, so another run's window can cover this one at any time. Minimizing and hiding are still reported.
export async function ignoreCover(app: ElectronApplication, viewer: Page) {
  const win = await app.browserWindow(viewer)
  try {
    await win.evaluate((w) => {
      const emit = w.emit
      w.emit = (name: string | symbol, ...args: unknown[]) =>
        name === 'hide' && w.isVisible() && !w.isMinimized() ? false : emit.call(w, name, ...args)
      // It may be covered already.
      if (w.isVisible() && !w.isMinimized()) w.emit('show')
    })
  } finally {
    await win.dispose()
  }
}

export async function fitViewer(app: ElectronApplication, viewer: Page, width: number, height: number) {
  const win = await app.browserWindow(viewer)
  try {
    await win.evaluate((w, [width, height]) => w.setSize(width, height), [width, height])
  } finally {
    await win.dispose()
  }
  await viewer.waitForFunction((w) => innerWidth === w, width)
}

export async function escapeViewer(viewer: Page) {
  // AppKit may dispose the entire renderer while Escape is being delivered.
  try {
    await viewer.keyboard.press('Escape')
  } catch (error) {
    if (!viewer.isClosed()) throw error
  }
  if (process.platform === 'darwin') await expect.poll(() => viewer.isClosed()).toBe(true)
  else await expect(viewer.locator('.screen-dialog')).toHaveCount(0)
}
