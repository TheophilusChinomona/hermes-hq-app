import {test,expect,jasper,type Fixture} from './support/fixture'
import type {Page} from '@playwright/test'
import { services } from './support/services'
import { fakeInput } from './support/fake-input'

const room_id='fixture-book'
const row=(page:Page)=>page.getByTitle('Book club',{exact:true})
const members=[{profile:'default',member_id:'seat-a',handle:'hermes',display_name:'HQ'},
 {profile:'jasper',member_id:'seat-b',handle:'jasper',display_name:'Jasper'}]
function approval(id:string){
 return {kind:'approval',task_id:'task-'+id,member_id:'seat-b',execution_generation:3,
 approval:{prompt_id:id,description:'Read the sample '+id+'?',command:'Read notes '+id,choices:['once','deny']}}
}
async function seed(page:Page,server:Fixture,actions:unknown[]=[]){
 await jasper(page)
 const room={room_id,members,name:'Book club',revision:2,latest_seq:0,updated_at:Date.now()/1000-40}
 const driver={routing_modes:['everyone','auto','lead'],pending_actions:actions,working:false,blocked:false}
 server.rooms.push(room)
 server.roomLogs.set(room_id,[])
 server.roomDrivers.set(room_id,driver)
 const refresh=()=>server.send('default','','groups.changed',{room_ids:[room_id]})
 refresh()
 await expect(row(page)).toBeVisible({timeout:30000})
 return {room,driver,refresh}
}
async function menu(page:Page,name:string){
 await row(page).click({button:'right'})
 await page.getByRole('menuitem',{name,exact:true}).click()
}
test('a covered group receives one notification from its existing history delta', async ({
  hq: { app, page, server },
}) => {
  await app.evaluate(({ Notification }) => {
    const alerts: string[] = []
    Reflect.set(globalThis, 'groupNotices', alerts)
    Notification.isSupported = () => true
    Notification.prototype.show = function () { alerts.push(this.title) }
  })
  const { room, refresh } = await seed(page, server)
  await row(page).click()
  await expect(page.locator('.chat-name')).toHaveText('Book club')
  await expect.poll(() => server.calls.some(c => c.method === 'groups.state')).toBe(true)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const logs = () => server.calls.filter(c => c.method === 'groups.log').length
  const before = logs()
  server.roomLogs.get(room_id)!.push({
    kind: 'message.member', seq: ++room.latest_seq, event_id: 'private-event',
    actor: { kind: 'member', id: 'seat-b', profile: 'jasper' },
    payload: { text: 'Friday agenda' }, created_at: Date.now() / 1000,
  })
  refresh()
  const notices = () => app.evaluate(() => Reflect.get(globalThis, 'groupNotices'))
  await expect.poll(notices).toEqual(['Book club'])
  const previous = server.calls.length
  refresh()
  await expect.poll(() => server.calls.slice(previous).some(c => c.method === 'groups.state')).toBe(true)
  expect(await notices()).toEqual(['Book club'])
  expect(logs()).toBe(before + 1)
})

test('native minimize suspends group and preview polling even if Chromium says visible', async ({
  hq: { app, page, server },
}) => {
  await page.clock.install()
  await page.reload()
  const { driver } = await seed(page, server)
  await row(page).click()
  await page.locator('#composer').fill('Hold this group draft')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true })
    document.addEventListener('hq-window-visibility', () => {
      const root = document.documentElement
      root.dataset.changes = String(Number(root.dataset.changes || 0) + 1)
    })
  })
  const win = await app.browserWindow(page)
  try {
    await win.evaluate(w => w.minimize())
    await expect(page.locator('html')).toHaveAttribute('data-changes', '1', { timeout: 13_000 })
    const start = server.calls.length
    await page.clock.fastForward(135_000)
    await page.evaluate(() => window.hq.rpc('default', 'model.options', {}))
    expect(server.calls.slice(start).filter(c =>
      ['profiles.list', 'groups.list', 'groups.state', 'groups.log'].includes(c.method))).toEqual([])
    driver.pending_actions = [approval('restored')]
  } finally {
    await win.evaluate(w => { w.restore(); w.show(); w.focus() })
    await win.dispose()
  }
  await expect(page.getByRole('group', { name: 'Group requests' })).toContainText('Read notes restored')
  await expect(page.locator('#composer')).toHaveValue('Hold this group draft')
  expect(server.calls.some(c => c.method === 'approval.respond')).toBe(false)
})

test('group approval follows the exact request, notices changes, handles remote settlement and continues a bounded discussion once', async({hq:{page,server,resize}})=>{
 const {room,driver,refresh}=await seed(page,server,[approval('one'),approval('two')])
 await row(page).click()
 const prompt=page.getByRole('group',{name:'Group requests'})
 const click=(name:string)=>prompt.getByRole('button',{name,exact:true}).click()
 await expect(prompt).toContainText('Read notes one')
 await page.locator('#composer').fill('Keep this draft')
 await resize(520,500)
 await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
 await click('Next request · 2')
 await expect(prompt).toContainText('Read notes two')
 await page.screenshot({path:'test-results/room-review.png',scale:'css'})
 await click('Allow once')
 await expect.poll(()=>server.calls.filter(c=>c.method==='groups.approve')).toMatchObject([
   {profile:'default',params:{room_id,task_id:'task-two',member_id:'seat-b',execution_generation:3,request_id:'two',choice:'once'}}
 ])
 await expect(prompt).toContainText('Read notes one')
 driver.pending_actions=[approval('new')]
 await click('Deny')
 await expect(prompt).toContainText('Read notes new')
 expect(server.calls.filter(c=>c.method==='groups.approve')).toHaveLength(1)
 driver.pending_actions=[]
 room.latest_seq=1
 server.roomLogs.get(room_id)!.push({kind:'room.activity',actor:{kind:'gateway',id:'worker'},payload:{status:'bounded',discussion_event_id:'chapter'},event_id:'hold',seq:1,created_at:Date.now()/1000})
 refresh()
 await expect(prompt.getByRole('button',{name:'Continue discussion'})).toBeVisible({timeout:30000})
 await click('Continue discussion')
 await expect(prompt).toHaveCount(0)
 expect(server.calls.filter(c=>c.method==='groups.continue')).toMatchObject([{params:{room_id,discussion_event_id:'chapter'}}])
 await expect(page.locator('#composer')).toHaveValue('Keep this draft')
})
test('review group context, member-wide policy and disband conditions without switching the active conversation',async({hq:{page,server,resize}})=>{
 const {room}=await seed(page,server)
 await page.locator('#composer').fill('Other conversation')
 await menu(page,'Group info')
 const dialog=page.getByRole('dialog',{name:'Group info'})
 const save=dialog.getByRole('button',{name:'Save group info'})
 await resize(520,500)
 await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
 await dialog.getByLabel('Purpose').fill('  Review    chapter  two ')
 await dialog.getByLabel('Shared notes').fill('🎨'.repeat(1025))
 await expect(save).toBeDisabled()
 await dialog.getByLabel('Shared notes').fill('Check the sketches.')
 await dialog.getByLabel('Who replies').selectOption('lead')
 await dialog.getByLabel('Lead Bot').selectOption('seat-b')
 await dialog.screenshot({path:'test-results/group-info.png',scale:'css'})
 await save.press('Enter')
 await expect.poll(()=>server.roomContexts.get(room_id)).toMatchObject({purpose:'Review chapter two',notes:'Check the sketches.',routing:'lead',lead_member_id:'seat-b'})
 await dialog.locator('summary').filter({hasText:'@jasper'}).click()
 await dialog.getByLabel('Approvals for Jasper').selectOption('smart')
 await expect(dialog).toContainText('every chat with Jasper')
 expect(server.calls.filter(c=>c.method==='config.set')).toHaveLength(0)
 await dialog.getByRole('button',{name:'Apply to Jasper'}).press('Enter')
 await expect.poll(()=>server.groupModes.get('jasper')).toBe('smart')
 expect(server.groupModes.has('default')).toBe(false)
 await dialog.locator('summary').filter({hasText:'Disband group'}).click()
 const close=dialog.getByRole('button',{name:'Disband group',exact:true})
 await expect(close).toBeDisabled()
 await dialog.getByLabel('Type Book club to confirm').fill('Book club')
 room.revision++
 await close.click()
 await expect(dialog).toContainText('This group changed')
 expect(server.calls.filter(c=>c.method==='groups.disband')).toHaveLength(0)
 await dialog.getByRole('button',{name:'Reload group info'}).click()
 await expect(dialog.getByRole('alert')).toHaveCount(0)
 await dialog.locator('summary').filter({hasText:'Disband group'}).click()
 await expect(dialog.getByLabel('Type Book club to confirm')).toHaveValue('')
 await expect(close).toBeDisabled()
 await dialog.getByLabel('Type Book club to confirm').fill('Book club')
 await close.click()
 await expect(dialog).toHaveCount(0)
 await expect(page.locator('#composer')).toHaveValue('Other conversation')
 expect(server.calls.filter(c=>c.method==='groups.disband')).toHaveLength(1)
 await expect.poll(()=>server.rooms).toHaveLength(0)
})
test('group pins and sections survive gateway refresh and restart, a draft prevents disbanding',async({hq:{page,server}})=>{
 const {refresh}=await seed(page,server)
 await menu(page,'Pin group')
 const pin=page.locator('.pin-grid').getByTitle('Book club',{exact:true})
 await expect(pin).toBeVisible()
 refresh()
 await pin.click()
 await page.locator('#composer').fill('Group draft')
 await page.reload()
 await expect(pin).toBeVisible({timeout:30000})
 await expect(page.locator('#composer')).toHaveValue('Group draft')
 await menu(page,'Group info')
 const dialog=page.getByRole('dialog',{name:'Group info'})
 await dialog.locator('summary').filter({hasText:'Disband group'}).click()
 await expect(dialog).toContainText('clear the group draft first')
 await expect(dialog.getByRole('button',{name:'Disband group',exact:true})).toHaveCount(0)
 await page.keyboard.press('Escape')
 await pin.click({button:'right'})
 await page.getByRole('menuitem',{name:'Move to section',exact:true}).press('ArrowRight')
 await page.getByRole('menuitem',{name:'New section',exact:true}).click()
 await page.locator('dialog input').fill('Club projects')
 await page.locator('dialog .primary').click()
 await expect(page.locator('dialog input')).toHaveCount(0)
 // As on the iPhone, a filed group keeps its pin. The section is where unpinning puts it.
 await expect(pin).toBeVisible()
 await page.reload()
 await expect(pin).toBeVisible({timeout:30000})
 await pin.click({button:'right'})
 await page.getByRole('menuitem',{name:'Unpin group',exact:true}).click()
 await expect(pin).toHaveCount(0)
 await expect(page.locator('.sidebar')).toContainText('Club projects')
 await expect(page.locator('#bot-list .bot-group').filter({hasText:'Club projects'}).locator('[data-profile="room:'+room_id+'"]')).toBeVisible()
 await expect(row(page)).toBeVisible()
 expect(server.calls.some(c=>c.method==='profiles.configure'&&c.params.name?.startsWith('room:'))).toBe(false)
})

test('a group is discoverable from a member, feedback is local and only one stop reaches the gateway', async({hq:{page,server,resize}})=>{
 await resize(1400,850)
 const {room,driver,refresh}=await seed(page,server)
 server.roomLogs.get(room_id)!.push({kind:'turn.settled',event_id:'passed',seq:1,created_at:Date.now()/1000,actor:{kind:'gateway',id:'service'},payload:{member_id:'seat-b',passed:true}})
 room.latest_seq=1
 refresh()
 await page.locator('.inspector').getByRole('button',{name:'Book club'}).click()
 const dialog=page.getByRole('dialog',{name:'Group info'})
 await dialog.locator('summary').filter({hasText:'Activity'}).click()
 await expect(dialog).toContainText('Jasper passed')
 await dialog.locator('summary').filter({hasText:'Name and photo'}).click()
 const image=await page.evaluate(()=>{
   const c=document.createElement('canvas')
   c.width=20;c.height=25
   c.getContext('2d')!.fillRect(0,0,20,20)
   return c.toDataURL().split(',')[1]
 })
 await dialog.locator('input[type=file]').setInputFiles({name:'Studio.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
 await expect(dialog.locator('img.face.photo')).toHaveCount(1)
 await dialog.getByRole('button',{name:'Save name and photo'}).click()
 await expect(row(page).locator('img.face.photo')).toHaveCount(1)
 expect(server.avatars.size).toBe(0)
 expect(JSON.stringify(server.calls)).not.toContain('base64,')
 await dialog.getByRole('button',{name:'Open chat'}).click()
 // The open chat is saved a moment after it shows. A slow PC could reload before that and return to Jasper.
 const club=page.getByRole('main',{name:'Chat with Book club'})
 await expect(club).toBeVisible()
 await page.waitForTimeout(1000)
 await page.reload()
 await expect(row(page).locator('img.face.photo')).toHaveCount(1,{timeout:30000})
 await expect(club).toBeVisible()
 const input=page.locator('#composer')
 await input.pressSequentially('@jas')
 await expect(page.getByRole('option',{name:/Jasper/})).toBeVisible()
 await input.press('Tab')
 await expect(input).toHaveValue('@jasper ')
 await input.pressSequentially('Share notes')
 await input.press('Enter')
 await expect.poll(()=>server.calls.find(c=>c.method==='groups.send')?.params.payload.text).toBe('@jasper Share notes')
 driver.working=true
 refresh()
 const stop=page.getByRole('button',{name:'Stop reply'})
 await expect(stop).toBeVisible({timeout:30000})
 await stop.evaluate(b=>{(b as HTMLElement).click();(b as HTMLElement).click()})
 await expect(stop).toHaveCount(0,{timeout:20000})
 expect(server.calls.filter(c=>c.method==='groups.stop')).toMatchObject([{profile:'default',params:{room_id}}])
})

test('timed and permanent room mutes survive reload without muting a member or discarding the draft',async({hq:{page,server}})=>{
  await seed(page,server)
  await page.locator('#composer').fill('Member draft')
  const item=(name:string)=>page.getByRole('menuitem',{name,exact:true})
  const mute=async(label:string,choice:string)=>{
    await row(page).click({button:'right'})
    await item(label).press('ArrowRight')
    await item(choice).press('Enter')
  }
  const room='room:'+room_id
  const prefs=()=>page.evaluate(()=>{
    const p=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    return { muted:p.muted??[], timed:p.muteUntil??{} }
  })
  const start=Date.now()
  await mute('Mute group','Eight hours')
  await expect.poll(async()=> (await prefs()).timed[room]).toBeGreaterThanOrEqual(start+8*3600000-1000)
  expect((await prefs()).timed[room]).toBeLessThanOrEqual(Date.now()+8*3600000+1000)
  await page.reload()
  await expect(row(page)).toBeVisible()
  await page.getByTitle('Jasper',{exact:true}).click({button:'right'})
  await expect(item('Mute Bot')).toBeVisible()
  await expect(item('Unmute')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await mute('Change mute duration','Until I unmute')
  await expect.poll(async()=> (await prefs()).muted).toContain(room)
  expect((await prefs()).timed).not.toHaveProperty(room)
  await page.reload()
  await menu(page,'Unmute')
  await expect.poll(async()=> (await prefs()).muted).not.toContain(room)
  await expect(page.locator('#composer')).toHaveValue('Member draft')
})

test('a burst during a held group delta fetches the missing event and an approval, then reuses history',async({hq:{page,server}})=>{
 const answer=server.answer.bind(server)
 let unblock!:()=>void
 const delayed=new Promise<void>(resolve=>{unblock=resolve})
 let waiting=false
 server.answer=(profile,method,params)=>{
   const value=answer(profile,method,params)
   if(method==='groups.state')return {...structuredClone(value as object),change_events:true}
   if(method==='groups.log'&&params.since_seq===1&&!waiting){
     waiting=true
     return delayed.then(()=>value)
   }
   return value
 }
 const {room,driver,refresh}=await seed(page,server)
 const append=(text:string)=>{
   const seq=++room.latest_seq
   server.roomLogs.get(room_id)!.push({kind:'message.user',actor:{kind:'user',id:'reader'},
     payload:{text},event_id:'item'+seq,seq,created_at:Date.now()/1000})
 }
 append('First entry')
 await row(page).click()
 await expect(page.locator('.chat .message')).toHaveCount(1)
 append('Delayed entry')
 refresh()
 await expect.poll(()=>waiting).toBe(true)
 const start=server.calls.length
 append('Final entry')
 driver.pending_actions=[approval('overlap')]
 for(let i=0;i<20;i++)refresh()
 await expect.poll(()=>server.calls.slice(start).some(c=>c.method==='groups.list')).toBe(true)
 unblock()
 await expect(page.locator('.chat .message')).toHaveCount(3)
 await expect(page.getByRole('group',{name:'Group requests'})).toContainText('Read notes overlap')
 expect(server.calls.slice(start).filter(c=>c.method==='groups.log').map(c=>c.params.since_seq)).toEqual([2])
 const unchanged=server.calls.length
 driver.pending_actions=[approval('no-log')]
 refresh()
 await expect(page.getByRole('group',{name:'Group requests'})).toContainText('Read notes no-log')
 expect(server.calls.slice(unchanged).filter(c=>c.method==='groups.log')).toHaveLength(0)
})

test('a gap gets one full page and a mismatched authority never replaces verified group history',async({hq:{page,server}})=>{
 const {room,refresh}=await seed(page,server)
 Object.assign(room,{authority_gateway_id:'host',authority_epoch:3})
 const add=(seq:number)=>({kind:'message.user',actor:{kind:'user',id:'reader'},payload:{text:'Entry '+seq},
   event_id:'item'+seq,seq,created_at:Date.now()/1000})
 const answer=server.answer.bind(server)
 let stale=false
 server.answer=(profile,method,params)=>{
   const result=answer(profile,method,params)
   if(method==='groups.log'){
     const authority={gateway_id:'host',epoch:stale?4:3}
     return params.since_seq===1?{events:[add(3)],authority}:{...result as object,authority}
   }
   return result
 }
 room.latest_seq=1
 server.roomLogs.set(room_id,[add(1)])
 await row(page).click()
 await expect(page.locator('.chat .message')).toHaveCount(1)
 const start=server.calls.length
 room.latest_seq=3
 server.roomLogs.set(room_id,[add(1),add(2),add(3)])
 refresh()
 await expect(page.locator('.chat .message')).toHaveCount(3)
 expect(server.calls.slice(start).filter(c=>c.method==='groups.log').map(c=>c.params.since_seq)).toEqual([1,0])
 stale=true
 room.latest_seq=4
 server.roomLogs.get(room_id)!.push(add(4))
 refresh()
 await expect(page.getByText('The group changed while loading. Refresh the group and try again.')).toBeVisible()
 await expect(page.locator('.chat .message')).toHaveCount(3)
 await expect(page.locator('.chat .message').last()).toContainText('Entry 3')
})

test('a legacy group with a missing prefix is readable but does not establish a reusable cursor',async({hq:{page,server}})=>{
 const {room,refresh}=await seed(page,server)
 const entry=(seq:number)=>({kind:'message.member',seq,event_id:'event-'+seq,
   actor:{kind:'member',id:'seat-b',profile:'jasper'},payload:{text:'Group entry '+seq},created_at:Date.now()/1000})
 room.latest_seq=2
 server.roomLogs.set(room_id,[entry(2)])
 await row(page).click()
 const messages=page.locator('.chat .assistant .bubble')
 await expect(messages).toHaveText(['Group entry 2'])
 await page.locator('#composer').fill('Draft on a partial page')
 const start=server.calls.length
 server.roomLogs.set(room_id,[entry(1),entry(2)])
 refresh()
 await expect(messages).toHaveText(['Group entry 1','Group entry 2'])
 const reads=server.calls.slice(start).filter(c=>c.method==='groups.log')
 expect(reads.some(c=>c.params.since_seq===0&&c.params.limit===180)).toBe(true)
 await expect(page.locator('#composer')).toHaveValue('Draft on a partial page')
})

test('a gateway-run group takes dictation and voice memos through the main profile', async ({ hq: { page, server } }) => {
  await seed(page, server)
  const calls = services(server, q => {
    if (q.path === '/api/audio/transcribe') return { transcript: 'Bring the oak samples.' }
    if (q.path === '/api/files') return { path: '/files' }
    if (q.path === '/api/files/upload-stream')
      return { path: /\/files\/\.dispatch-attachments\/[\w-]+\/voice-memo\.wav/.exec(String(q.body.form))?.[0] }
    return 404
  })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await settings.getByRole('switch', { name: 'Gateway transcription' }).click()
  await page.keyboard.press('Escape')
  await row(page).click()
  await expect(page.locator('.chat-name')).toHaveText('Book club')
  await fakeInput(page)
  const field = page.locator('#composer')
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(page.getByRole('button', { name: 'Start voice chat' })).toHaveCount(0)
  await expect.poll(() => page.locator('.wave i').first().evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(3.05)
  await page.getByRole('button', { name: 'Finish recording' }).click()
  await expect(field).toHaveValue('Bring the oak samples.')
  expect(calls.find(c => c.path === '/api/audio/transcribe')?.profile).toBe('default')
  await field.fill('')

  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  await dialog.getByRole('button', { name: 'Record voice memo' }).press('Enter')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await dialog.getByRole('button', { name: 'Send memo' }).click()
  await expect(dialog).toHaveCount(0)
  const sent = () => server.calls.filter(c => c.method === 'groups.send')
  await expect.poll(() => sent().length).toBe(1)
  expect(sent()[0].params.payload.text).toMatch(
    /^MEDIA:"\/files\/\.dispatch-attachments\/[\w-]+\/voice-memo\.wav"\n\nVoice memo transcript: Bring the oak samples\.$/)
  expect(sent()[0].params.payload.attachments).toBeUndefined()
  expect(calls.filter(c => c.path === '/api/files/upload-stream').map(c => c.profile)).toEqual(['default'])
  await expect(page.locator('.message.user').last()).toContainText('Bring the oak samples.')
  await expect(page.locator('.chat')).not.toContainText('MEDIA:')
})
