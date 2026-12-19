import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import {gateway,openStudio} from './support/open-claw'
import { colorKey, themeKey, themesFor } from '../src/shared/macTheme'

async function appearance(page: Page, small = false) {
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  if (small) await panel.getByRole('button', { name: 'Settings navigation' }).press('Enter')
  await panel.getByRole('navigation').getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
  return panel
}
async function values(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).appearance)
}
test('a named theme survives switching looks, changing appearance and resetting chat in a small window', async ({
  hq: { page, resize },
}, testInfo) => {
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  const html = page.locator('html')
  await page.locator('#composer').fill('Review the new colors')
  const panel = await appearance(page, true)
  const control = (label: string) => panel.getByLabel(label, { exact: true })
  await control('App look').selectOption('skin:ios')
  await control('Desktop look').press('Space')
  await expect(control('App look')).toHaveValue('skin:nous')
  await control('Desktop look').press('Space')
  await expect(control('App look')).toHaveValue('skin:ios')
  await control('App look').selectOption('skin:portal')
  await control('Desktop look').press('Space')
  await expect(html).toHaveCSS('--radius-composer', '12px')
  await control('Desktop composer').selectOption('glass')
  await control('Desktop radius').selectOption('8')
  await expect(html).toHaveCSS('--radius-message', '8px')
  await control('Bubble corners').selectOption('0')
  await expect(html).toHaveCSS('--radius-message', '0px')
  await control('Increase contrast').press('Space')
  await expect(html).toHaveAttribute('data-contrast', 'high')
  await expect(html).toHaveAttribute('data-plain-replies', 'off')
  await control('Desktop look').scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('desktop.png') })
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Review the new colors')
  await page.reload()
  await expect(html).toHaveAttribute('data-desktop-composer', 'glass')
  await expect(html).toHaveCSS('--radius-message', '0px')
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await expect(html).toHaveAttribute('data-theme', 'light')
  await appearance(page, true)
  await control('Desktop look').press('Space')
  await control('Bubble corners').selectOption('14')
  await control('Bubble finish').selectOption('glass')
  await control('Increase contrast').press('Space')
  await expect(html).toHaveAttribute('data-bubble-finish', 'glass')
  await control('Plain replies').press('Space')
  await expect(html).toHaveAttribute('data-plain-replies', 'on')
  await page.screenshot({ path: testInfo.outputPath('bubbles.png') })
  await panel.getByRole('button', { name: 'Reset chat appearance', exact: true }).press('Enter')
  await expect(control('App look')).toHaveValue('skin:portal')
  await expect(html).toHaveAttribute('data-plain-replies', 'off')
  await expect(html).toHaveCSS('--radius-message', '18px')
  await panel.getByRole('button', { name: 'Reset interface and chat appearance' }).press('Enter')
  await expect(html).toHaveAttribute('data-skin', 'off')
  await expect(control('App look')).toHaveValue('standard')
  expect(await values(page)).not.toHaveProperty(themeKey(false))
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Review the new colors')
})

test('Haze tints replies while keeping the selected Graphite message color', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const panel = await appearance(page, true)
  const control = (name: string) => panel.getByLabel(name, { exact: true })
  await control('App look').selectOption('skin:factory-dark')
  await control('Message color').selectOption('graphite')
  const reply = page.locator('.transcript .assistant .bubble').last()
  const mine = page.locator('.transcript .user .bubble').last()
  for (const scheme of ['light', 'dark'] as const) {
    await control('Theme').selectOption(scheme)
    await control('Bubble finish').selectOption('solid')
    const solid = scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(39, 38, 46)'
    await expect(reply).toHaveCSS('background-color', solid)
    await control('Bubble finish').selectOption('tinted')
    await expect(reply).not.toHaveCSS('background-color', solid)
    await expect(mine).toHaveCSS('background-color', scheme === 'light' ? 'rgb(54, 54, 54)' : 'rgb(67, 67, 67)')
  }
})

test('custom per-Bot message colors follow the profile and leave the send control and other chats alone', async ({
  hq: { page },
}, testInfo) => {
  await jasper(page)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await page.locator('#composer').fill('Retain this Jasper draft')
  const send = page.locator('.compose-bar .send')
  const color = (el: typeof send) => el.evaluate((e) => getComputedStyle(e).backgroundColor)
  const prior = await color(send)
  const panel = await appearance(page)
  await panel.getByLabel('Message color', { exact: true }).selectOption('indigo')
  const bot = panel.getByLabel('Bot message color', { exact: true })
  await bot.selectOption('custom')
  await panel.getByLabel('Custom Bot message color', { exact: true }).fill('#395671')
  await page.keyboard.press('Escape')
  const bubble = page.locator('.chat .user .bubble').last()
  await expect(bubble).toHaveCSS('background-color', 'rgb(57, 86, 113)')
  await expect(send).toHaveCSS('background-color', prior)
  expect((await values(page))[colorKey('jasper')]).toBe('#395671')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('html')).toHaveCSS('--message-fill', '#5856d6')
  await jasper(page)
  await page.reload()
  await expect(bubble).toHaveCSS('background-color', 'rgb(57, 86, 113)')
  await appearance(page)
  await bot.selectOption('')
  await panel.getByLabel('Plain replies', { exact: true }).press('Space')
  await page.keyboard.press('Escape')
  await expect(bubble).toHaveCSS('background-color', 'rgb(88, 86, 214)')
  await expect(
    page
      .locator('.assistant .bubble')
      .filter({ has: page.locator('.markdown') })
      .first(),
  ).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('#composer')).toHaveValue('Retain this Jasper draft')
  await page.screenshot({ path: testInfo.outputPath('conversation.png') })
})

test('every Mac palette switches on the intended engine in light and dark with desktop and native corners',async({hq},info)=>{
  test.setTimeout(100000)
  const studio=await gateway(false)
  try{
    const remote=await openStudio(hq,studio)
    await hq.resize(520,500)
    let rendered=0
    for(const [claw,page] of [[false,hq.page],[true,remote]] as const) {
      await page.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
      const draft=page.locator('#composer')
      const text=claw?'Nova proof copy':'Jasper proof copy'
      await draft.fill(text)
      const panel=await appearance(page,true)
      const byLabel=(name:string)=>panel.getByLabel(name,{exact:true})
      const looks=byLabel('App look')
      const options=await looks.locator('option').evaluateAll(rows=>rows.map(row=>(row as HTMLOptionElement).value))
      const palettes=themesFor(claw)
      expect(options.filter(key=>key.startsWith('skin:'))).toEqual(palettes.map(v=>'skin:'+v.id))
      expect(palettes.length).toBe(claw?32:21)
      for(const desktop of [false,true]){
        const toggle=byLabel('Desktop look')
        if((await toggle.getAttribute('aria-checked')==='true')!==desktop)await toggle.press('Space')
        for(const scheme of ['light','dark'] as const){
          await byLabel('Theme').selectOption(scheme)
          for(const palette of palettes){
            // Selecting the iOS skin restores its own chrome on either gateway.
            const isDesktop=desktop&&palette.id!=='ios'
            if(desktop&&isDesktop&&await toggle.getAttribute('aria-checked')!=='true')await toggle.press('Space')
            await looks.selectOption('skin:'+palette.id)
            await expect(looks).toHaveValue('skin:'+palette.id)
            const current=await page.evaluate(()=>{
              const root=document.documentElement
              return {surface:root.style.getPropertyValue('--surface'),skin:root.dataset.skin,desktop:root.dataset.desktopLook}
            })
            expect(current).toEqual({surface:palette[isDesktop?'desktop':'native'][scheme].surface,skin:'on',desktop:isDesktop?'on':'off'})
            rendered++
          }
        }
      }
      await byLabel('Theme').selectOption('system')
      await panel.getByRole('button',{name:'Reset interface and chat appearance',exact:true}).click()
      await expect(looks).toHaveValue('standard')
      await expect(page.locator('html')).toHaveAttribute('data-skin','off')
      expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
      await page.screenshot({path:info.outputPath((claw?'claw':'hermes')+'-palette-reset.png'),scale:'css'})
      await page.keyboard.press('Escape')
      await expect(draft).toHaveValue(text)
    }
    expect(rendered).toBe(212)
  }finally{studio.close()}
})

test('appearance exercises every chat style and toolbar switch, keeps hidden voice actions reachable and restores defaults',async({hq:{page,resize}},info)=>{
  await jasper(page)
  await resize(520,500)
  await page.emulateMedia({reducedMotion:'reduce',colorScheme:'dark'})
  const composer=page.locator('#composer')
  await composer.fill('Retain my toolbar draft')
  const panel=await appearance(page,true)
  const control=(name:string)=>panel.getByLabel(name,{exact:true})
  for(const [title,attr] of [
    ['Interface corners','ui-corners'],['Interface text','ui-scale'],['Interface spacing','ui-density'],
    ['Message size','chat-size'],['Message spacing','chat-density'],
    ['Bubble style','bubble'],['Composer shape','composer'],['Bubble finish','bubble-finish'],
  ]){
    const selector=control(title)
    const values=await selector.locator('option').evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))
    expect(values.length,title).toBeGreaterThan(1)
    for(const value of values){
      await selector.selectOption(value)
      await expect(page.locator('html')).toHaveAttribute('data-'+attr,value)
    }
    await selector.selectOption(values[0])
  }
  const patterns = panel.getByRole('radiogroup', { name: 'Chat background' })
  for (const [name, value] of [['Accent tint', 'tint'], ['Dots', 'dots'], ['Grid', 'grid'], ['None', 'plain']]) {
    const option = patterns.getByRole('radio', { name, exact: true })
    await option.check()
    await expect(page.locator('html')).toHaveAttribute('data-chat-background', value)
  }
  await control('Plain replies').press('Space')
  await expect(page.locator('html')).toHaveAttribute('data-plain-replies','on')
  for(const label of ['Attach files','Model selector','Dictation button','Voice chat button'])await control(label).press('Space')
  await page.keyboard.press('Escape')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  for (const name of ['Model selector','Attach files'])await expect(button(name)).toBeVisible()
  for(const name of ['Start voice input','Start voice chat'])await expect(button(name)).toHaveCount(0)
  await expect(composer).toHaveValue('Retain my toolbar draft')
  await composer.fill('')
  await expect(button('Start voice chat')).toHaveCount(0)
  await button('Composer actions').press('Enter')
  for(const name of ['Start voice input','Start voice chat'])await expect(page.getByRole('menuitem',{name,exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await composer.fill('Retain my toolbar draft')
  // A saved layout from a previous version must not restore the second row.
  await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('hq.settings')!)
    settings.appearance['hqn.composerStyle'] = 'classic'
    localStorage.setItem('hq.settings', JSON.stringify(settings))
  })
  await page.reload()
  await expect(composer).toHaveValue('Retain my toolbar draft')
  await expect(page.getByRole('group', { name: 'Message controls' })).toHaveCount(0)
  await expect(page.locator('.compose-bar').getByRole('button', { name: 'Model selector', exact: true })).toBeVisible()
  await page.screenshot({path:info.outputPath('compact-toolbar.png'),scale:'css'})
  await button('Composer actions').press('Enter')
  for (const name of ['Model', 'Quick thinking', 'Chat commands'])
    await expect(page.getByRole('menuitem', { name })).toBeVisible()
  await page.keyboard.press('Escape')
  await appearance(page,true)
  await expect(control('Message bar')).toHaveCount(0)
  await expect(control('Model selector')).toBeChecked()
  await button('Reset interface and chat appearance').click()
  await page.keyboard.press('Escape')
  expect((await values(page))['hqn.composerStyle']).toBe('classic')
  await expect(button('Chat commands')).toHaveCount(0)
  await expect(button('Model selector')).toHaveCount(0)
  await expect(button('Attach files')).toHaveCount(0)
  await expect(button('Start voice input')).toBeVisible()
  await expect(composer).toHaveValue('Retain my toolbar draft')
  await composer.fill('')
  await expect(button('Start voice chat')).toBeVisible()
})
