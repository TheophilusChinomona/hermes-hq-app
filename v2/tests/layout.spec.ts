import { test, expect, accountAction, jasper } from './support/fixture'

const thisComputer = process.platform === 'darwin' ? /This Mac/ : /This computer/

test('compact menus fit after the entrance animation', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await resize(520, 500)
  const menu = page.getByRole('menu')
  for (const [colorScheme, reducedMotion] of [
    ['dark', 'no-preference'],
    ['light', 'reduce'],
  ] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion })
    await page.getByRole('button', { name: 'Chat actions' }).press('Enter')
    const margin = await menu.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished))
      const { top, left, bottom, right } = el.getBoundingClientRect()
      return Math.min(top, left, innerHeight - bottom, innerWidth - right)
    })
    expect(margin).toBeGreaterThanOrEqual(8)
    await page.keyboard.press('ArrowUp')
    await expect(menu.locator('button:enabled').last()).toBeInViewport({ ratio: 1 })
    await menu.getByRole('menuitem', { name: 'Mute Bot' }).press('ArrowRight')
    await expect(menu.getByRole('menuitem', {name: 'One hour'})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Chat actions' })).toBeFocused()
  }
})

test('jumping to the latest message hides the button until the reader interrupts', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  const log = page.locator('.chat .transcript')
  const jump = page.getByRole('button', { name: 'Scroll to bottom' })
  for (const [colorScheme, reducedMotion] of [
    ['light', 'reduce'],
    ['dark', 'no-preference'],
  ] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion })
    await log.evaluate((el) => (el.scrollTop = 0))
    await expect(jump).toBeVisible()
    await expect(jump).toHaveCSS('width', '28px')
    await expect(jump).toHaveCSS('height', '28px')
    await expect(jump.locator('svg')).toHaveAttribute('width', '16')
    const fullTarget = await jump.evaluate(async (button) => {
      await Promise.all(button.getAnimations().map((animation) => animation.finished))
      const { x, y, width, height } = button.getBoundingClientRect()
      return [-17, 17].every((offset) =>
        button.contains(document.elementFromPoint(x + width / 2 + offset, y + height / 2)) &&
        button.contains(document.elementFromPoint(x + width / 2, y + height / 2 + offset)),
      )
    })
    expect(fullTarget).toBe(true)
    const result = await jump.evaluate(async (button: HTMLButtonElement) => {
      const log = document.querySelector('.chat .transcript')!
      let reappeared = false
      const watch = () => {
        if (document.querySelector('.composer-dock .jump')) reappeared = true
      }
      log.addEventListener('scroll', watch)
      const ended = new Promise<void>((resolve) =>
        log.addEventListener('scrollend', () => resolve(), { once: true }),
      )
      button.click()
      await ended
      log.removeEventListener('scroll', watch)
      return { reappeared, gap: log.scrollHeight - log.clientHeight - log.scrollTop }
    })
    expect(result.reappeared).toBe(false)
    expect(result.gap).toBeLessThanOrEqual(1)
    await expect(jump).toBeHidden()
  }

  await log.evaluate((el) => (el.scrollTop = 0))
  await expect(jump).toBeVisible()
  await jump.evaluate((button: HTMLButtonElement) => {
    const log = document.querySelector('.chat .transcript')!
    log.addEventListener('scroll', () => log.scrollTo({ top: 160, behavior: 'instant' }), { once: true })
    button.click()
  })
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(160)
  await expect(jump).toBeVisible()
})

test('the sidebar toggle stays beside the window controls for two clicks at the same point', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  const toggle = page.locator('.compact-toggle')
  const list = page.locator('.sidebar')
  const target = { x: process.platform === 'darwin' ? 84 : 8, y: 4, width: 36, height: 36 }
  const clear = 'rgba(0, 0, 0, 0)'
  for (const [width, height, theme] of [
    [1440, 900, 'dark'],
    [520, 500, 'light'],
  ] as const) {
    await resize(width, height)
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.mouse.move(300, 200)
    await expect(toggle).toHaveCount(1)
    await expect(toggle).toHaveCSS('border-width', '0px')
    await expect(toggle).toHaveCSS('background-color', clear)
    expect(await toggle.boundingBox()).toEqual(target)
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
    // Using the pointer directly prevents Playwright from following a moving button.
    for (const open of [width === 520, width !== 520]) {
      await expect(toggle).not.toHaveCSS('background-color', clear)
      await page.mouse.down()
      await page.mouse.up()
      await expect(list).toBeVisible({ visible: open })
      await expect(toggle).toHaveAttribute('aria-expanded', String(open))
      expect(await toggle.boundingBox()).toEqual(target)
    }
    await page.mouse.move(300, 200)
    await expect(toggle).toHaveCSS('background-color', clear)
  }
})

test('the widest floating details pane and scrolling Bot settings keep their controls reachable', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  const details = page.getByRole('separator', { name: 'Resize details' })
  await details.focus()
  for (let i = 0; i < 13; i++) await page.keyboard.press('ArrowLeft')
  await expect(details).toHaveAttribute('aria-valuenow', '450')
  await resize(520, 500)
  await page.locator('.chat-title').click()
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const manage = page.locator('.manage')
  await manage.evaluate((el) => el.scrollTo(0, 220))
  expect(await manage.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  const toggle = page.getByRole('button', { name: 'Show sidebar' })
  await expect(toggle).toBeVisible()
  expect((await manage.locator('.manage-toolbar').boundingBox())!.y).toBe((await manage.boundingBox())!.y)
  await page.screenshot({ path: 'test-results/manage-scrolled.png', scale: 'css' })
  await toggle.click()
  await expect(page.locator('.sidebar')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Close Bot Info' }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
})

test('desktop, compact, and narrow conversations fit the window', async ({ hq: { page, resize } }) => {
  await jasper(page)
  test.slow() // Resize the native window and capture ten distinct breakpoints.
  await page.mouse.move(10, 600)
  for (const [w, h] of [
    [1920, 970],
    [1440, 900],
    [1200, 800],
    [1050, 710],
    [1049, 710],
    [900, 700],
    [760, 660],
    [759, 660],
    [740, 660],
    [520, 500],
  ]) {
    await resize(w, h)
    await page.screenshot({ scale: 'css', path: 'test-results/conversation-' + w + '.png' })
    const metrics = await page.evaluate(() => {
      const chat = document.querySelector('.chat')!,
        bar = document.querySelector('.composer')!.getBoundingClientRect()
      const last = [...document.querySelectorAll('.message')].at(-1)!.getBoundingClientRect()
      return {
        overflow: document.body.scrollWidth - window.innerWidth,
        chat: chat.clientWidth,
        space: window.innerHeight - bar.bottom,
        gap: bar.top - last.bottom,
      }
    })
    expect(metrics.overflow).toBe(0)
    expect(metrics.chat).toBeGreaterThan(390)
    expect(metrics.space).toBeGreaterThan(6)
    expect(metrics.gap).toBeGreaterThan(0)
    await expect(page.locator('.sidebar')).toHaveCount(1)
    expect(await page.locator('.sidebar').isVisible()).toBe(w >= 760)
    expect(await page.locator('.inspector').isVisible()).toBe(w >= 1050)
  }
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Atlas')
  await page.locator('.chat-title').click()
  await expect(page.locator('.inspector')).toBeVisible()
  await page.getByRole('button', { name: 'Close details' }).click()
  await resize(1200, 820)
  await page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
  await expect(page.locator('.sidebar')).toBeHidden()
  await expect(page.locator('.workspace-rail .face')).toHaveCount(0)
  await expect(page.locator('.chat-title .face')).toBeVisible()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Atlas')
  expect((await page.locator('.chat').boundingBox())!.x).toBe(process.platform === 'linux' ? 52 : 53)
  await expect(page.getByRole('separator', { name: 'Resize sidebar' })).toHaveCount(0)
  await page.screenshot({ scale: 'css', path: 'test-results/compact.png' })
})
test('dialogs, panels, and light appearance', async ({ hq: { page } }) => {
  await jasper(page)
  for (const [action, selector, name] of [
    ['New Bot', '.bot-editor', 'editor'],
    ['Search', '.search-dialog', 'search'],
    ['Settings', '.settings-dialog', 'settings'],
    ['Connect apps', '.apps-dialog', 'apps'],
  ]) {
    if (action === 'Connect apps') await accountAction(page, action)
    else await page.getByRole('button', { name: action, exact: true }).click()
    await expect(page.locator(selector)).toBeVisible()
    if (name === 'apps') await page.locator('.app-name').first().waitFor()
    await page.screenshot({ scale: 'css', path: 'test-results/' + name + '.png' })
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog')).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  await expect(page.locator('.manage')).toBeVisible()
  await page.screenshot({ scale: 'css', path: 'test-results/manage.png' })
  await page.keyboard.press('Escape')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.screenshot({ scale: 'css', path: 'test-results/light.png' })
})

test('wide saved panels leave room for a usable chat on smaller screens', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  const sidebar = page.getByRole('separator', { name: 'Resize sidebar' })
  const details = page.getByRole('separator', { name: 'Resize details' })
  await sidebar.focus()
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowRight')
  await details.focus()
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowLeft')
  await expect(sidebar).toHaveAttribute('aria-valuenow', '400')
  await expect(details).toHaveAttribute('aria-valuenow', '450')
  for (const w of [1050, 1120, 760, 1050]) {
    await resize(w, 710)
    const chat = page.locator('.chat')
    await expect.poll(() => chat.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(400)
    await chat.locator('header').hover()
    await expect(chat.getByRole('button', { name: 'Chat actions' })).toBeVisible()
    const gap = await chat.evaluate(
      (el) =>
        el.querySelector('.head-right')!.getBoundingClientRect().left -
        el.querySelector('.chat-title')!.getBoundingClientRect().right,
    )
    expect(gap).toBeGreaterThan(0)
  }
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  await expect(page.locator('.reply-pane')).toBeVisible()
  expect(await page.locator('.chat').evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(400)
})

test('desktop Bots uses the roster without a second chat input at either width', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const sidebar = page.locator('.sidebar')
  const field = page.locator('#composer')
  await field.fill('Jasper main conversation')
  for (const compact of [false, true]) {
    await resize(compact ? 520 : 1440, compact ? 500 : 900)
    await page.emulateMedia({ colorScheme: compact ? 'light' : 'dark', reducedMotion: compact ? 'reduce' : 'no-preference' })
    if (compact) await page.getByRole('button', { name: 'Show sidebar' }).press('Enter')
    await expect(sidebar).toBeVisible()
    await expect(sidebar.locator('.sidebar-new-chat')).toHaveCount(0)
    await expect(sidebar.getByRole('button', { name: /^(New chat with|Resume draft with|Chat with|Bot for new chats,)/ })).toHaveCount(0)
    await sidebar.screenshot({ path: 'test-results/bots-roster-' + (compact ? 'light' : 'dark') + '.png', scale: 'css' })
    await sidebar.locator(compact ? '[data-profile="jasper"]' : '[data-profile="atlas"]').press('Enter')
    if (compact) await expect(sidebar).toBeHidden()
    await expect(field).toHaveValue(compact ? 'Jasper main conversation' : '')
  }
  expect(server.calls.filter((c) => ['session.create', 'prompt.submit'].includes(c.method))).toHaveLength(0)
})

test('Bots footer opens the exact waiting chat, preserving drafts and keeping decisions in chat', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const footer = page.locator('.side-footer')
  const gateway = footer.getByRole('button', { name: thisComputer })
  const account = footer.getByRole('button', { name: /Account menu/ })
  await expect(gateway).toContainText('Connected')
  await account.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Gateways' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(account).toBeFocused()
  await page.locator('#composer').fill('Keep this main draft')
  server.threads.set('jasper-finish', [{ role: 'assistant', text: 'Samples are ready.', row_id: 101 }])
  server.titles.set('jasper-finish', 'Finish samples')
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: /Finish samples/ })
    .click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Finish samples')
  server.send('jasper', 'jasper-finish', 'message.start', {})
  await expect(gateway).toContainText('1 working')
  server.send('jasper', 'jasper-finish', 'approval.request', {
    prompt_id: 'sample',
    description: 'Review this file?',
    choices: ['once', 'deny'],
  })
  await expect(footer).toContainText('Jasper needs approval')
  await expect(gateway).toContainText('Connected')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Atlas')
  server.send('atlas', 'atlas-main', 'clarify.request', { prompt_id: 'color', reason: 'Both shades meet the contrast target.', question: 'Which blue?' })
  const waiting = footer.getByRole('button', { name: '2 chats need you' })
  await expect(waiting).toBeVisible()
  await expect(footer).not.toContainText('Which blue?')
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this main draft')
  server.send('jasper', 'jasper-main', 'message.start', {})
  await expect(gateway).toContainText('1 working')
  await footer.screenshot({ path: 'test-results/bots-footer-dark.png', scale: 'css' })
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click()
  await waiting.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveCount(2)
  await expect(menu).not.toContainText('Review this file?')
  await page.screenshot({ path: 'test-results/bots-footer-light.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await expect(waiting).toBeFocused()
  await waiting.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: /Jasper · Finish samples/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.sidebar')).toBeHidden()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Finish samples')
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText('Review this file?')
  server.send('jasper', 'jasper-finish', 'approval.settled', { prompt_id: 'sample' })
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click()
  await footer.getByRole('button', { name: 'Atlas needs a reply' }).click()
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText('Which blue?')
  server.send('atlas', 'atlas-main', 'clarify.settled', { prompt_id: 'color' })
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click()
  await expect(footer.locator('.waiting-chats')).toHaveCount(0)
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this main draft')
  expect(server.calls.some((c) => ['approval.respond', 'clarify.respond'].includes(c.method))).toBe(false)
})

test('Bots footer drops expired requests and keeps Reconnect visible at minimum width', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const resize = page.getByRole('separator', { name: 'Resize sidebar' })
  for (let i = 0; i < 4; i++) await resize.press('ArrowLeft')
  await expect(resize).toHaveAttribute('aria-valuenow', '240')
  const footer = page.locator('.side-footer')
  server.send('jasper', 'jasper-main', 'approval.request', {
    prompt_id: 'deadline',
    description: 'Check the files?',
    timeout_s: 2,
  })
  await expect(footer).toContainText('Jasper needs approval')
  await expect(footer.locator('.waiting-chats')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText('This request expired')
  server.send('default', 'default-main', 'gateway.reconnecting', {})
  await expect(footer.getByRole('button', { name: new RegExp(thisComputer.source + ' Offline') })).toBeVisible()
  const retry = footer.getByRole('button', { name: 'Reconnect', exact: true })
  await expect(retry).toBeInViewport({ ratio: 1 })
  // “This computer” is longer than “This Mac”, so at the narrowest width it may end in an ellipsis.
  if (process.platform === 'darwin')
    expect(await footer.locator('.ellipsis').evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(true)
  await retry.click()
  await expect(footer).toContainText('Connected')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
})

test('QA07 dragging both dividers and changing Bots restores separate chat inspectors and drafts', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(1440,900)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  const divider = (name:string)=>page.getByRole('separator',{name: 'Resize '+name})
  const drag = async(name:string, delta:number) => {
    const handle = divider(name)
    const size = Number(await handle.getAttribute('aria-valuenow'))
    const area = await handle.boundingBox()
    expect(area).toBeTruthy()
    const x=area!.x+area!.width/2, y=area!.y+area!.height/2
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+delta,y,{steps:8})
    await page.mouse.up()
    await expect.poll(async()=>Number(await handle.getAttribute('aria-valuenow'))).toBeGreaterThan(size+20)
    return handle.getAttribute('aria-valuenow')
  }
  const sidebar = await drag('sidebar',38)
  const details = await drag('details',-42)
  const message = page.locator('#composer')
  await message.fill('Jasper’s local notes')
  const tab = (name:string)=>page.getByRole('tab',{name,exact:true})
  await tab('Library').press('Enter')
  const bot = (name:string)=>page.getByTitle(name,{exact:true}).first()
  await bot('Atlas').click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await message.fill('Atlas paper samples')
  await tab('Tool calls').press('Enter')
  await bot('Jasper').click()
  await expect(tab('Library')).toHaveAttribute('aria-selected','true')
  await expect(message).toHaveValue('Jasper’s local notes')
  await bot('Atlas').click()
  await expect(tab('Tool calls')).toHaveAttribute('aria-selected','true')
  await expect(message).toHaveValue('Atlas paper samples')
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(tab('Tool calls')).toHaveAttribute('aria-selected','true')
  await expect(divider('sidebar')).toHaveAttribute('aria-valuenow',sidebar!)
  await expect(divider('details')).toHaveAttribute('aria-valuenow',details!)
  await resize(520,500)
  await expect(message).toHaveValue('Atlas paper samples')
  await resize(1440,900)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'no-preference'})
  await expect(tab('Tool calls')).toHaveAttribute('aria-selected','true')
  await bot('Jasper').click()
  await expect(tab('Library')).toHaveAttribute('aria-selected','true')
  await expect(message).toHaveValue('Jasper’s local notes')
  await page.screenshot({path:'test-results/restored-divider-layout.png',scale:'css'})
})
