import {test,expect,jasper} from './support/fixture'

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
 const shelf=page.getByRole('button',{name:/Waiting on teammates/})
 const panel=page.getByRole('dialog',{name:'Waiting on teammates'})
 await shelf.press('Enter')
 await expect(panel).toContainText('Question for you')
 await panel.screenshot({path:'test-results/waits-small-dark.png',scale:'css'})
 await panel.getByRole('button',{name:'Dismiss Atlas'}).click()
 await expect(panel.getByText('Preparing prints')).toHaveCount(0)
 await expect(panel.getByText('Which font?')).toBeVisible()
 await panel.getByRole('button',{name:'Open Scout'}).click()
 await expect(page.locator('.chat-title')).toContainText('Scout')
 await expect(shelf).toHaveCount(0)
 await resize(1240,760)
 await jasper(page)
 await expect(page.locator('#composer')).toHaveValue('Return to this draft')
 await expect(shelf).toHaveAccessibleName('Waiting on teammates, 1')
 changed=true
 await expect(shelf).toHaveAccessibleName('Waiting on teammates, 2',{timeout:22000})
 await shelf.click()
 await expect(panel).toContainText('Outcome unknown')
 await panel.getByRole('button',{name:'Dismiss all'}).click()
 await page.reload()
 await expect(page.locator('.chat-title')).toContainText('Jasper')
 await expect(shelf).toHaveCount(0)
 expect(server.calls.filter(q=>q.method==='prompt.submit')).toHaveLength(0)
})
test('background task details show output above the footer and preserve the draft', async ({hq:{page,server,resize}})=>{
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
 const trigger=page.getByRole('button',{name:'Background tasks, 1'})
 const panel=page.getByRole('dialog',{name:'Background tasks'})
 for(const [width,height] of [[1440,900],[520,500]]){
  await resize(width,height)
  for(const colorScheme of ['dark','light'] as const){
   await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
   await trigger.press('Enter')
   await expect(panel.getByText(title,{exact:true})).toBeInViewport({ratio:1})
   const output=panel.locator('pre[tabindex]')
   await expect(output).toBeInViewport()
   await expect(panel.getByRole('button',{name:'Done'})).toBeInViewport({ratio:1})
   await panel.screenshot({path:'test-results/background-'+width+'-'+colorScheme+'.png',scale:'css'})
   await output.press('End')
   await expect.poll(()=>output.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(1)
   await page.keyboard.press('Escape')
   await expect(trigger).toBeFocused()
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
 await page.getByRole('button',{name:'Background tasks, 2'}).click()
 const panel=page.getByRole('dialog',{name:'Background tasks'})
 const stop=panel.getByRole('button',{name:'Stop task',exact:true}).first()
 await expect(panel).toContainText('50% complete')
 await stop.click()
 pid=15
 await panel.getByRole('button',{name:'Confirm stop'}).click()
 await expect(panel).toContainText('changed or finished')
 expect(stopped).toBe(false)
 await expect(panel).toContainText('PID 15')
 await stop.click()
 await panel.screenshot({path:'test-results/jobs-small-light.png',scale:'css'})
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
 const trigger=page.getByRole('button',{name:'Task progress'})
 await trigger.click()
 const panel=page.getByRole('dialog',{name:'Task progress'})
 await expect(panel).toContainText('1 of 2 complete')
 await expect(panel).toContainText('Check printer')
 await expect(panel).toContainText('Run print-run')
 await panel.locator('summary').press('Enter')
 await expect(panel.getByRole('region',{name:'Output'})).toHaveText('Color sample')
 await expect(panel).not.toContainText('Another run')
 await panel.getByRole('button',{name:'Hide from chat'}).click()
 await expect(trigger).toHaveCount(0)
 await page.reload()
 await expect(page.locator('.chat-title')).toContainText('Jasper')
 const inspector=page.getByRole('button',{name:'Inspector',exact:true})
 if(await inspector.getAttribute('aria-expanded')!=='true')await inspector.click()
 await page.getByRole('tab',{name:'Activity',exact:true}).click()
 await page.getByRole('button',{name:'Progress details'}).click()
 await panel.getByRole('button',{name:'Refresh progress'}).click()
 await expect(panel.getByText('Use matte stock.')).toBeVisible()
 await expect(trigger).toHaveCount(0)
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
