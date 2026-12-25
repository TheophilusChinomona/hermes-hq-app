import type {Page} from '@playwright/test'
import {expect,test,jasper} from './support/fixture'

async function settings(page:Page,name:string) {
  await page.getByRole('button',{name:'Search',exact:true}).click()
  const input=page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
  await input.fill(name)
  await input.press('Enter')
  const panel=page.getByRole('dialog',{name:'Settings',exact:true})
  await expect(panel).toBeVisible()
  return panel
}

test('Mac startup restores each selected destination, gives an unfinished chat priority and retains its other draft',async({hq})=>{
  test.setTimeout(120000)
  let current=hq
  await jasper(current.page)
  await current.page.locator('#composer').fill('Original chat stays here')
  for(const name of ['Sessions','Jobs','Inbox','Tasks','Chat']){
    const {page}=current
    const panel=await settings(page,'Open at launch')
    const select=panel.getByLabel('Open at launch',{exact:true})
    await select.selectOption(name.toLowerCase())
    await expect(select).toHaveValue(name.toLowerCase())
    await page.keyboard.press('Escape')
    current=await current.relaunch()
    const chat=current.page.locator('#composer')
    if(name!=='Chat'){
      await expect(current.page.getByRole(name==='Sessions'?'complementary':'main',{name,exact:true})).toBeVisible()
      await current.page.getByRole('button',{name:'Chat',exact:true}).first().click()
    }
    await expect(current.page.locator('.chat-title')).toContainText('Jasper')
    await expect(chat).toHaveValue('Original chat stays here')
  }
  const panel=await settings(current.page,'Open at launch')
  await panel.getByLabel('Open at launch',{exact:true}).selectOption('jobs')
  await current.page.keyboard.press('Escape')
  await current.app.evaluate(({Menu})=>{
    const entry=Menu.getApplicationMenu()!.items.flatMap(x=>x.submenu?.items||[]).find(item=>item.label==='New Chat Here')
    entry!.click()
  })
  await expect(current.page.locator('#composer')).toHaveValue('')
  await current.page.locator('#composer').fill('Another project note')
  current=await current.relaunch()
  await expect(current.page.locator('#composer')).toHaveValue('Another project note')
  await expect(current.page.locator('.work-page')).toHaveCount(0)
  await current.page.getByTitle('Jasper',{exact:true}).click()
  await expect(current.page.locator('#composer')).toHaveValue('Original chat stays here')
  expect(current.server.calls.some(row=>row.method==='prompt.submit')).toBe(false)
})

test('Show intro at launch selects the welcome or minimal connecting state while preserving retry and the HQ draft',async({hq:{page,server}})=>{
  await jasper(page)
  await page.locator('#composer').fill('Preserve through intro')
  // A warm, encrypted copy of the active chat takes priority over either introduction.
  const recovery=await settings(page,'Keep recent chats offline')
  const offline=recovery.getByRole('switch',{name:'Keep recent chats offline'})
  await expect(offline).toHaveAttribute('aria-checked','true')
  await offline.press('Space')
  await expect(offline).toHaveAttribute('aria-checked','false')
  await page.keyboard.press('Escape')
  const original=server.answer.bind(server)
  for(const intro of [false,true]){
    const panel=await settings(page,'Show intro at launch')
    const toggle=panel.getByRole('switch',{name:'Show intro at launch'})
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked',String(intro))
    await page.keyboard.press('Escape')
    let release!:()=>void
    const waiting=new Promise<void>(resolve=>{release=resolve})
    server.answer=async (profile,method,args)=>{
      if(method==='profiles.list')await waiting
      return original(profile,method,args)
    }
    try{
      expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('hq.settings')||'{}').skipIntroSplash)).toBe(!intro)
      await page.reload()
      const connection=page.locator('main.welcome,main.splash[aria-label="Connecting"],#composer').first()
      await expect(connection).toBeVisible()
      await expect(connection).toHaveClass(intro?/welcome/:/splash/,{timeout:750})
      if(!intro){
        await expect(page.locator('main.welcome')).toHaveCount(0)
        await expect(page.locator('main.welcome')).toBeVisible()
        await expect(page.getByRole('button',{name:'Cancel connection'})).toBeVisible()
      }
    }finally{
      server.answer=original
      release()
    }
    await expect(page.locator('#composer')).toHaveValue('Preserve through intro')
  }
})

test('Share Menu opens the Mac sharing extension pane through direct search only after activation',async({hq:{page,app,resize}})=>{
  test.skip(process.platform!=='darwin','Mac Share menu')
  await jasper(page)
  await resize(520,500)
  type Capture=typeof globalThis&{settingsOpened:string[]}
  await app.evaluate(({shell})=>{
    const state=globalThis as Capture
    state.settingsOpened=[]
    shell.openExternal=async url=>{state.settingsOpened.push(url)}
  })
  const opened=()=>app.evaluate(()=>(globalThis as Capture).settingsOpened)
  await page.locator('#composer').fill('No handoff')
  const panel=await settings(page,'Share Menu')
  const open=panel.getByRole('button',{name:'Share Menu',exact:true})
  await expect(open).toBeFocused()
  expect(await opened()).toEqual([])
  await open.press('Enter')
  await expect.poll(opened).toEqual(['x-apple.systempreferences:com.apple.ExtensionsPreferences?extensionPointIdentifier=com.apple.share-services'])
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('No handoff')
})
