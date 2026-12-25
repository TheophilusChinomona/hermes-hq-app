import type { ElectronApplication, Page } from '@playwright/test'

/** Answers one method for this window. Everything else keeps its real handler. */
export async function answer(app: ElectronApplication, page: Page, method: string, value: unknown) {
  const win = await app.browserWindow(page)
  await win.evaluate(
    ({ webContents, ipcMain }: any, { method, value }: { method: string; value: unknown }) => {
      const shared = globalThis as typeof globalThis & { answers?: Map<string, unknown>; asked?: unknown[] }
      shared.asked ??= []
      if (!shared.answers) {
        shared.answers = new Map()
        const real = webContents.ipc as any
        const main = (process as any).mainModule?.require?.('electron')?.ipcMain ?? ipcMain
        const handler = main?._invokeHandlers?.get('hq:call')
        real.handle('hq:call', (event: unknown, name: string, input: any) => {
          if (!shared.answers!.has(name)) return handler(event, name, input)
          shared.asked!.push({ name, input })
          const found = shared.answers!.get(name) as any
          return found?.byProfile ? (found.byProfile[input.profile] ?? found.rest) : found
        })
      }
      shared.answers.set(method, value)
    },
    { method, value },
  )
  await win.dispose()
}
export const asked = (app: ElectronApplication, name: string) =>
  app.evaluate(
    (_, name) =>
      ((globalThis as any).asked as { name: string; input: any }[])
        .filter((q) => q.name === name)
        .map((q) => q.input),
    name,
  )
