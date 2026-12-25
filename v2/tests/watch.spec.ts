import { here } from './support/platform'
import { escapeViewer, ignoreCover, openViewer } from './support/viewer'
import type {WebSocket} from 'ws'
import {expect,test,jasper} from './support/fixture'
import {services} from './support/services'
import {watchBase as base} from '../src/shared/watch'

test.use({withAgent:true})
test('watch the selected Bot, take over, answer a page dialog and lose the lease on the next state',async({hq:{app,page,server,resize}})=>{
 await resize(1090,744)
 const watch='a'.repeat(24)
 const image=await app.evaluate(({nativeImage})=>'data:image/jpeg;base64,'+nativeImage.createFromBitmap(Buffer.alloc(480*280*4,180),{width:480,height:280}).toJPEG(80).toString('base64'))
 let source={dir:'Profile 1',name:'Demo profile',account:'fictional@example.test'}
 let choice:Record<string,unknown>={schema:'hermes-hq-browser.choice.v1',profile:'jasper',changeable:true,mode:'own',window:'hidden'}
 const calls=services(server,({path,method,body})=>{
   if(path===base+'/health')return {installed:true,protocol:3,features:{control:true,choice:true}}
   if(path===base+'/choice'){
     if(method==='POST'){
       if(body.window)choice={...choice,window:body.window}
       if(body.mode==='copy'||body.refresh)choice={...choice,mode:'copy',source:{...source},copied_at:Number(choice.copied_at||0)+1}
       if(body.mode==='own')choice={...choice,mode:'own',source:undefined,copied_at:undefined}
     }
     return choice
   }
   if(path===base+'/chrome-profiles')return {supported:true,profiles:[source]}
 })
 const inputs:Record<string,unknown>[]=[]
 const socketPaths:string[]=[]
 let viewer:WebSocket|undefined
 let panel='one'
 let seq=0
 const push=(mine:boolean,epoch:number,dialog?:Record<string,unknown>)=>{
   viewer!.send(JSON.stringify({type:'state',tabs:[{id:'one',title:'Studio'},{id:'two',title:'Plan'}],tab:panel,
     control:{state:mine||epoch===3?'person':'bot',mine,epoch},dialog}))
   viewer!.send(JSON.stringify({type:'frame',tab:panel,epoch,seq:++seq,width:480,height:280,image}))
 }
 server.gateway.on('connection',(ws,req)=>{
   if(!req.url?.startsWith('/api/plugins/'))return
   const url=new URL(req.url,'http://localhost')
   socketPaths.push(url.pathname)
   if(req.headers['x-hermes-gateway-ticket']!=='fixture-default'||url.search!==''){ws.terminate();return}
   if(url.pathname===base+'/activity'){
     ws.send(JSON.stringify({schema:'dispatch-browser.list.v3',browsers:[
       {profile:'atlas',id:'b'.repeat(24),session_id:'jasper-main',url:'https://wrong.test/'},
       {profile:'jasper',id:watch,session_id:'jasper-main',url:'https://studio.test/agenda',active:true}]}))
     return
   }
   viewer=ws
   ws.on('message',raw=>{
     const packet=JSON.parse(String(raw))
     inputs.push(packet)
     if(packet.type==='hello')push(false,1)
     if(packet.type==='tab'){panel=packet.id;push(false,1)}
     if(packet.type==='take')push(true,2)
     if(packet.type==='text')push(true,2,{kind:'prompt',id:431,message:'Choose a title'})
     if(packet.type==='answer')push(false,3)
   })
 })
 await jasper(page)
 await page.locator('#composer').fill('Keep my draft')
 await page.locator('#browser-toggle').click()
 await page.getByRole('button',{name:'Browser options'}).click()
 const child=await openViewer(app,page,'watchBrowser',()=>page.getByRole('menuitem',{name:'Watch Jasper’s browser'}).press('Enter'))
 await ignoreCover(app,child)
 const dialog=child.getByRole('dialog',{name:'Watch Jasper’s browser'})
 await expect(dialog).toContainText('studio.test',{timeout:20000})
 await expect(dialog).not.toContainText('wrong.test')
 await dialog.getByRole('button',{name:'Browser settings'}).press('Enter')
 await dialog.getByRole('button',{name:/Choose a profile/}).press('Enter')
 await dialog.getByRole('button',{name:/Demo profile/}).press('Enter')
 await dialog.getByRole('button',{name:'Cancel'}).click()
 expect(calls.filter(c=>c.method==='POST')).toEqual([])
 await dialog.getByRole('button',{name:/Browser window/}).click()
 await dialog.getByRole('button',{name:'Confirm change'}).press('Enter')
 await expect(dialog).toContainText('Visible')
 expect(calls.filter(c=>c.method==='POST').map(c=>c.body)).toEqual([{profile:'jasper',window:'normal'}])
 const posts=()=>calls.filter(c=>c.method==='POST').map(c=>c.body)
 const chooseSource=async()=>{
   await dialog.getByRole('button',{name:/Choose a profile/}).click()
   await dialog.getByRole('button',{name:/Demo profile/}).press('Enter')
 }
 const confirm=dialog.getByRole('button',{name:'Confirm change'})
 await chooseSource()
 source={...source,account:'another@example.test'}
 await confirm.click()
 await expect(dialog.getByRole('alert')).toContainText('profile changed')
 expect(posts()).toHaveLength(1)
 await chooseSource()
 await confirm.press('Enter')
 await expect(dialog.getByRole('button',{name:/Refresh profile copy/})).toBeVisible()
 expect(posts().at(-1)).toEqual({profile:'jasper',mode:'copy',source:'Profile 1'})
 await dialog.getByRole('button',{name:/Refresh profile copy/}).press('Enter')
 await confirm.press('Enter')
 await expect.poll(()=>posts().length).toBe(3)
 expect(posts()[2]).toEqual({profile:'jasper',refresh:true})
 await dialog.getByRole('button',{name:/Refresh profile copy/}).press('Enter')
 choice={...choice,copied_at:15}
 await confirm.press('Enter')
 await expect(dialog.getByRole('alert')).toContainText('profile changed')
 expect(posts()).toHaveLength(3)
 await dialog.getByRole('button',{name:/Choose a profile/}).click()
 await dialog.getByRole('button',{name:/Use own browser/}).press('Enter')
 await confirm.press('Enter')
 await expect.poll(()=>posts().length).toBe(4)
 expect(posts()[3]).toEqual({profile:'jasper',mode:'own'})
 await dialog.getByRole('button',{name:'Back to browser'}).click()
 await dialog.getByRole('button',{name:/studio.test/}).press('Enter')
 const view=dialog.getByRole('img',{name:'Jasper’s live browser'})
 await expect(view).toBeVisible()
 // Count only presentation traffic and completed image loads, never contents.
 await child.evaluate(()=>{
   const counts={frames:0,bytes:0,loads:0}
   const record=()=>{document.body.dataset.watchCounts=JSON.stringify(counts)}
   window.hq.listen(e=>{
     if(e.kind==='watch'&&'frame' in e){counts.frames++;counts.bytes+=e.frame.image.length;record()}
   })
   document.addEventListener('load',e=>{
     if(e.target instanceof HTMLImageElement&&e.target.closest('.watch-viewport')){counts.loads++;record()}
   },true)
   record()
 })
 const counts=()=>child.evaluate(()=>JSON.parse(document.body.dataset.watchCounts!))
 await expect.poll(()=>inputs.find(c=>c.type==='ack')?.seq).toBe(1)
 expect(socketPaths.at(-1)).toBe(base+'/sessions/'+watch+'/watch')
 await dialog.getByRole('button',{name:'Plan',exact:true}).click()
 await expect(dialog.getByRole('button',{name:'Plan',exact:true})).toHaveAttribute('aria-pressed','true')
 await dialog.getByRole('button',{name:'Take control'}).press('Enter')
 await expect(dialog).toContainText('You have control')
 await expect.poll(()=>inputs.some(c=>c.type==='ack'&&c.seq===seq)).toBe(true)
 const surface=await app.browserWindow(child)
 await surface.evaluate(w=>w.minimize())
 await expect(view).toHaveCount(0)
 const before=await counts()
 expect(before.frames).toBeGreaterThan(0)
 expect(before.bytes).toBe(before.frames*image.length)
 push(true,2,{kind:'prompt',id:432,message:'Still in control'})
 await expect(dialog).toContainText('Still in control')
 const held=seq
 expect(await counts()).toEqual(before)
 expect(inputs.some(c=>c.type==='give'||c.type==='ack'&&c.seq===held)).toBe(false)
 await surface.evaluate(w=>{w.restore();w.show()})
 await surface.dispose()
 await expect.poll(()=>inputs.some(c=>c.type==='ack'&&c.seq===held)).toBe(true)
 push(true,2)
 await expect(view).toBeVisible()
 await expect.poll(counts).toEqual({frames:before.frames+1,bytes:before.bytes+image.length,loads:before.loads+1})
 await view.click()
 await view.press('x')
 await dialog.getByRole('textbox',{name:'Answer'}).fill('Review')
 await dialog.getByRole('button',{name:'OK',exact:true}).click()
 await expect(dialog).toContainText('Another viewer has control')
 await expect(dialog.getByRole('button',{name:'Take control'})).toBeDisabled()
 expect(inputs.find(p=>p.type==='answer')).toMatchObject({id:431,accept:true,epoch:2,text:'Review'})
 expect(inputs.find(p=>p.type==='down')).toMatchObject({epoch:2})
 await view.press('a')
 viewer!.send('{"type":"ended","reason":"closed"}')
 await expect(dialog).toContainText('browser session ended')
 expect(inputs.filter(p=>p.type==='text').map(p=>p.text)).toEqual(['x'])
 await dialog.getByRole('button',{name:'Reconnect'}).click()
 await expect(dialog).toContainText('studio.test')
 await escapeViewer(child)
 await expect(page.locator('#composer')).toHaveValue('Keep my draft')
})


test('a gateway without the browser add-on offers the main Bot a setup draft and sends nothing',async({hq:{app,page,server}},info)=>{
 let health:Record<string,unknown>|undefined
 services(server,({path})=>health&&path===base+'/health'?health:404)
 await jasper(page)
 const open=()=>openViewer(app,page,'watchBrowser',async()=>{
   await page.locator('#browser-toggle').click()
   await page.getByRole('button',{name:'Browser options'}).click()
   await page.getByRole('menuitem',{name:'Watch Jasper’s browser'}).press('Enter')
 })
 const child=await open()
 const dialog=child.getByRole('dialog',{name:'Watch Jasper’s browser'})
 await expect(dialog.getByRole('heading',{name:'Watch Your Bots Browse'})).toBeVisible({timeout:20000})
 await child.screenshot({path:info.outputPath('missing.png'),scale:'css'})
 health={installed:true,protocol:1,version:'3.1.0'}
 await dialog.getByRole('button',{name:'Reconnect'}).click()
 await expect(dialog.getByRole('heading',{name:'Update Browser Watching'})).toBeVisible({timeout:20000})
 await expect(dialog.getByRole('button',{name:/^Ask .+ to Install It$/})).toBeVisible()
 health={installed:false,protocol:3,version:'3.7.0',drift:['browser tools unavailable (ImportError)']}
 await dialog.getByRole('button',{name:'Reconnect'}).click()
 await expect(dialog).toContainText('changed something the browser add-on needs: browser tools unavailable. Add-on')
 await expect(dialog.getByRole('button',{name:/^Ask .+ to Update It$/})).toBeVisible()
 await child.screenshot({path:info.outputPath('off.png'),scale:'css'})
 health=undefined
 await dialog.getByRole('button',{name:'Reconnect'}).click()
 await dialog.getByRole('button',{name:/^Ask .+ to Install It$/}).click()
 await expect(page.locator('#composer')).toHaveValue(new RegExp("^Please install Hermes HQ's browser plugin[\\s\\S]+" + here('from my Mac')))
 expect(server.calls.some(c=>c.method==='prompt.submit')).toBe(false)
})
