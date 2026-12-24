import {expect,test} from './support/fixture'
import {services} from './support/services'
import {settingsGateway} from './support/settings-gateway'
import {base} from './support/studio'
import {shellRoute} from '../src/shared/shells'

test('a Terminal tab opens on another saved gateway from this one',async({hq})=>{
 test.setTimeout(120_000)
 const {page,app,server,resize}=hq
 services(server,({path})=>path==='/api/plugins/hermes-hq-push/status'?{terminal:true,terminalOff:false}:404)
 const typed:{on:string;text:string}[]=[]
 const serve=(gateway:typeof server.gateway,on:string)=>gateway.on('connection',(ws,req)=>{
   if(!req.url?.startsWith(shellRoute))return
   ws.send(JSON.stringify({type:'ready',shell:'/bin/zsh',offset:0,resumed:false}))
   ws.send(Buffer.from('Welcome to '+on+'\r\n$ '))
   ws.on('message',(data,binary)=>{if(binary)typed.push({on,text:data.toString()})})
 })
 serve(server.gateway,'this Mac')
 await settingsGateway(hq,async(app,studio)=>{
   serve(studio.gateway,'Studio')
   const address=studio.gateway.address()
   if(!address||typeof address==='string')throw Error('Missing Studio test socket')
   await app.evaluate(({dialog,systemPreferences},{base,port,shellRoute})=>{
     const next=globalThis.fetch
     globalThis.fetch=async(input,init)=>{
       const url=new URL(input instanceof Request?input.url:input)
       return url.origin===base&&url.pathname==='/api/plugins/hermes-hq-push/status'
         ?Response.json({terminal:true,terminalOff:false}):next(input,init)
     }
     // The shell socket dials Studio over TLS. Send only that one to the fixture.
     const {createRequire}=process.getBuiltinModule('node:module')
     const load=createRequire(process.execPath)
     const https=load('node:https'),http=load('node:http'),net=load('node:net')
     const secure=https.request
     https.request=(...args:unknown[])=>{
       const options=args[0] as {host?:string;path?:string}
       if(options?.host!==new URL(base).hostname||!options.path?.startsWith(shellRoute))return secure(...args)
       return http.request({...options,protocol:'http:',agent:undefined,host:'127.0.0.1',port,createConnection:()=>net.connect(port,'127.0.0.1')},...args.slice(1))
     }
     dialog.showMessageBoxSync=(...args:unknown[])=>{
       const {message}=args.at(-1) as {message:string}
       ;(globalThis as typeof globalThis & {asked:string[]}).asked.push(message)
       return 1
     }
     ;(globalThis as typeof globalThis & {asked:string[]}).asked=[]
     systemPreferences.canPromptTouchID=()=>true
     systemPreferences.promptTouchID=async()=>{}
   },{base,port:address.port,shellRoute})
 },async()=>{
   await app.evaluate(({BrowserWindow})=>{
     for(const win of BrowserWindow.getAllWindows()){
       win.removeAllListeners('blur')
       win.isFocused=()=>true
       win.isVisible=()=>true
       win.isMinimized=()=>false
       win.webContents.setBackgroundThrottling(false)
     }
   })
   await resize(520,500)
   const button=(name:string)=>page.getByRole('button',{name,exact:true})
   await button('More').press('Enter')
   await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Terminal',exact:true}).press('Enter')
   await button('Enable Terminal').click()
   await button('Unlock Terminal').click()
   const panel=page.getByRole('main',{name:'Terminal'})
   const connected=()=>expect(panel.getByRole('status')).toContainText(/onnected · zsh/,{timeout:25_000})
   await connected()
   await button('New Tab On').click()
   await page.getByRole('menuitem',{name:'Studio',exact:true}).click()
   const tabs=panel.locator('.shell-tabs button')
   await expect(tabs).toHaveText(['Shell 1','Shell 2 · Studio'])
   await connected()
   await expect(panel.locator('.shell-status .ellipsis')).toHaveText('Studio')
   await expect(panel.locator('.xterm-rows:visible')).toContainText('Welcome to Studio')
   expect(await app.evaluate(()=>(globalThis as typeof globalThis & {asked:string[]}).asked)).toEqual([
     'Allow Terminal on Local Hermes?','Allow Terminal on Studio?',
   ])
   await panel.locator('.shell-screen:visible textarea').press('a')
   await expect.poll(()=>typed).toEqual([{on:'Studio',text:'a'}])
   await page.screenshot({path:'test-results/terminal-machines.png',scale:'css'})
 })
})
