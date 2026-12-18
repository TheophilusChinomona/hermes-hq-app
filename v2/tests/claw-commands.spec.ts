import { test, expect } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'
test('OpenClaw slash choices and aliases use the active session, retain drafts, and require send', async ({
  hq,
}, info) => {
  const studio = await gateway(false)
  try {
    studio.methods['commands.list'] = () => ({
      commands: [
        {
          name: 'review',
          textAliases: ['/Review', '/proof'],
          description: 'Review a print run',
          args: [
            {
              choices: [
                { value: 'blue', label: 'Ocean blue' },
                { value: 'black', label: 'Black ink' },
              ],
            },
          ],
        },
        { name: 'design', source: 'skill', description: 'Review spacing' },
        { name: 'test', scope: 'native' },
      ],
    })
    const page = await openStudio(hq, studio)
    const draft = page.locator('#composer')
    const list = page.getByRole('listbox', { name: 'OpenClaw commands' })
    const sends = () => studio.calls.filter((c) => c.method === 'chat.send')
    await draft.fill('/pr')
    await expect(list).toContainText('/proof')
    await draft.press('Tab')
    await expect(draft).toHaveValue('/proof ')
    await expect(list).toContainText('Ocean blue')
    await draft.press('ArrowDown')
    await draft.press('ArrowDown')
    await draft.press('Enter')
    await expect(draft).toHaveValue('/proof black')
    expect(studio.calls.find((c) => c.method === 'commands.list')?.params).toEqual({
      agentId: 'main',
      sessionKey: sid,
      scope: 'text',
      includeArgs: true,
    })
    await draft.fill('/')
    await expect(list).toContainText('/design')
    await expect(list).not.toContainText('/test')
    await page.screenshot({ path: info.outputPath('commands.png') })
    await draft.press('Escape')
    await expect(list).toHaveCount(0)
    await expect(draft).toHaveValue('/')
    await draft.fill('/help')
    await draft.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'OpenClaw commands' })
    await dialog.getByLabel('Find command').fill('spacing')
    await dialog.getByRole('button', { name: /design/ }).click()
    await expect(draft).toHaveValue('/design ')
    await draft.fill('/model')
    await draft.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('Writer')
    await page.keyboard.press('Escape')
    await draft.fill('/proof black')
    expect(sends()).toHaveLength(0)
    await draft.press('Enter')
    await expect.poll(() => sends().length).toBe(1)
    expect(sends()[0].params.message).toBe('/proof black')
  } finally {
    studio.close()
  }
})
