import { openViewer, fitViewer } from './support/viewer'
import {test,expect,jasper} from './support/fixture'
test('zoom, control chords, lease loss, reconnect and close only release our display',async({hq:{app,page:owner,server}})=>{
 test.setTimeout(110000)
 server.display.mode='mac'
 await jasper(owner)
 await owner.locator('.computer-card').click()
 const page=await openViewer(app,owner,'screen',()=>owner.getByRole('button',{name:'View screen'}).click())
 const button=(name:string)=>page.getByRole('button',{name,exact:true})
 await expect(button('Take control')).toBeEnabled({timeout:20000})
 await button('Zoom in').click()
 await expect(button('Fit screen')).toHaveText('150%')
 await button('Take control').click()
 await button('Screen keyboard').click()
 await fitViewer(app,page,520,500)
 await button('Ctrl').click()
 await button('Alt').click()
 const bar=page.locator('.display-keyboard')
 await bar.getByLabel('Send special key').selectOption({label:'F1'})
 const sent=[{code:0xffe3,down:true},{code:0xffe9,down:true},{code:0xffbe,down:true},
   {code:0xffbe,down:false},{code:0xffe9,down:false},{code:0xffe3,down:false}]
 await expect.poll(()=>server.display.keys).toEqual(sent)
 await bar.getByLabel('Type on computer').fill('Å🌱')
 await button('Send keys').click()
 await expect.poll(()=>server.display.keys.at(-1)).toEqual({code:0x0101f331,down:false})
 await app.evaluate(({clipboard,BrowserWindow})=>{
   clipboard.readText=async()=> 'Test Å'
   // Paste answers only the window in front. Test windows open behind, or lose their place to another run.
   for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.isFocused=()=>true
 })
 await button('Paste').click()
 await expect(page.getByLabel('Text to paste')).toHaveValue('Test Å')
 expect(server.display.clipboard).toBe('')
 await button('Paste on computer').click()
 await expect.poll(()=>server.display.clipboard).toBe('Test Å')
 await expect.poll(()=>server.display.keys.at(-1)).toEqual({code:0xffeb,down:false})
 await page.locator('.screen-dialog').screenshot({path:'test-results/keyboard-screen.png',scale:'css'})
 const count=server.display.keys.length
 const lost=server.display
 const prior=lost.lease
 lost.epoch++
 lost.viewerHash='someone-else'
 server.send('jasper','jasper-main','display.lease',{profile_key:'test',lease:lost.lease})
 await expect(page.getByText('Another viewer has control')).toBeVisible()
 server.send('jasper','jasper-main','display.lease',{profile_key:'test',lease:prior})
 await expect(bar).toHaveCount(0)
 await expect(button('Take control')).toBeDisabled()
 const mouse=lost.pointers
 await page.locator('.screen-viewport canvas').click()
 await page.keyboard.press('u')
 await button('Reconnect screen').click()
 await expect.poll(()=>lost.opened).toBe(2)
 await expect(page.getByText('Another viewer has control')).toBeVisible()
 expect(lost.pointers).toBe(mouse)
 expect(lost.keys.length).toBe(count)
 await button('Close dialog').click()
 expect(server.calls.filter(x=>x.method==='display.lease.release')).toHaveLength(0)
})
