import { test, expect } from './support/fixture'

for (const source of ['openingHistory', 'saved rows'] as const) {
  test('opening preview hides settled bot exchanges from ' + source, async ({ hq: { page, server, app } }) => {
    const sid = 'jasper-main'
    const raw = [
      { role: 'user', text: "Message from agent 'Ivy': Teammate-only findings", display_kind: 'internal_notification' },
      { role: 'assistant', text: 'Thanks, Ivy. Check the blue sample.' },
      { role: 'user', display_kind: 'process_complete', text: '[IMPORTANT: Background process proc_sample finished (exit code 0).\nCommand: python /tmp/dm_delivery.py --run-delivery --target ivy\nOutput:\n{"status":"settled","reply":"Delivery-only findings"}\n]' },
      { role: 'assistant', text: 'Thanks, Ivy. I received the delivery.' },
      { role: 'assistant', text: '[SILENT]' },
      { role: 'user', text: "Message from agent 'Ivy': my literal example" },
      { role: 'assistant', text: 'Your samples are ready.' },
    ].map((row, i) => ({ ...row, content: row.text, row_id: i + 1, timestamp: Date.now() / 1000 }))
    server.threads.set(sid, raw)
    let release = () => {}
    if (source === 'openingHistory') {
      const answer = server.answer.bind(server)
      let held = false
      server.answer = (profile, method, params) => {
        const result = answer(profile, method, params)
        if (profile === 'jasper' && method === 'session.resume' && !held) {
          held = true
          return new Promise(resolve => { release = () => resolve(result) })
        }
        return result
      }
    } else {
      await app.evaluate(({ ipcMain, BrowserWindow }) => {
        const state = globalThis as any
        const handlers = (ipcMain as any)._invokeHandlers as Map<string, Function>
        const original = handlers.get('hq:call')!
        handlers.set('hq:call', async (event: unknown, key: string, payload: any) => {
          const result = await original(event, key, payload)
          if (key === 'recoveryReview' && payload?.profile === 'jasper')
            await new Promise<void>(resolve => { state.__releaseOpeningReview = resolve })
          return result
        })
        for (const window of BrowserWindow.getAllWindows()) {
          const send = window.webContents.send.bind(window.webContents)
          window.webContents.send = ((channel: string, ...args: any[]) => {
            if (args.some(arg => arg?.kind === 'openingHistory')) return
            send(channel, ...args)
          }) as typeof window.webContents.send
        }
      })
    }
    await page.locator('.bot-button[data-profile="jasper"]').click()
    const preview = page.locator('.message[aria-busy="true"]')
    try {
      await expect(preview.filter({ hasText: 'Your samples are ready.' })).toBeVisible()
      await expect(preview.filter({ hasText: 'my literal example' })).toBeVisible()
      await expect(preview.filter({ hasText: /Teammate-only findings|Thanks, Ivy|Delivery-only findings|\[SILENT\]/ })).toHaveCount(0)
    } finally {
      release()
      await app.evaluate(() => (globalThis as any).__releaseOpeningReview?.())
    }
    await expect(page.locator('.message[aria-busy="true"]')).toHaveCount(0)
    await expect(page.locator('.activity-group')).toHaveCount(1)
    await expect(page.locator('.activity-group')).not.toHaveAttribute('open', '')
  })
}
