import {type WebSocket} from 'ws'
import {expect,test,jasper} from './support/fixture'
import {services} from './support/services'
import {shellRoute} from '../src/shared/shells'

type Auth=typeof globalThis & {terminalUnlocks:number}
test('Terminal separates consent, keeps two tabs through a reconnect, reviews paste and locks on blur',async({hq:{page,app,server,resize}})=>{
 test.setTimeout(190_000)
 const inputs:{session:string;text:string}[]=[]
 const sockets:WebSocket[]=[]
 const sessions:string[]=[]
 const offsets:string[]=[]
 const ended:string[]=[]
 const requests=services(server,({path})=>path==='/api/plugins/hermes-hq-push/status'?{terminal:true,terminalOff:false}:404)
 server.gateway.on('connection',(ws,req)=>{
   if(!req.url?.startsWith(shellRoute))return
   const p=new URL(req.url,'http://localhost').searchParams
   const session=p.get('session')!
   if(req.headers['x-hermes-gateway-ticket']!=='fixture-default'||p.has('ticket')||!/^[a-f0-9]{32}$/.test(session)||!Number(p.get('rows'))||!Number(p.get('cols')))return ws.terminate()
   const offset=p.get('since')!
   sockets.push(ws)
   offsets.push(offset)
   ws.send(JSON.stringify({type:'ready',shell:'/bin/zsh',offset:Number(offset),resumed:sessions.includes(session)}))
   sessions.push(session)
   if(offset==='0')ws.send(Buffer.from('Studio ✨\r\n$ '))
   ws.on('message',(payload,binary)=>{
     if(binary)inputs.push({session,text:payload.toString()})
     else if(JSON.parse(payload.toString()).type==='end')ended.push(session)
   })
 })
 await app.evaluate(({dialog,systemPreferences,BrowserWindow})=>{
   // Playwright sends input directly to Chromium even while macOS is displaying
   // another fixture. Drive native focus loss explicitly below.
   const host=BrowserWindow.getAllWindows()[0]
   const handlers=host.listeners('blur')
   host.removeAllListeners('blur')
   ;(globalThis as typeof globalThis & {leaveTerminal:()=>void}).leaveTerminal=()=>{
     for(const fn of handlers)fn.call(host)
   }
   host.webContents.setBackgroundThrottling(false)
   host.isFocused=()=>true
   host.isVisible=()=>true
   host.isMinimized=()=>false
   ;(globalThis as Auth).terminalUnlocks=0
   dialog.showMessageBoxSync=()=>0
   systemPreferences.canPromptTouchID=()=>true
   systemPreferences.promptTouchID=async()=>{(globalThis as Auth).terminalUnlocks++}
 })
 await jasper(page)
 await page.locator('#composer').fill('Leave these notes here')
 await resize(520,500)
 const menu=page.getByRole('group',{name:'More destinations'})
 const button=(name:string)=>page.getByRole('button',{name,exact:true})
 await button('More').press('Enter')
 await menu.getByRole('button',{name:'Pin Terminal',exact:true}).click()
 await menu.getByRole('button',{name:'Terminal',exact:true}).press('Enter')
 const panel=page.getByRole('main',{name:'Terminal'})
 await button('Enable Terminal').click()
 await expect(button('Enable Terminal')).toBeEnabled()
 expect(sockets).toHaveLength(0)
 await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1})
 await button('Enable Terminal').click()
 await button('Unlock Terminal').click()
 const connected=()=>expect(panel.getByRole('status')).toContainText(/onnected · zsh/,{timeout:25_000})
 await connected()
 await expect(panel.locator('.xterm-rows').first()).toContainText('Studio')
 // Chat checks card support for Jasper. More and Terminal use the gateway's default profile.
 // Chat may also discover GBrain while the fixture switches from the default Bot to Jasper.
 const brainStatus='/api/plugins/hermes-hq-gbrain/status'
 const discovery=requests.filter(q=>q.path===brainStatus)
 for(const call of discovery){
   expect(call.method).toBe('GET')
   expect(['default','jasper']).toContain(call.profile)
 }
 expect(new Set(discovery.map(q=>q.profile)).size).toBe(discovery.length)
 // Bot info asks once whether this gateway can choose a browser profile.
 const browserHealth=['/api/plugins/hermes-hq-browser/health','/api/plugins/dispatch-browser/health']
 const browser=requests.filter(q=>browserHealth.includes(q.path))
 expect(browser.every(q=>q.method==='GET'&&q.profile==='default')).toBe(true)
 // Each return to the window looks again for an add-on installed since. Windows reports more of those returns.
 for(const path of browserHealth)expect(browser.filter(q=>q.path===path).length).toBeLessThanOrEqual(process.platform==='win32'?6:1)
 // More asks for the plugin pages of the Bots in use only once it stays open. Passing through it is
 // usually too quick for that, and a slow Mac asks each Bot once.
 const pages=requests.filter(q=>q.path==='/api/dashboard/plugins')
 expect(pages.every(q=>q.method==='GET'&&['default','jasper'].includes(q.profile))).toBe(true)
 expect(new Set(pages.map(q=>q.profile)).size).toBe(pages.length)
 // Read Replies Aloud follows the gateway's own voice setting, read once for each Bot on screen.
 const voice=requests.filter(q=>q.path==='/api/config')
 expect(voice.every(q=>q.method==='GET'&&['default','jasper'].includes(q.profile))).toBe(true)
 expect(new Set(voice.map(q=>q.profile)).size).toBe(voice.length)
 const terminalRequests=requests.filter(q=>q.path!==brainStatus&&![...browser,...pages,...voice].includes(q))
 expect(terminalRequests.map(q=>[q.profile,q.method,q.path])).toEqual([
   ['jasper','GET','/api/plugins/hermes-hq-push/status'],
   ['default','GET','/api/hermes/update/check'],
   ['default','GET','/api/plugins/hermes-hq-push/status'],
 ])
 expect(terminalRequests[1].query.has('force')).toBe(false)
 await panel.screenshot({path:'test-results/terminal-dark.png',scale:'css'})
 const terminalCommand=async(label:string)=>app.evaluate(({Menu},command)=>{
   const item=Menu.getApplicationMenu()?.items.flatMap(m=>m.submenu?.items??[]).find(i=>i.label===command)
   if(!item || !item.enabled)throw Error('Unavailable terminal command: '+command)
   item.click()
   return item.accelerator
 },label)
 await expect(button('New shell')).toBeEnabled()
 expect(await terminalCommand('New Terminal Tab')).toBe('CmdOrCtrl+T')
 await connected()
 await expect.poll(()=>sessions.length).toBe(2)
 const tabs=panel.locator('.shell-tabs button')
 await expect(tabs.nth(1)).toHaveAttribute('aria-pressed','true')
 expect(await terminalCommand('Previous Tab')).toBe('CmdOrCtrl+Shift+[')
 await expect(tabs.nth(0)).toHaveAttribute('aria-pressed','true')
 expect(await terminalCommand('Next Tab')).toBe('CmdOrCtrl+Shift+]')
 await expect(tabs.nth(1)).toHaveAttribute('aria-pressed','true')
 expect(sessions[0]).not.toEqual(sessions[1])
 const field=panel.locator('.shell-screen:visible textarea')
 await field.focus()
 // Exercise both shortcuts before React can commit the first size change.
 const quickReset=await page.evaluate(async()=>{
   for(const detail of [1,0])window.dispatchEvent(new CustomEvent('hq.terminal.text',{detail}))
   return (await window.hq.call('shells',{action:'inspect'}))?.size
 })
 expect(quickReset).toBe(14)
 await field.press('ControlOrMeta+=')
 const savedSize=()=>page.evaluate(async()=> (await window.hq.call('shells',{action:'inspect'}))?.size)
 await expect.poll(savedSize).toBe(15)
 await expect(page.locator('html')).toHaveAttribute('data-ui-scale','standard')
 await field.press('ControlOrMeta+0')
 await expect.poll(savedSize).toBe(14)
 expect(inputs).toHaveLength(0)
 await field.press('a')
 await expect.poll(()=>inputs).toEqual([{session:sessions[1],text:'a'}])
 await button('Ctrl').click()
 await page.keyboard.press('c')
 await expect.poll(()=>inputs.at(-1)?.text).toEqual('\x03')
 await field.evaluate(el=>{
   const clipboardData=new DataTransfer()
   clipboardData.setData('text/plain','first\nsecond')
   el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,cancelable:true,bubbles:true}))
 })
 await expect(page.getByRole('dialog',{name:'Review paste'})).toBeVisible()
 expect(inputs).toHaveLength(2)
 await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
 await page.screenshot({path:'test-results/terminal-paste-light.png',scale:'css'})
 await button('Paste into shell').click()
 await expect.poll(()=>inputs.at(-1)?.text).toBe('first\rsecond')
 const second=sessions[1]
 sockets[1].terminate()
 await expect.poll(()=>sessions.length,{timeout:25000}).toBe(3)
 expect(sessions[2]).toEqual(second)
 expect(offsets[2]).toBe(String(Buffer.byteLength('Studio ✨\r\n$ ')))
 await connected()
 await page.evaluate(()=>{document.hasFocus=()=>true})
 sockets[2].send(Buffer.from('\x1b]52;c;'+Buffer.from('copy this selection').toString('base64')+'\x07'))
 await button('Review copy').click()
 const copy=page.getByRole('dialog',{name:'Review copy'})
 await expect(copy.getByLabel('Text to copy')).toHaveValue('copy this selection')
 await copy.getByRole('button',{name:'Cancel'}).click()
 await expect(button('Review copy')).toHaveCount(0)
 await button('Shell settings').click()
 const settings=page.getByRole('dialog',{name:'Shell settings'})
 await button('Move left').click()
 await expect(button('Move left')).toBeDisabled()
 await expect(button('Move right')).toBeEnabled()
 await settings.getByLabel('Tab name').fill('Drafts')
 await settings.getByLabel('Text size').selectOption({label:'16'})
 await settings.getByLabel('Font',{exact:true}).selectOption({label:'Hack Nerd Font'})
 await button('Done').click()
 await expect(button('Drafts')).toHaveAttribute('aria-pressed','true')
 await panel.screenshot({path:'test-results/terminal-light.png',scale:'css'})
 await app.evaluate(()=>{(globalThis as typeof globalThis & {leaveTerminal:()=>void}).leaveTerminal()})
 await expect(button('Unlock Terminal')).toBeVisible()
 await expect(page.locator('.xterm')).toHaveCount(0)
 await expect(button('Drafts')).toHaveCount(0)
 expect(ended).toEqual([])
 await button('Unlock Terminal').click()
 await expect.poll(()=>sessions.length,{timeout:25000}).toBe(5)
 await connected()
 expect(sessions.slice(3).sort()).toEqual([sessions[0],second].sort())
 expect(offsets.slice(3)).toEqual(['0','0'])
 expect(await app.evaluate(()=>(globalThis as Auth).terminalUnlocks)).toBe(2)
 await button('Shell settings').click()
 await button('End shell…').click()
 await page.keyboard.press('Escape')
 expect(ended).toEqual([])
 await button('Shell settings').click()
 await button('End shell…').click()
 await button('End shell').click()
 await expect.poll(()=>ended).toEqual([second])
 await expect(button('Shell 1')).toHaveAttribute('aria-pressed','true')
 await button('Chat').click()
 await expect(page.locator('#composer')).toHaveValue('Leave these notes here')
 await button('Search').click()
 const search=page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
 await search.fill('Terminal')
 await search.press('Enter')
 await button('Unlock Terminal').click()
 await connected()
 expect(sessions[5]).toEqual(sessions[0])
 expect(ended).toEqual([second])
})

