import {test,expect,jasper} from './support/fixture'
import {services} from './support/services'
import {pluginName} from '../src/shared/checkins'
import {AxeBuilder} from '@axe-core/playwright'
const base='/api/plugins/'+pluginName
test.use({withAgent:true})
test('Favorites is reachable under both names, with one local result and the original draft',async({hq:{page}})=>{
 await jasper(page)
 await page.locator('#composer').fill('Leave me here')
 for(const alias of ['favorites','quick actions']){
   await page.getByRole('button',{name:'Search',exact:true}).click()
   const dialog=page.getByRole('dialog',{name:'Search'})
   await dialog.getByRole('combobox').fill(alias)
   const row=dialog.getByRole('option',{name:/Favorites/})
   await expect(row).toHaveCount(1)
   await row.press('Enter')
   await expect(page.getByRole('main',{name:'Favorites'})).toBeVisible()
   await page.keyboard.press('Escape')
   await expect(page.locator('#composer')).toHaveValue('Leave me here')
 }
})
test('a Bot can schedule check-ins, change sources, pause and resume without overwriting an external edit',async({hq:{server,page,resize}})=>{
 test.setTimeout(140000)
 const settings:Record<string,unknown>={enabled:true,quiet_start:'22:00',quiet_end:'08:00',watch_all_bots:true,watch_bots:[],skip_note:'',scan_recent_chats:true}
 const history:Record<string,unknown>[]=[]
 const calls=services(server,({profile,path,body,method})=>{
  if(!path.startsWith(base)||profile!=='default')return 404
  if(path===base+'/overview')return {status:{version:'0.8.0-beta.3',timezone:'America/Chicago',settings,
    counts:{open_loops:1},budgets:{messages_used_today:2}},loops:[{id:'one',title:'Refresh studio drawings'}],checkins:history}
  if(path===base+'/settings'&&method==='PATCH'){
    Object.assign(settings,body)
    if(settings.paused_until==='tomorrow')settings.paused_until=new Date(Date.now()+12*3600000).toISOString()
    return {ok:true}
  }
  if(path===base+'/checkin'&&method==='POST'){history.unshift({id:'one',slot:body.slot,outcome:'started'});return {ok:true}}
 })
 await page.getByRole('button',{name:'Search',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Search'})
 await dialog.getByRole('combobox').fill('proactivity')
 await dialog.getByRole('option',{name:/Check-ins/}).click()
 const panel=page.getByRole('dialog',{name:'Settings',exact:true})
 await expect(panel).toContainText('Refresh studio drawings')
 await expect(panel).toContainText('2 nudges today')
 const visit=(name:string)=>panel.getByRole('button',{name:new RegExp('^'+name)}).click()
 await visit('What to watch')
 const note=panel.getByLabel('Leave alone')
 await note.fill('Past deadlines')
 await visit('Back to Check-ins')
 await visit('Schedule')
 await panel.getByLabel('Quiet hours start').fill('20:00')
 await visit('Back to Check-ins')
 await visit('What to watch')
 await panel.getByRole('switch',{name:'Watch jasper'}).click()
 await panel.getByRole('switch',{name:'Read recent chats'}).click()
 await panel.getByRole('button',{name:'Review changes'}).click()
 expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0)
 await panel.getByRole('button',{name:'Save for Hermes'}).click()
 await expect(panel).toContainText('Saved for Hermes')
 expect(calls.filter(c=>c.method==='PATCH').map(q=>q.body)).toEqual([{skip_note:'Past deadlines',quiet_start:'20:00',watch_bots:['jasper'],scan_recent_chats:false}])
 await visit('Back to Check-ins')
 await panel.getByRole('button',{name:'Refresh check-ins'}).click()
 await visit('What to watch')
 await expect(note).toHaveValue('Past deadlines')
 await visit('Back to Check-ins')
 await panel.getByRole('button',{name:'Pause until tomorrow'}).click()
 await panel.getByRole('button',{name:'Resume'}).click()
 await panel.getByRole('button',{name:'Check in now'}).click()
 await expect(panel).toContainText('Manual · started')
 expect(calls.filter(c=>c.method==='POST')).toHaveLength(1)
 for(const [w,h] of [[1200,820],[520,500]]){
  await resize(w,h)
  for(const colorScheme of ['light','dark'] as const){
   await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
   await panel.getByRole('switch',{name:'Enable check-ins'}).scrollIntoViewIfNeeded()
   await expect.poll(()=>panel.locator('.check-ins').evaluate(c=>c.scrollWidth<=c.clientWidth+1)).toBe(true)
   if(process.env.HQ_PARITY_CAPTURE)await page.screenshot({path:process.env.HQ_PARITY_CAPTURE+'/check-ins-'+colorScheme+'-'+w+'.png'})
  }
 }
 const axe=await new AxeBuilder({page}).setLegacyMode().include('.check-ins').analyze()
 expect(axe.violations.filter(v=>['critical','serious'].includes(v.impact||''))).toEqual([])
 await visit('What to watch')
 await note.fill('Avoid urgent notices')
 settings.skip_note='Updated on phone'
 await panel.getByRole('button',{name:'Review changes'}).click()
 await panel.getByRole('button',{name:'Save for Hermes'}).click()
 await expect(panel.getByRole('alert')).toContainText('changed elsewhere')
 await panel.getByRole('button',{name:'Reload saved settings'}).click()
 await expect(note).toHaveValue('Updated on phone')
})
test('shared suggestions reflect remote decisions and an Undo never sends a chat',async({hq:{server,page}})=>{
 const states:Record<string,string>={a:'started',b:'expired'}
 const calls=services(server,q=>{
  if(q.profile!=='jasper')return 403
  if(q.path===base+'/status')return {version:'0.8.0-beta.3'}
  if(q.path===base+'/cards')return {ok:true}
  if(q.path===base+'/tasks/states')return {states}
  if(q.path===base+'/tasks/c/hide'){states.c='hidden';return {ok:true}}
  if(q.path===base+'/tasks/c/unhide'){delete states.c;return {ok:true,task:{status:'pending'}}}
 })
 const tasks=['a','b','c'].map(id=>({card_id:id,title:'Suggestion '+id,pitch:'Review '+id,action_prompt:'Research '+id}))
 server.threads.get('jasper-main')!.push({role:'tool',row_id:511,tool_call_id:'deck-1',name:'proactive_task_deck',args:{tasks},text:JSON.stringify({ok:true,tasks})})
 await jasper(page)
 const card=page.getByRole('article',{name:'Suggested task'})
 await expect(card.nth(0)).toContainText('Started')
 await expect(card.nth(1)).toContainText('Expired')
 await card.nth(2).getByRole('button',{name:'Hide suggestion'}).click()
 await page.locator('.hidden-suggestion').getByRole('button',{name:'Undo'}).click()
 await expect(card).toHaveCount(3)
 expect(calls.some(c=>c.method==='PUT')).toBe(true)
 expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})
test('an out-of-range check-in value can be corrected without losing the other edits',async({hq:{server,page}})=>{
 const settings:Record<string,unknown>={enabled:true,quiet_start:'22:00',quiet_end:'08:00',skip_note:'',focus_note:''}
 const calls=services(server,({path,body,method})=>{
  if(path===base+'/overview')return {status:{version:'0.8.0-beta.3',timezone:'America/Chicago',settings},loops:[],checkins:[]}
  if(path===base+'/settings'&&method==='PATCH'){Object.assign(settings,body);return {ok:true}}
  return 404
 })
 await page.getByRole('button',{name:'Search',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Search'})
 await dialog.getByRole('combobox').fill('proactivity')
 await dialog.getByRole('option',{name:/Check-ins/}).click()
 const panel=page.getByRole('dialog',{name:'Settings',exact:true})
 const note=panel.getByLabel('Watch for'),nudges=panel.getByLabel('Extra nudges a day')
 const visit=(name:string)=>panel.getByRole('button',{name:new RegExp('^'+name)}).click()
 await visit('What to watch')
 await note.fill('A long note about the studio deadlines')
 await visit('Back to Check-ins')
 await visit('Delivery')
 await nudges.fill('12')
 await panel.getByRole('button',{name:'Review changes'}).click()
 await expect(panel.getByRole('alert')).toBeVisible()
 expect(calls.filter(c=>c.method==='PATCH')).toHaveLength(0)
 await expect(nudges).toBeEnabled()
 await visit('Back to Check-ins')
 await visit('What to watch')
 await expect(note).toHaveValue('A long note about the studio deadlines')
 await visit('Back to Check-ins')
 await visit('Delivery')
 await nudges.fill('3')
 await expect(panel.getByRole('alert')).toHaveCount(0)
 await panel.getByRole('button',{name:'Review changes'}).click()
 await panel.getByRole('button',{name:/^Save for/}).click()
 await expect.poll(()=>settings.focus_note).toBe('A long note about the studio deadlines')
})
