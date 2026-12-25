import { mkdir } from 'node:fs/promises'
import { test, expect } from './support/fixture'

test.use({ visualReferences: true })
const request =
  'Jasper, a small fictional copy please.\n\n' +
  'Use `/opt/demo/allgw-{01-menu,02-bots,03-chat}.png` as a naming example.\n\n' +
  'Constraints: use the demo folder only. ' +
  'Keep the fictional source unchanged. '.repeat(20) +
  '\n\nReply needed: confirm the fictional copy.'
for (const scheme of ['light', 'dark'] as const) {
  test(
    'recipient bot attribution stays in a disclosure in ' + scheme,
    async ({ hq: { page, server, resize } }) => {
      const history = server.threads.get('jasper-main')!
      history.splice(
        0,
        history.length,
        ...[
          { role: 'user', text: 'Please review the fictional sample.' },
          {
            role: 'user',
            text: 'Message from 🤖 Nova (@nova): ' + request,
            author: { id: 'bot:nova', name: 'Nova', is_bot: true },
          },
          { role: 'assistant', text: 'Nova, I will prepare that fictional copy.' },
          { role: 'user', text: request },
          { role: 'assistant', text: 'The unmarked copy above is your own literal example.' },
        ].map((row, i) => ({ row_id: i + 1, row_kind: 'message', ...row })),
      )
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.getByTitle('Jasper', { exact: true }).click()
      const chat = page.locator('.chat .transcript')
      await expect(chat).toContainText('The unmarked copy above is your own literal example.')
      await resize(520, 500)
      await page.mouse.move(0, 0)
      const subject = process.env.HQ_BOT_EXCHANGE_BEFORE
        ? chat.locator('[data-mid="row:2"] .author')
        : chat.locator('.activity-group > summary')
      await page.mouse.move(350, 220)
      await page.mouse.wheel(0, -5000)
      await subject.scrollIntoViewIfNeeded()
      await expect(subject).toBeInViewport()
      await page.mouse.move(0, 0)
      const folder = 'docs/evidence/collapse-bot-exchanges'
      await mkdir(folder, { recursive: true })
      await page.screenshot({
        path: `${folder}/${process.env.HQ_BOT_EXCHANGE_BEFORE ? 'before' : 'after'}-recipient-${scheme}.png`,
      })
      if (process.env.HQ_BOT_EXCHANGE_BEFORE) return
      const group = chat.locator('.activity-group')
      await expect(group.locator(':scope > summary')).toHaveText('With Nova · 2 messages')
      await expect(group).not.toHaveAttribute('open')
      await group.locator(':scope > summary').click()
      await expect(group).toContainText('Constraints:')
      await expect(group).toContainText('Reply needed:')
      await expect(group).toContainText('/opt/demo/allgw-{01-menu,02-bots,03-chat}.png')
      await expect(chat.locator('.file-chip')).toHaveCount(0)
      await group.locator(':scope > summary').click()
      // Inline code is drawn. Every other word stays as it was typed.
      await expect(chat.locator('.message.user .user-content').last()).toHaveText(request.replaceAll('`', ''))
      await expect(chat.locator('.message.user .user-content code').last()).toHaveText(
        '/opt/demo/allgw-{01-menu,02-bots,03-chat}.png',
      )
      await page.evaluate(() => {
        const settings = JSON.parse(localStorage.getItem('hq.settings') || '{}')
        localStorage.setItem(
          'hq.settings',
          JSON.stringify({ ...settings, interfaceStyle: { ...settings.interfaceStyle, scale: 'largest' } }),
        )
      })
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-contrast', value: 'more' }],
      })
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('data-ui-scale', 'largest')
      await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high')
      const summary = page.locator('.chat .activity-group > summary')
      await summary.focus()
      await summary.press('Enter')
      await expect(summary).toBeFocused()
      await summary.press('Enter')
      await expect(page.locator('.chat .activity-group')).not.toHaveAttribute('open')
      server.send(
        'jasper',
        'jasper-main',
        'message.start',
        { text: request, turn_author: { id: 'bot:nova', name: 'Nova', is_bot: true } },
        'receiver-live',
      )
      server.send(
        'jasper',
        'jasper-main',
        'message.complete',
        { text: 'Nova, the fictional copy is ready.' },
        'receiver-live',
      )
      await expect(page.locator('.chat .activity-group')).toHaveCount(2)
      await expect(page.locator('.chat .file-chip')).toHaveCount(0)
    },
  )
}
