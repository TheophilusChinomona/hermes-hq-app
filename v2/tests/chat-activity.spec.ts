import type {Page} from 'playwright'
import {test,expect,jasper} from './support/fixture'

const pill=(page:Page)=>page.locator('.chat .activity-pill')
const card=(page:Page)=>page.getByRole('region',{name:'Activity',exact:true})

test('live tasks, browsing and goal changes update the same pill without sending the draft',async({hq:{page,server}})=>{
 await jasper(page)
 const draft=page.locator('#composer')
 await draft.fill('Keep this draft')
 const send=(type:string,payload:Record<string,unknown>={})=>server.send('jasper','jasper-main',type,payload,'print')
 send('message.start')
 await expect(page.locator('.chat .working-indicator')).toBeVisible()
 await expect(pill(page)).toHaveCount(0)
 send('todo.updated',{revision:1,todos:[{content:'Print',status:'in_progress'}]})
 await expect(pill(page)).toHaveText('Tasks 0/1')
 const tool={tool_id:'proof',name:'browser_snapshot',args:{}}
 send('tool.start',tool)
 await expect(pill(page)).toHaveText('Tasks 0/1 · Browsing')
 send('tool.complete',{...tool,result_text:'Printed'})
 send('todo.updated',{revision:2,todos:[{content:'Print',status:'completed'}]})
 await expect(pill(page)).toHaveText('Browsing')
 send('message.complete',{text:'Printed.',status:'completed'})
 await expect(pill(page)).toHaveCount(0)
 server.goal=true
 server.goalState='paused'
 send('session.control.update',{control:{revision:'3'}})
 await expect(pill(page)).toHaveText('Goal waiting')
 await pill(page).click()
 await expect(card(page)).toContainText('Review the collection')
 await card(page).getByRole('button',{name:'Collapse activity'}).click()
 server.goalState='done'
 send('session.control.update',{control:{revision:'4'}})
 await expect(pill(page)).toHaveCount(0)
 await expect(draft).toHaveValue('Keep this draft')
 expect(server.calls.some(c=>c.method==='prompt.submit')).toBe(false)
})

test('one pill names every kind of live work, opens in place and backs out one level at a time',async({hq:{page,server,resize}},info)=>{
 const base=server.answer.bind(server)
 const since=Date.now()/1000-125
 server.goal=true
 server.child=true
 server.worker=true
 server.answer=(profile,method,q)=>{
  if(profile!=='jasper')return base(profile,method,q)
  if(method==='bot_delivery.list')return {sender:'jasper',deliveries:[
    {delivery_id:'print',target:'atlas',state:'working',preview:'Preparing prints',since},
    {delivery_id:'type',target:'scout',state:'queued',preview:'Pick a typeface',since},
  ]}
  const result=base(profile,method,q)
  if(method==='session.resume')return {...result as object,todo_state:{revision:1,todos:[
    {content:'Draw',status:'completed'},{content:'Print',status:'in_progress'},{content:'Fold',status:'pending'}]}}
  return result
 }
 await jasper(page)
 await expect(pill(page)).toHaveCount(1)
 const all='Tasks 1/3 · 1 helper · 1 background · 2 teammates · Goal active'
 await resize(1440,900)
 await expect(pill(page)).toHaveText(all)
 await page.locator('#composer').fill('Return to this draft')
 // The pill floats: it is centred over the composer and the last message stays clear of it.
 const place=await page.evaluate(()=>{
  const box=(s:string)=>document.querySelector(s)!.getBoundingClientRect()
  const rows=document.querySelectorAll('.chat [data-history]')
  return {pill:box('.activity-pill').toJSON(),composer:box('.composer').toJSON(),last:rows[rows.length-1].getBoundingClientRect().bottom}
 })
 expect(Math.abs(place.pill.left+place.pill.width/2-place.composer.left-place.composer.width/2)).toBeLessThan(1)
 expect(place.pill.height).toBe(34)
 expect(place.last).toBeLessThanOrEqual(place.pill.top)
 for(const [width,height] of [[1440,900],[520,500]]){
  await resize(width,height)
  // Every category is named while it fits. In the smallest window the last ones are counted instead of cut off.
  await expect(pill(page)).toHaveText(width===520?/^Tasks 1\/3 · 1 helper · 1 background · 2 teammates · \+1 more$/:all)
  expect(await pill(page).locator('.ellipsis').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(0)
  for(const colorScheme of ['light','dark'] as const){
   await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
   const name=width+'-'+colorScheme+'.png'
   await page.screenshot({path:info.outputPath('pill-'+name)})
   await pill(page).press('Enter')
   const rows=card(page).locator('.activity-row')
   await expect(rows).toHaveText(['Previous tasks1/3','Helper1 running','Background1 running','Waiting on teammates1 working','GoalActive · Turn 2/5'])
   await expect(rows.first()).toBeFocused()
   await page.screenshot({path:info.outputPath('list-'+name)})
   for(const [kind,text] of [['teammates','Preparing prints'],['background','Render sample'],['helpers','Check the files'],['previousTasks','In progress'],['goal','Review the collection']]){
    await card(page).locator('[data-kind='+kind+']').click()
    await expect(card(page)).toContainText(text)
    await expect(card(page)).toBeInViewport({ratio:1})
    expect(await card(page).locator('.activity-scroll').evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0)
    await page.screenshot({path:info.outputPath(kind+'-'+name)})
    await page.keyboard.press('Escape')
    await expect(card(page).locator('[data-kind='+kind+']')).toBeFocused()
   }
   await page.keyboard.press('Escape')
   await expect(card(page)).toHaveCount(0)
   await expect(pill(page)).toBeFocused()
  }
 }
 await resize(1440,900)
 await expect(pill(page)).toHaveText(all)
 await expect(page.locator('#composer')).toHaveValue('Return to this draft')
 // The arrow folds the card from any depth.
 await pill(page).click()
 await card(page).locator('[data-kind=helpers]').click()
 await card(page).locator('.helper-row').click()
 await card(page).getByRole('button',{name:'Collapse activity'}).click()
 await expect(pill(page)).toBeFocused()
})
test('teammate attention is scoped to each delivery, persists and jumps to the correct Bot',async({hq:{page,server,resize}})=>{
 const base=server.answer.bind(server)
 let changed=false
 server.answer=(profile,method,q)=>{
  if(method==='bot_delivery.list'&&profile==='jasper'){
   const since=Date.now()/1000
   return {sender:'jasper',deliveries:[
    {delivery_id:'print',target:'atlas',state:changed?'failed':'working',reason:changed?'unknown_outcome':undefined,preview:'Preparing prints',since},
    {delivery_id:'type',target:'scout',state:'waiting_on_you',waiting_on:'clarify',preview:'Which font?',since}
   ]}
  }
  return base(profile,method,q)
 }
 await jasper(page)
 await page.locator('#composer').fill('Return to this draft')
 await resize(520,500)
 await expect(pill(page)).toHaveText('Teammate needs you')
 // The one thing that needs you opens directly.
 await pill(page).press('Enter')
 await expect(card(page)).toContainText('Question for you')
 await card(page).getByRole('button',{name:'Dismiss Atlas'}).click()
 await expect(card(page).getByText('Preparing prints')).toHaveCount(0)
 await expect(card(page).getByText('Which font?')).toBeVisible()
 await card(page).getByRole('button',{name:'Open Scout'}).click()
 await expect(page.locator('.chat-title')).toContainText('Scout')
 await expect(pill(page)).toHaveCount(0)
 await resize(1240,760)
 await jasper(page)
 await expect(page.locator('#composer')).toHaveValue('Return to this draft')
 await expect(pill(page)).toHaveText('Teammate needs you')
 changed=true
 await pill(page).click()
 await expect(card(page)).toContainText('Outcome unknown',{timeout:22000})
 await expect(card(page)).toContainText('never resent automatically')
 await card(page).getByRole('button',{name:'Dismiss all'}).click()
 await expect(card(page)).toHaveCount(0)
 await expect(page.locator('#composer')).toBeFocused()
 await page.reload()
 await expect(page.locator('.chat-title')).toContainText('Jasper')
 await expect(pill(page)).toHaveCount(0)
 expect(server.calls.filter(q=>q.method==='prompt.submit')).toHaveLength(0)
})
test('background task details show output inside the card and preserve the draft', async ({hq:{page,server,resize}})=>{
 const base=server.answer.bind(server)
 const title='Render the lighting samples for Friday’s studio review'
 server.answer=(profile,method,q)=>{
  if(profile==='jasper'&&method==='process.list')return {processes:[{
   session_id:'lighting',status:'running',pid:4211,command:'# '+title+'\npython3 render.py',
   output_tail:Array.from({length:24},(_,i)=>'Lighting sample '+(i+1)+' ready').join('\n'),
  }]}
  return base(profile,method,q)
 }
 await jasper(page)
 const draft=page.locator('#composer')
 await draft.fill('Keep these samples')
 for(const [width,height] of [[1440,900],[520,500]]){
  await resize(width,height)
  for(const colorScheme of ['dark','light'] as const){
   await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
   await expect(pill(page)).toHaveText('1 background')
   await pill(page).press('Enter')
   await page.keyboard.press('Enter')
   await expect(card(page).getByText(title,{exact:true})).toBeInViewport({ratio:1})
   const output=card(page).locator('pre[tabindex]')
   await expect(output).toBeInViewport()
   await output.press('End')
   await expect.poll(()=>output.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(1)
   await page.keyboard.press('Escape')
   await page.keyboard.press('Escape')
   await expect(pill(page)).toBeFocused()
   await expect(draft).toHaveValue('Keep these samples')
  }
 }
})
test('a stop validates the original job and never touches its sibling or the main run',async({hq:{page,server,resize}})=>{
 const base=server.answer.bind(server)
 let pid=14,stopped=false
 server.answer=(profile,method,q)=>{
  if(profile==='jasper'&&method==='process.list')return {processes:[
    ...(stopped?[]:[{session_id:'render-1',status:'running',pid,command:'Render print',output_tail:'50% complete'}]),
    {session_id:'render-2',status:'running',pid:18,command:'Render labels'}
  ]}
  if(profile==='jasper'&&method==='process.kill'){stopped=true;return {status:'killed'}}
  return base(profile,method,q)
 }
 await jasper(page)
 await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
 await resize(520,500)
 await expect(pill(page)).toHaveText('2 background')
 await pill(page).click()
 await card(page).locator('[data-kind=background]').click()
 const panel=card(page)
 const stop=panel.getByRole('button',{name:'Stop task',exact:true}).first()
 await expect(panel).toContainText('50% complete')
 await stop.click()
 await panel.getByRole('button',{name:'Cancel'}).press('Escape')
 await expect(panel.getByRole('alertdialog')).toHaveCount(0)
 await expect(panel).toContainText('50% complete')
 await stop.click()
 pid=15
 await panel.getByRole('button',{name:'Confirm stop'}).click()
 await expect(panel).toContainText('changed or finished')
 expect(stopped).toBe(false)
 await expect(panel).toContainText('PID 15')
 await stop.click()
 await panel.getByRole('button',{name:'Confirm stop'}).click()
 await expect(panel).not.toContainText('Render print')
 await expect(panel).toContainText('Render labels')
 expect(server.calls.filter(c=>['process.kill','session.interrupt'].includes(c.method)).map(c=>c.params)).toEqual([{session_id:'jasper-main',process_id:'render-1'}])
})
test('saved progress stays available from the inspector after dismissal and reload',async({hq:{page,server,resize}})=>{
 const base=server.answer.bind(server)
 server.answer=(profile,method,q)=>{
  const result=base(profile,method,q)
  if(profile==='jasper'&&method==='session.resume')return {...result as object,todo_state:{
    revision:2,admission_id:'print-run',summary:'Finishing the invitation',markdown:'Use matte stock.',
    todos:[{content:'Draw',status:'completed'},{content:'Print',status:'in_progress',note:'Check printer'}]
  }}
  return result
 }
 const list=server.threads.get('jasper-main')!
 list.push({role:'tool',name:'read_file',row_id:80,text:'Color sample',admission_id:'print-run'},
   {role:'tool',name:'terminal',row_id:81,text:'Another run',admission_id:'unrelated'})
 await resize(1440,900)
 await page.getByTitle('Jasper',{exact:true}).click()
 await expect(pill(page)).toHaveText('Tasks 1/2')
 await pill(page).click()
 await card(page).locator('[data-kind=previousTasks]').click()
 await expect(card(page)).toContainText('Check printer')
 await expect(card(page)).toContainText('Run print-run')
 await card(page).locator('summary').press('Enter')
 await expect(card(page).getByRole('region',{name:'Output'})).toHaveText('Color sample')
 await expect(card(page)).not.toContainText('Another run')
 await card(page).getByRole('button',{name:'Hide from chat'}).click()
 await expect(pill(page)).toHaveCount(0)
 await page.reload()
 await expect(page.locator('.chat-title')).toContainText('Jasper')
 const inspector=page.getByRole('button',{name:'Inspector',exact:true})
 if(await inspector.getAttribute('aria-expanded')!=='true')await inspector.click()
 await page.getByRole('tab',{name:'Activity',exact:true}).click()
 await page.getByRole('button',{name:'Progress details'}).click()
 const panel=page.getByRole('dialog',{name:'Task progress'})
 await panel.getByRole('button',{name:'Refresh progress'}).click()
 await expect(panel.getByText('Use matte stock.')).toBeVisible()
 await expect(pill(page)).toHaveCount(0)
})

test('scheduled updates between replies expand and copy independently while a question remains visible and Find stays on prose',async({hq:{page,server,resize}})=>{
 const when=1728043200
 server.threads.set('jasper-main',[
   {role:'user',text:'A short summary, please.',row_id:10,timestamp:when},
   {role:'assistant',text:'The public schedule.',row_id:11,timestamp:when+1},
   {role:'user',text:'[Cron delivery: Daily]\nFirst inventory.',row_id:12,timestamp:when+2},
   {role:'user',text:'[Cron delivery: Daily]\nSecond inventory.',row_id:13,timestamp:when+3},
   {role:'user',text:'Continue here.',row_id:14,timestamp:when+4},
   {role:'user',text:'[Cron delivery: Approval]\nShould we continue?',row_id:15,timestamp:when+5},
   {role:'assistant',text:'The last public answer.',row_id:16,timestamp:when+6},
 ])
 await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{document.body.dataset.copied=text}})
 await page.getByTitle('Jasper',{exact:true}).click()
 await resize(520,500)
 const chat=page.locator('.chat .transcript')
 await expect(chat.locator('.message.assistant .bubble')).toHaveText(['The public schedule.','The last public answer.'])
 const group=chat.locator('.activity-group')
 await expect(group.locator(':scope > summary')).toHaveText('2 scheduled updates')
 await expect(group).not.toHaveAttribute('open')
 await expect(chat.getByText('Should we continue?',{exact:true})).toBeVisible()
 await group.locator(':scope > summary').press('Enter')
 await expect(group.locator('.activity-member')).toHaveCount(2)
 await group.locator('.activity-member').last().locator('summary').press('Enter')
 await expect(group.getByText('First inventory.',{exact:true})).not.toBeVisible()
 await group.getByRole('button',{name:'Copy update'}).press('Enter')
 await expect.poll(()=>page.evaluate(()=>document.body.dataset.copied)).toBe('Second inventory.')
 await page.getByRole('button',{name:'Chat actions'}).click()
 await page.getByRole('menuitem',{name:'Find in chat'}).click()
 const query=page.getByRole('textbox',{name:'Find in chat'})
 await query.fill('inventory')
 await expect(page.locator('.find-bar [role=status]')).toHaveText('0')
 await query.fill('public')
 await expect(page.locator('.find-bar [role=status]')).toHaveText('2 / 2')
 await query.press('Escape')
 await expect(group).toHaveAttribute('open','')
 await expect(chat.locator('.message.assistant .bubble')).toHaveText(['The public schedule.','The last public answer.'])
})
