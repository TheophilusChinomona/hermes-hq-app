import { here } from './support/platform'
import {expect,jasper,test} from './support/fixture'
import { categories } from '../src/shared/notifications'
import { escapeViewer, openViewer } from './support/viewer'
import type {Notification as Alert} from 'electron'
import type {Page} from '@playwright/test'
// These flows count desktop alerts. Reply banners take their place in the active window.
async function quietBanners(page: Page) {
  await page.evaluate(()=>{
    const p=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    localStorage.setItem('hq.settings',JSON.stringify({...p,replyPeek:false}))
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
}
declare global {
  var savedAlerts:Alert[]
  var confirmations:string[]
}
test('an alert for another session follows the right Bot, clears and cannot replay an approval',async({hq:{app,page,server}})=>{
  await app.evaluate(({Notification,systemPreferences,dialog})=>{
    globalThis.savedAlerts=[]
    globalThis.confirmations=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
    systemPreferences.canPromptTouchID=()=>true
    systemPreferences.promptTouchID=async explanation=>{globalThis.confirmations.push(explanation)}
    dialog.showMessageBox=async()=>({response:1,checkboxChecked:false})
  })
  await jasper(page)
  await page.evaluate(()=>{
    const p=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    localStorage.setItem('hq.settings',JSON.stringify({...p,approvalActions:true}))
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  const sid='jasper-main'
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(()=>server.active.has(sid)).toBe(true)
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:'New chat',exact:false}).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  await page.locator('#composer').fill('Draft for next time')
  const frame={prompt_id:'approval-1',command:'Review the fixture',choices:['once','deny','session']}
  server.send('jasper',sid,'approval.request',frame)
  server.send('jasper',sid,'approval.request',frame)
  const inspect=()=>app.evaluate(()=>globalThis.savedAlerts.map(a=>[a.title,a.body,...a.actions.map(c=>c.text)]))
  await expect.poll(inspect).toEqual([['Jasper','Review an approval request']])
  await app.evaluate(()=>globalThis.savedAlerts[0].emit('action',{} as Electron.Event,0))
  await expect(page.getByText('Review the fixture', {exact:true}).first()).toBeVisible()
  await app.evaluate(()=>globalThis.savedAlerts[0].emit('action',{} as Electron.Event,1))
  expect(await app.evaluate(()=>globalThis.confirmations)).toHaveLength(0)
  expect(server.calls.filter(c=>c.method==='approval.respond')).toHaveLength(0)
})
test('timed mutes survive reload, support early release and category choices are independent', async({hq:{page,resize}})=>{
  await jasper(page)
  const menu=async()=>page.getByTitle('Jasper',{exact:true}).click({button:'right'})
  await menu()
  await page.getByRole('menuitem',{name:'Mute Bot'}).click()
  await page.getByRole('menuitem',{name:'One hour'}).click()
  await page.reload()
  await menu()
  await page.getByRole('menuitem',{name:'Unmute',exact:true}).click()
  await menu()
  await expect(page.getByRole('menuitem',{name:'Mute Bot',exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await resize(520,500)
  await page.getByRole('button',{name:'Search',exact:true}).click()
  const search=page.getByRole('combobox').first()
  await search.fill('Approval requests')
  await search.press('Enter')
  const approvals=page.getByRole('switch',{name:'Approval requests'})
  await expect(approvals).toBeFocused()
  await approvals.press('Space')
  await expect(approvals).toHaveAttribute('aria-checked','false')
  await expect(page.getByRole('switch',{name:'New replies'})).toHaveAttribute('aria-checked','true')
  await expect(page.getByRole('switch',{name:'Show notification previews'})).toHaveAttribute('aria-checked','false')
})

test('withdrawn and expired approvals ignore old notification actions',async({hq:{app,page,server}})=>{
  await app.evaluate(({Notification,systemPreferences,dialog})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
    systemPreferences.canPromptTouchID=()=>true
    dialog.showMessageBox=async()=>({response:1,checkboxChecked:false})
  })
  await jasper(page)
  await page.evaluate(()=>{
    const p=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    localStorage.setItem('hq.settings',JSON.stringify({...p,approvalActions:true}))
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  const sid='jasper-main'
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(()=>server.active.has(sid)).toBe(true)
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:'New chat',exact:false}).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  await page.locator('#composer').fill('Unrelated work')
  const frame={prompt_id:'withdraw',command:'Review proposal.',choices:['once','deny']}
  server.send('jasper',sid,'approval.request',frame)
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts.length)).toBe(1)
  server.send('jasper',sid,'approval.settled',{prompt_id:'withdraw'})
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts[0].listenerCount('close'))).toBe(0)
  await app.evaluate(()=>globalThis.savedAlerts[0].emit('action',{} as Electron.Event,0))
  server.send('jasper',sid,'approval.request',{...frame,prompt_id:'late',timeout_s:0.65})
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts.length)).toBe(2)
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts[1].listenerCount('close'))).toBe(0)
  await app.evaluate(()=>globalThis.savedAlerts[1].emit('action',{} as Electron.Event,1))
  await expect(page.locator('#composer')).toHaveValue('Unrelated work')
  expect(server.calls.filter(c=>c.method==='approval.respond')).toHaveLength(0)
})

test('a finished process is resolved on its originating chat once and credit changes are separate from work alerts',async({hq:{app,page,server}})=>{
  await app.evaluate(({Notification})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
  })
  const answer=server.answer.bind(server)
  server.answer=(profile,method,p)=>method==='process.list'?{processes:[
    {session_id:'not-the-requested-process',status:'exited',exit_code:0},
    {session_id:'print-80',status:'failed',exit_code:1,command:'HIDDEN-command',output_tail:'HIDDEN-output'},
    {session_id:'print-81',status:'exited',exit_code:0}
  ]}:answer(profile,method,p)
  await jasper(page)
  const sid='jasper-main'
  const send=(type:string,payload:Record<string,unknown>)=>server.send('jasper',sid,type,payload)
  const alerts=()=>app.evaluate(()=>globalThis.savedAlerts.map(a=>[a.title,a.body]))
  await page.evaluate(()=>{document.hasFocus=()=>true})
  // The work shelf also reads process.list when a conversation is opened.
  const requests=()=>server.calls.filter(c=>c.method==='process.list' && c.profile==='jasper' && c.params.session_id===sid)
  await expect.poll(()=>requests().length).toBeGreaterThan(0)
  const before=requests().length
  send('terminal.close',{process_id:'print-81'})
  // The notice reads the list once. A visible work shelf may refresh as well.
  await expect.poll(()=>requests().length).toBeGreaterThan(before)
  send('notification.show',{key:'credits.depleted',text:'Private',id:'first'})
  await expect(page.getByText('Private',{exact:true})).toBeVisible()
  expect(await alerts()).toEqual([])
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:/^New chat/}).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  await page.locator('#composer').fill('Keep my draft')
  const settled=requests().length
  send('terminal.close',{process_id:'print-80'})
  send('terminal.close',{process_id:'print-80'})
  await expect.poll(alerts).toEqual([['Jasper','A background process failed.']])
  // The repeated event is ignored, and a covered chat does not refresh its shelf.
  expect(requests().length).toBe(settled+1)
  await page.evaluate(()=>{document.hasFocus=()=>false})
  send('notification.show',{key:'credits.restored',title:'Update',id:'again'})
  send('notification.show',{key:'credits.restored',title:'Update',id:'again'})
  send('notification.show',{key:'credits.depleted',title:'Update',id:'second'})
  await expect.poll(alerts).toEqual([['Jasper','A background process failed.'],['Jasper','Credits restored. Usage can resume.'],['Jasper','Credits depleted. Usage is paused.']])
  send('notification.clear',{key:'credits.depleted',scope:'account'})
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts[2].listenerCount('close'))).toBe(0)
  await app.evaluate(()=>globalThis.savedAlerts[0].emit('click',{} as Electron.Event))
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(page.locator('#composer')).toHaveValue('')
})

test('all eleven notification choices, preview privacy and explicit test alerts remain independent of the draft', async ({ hq:{app,page,resize} }) => {
  await app.evaluate(({Notification})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
  })
  await jasper(page)
  await page.locator('#composer').fill('Private words for a new answer')
  await resize(520,500)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Search',exact:true}).click()
  const find=page.getByRole('combobox').first()
  await find.fill('Approval requests')
  await find.press('Enter')
  const toggle=(name:string)=>page.getByRole('switch',{name,exact:true})
  const desktop=toggle('Desktop notifications')
  if ((await desktop.getAttribute('aria-checked'))==='false') await desktop.press('Space')
  expect(Object.keys(categories)).toHaveLength(11)
  const initial=new Map<string,string>()
  const all=[...Object.values(categories),'Show notification previews']
  for(const name of all){
    const control=toggle(name)
    const value=await control.getAttribute('aria-checked')
    expect(value).toMatch(/^(true|false)$/)
    initial.set(name,value!)
    await control.press('Space')
    await expect(control).toHaveAttribute('aria-checked',String(value!=='true'))
  }
  await desktop.press('Space')
  for(const name of all) await expect(toggle(name)).toBeDisabled()
  await expect(page.getByRole('button',{name:'Send a test notification'})).toHaveCount(0)
  await desktop.press('Space')
  for(const name of all){
    await expect(toggle(name)).toHaveAttribute('aria-checked',String(initial.get(name)!=='true'))
    await toggle(name).press('Space')
    await expect(toggle(name)).toHaveAttribute('aria-checked',initial.get(name)!)
  }
  const send=page.getByRole('button',{name:'Send a test notification'})
  await send.press('Enter')
  await send.press('Enter')
  const sample=['HQ Bot',here('Desktop notifications are available on this Mac.'),0]
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts.map(a=>[a.title,a.body,a.actions.length]))).toEqual([sample,sample])
  await app.evaluate(()=>globalThis.savedAlerts.at(-1)!.emit('click'))
  await expect(desktop).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Private words for a new answer')
})

test('computer notices clear on completion and open a live view only for the original Bot without taking control', async ({hq:{app,page,server}}) => {
  await app.evaluate(({Notification})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
  })
  server.display.mode='mac'
  await jasper(page)
  // The active window shows a banner instead (alert-parity.spec.ts).
  await page.evaluate(()=>{document.hasFocus=()=>false})
  const send=(type:string,id:string)=>server.send('jasper','jasper-main',type,{name:'computer_use',tool_id:id,args:{text:'hidden input'}},'work')
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:/^New chat/}).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  await page.locator('#composer').fill('Pending message')
  const alerts=()=>app.evaluate(()=>globalThis.savedAlerts.map(a=>[a.title,a.body]))
  server.send('jasper','jasper-main','message.start',{},'work')
  send('tool.start','first')
  send('tool.start','first')
  const notice=['Jasper','Computer session started']
  await expect.poll(alerts).toEqual([notice])
  // As on iPhone, one notice speaks for the turn. Further calls add none.
  send('tool.complete','first')
  send('tool.start','again')
  send('tool.complete','again')
  await page.waitForTimeout(500)
  expect(await alerts()).toEqual([notice])
  expect(await app.evaluate(()=>globalThis.savedAlerts[0].listenerCount('close'))).toBe(1)
  server.send('jasper','jasper-main','message.complete',{text:'',status:'interrupted'},'work')
  await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts[0].listenerCount('close'))).toBe(0)
  await page.evaluate(()=>{const real=Date.now;Date.now=()=>real()+31000})
  server.send('jasper','jasper-main','message.start',{},'work')
  await app.evaluate(()=>globalThis.savedAlerts[0].emit('click'))
  send('tool.start','second')
  await expect.poll(alerts).toEqual([notice,notice])
  await expect(page.locator('#composer')).toHaveValue('Pending message')
  expect(server.display.opened).toBe(0)
  const viewer=await openViewer(app,page,'screen',()=>app.evaluate(()=>globalThis.savedAlerts[1].emit('click')))
  await expect(viewer.getByRole('button',{name:'Take control'})).toBeEnabled()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  expect(server.display.pointers).toBe(0)
  expect(server.display.holder).toBe('agent')
  await escapeViewer(viewer)
  send('tool.complete','second')
})

for (const width of [680, 800, 1200]) test('covered chat alerts follow the visible pane at '+width+'px', async ({hq:{app,page,server,resize}})=>{
  await app.evaluate(({Notification})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
  })
  await jasper(page)
  await quietBanners(page)
  await resize(width,750)
  await page.evaluate(()=>{ document.hasFocus=()=>true })
  const input=page.locator('#composer')
  await input.fill('hold the reply')
  await input.press('Enter')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received')
  await input.fill('Keep my draft')
  const bot=page.locator('#bot-list .bot-button[data-profile="jasper"]')
  if(width===680){
    await page.locator('.place-bar [data-place="bots"]').click()
    await expect(page.locator('.drawer-backdrop')).toBeVisible()
  }else{
    if(width===800)await page.locator('.chat-title').click()
    await expect(page.locator('.inspector')).toBeVisible()
  }
  server.complete('jasper','The demo is ready.')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('The demo is ready.')
  const alerts=()=>app.evaluate(()=>globalThis.savedAlerts.length)
  if(width===1200){
    expect(await alerts()).toBe(0)
    await expect(bot).not.toContainText('Unread activity')
  }else{
    await expect.poll(alerts).toBe(1)
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await expect(bot).toContainText('Unread activity')
    if(width===680)await page.keyboard.press('Escape')
    else await resize(1200,750)
    await expect.poll(()=>app.evaluate(()=>globalThis.savedAlerts[0].listenerCount('close'))).toBe(0)
    await expect(bot).not.toContainText('Unread activity')
  }
  await expect(input).toHaveValue('Keep my draft')
})

test('a covered chat alerts for a collapsed report without marking it unread, and marks one that asks something', async ({hq:{app,page,server,resize}})=>{
  await app.evaluate(({Notification})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
  })
  await jasper(page)
  await resize(680,750)
  await page.evaluate(()=>{ document.hasFocus=()=>true })
  await page.locator('.place-bar [data-place="bots"]').click()
  await expect(page.locator('.drawer-backdrop')).toBeVisible()
  const bot=page.locator('#bot-list .bot-button[data-profile="jasper"]')
  const complete=(run:string,text:string)=>server.send('jasper','jasper-main','message.complete',{text,status:'completed'},run)
  complete('silent','[Cron delivery: daily-check]\ndaily-check: [SILENT]')
  await expect(page.getByText('daily-check', {exact:true}).first()).toBeAttached()
  await expect(bot).not.toContainText('Unread activity')
  const alerts=()=>app.evaluate(()=>globalThis.savedAlerts.map(n=>n.body))
  expect(await alerts()).toEqual([])
  complete('report','[Cron delivery: evening-check]\nPlease check the porch light.')
  await expect.poll(alerts).toEqual(['Work update'])
  await expect(bot).not.toContainText('Unread activity')
  complete('question','[Cron delivery: evening-check]\nShould I turn on the porch light?')
  await expect(bot).toContainText('Unread activity')
})

test('internal Bot Chat completions stay quiet while a report about the same Bot alerts', async ({hq:{app,page,server,resize}})=>{
  await app.evaluate(({Notification})=>{
    globalThis.savedAlerts=[]
    Notification.isSupported=()=>true
    Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
    Notification.prototype.close=function(){this.emit('close')}
  })
  await jasper(page)
  await quietBanners(page)
  await resize(680,750)
  await page.evaluate(()=>{document.hasFocus=()=>true})
  await page.locator('.place-bar [data-place="bots"]').click()
  await expect(page.locator('.drawer-backdrop')).toBeVisible()
  const bot=page.locator('#bot-list .bot-button[data-profile="jasper"]')
  const note='[IMPORTANT: Background process proc_demo completed normally (exit code 0).\n' +
    'Command: /opt/demo/python /opt/demo/dm_delivery.py --run-delivery peer dm ivy\n' +
    'Output:\n{"reply":"Check complete.","status":"settled"}\n]'
  const reply=(run:string,text:string)=>{
    server.send('jasper','jasper-main','message.start',{display_kind:'process_complete',text:note},run)
    server.send('jasper','jasper-main','message.complete',{text,status:'completed'},run)
  }
  const alerts=()=>app.evaluate(()=>globalThis.savedAlerts.length)
  reply('internal','Ivy, the check is complete.')
  await expect(page.getByText('Ivy, the check is complete.',{exact:true}).first()).toBeAttached()
  await expect(bot).not.toContainText('Unread activity')
  expect(await alerts()).toBe(0)
  reply('report','Ivy checked the lights for you.')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Ivy checked the lights for you.')
  await expect(bot).toContainText('Unread activity')
  await expect.poll(alerts).toBe(1)
})

test('in-app reply banners hide private text and preserve the current draft on dismissal',async({hq:{page,server}})=>{
  await jasper(page)
  await page.evaluate(()=>{
    const p=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    localStorage.setItem('hq.settings',JSON.stringify({...p,replyPeek:true,showBody:false}))
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await page.evaluate(()=>{document.hasFocus=()=>true})
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(()=>server.active.has('jasper-main')).toBe(true)
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:'New chat',exact:false}).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  await page.locator('#composer').fill('Draft for next time')
  server.send('jasper','jasper-main','message.complete',{text:'private reply content',status:'completed'},'peek')
  const peek=page.locator('.reply-peek')
  await expect(peek).toBeVisible()
  await expect(peek).not.toContainText('private reply content')
  await peek.getByRole('button',{name:'Dismiss reply'}).click()
  await expect(peek).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Draft for next time')
})
