import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'
import { services } from './support/services'


for (const sourceSync of [true, false]) test(sourceSync
  ? 'linked Jasper B reads B only, sends one real add-on silent read, preserves A badges and withdraws B on blur'
  : 'linked Jasper B keeps viewing on B while its own disabled session sync prevents read CAS',async({hq},info)=>{
  test.setTimeout(120000)
  test.skip(!process.env.HQ_PUSH_FIXTURE_SOURCE,'Requires the real push add-on contract fixture')
  const {app,page,server,resize}=hq
  const studio=new Fixture()
  const activity=Number(studio.threads.get('jasper-main')!.at(-1)!.timestamp)
  const root=mkdtempSync(join(tmpdir(),'hq-owner-read-'))
  const sent:{device:string;payload:{aps:object;dispatch:{kind:string;profile:string;session:string}}}[]=[]
  const plugin=(q:object)=>{
    const result=spawnSync(process.env.HQ_PYTHON||'python3',['tests/support/push-addon.py',root,JSON.stringify(q)],{
      encoding:'utf8',env:{...process.env,HOME:root,HERMES_HOME:root,HERMES_HQ_PUSH_DATA_DIR:root},
    })
    if(result.status!==0)throw Error(result.stderr)
    const data=JSON.parse(result.stdout);sent.push(...data.sent);return data.result
  }
  const calls:{path:string;method:string;body:Record<string,unknown>}[]=[]
  let read=false
  const relay=createServer(async(req,res)=>{
    try {
      let text='';for await(const chunk of req)text+=chunk
      const body=text?JSON.parse(text):{}
      const path=new URL(req.url!,'http://fixture.invalid').pathname
      calls.push({path,method:req.method!,body})
      let result:unknown
      if(path.includes('/viewing/'))result=plugin({method:req.method,body,device:path.split('/').at(-1)})
      else if(path==='/api/sessions/jasper-main') {
        if(req.method==='PATCH'){read=true;result={ok:true,session_id:'jasper-main'}}
        else result={id:'jasper-main',profile:'jasper',last_active:activity,last_read_at:read?activity:0,runtime_revision:1,runtime_generation:1}
      } else {res.writeHead(404).end();return}
      res.setHeader('content-type','application/json');res.end(JSON.stringify(result))
    } catch(error){res.writeHead(500).end(String(error))}
  }).listen(0,'127.0.0.1')
  await once(relay,'listening')
  const address=relay.address() as {port:number}
  try {
    plugin({method:'seed'})
    const local=services(server,()=>404)
    await app.evaluate(()=>{(globalThis as typeof globalThis & {ownerFixtureFetch:typeof fetch}).ownerFixtureFetch=globalThis.fetch})
    await installStudio(app,studio)
    await app.evaluate((_,{base,port})=>{
      const previous=globalThis.fetch
      globalThis.fetch=(input,init)=>{
        const u=new URL(input instanceof Request?input.url:input)
        if(u.origin===base&&(u.pathname.includes('/viewing/')||u.pathname.startsWith('/api/sessions/')))
          return fetchRelay('http://127.0.0.1:'+port+u.pathname+u.search,init)
        return previous(input,init)
      }
      const fetchRelay=(globalThis as typeof globalThis & {ownerFixtureFetch:typeof fetch}).ownerFixtureFetch
      ;(globalThis as typeof globalThis & {studioAttempts:number}).studioAttempts=1
    },{base,port:address.port})
    // installStudio's fake fetch only accepts Studio. The relay uses the native
    // fetch saved by the fixture below, never the Internet.
    await jasper(page)
    await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('hq.settings')||'{}');p.unread=['scout'];p.interfaceStyle={...p.interfaceStyle,scale:'largest'};localStorage.setItem('hq.settings',JSON.stringify(p))})
    await page.reload();await jasper(page)
    await page.evaluate(address=>window.hq.call('gatewayAdd',{address,name:'Gateway B'}),base)
    await expect.poll(()=>app.windows().length).toBe(2)
    const remote=app.windows().find(w=>w!==page)!
    await jasper(remote)
    await remote.evaluate(sourceSync=>{const p=JSON.parse(localStorage.getItem('hq.settings')||'{}');p.synced=sourceSync?['sessions']:[];p.unread=['jasper'];p.seen={jasper:0};localStorage.setItem('hq.settings',JSON.stringify(p))},sourceSync)
    await remote.reload();await jasper(remote)
    // Finish B's ordinary setup read before creating the unread test interval.
    if (sourceSync) await expect.poll(()=>read).toBe(true)
    const b=await remote.evaluate(async()=> (await window.hq.call('gatewayList',undefined)).active)
    const quiet=await app.evaluate(({BrowserWindow})=>({loaded:!!process.env.Q_ELECTRON_QUIET_LOADED,
      windows:BrowserWindow.getAllWindows().map(w=>({opacity:w.getOpacity(),focusable:w.isFocusable(),focused:w.isFocused()}))}))
    if(quiet.loaded)expect(quiet.windows).toEqual([{opacity:0,focusable:false,focused:false},{opacity:0,focusable:false,focused:false}])
    await page.getByRole('button',{name:'Search',exact:true}).click()
    const search=page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
    await search.fill('Add Bots from gateways');await search.press('Enter')
    const picker=page.getByRole('dialog',{name:'Add Bots from gateways'})
    await picker.getByRole('switch',{name:/Jasper.*Gateway B/}).click()
    await page.getByRole('button',{name:'Done',exact:true}).click()
    await page.getByTitle('Jasper · @jasper · Gateway B',{exact:true}).click()
    await expect(page.locator('dialog.linked-chat').getByRole('textbox',{name:'Message Jasper'})).toBeEnabled()
    // Compare the reading interval, not host-chat selection during setup.
    // Opening the host Bot is setup, and its settings save is debounced. Flush
    // through the production lifecycle hook on BOTH sides of the interval:
    // otherwise a delayed setup save looks like a cross-owner read.
    const snapshot=()=>page.evaluate(()=>{
      window.dispatchEvent(new Event('beforeunload'))
      return JSON.parse(localStorage.getItem('hq.settings')||'{}')
    })
    const before=await snapshot()
    read=false
    const setupPatchCount=calls.filter(c=>c.method==='PATCH').length
    expect(before.unread).toContain('scout')
    const badgeBefore=await page.evaluate(async()=> (await window.hq.call('gatewayDirectory',{refresh:false})).find(s=>s.id==='')!.bots)
    expect(badgeBefore.find(bot=>bot.profile==='scout')?.unread).toBe(1)
    // Controlled fixture focus starts only after B covers A; it never activates
    // a real Mac window and cannot accidentally report the host conversation.
    await page.evaluate(()=>{document.hasFocus=()=>true})
    const host=await app.browserWindow(page)
    await app.evaluate(({BrowserWindow,powerMonitor})=>{
      powerMonitor.getSystemIdleState = () => 'active'
      powerMonitor.emit('user-did-become-active')
      BrowserWindow.getAllWindows().forEach(w=>{w.isFocused=()=>false;w.emit('blur')})
    })
    await host.evaluate(w=>{w.isFocused=()=>true;w.emit('focus')})
    await expect.poll(()=>calls.filter(c=>c.method==='PUT').length).toBeGreaterThan(0)
    await expect.poll(()=>calls.filter(c=>c.method==='PATCH').length-setupPatchCount).toBe(sourceSync ? 1 : 0)
    await expect.poll(()=>sent.filter(s=>s.payload.dispatch.kind==='read').length).toBe(1)
    expect(sent.find(s=>s.payload.dispatch.kind==='read')!.payload).toMatchObject({aps:{'content-available':1},dispatch:{kind:'read',session:'jasper-main',profile:'jasper'}})
    expect(local.filter(c=>c.method==='PATCH'||c.path.includes('/viewing/'))).toEqual([])
    const after=await snapshot()
    const badgeAfter=await page.evaluate(async()=> (await window.hq.call('gatewayDirectory',{refresh:false})).find(s=>s.id==='')!.bots)
    const proof=()=>JSON.stringify({before:{seen:before.seen,unread:before.unread,bots:badgeBefore},after:{seen:after.seen,unread:after.unread,bots:badgeAfter},aWrites:local.filter(c=>c.method==='PATCH'||c.path.includes('/viewing/')),bCalls:calls.slice(),silentReads:sent.filter(s=>s.payload.dispatch.kind==='read')},null,2)
    expect(after.unread).toEqual(before.unread);expect(after.seen).toEqual(before.seen)
    expect(badgeAfter).toEqual(badgeBefore)
    const put=calls.find(c=>c.method==='PUT')!
    expect(put.body).toEqual({session:'jasper-main',profile:'jasper',ttl:45})
    expect(calls.some(c=>c.method==='DELETE'&&c.path===put.path)).toBe(false)
    await page.evaluate(()=>{document.hasFocus=()=>false;window.dispatchEvent(new Event('blur'))})
    await host.evaluate(w=>{w.isFocused=()=>false;w.emit('blur')})
    await expect.poll(()=>calls.some(c=>c.method==='DELETE'&&c.path===put.path)).toBe(true)
    writeFileSync(info.outputPath('owner-read-proof.json'),proof())
    await info.attach('owner-read-proof',{path:info.outputPath('owner-read-proof.json'),contentType:'application/json'})
    expect(app.windows()).toHaveLength(2)
    await resize(520,500)
    for(const colorScheme of ['light','dark'] as const){await page.emulateMedia({colorScheme,reducedMotion:'reduce'});await page.screenshot({path:info.outputPath('owner-read-'+colorScheme+'.png')})}
    await info.attach('owner-read-requests',{body:JSON.stringify({owner:b,calls,sent}),contentType:'application/json'})
  } finally {
    for(const socket of studio.gateway.clients)socket.terminate()
    studio.gateway.close();relay.close();rmSync(root,{recursive:true,force:true})
  }
})
