import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })

for (const [locale, script, settings, appearance, files, search] of [
  ['zh-CN', 'zh-Hans', '设置', '外观', '文件', '搜索设置'],
  ['zh-TW', 'zh-Hant', '設定', '外觀', '檔案', '搜尋設定'],
]) {
  test(`${script} keeps navigation, search, and draft contents independent`, async ({ hq: { page } }) => {
    await page.addInitScript(tag => Object.defineProperty(navigator, 'languages', { value: [tag] }), locale)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', script)
    await jasper(page)
    const draft = page.locator('#composer')
    await draft.fill('你好')
    await draft.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true })
    await expect(draft).toHaveValue('你好')
    await draft.fill('Settings')
    const rail = page.locator('.workspace-rail')
    await rail.getByRole('button', { name: '更多', exact: true }).click()
    await expect(page.locator('#workspace-more').getByRole('button', { name: files, exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await rail.getByRole('button', { name: files, exact: true }).click()
    await expect(page.getByRole('main', { name: files })).toBeVisible()
    await rail.getByRole('button', { name: '聊天', exact: true }).click()
    await rail.getByRole('button', { name: settings, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: settings })
    const finder = dialog.getByRole('combobox', { name: search })
    await finder.fill('Appearance')
    await expect(dialog.getByRole('option', { name: new RegExp('^' + appearance) }).first()).toBeVisible()
    await finder.fill(appearance)
    await finder.press('Enter')
    await expect(dialog.getByRole('heading', { name: appearance, exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    if (await dialog.isVisible()) await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(draft).toHaveValue('Settings')
    const searchName = script === 'zh-Hans' ? '搜索' : '搜尋'
    await page.getByRole('button', { name: searchName, exact: true }).click()
    const palette = page.getByRole('dialog', { name: searchName }).getByRole('combobox')
    await palette.fill(files)
    await palette.press('Enter')
    await expect(page.getByRole('main', { name: files })).toBeVisible()
    // The chat's own menu reads like the Bot's row.
    await rail.getByRole('button', { name: '聊天', exact: true }).click()
    await page.locator('.head-right button[aria-haspopup="menu"]').last().click()
    const items = page.getByRole('menuitem')
    const [watch, unread] = script === 'zh-Hans' ? ['查看浏览器', '将机器人标为未读'] : ['查看瀏覽器', '將機器人標示為未讀']
    await expect(items.filter({ hasText: watch })).toBeVisible()
    await expect(items.filter({ hasText: unread })).toBeVisible()
  })
}

test.describe('Chinese first launch', () => {
  test.use({ gatewayOffline: true, withWorkspace: true })
  for (const [locale, title, choice, address] of [
    ['zh-CN', '欢迎使用 HQ', '我有连接地址', '网关地址'],
    ['zh-TW', '歡迎使用 HQ', '我有連線位址', '閘道位址'],
  ]) {
    test(locale + ' fits a compact window and focuses the address field', async ({ hq: { page, resize } }) => {
      await resize(520, 500)
      await page.addInitScript(tag => Object.defineProperty(navigator, 'languages', { value: [tag] }), locale)
      await page.reload()
      await expect(page.getByRole('heading', { name: title })).toBeVisible()
      expect(await page.locator('.welcome-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.getByRole('button', { name: new RegExp('^' + choice) }).press('Enter')
      await expect(page.getByLabel(address)).toBeFocused()
    })
  }
})
