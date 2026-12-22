import {expect,Fixture,jasper,test} from './support/fixture'
import {base,installStudio} from './support/studio'
test.use({withWorkspace:true})
test('existing Browse controls retain keyboard access at largest text and high contrast',async({hq:{app,page,resize}},info)=>{
  const studio=new Fixture()
  try{
    await installStudio(app,studio)
    await app.evaluate(()=>{(globalThis as typeof globalThis & {studioAttempts:number}).studioAttempts=1})
    await page.addInitScript(()=>{
      const saved=JSON.parse(localStorage.getItem('hq.settings')||'{}')
      saved.interfaceStyle={...saved.interfaceStyle,scale:'largest'}
      saved.chatStyle={...saved.chatStyle,size:'larger'}
      localStorage.setItem('hq.settings',JSON.stringify(saved))
    })
    await page.reload()
    await jasper(page)
    await page.locator('#composer').fill('Original local draft')
    await page.evaluate(address=>window.hq.call('gatewayAdd',{address,name:'Studio'}),base)
    await expect.poll(()=>app.windows().length).toBe(2)
    await jasper(app.windows().find(w=>w!==page)!)
    await resize(520,500)
    const cdp=await page.context().newCDPSession(page)
    await page.locator('.place-bar').getByRole('button',{name:'More',exact:true}).click()
    await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Gateways',exact:true}).click()
    await page.getByRole('button',{name:/Browse all Bots/}).click()
    const dialog=page.getByRole('dialog',{name:'All Gateways',exact:true})
    await expect(dialog.getByRole('searchbox')).toBeFocused()
    await dialog.getByRole('searchbox').fill('Jasper')
    await expect(dialog.getByRole('button',{name:/Jasper/})).toHaveCount(2)
    for(const scheme of ['light','dark']){
      await cdp.send('Emulation.setEmulatedMedia',{features:[
        {name:'prefers-color-scheme',value:scheme},{name:'prefers-contrast',value:'more'},
        {name:'prefers-reduced-transparency',value:'reduce'},{name:'prefers-reduced-motion',value:'reduce'},
      ]})
      await expect(page.locator('html')).toHaveAttribute('data-ui-scale','largest')
      await expect(page.locator('html')).toHaveAttribute('data-theme',scheme)
      await expect(page.locator('html')).toHaveAttribute('data-contrast','high')
      await dialog.getByRole('searchbox').focus()
      await page.keyboard.press('Tab')
      await expect(dialog.getByRole('button',{name:'Refresh',exact:true})).toBeFocused()
      expect(await dialog.locator('.dialog-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
      const row=dialog.getByRole('button',{name:/Jasper/}).first()
      await row.focus()
      await expect(row).toBeFocused()
      const box=await row.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      await page.screenshot({path:info.outputPath('browse-largest-'+scheme+'.png'),scale:'css'})
    }
    await cdp.detach()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page.locator('#composer')).toHaveValue('Original local draft')
  }finally{for(const socket of studio.gateway.clients)socket.terminate();studio.gateway.close()}
})
