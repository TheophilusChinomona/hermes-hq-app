import { test, expect } from './support/fixture'
import { gateway, openStudio, sid, intro } from './support/open-claw'
test('OpenClaw Side Chat quotes independently, restores history and uses /btw without sending in the main chat', async ({
  hq,
}, info) => {
  const studio = await gateway(false)
  const history: Record<string, unknown>[] = []
  Object.assign(studio.methods, {
    'sessions.companion.ask': ({ question }: { question: string }) => {
      const row = { answer: 'Two colors.', question, ts: 1710000000000 }
      history.push(row)
      return row
    },
    'sessions.companion.state': () => ({ exchanges: history }),
    'sessions.companion.reset': () => {
      history.length = 0
      return { ok: true }
    },
  })
  try {
    const page = await openStudio(hq, studio)
    const composer = page.locator('#composer')
    await composer.fill('Keep this draft.')
    await page.locator('.assistant .bubble').filter({ hasText: intro }).last().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Ask in Side Chat' }).click()
    const dialog = page.getByRole('dialog', { name: 'Side Chat' })
    await expect(dialog).toContainText(intro)
    const question = dialog.getByLabel('Side question')
    await question.fill('How many colors?')
    await question.press('Enter')
    await expect(dialog.getByText('Two colors.')).toBeVisible()
    expect(studio.calls.find((c) => c.method === 'sessions.companion.ask')?.params).toEqual({
      sessionKey: sid,
      agentId: 'main',
      question: 'How many colors?',
      selectionContext: intro,
    })
    await page.screenshot({ path: info.outputPath('question.png') })
    await page.keyboard.press('Escape')
    await expect(composer).toHaveValue('Keep this draft.')
    await composer.fill('/btw Why?')
    await composer.press('Enter')
    await expect(dialog.getByText('Two colors.')).toHaveCount(2)
    await expect(dialog.getByText(intro)).toBeVisible()
    await dialog.getByRole('button', { name: 'Clear history' }).click()
    await dialog.getByRole('button', { name: 'Clear Side Chat' }).click()
    await expect(dialog.getByText('Two colors.')).toHaveCount(0)
    expect(history).toHaveLength(0)
    await page.keyboard.press('Escape')
    await expect(composer).toHaveValue('')
    expect(studio.calls.filter((c) => c.method === 'chat.send')).toHaveLength(0)
    await expect(page.getByText(intro, { exact: true }).last()).toBeVisible()
  } finally {
    studio.close()
  }
})
