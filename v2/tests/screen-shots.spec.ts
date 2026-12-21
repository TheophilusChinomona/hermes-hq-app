import {test,expect,jasper} from './support/fixture'
import {services} from './support/services'
test('a screenshot stays scoped to its tool, opens at compact width, and an expired older capture is explained',async({hq:{server,app,page,resize}})=>{
 test.setTimeout(135000)
 const data=await app.evaluate(({nativeImage})=>nativeImage.createFromBitmap(Buffer.alloc(320*180*4,192),{width:320,height:180}).toDataURL())
 const hits=services(server,q=>{
   if(q.path==='/api/profiles/sessions')return {sessions:[{profile:'jasper',id:'jasper-main',last_active:23}]}
   if(q.path==='/api/sessions/jasper-main/messages')return {messages:[{name:'computer_use',role:'tool',timestamp:1700000000,tool_call_id:'old',
    content:'Screenshot saved to /fiction/cache/images/computer_use_234.png'}]}
   return 404
 })
 await jasper(page)
 const button=(name:string)=>page.getByRole('button',{name,exact:true})
 await page.getByRole('tab',{name:'Tool calls'}).click()
 const emit=(type:string,data:Record<string,unknown>)=>server.send('jasper','jasper-main',type,data,'capture')
 emit('message.start',{})
 emit('tool.start',{name:'browser_screenshot',tool_id:'shot'})
 emit('tool.complete',{name:'browser_screenshot',tool_id:'shot',result_text:'Captured the page',
  result:{content:[{image_url:{url:data}}]}})
 emit('message.complete',{text:'Captured the page.'})
 await page.locator('.tool-step summary').first().click()
 await button('Open screenshot').click()
 await expect(page.getByRole('dialog',{name:'Screenshot'}).locator('img')).toHaveAttribute('src',data)
 await page.keyboard.press('Escape')
 await page.getByRole('tab',{name:'Activity'}).click()
 await page.locator('.computer-card').click()
 await button('Latest screenshots').click()
 const gallery=page.getByRole('dialog',{name:'Latest screenshots'})
 await expect(gallery).toContainText('Captured a page',{timeout:25000})
 await expect(gallery).toContainText('2 of 2')
 await resize(520,500)
 await button('Zoom in').click()
 await expect(button('Fit screenshot')).toHaveText('150%')
 await page.screenshot({path:'test-results/step-gallery.png',scale:'css'})
 await button('Older screenshot').click()
 await expect(gallery).toContainText('This screenshot expired',{timeout:20000})
 expect(hits.some(q=>q.path==='/api/fs/download'&&q.profile==='jasper'&&q.query.get('session_id')==='jasper-main')).toBe(true)
 await button('Newer screenshot').click()
 await expect(gallery.getByAltText('Tool screenshot')).toHaveAttribute('src',data)
 await page.keyboard.press('Escape')
 await expect(gallery).not.toBeVisible()
 await expect(page.getByRole('dialog',{name:'Bot’s computer'})).toBeVisible()
})
test('setup opens a draft for the chosen Bot without installing or displacing the existing chat',async({hq:{server,page}})=>{
 server.display.installed=false
 services(server,q=>q.path==='/api/plugins/hermes-hq-screen/health'?{installed:false}:404)
 await jasper(page)
 await page.locator('#composer').fill('Keep this here')
 await page.locator('.computer-card').click()
 await page.getByRole('button',{name:'Check setup'}).click()
 await expect(page.getByText('The Mac screen plugin is not loaded in this gateway.')).toBeVisible()
 await page.getByRole('button',{name:'Set up screen sharing'}).click()
 await page.getByRole('button',{name:'Review draft'}).click()
 await expect(page.locator('#composer')).toHaveValue(/set up live screen sharing/)
 if(process.platform==='darwin')await expect(page.locator('.attachment-tray')).toContainText('hermes-hq-screen-setup.zip')
 expect(server.calls.some(c=>['prompt.submit','display.start','display.lease.acquire'].includes(c.method))).toBe(false)
 await page.getByTitle('Jasper',{exact:true}).click()
 await expect(page.locator('#composer')).toHaveValue('Keep this here')
})
