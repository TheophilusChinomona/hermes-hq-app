import type { MenuItemConstructorOptions } from 'electron'

/** The Microsoft Store downloads and installs new versions itself, so HQ only shows where. */
export function storeUpdates(open: (url: string) => Promise<void>, failed: (error: unknown) => void) {
  const show = () => void open('ms-windows-store://downloadsandupdates').catch(failed)
  return {
    phase: undefined,
    review: show,
    check: (_manual: boolean) => {},
    menuItem: (): MenuItemConstructorOptions => ({ id: 'store-updates', label: 'Check for Updates…', click: show }),
  }
}
