import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'
import type { ElectronApplication, Page } from '@playwright/test'

async function open(app:ElectronApplication,page:Page) {
  await app.evaluate(({Menu})=>{
    const item=Menu.getApplicationMenu()!.items.flatMap(x=>x.submenu?.items??[]).find(x=>x.label==='Search Sessions…')
    if(!item?.enabled)throw Error('Sessions should be available')
    item.click()
  })
  const list=page.getByRole('main',{name:'Sessions'})
  const field=list.getByRole('searchbox',{name:'Search all chats'})
  await expect(field).toBeFocused()
  return {field,list}
}

test('message search shows only visible matches in their Bot, restores the query and leaves saved previews alone',async({
  hq:{app,page,server,resize},
},info)=>{
  const include=(sid:string,title:string)=>{
    server.threads.set(sid,[{role:'assistant',text:'Conversation '+sid,row_id:1}])
    server.titles.set(sid,title)
    server.sessionPreviews.set(sid,'Ordinary saved preview')
  }
  include('atlas-green','Palette notes')
  include('jasper-blue','Palette notes')
  include('jasper-live','Live comments')
  include('jasper-hidden','Private automation')
  include('jasper-job','Nightly office run')
  include('jasper-other','Another profile')
  include('jasper-archived','Closed project')
  server.hiddenGroupSessions.add('jasper-hidden')
  server.archivedSessions.add('jasper-archived')
  server.liveSessions.add('jasper-live')
  server.sessionSources.set('jasper-job','cron')
  const hit=(session_id:string,profile:string,label:string)=>({
    profile,session_id,snippet:label+' >>>hazel<<< sample.\n@file:internal-path',
    role:'assistant',title:'Ignore the gateway search title',
  })
  const calls=services(server,({path,query,profile})=>{
    if(path.endsWith('/messages')){
      const id=path.split('/')[3]
      const label = { 'atlas-green':'Green', 'jasper-blue':'Blue', 'jasper-live':'Live', 'jasper-archived':'Archived', 'jasper-job':'Nightly' }[id]
      return {profile,session_id:id,messages:[{role:'assistant',content:label+' hazel sample.\n@file:internal-path'}]}
    }
    if(path!=='/api/sessions/search')return 404
    if(query.get('q')!=='hazel')return {results:[]}
    return {results:profile==='atlas'?[hit('atlas-green',profile,'Green')]:profile==='jasper'?[
      hit('jasper-blue',profile,'Blue'),hit('jasper-blue',profile,'Duplicate'),
      hit('jasper-live',profile,'Live'),hit('jasper-other','atlas','Wrong'),
      hit('jasper-hidden',profile,'Hidden'),hit('jasper-job',profile,'Nightly'),
      hit('jasper-archived',profile,'Archived'),hit('jasper-deleted',profile,'Gone'),
    ]:[]}
  })
  await jasper(page)
  const draft=page.locator('#composer')
  await draft.fill('A note for Jasper')
  const {list,field}=await open(app,page)
  // Return would open the first match. The search runs on its own.
  await field.fill('hazel')
  const rows=list.locator('.session-conversation')
  await expect(rows).toHaveCount(3)
  await expect(list.locator('mark')).toHaveText(['hazel','hazel','hazel'])
  await expect(list).not.toContainText(/internal-path|>>>|<<<|Duplicate|Wrong|Hidden|Nightly|Archived sample|Gone|Ignore the gateway/)
  for(const profile of ['jasper','atlas']){
    expect(calls.filter(c=>c.path==='/api/sessions/search'&&c.profile===profile&&c.query.get('q')==='hazel')).toHaveLength(1)
  }
  for(const colorScheme of ['light','dark'] as const){
    await resize(colorScheme==='dark'?520:1280,colorScheme==='dark'?500:800)
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
    await expect(rows.filter({hasText:'Green hazel'})).toContainText('Atlas')
    expect(await list.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({path:info.outputPath('search-'+colorScheme+'.png'),scale:'css'})
  }
  await rows.filter({hasText:'Green hazel'}).press('Enter')
  await expect(page.locator('.chat .bubble').last()).toHaveText('Conversation atlas-green')
  await open(app,page)
  await expect(field).toHaveValue('hazel')
  await expect(rows).toHaveCount(3)
  await field.fill('')
  await expect(list.locator('mark')).toHaveCount(0)
  await expect(rows.filter({hasText:'Palette notes'})).toHaveCount(2)
  await expect(rows.filter({hasText:'Palette notes'}).first()).toContainText('Ordinary saved preview')
  await page.keyboard.press('Escape')
  await resize(1280,800)
  await page.getByTitle('Jasper',{exact:true}).click()
  await expect(draft).toHaveValue('A note for Jasper')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('an older search cannot replace a later match and a missing index leaves title search and retry usable',async({
  hq:{app,page,server},
})=>{
  for(const id of ['jasper-shelf','jasper-finish']){
    server.threads.set(id,[{role:'assistant',text:'Bookmarks',row_id:1}])
    server.titles.set(id,id==='jasper-shelf'?'Studio shelves':'Copper finish')
  }
  let release!:()=>void
  const first=new Promise<void>(resolve=>{release=resolve})
  let requested=false,returned=false,available=false
  services(server,async({path,query,profile})=>{
    if(path.endsWith('/messages')){
      const id=path.split('/')[3]
      return {profile,session_id:id,messages:[{role:'assistant',content:id==='jasper-shelf'?'A pine table':'Use varnish samples. Use copper samples.'}]}
    }
    if(path!=='/api/sessions/search')return 404
    if(profile!=='jasper')return {results:[]}
    const word=query.get('q')
    if(word==='pine'){
      requested=true
      await first
      returned=true
      return {results:[{session_id:'jasper-shelf',snippet:'A >>>pine<<< table'}]}
    }
    if(word==='copper'&&!available)return 404
    return {results:[{session_id:'jasper-finish',snippet:'Use >>>'+word+'<<< samples.'}]}
  })
  await jasper(page)
  const {list,field}=await open(app,page)
  try{
    await field.fill('pine')
    await expect.poll(()=>requested).toBe(true)
    await field.fill('varnish')
    await expect(list.locator('mark')).toHaveText('varnish')
  }finally{release()}
  await expect.poll(()=>returned).toBe(true)
  await page.evaluate(()=>window.hq.call('sessions',{profile:'jasper',scope:'live'}))
  await expect(list.locator('mark')).toHaveText('varnish')
  await expect(list).not.toContainText('pine table')
  await field.fill('copper')
  await expect(list.getByText(/couldn’t search message text/)).toBeVisible()
  await expect(list.locator('.session-conversation')).toHaveText(/Copper finish/)
  await expect(list.locator('mark')).toHaveCount(0)
  available=true
  await list.getByRole('button',{name:'Refresh list'}).press('Enter')
  await expect(list.locator('mark')).toHaveText('copper')
  await expect(list.getByText(/couldn’t search message text/)).toHaveCount(0)
})
