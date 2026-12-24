import {test,expect,jasper,otherChats} from './support/fixture'
// A chat compacted in place, as a real gateway reports it: the list says
// 'local' and 92 messages, the snapshot says 'gui' and counts 62 archived rows.
for(const archived of [62,0])test('Sessions changes a chat whose snapshot differs from its list row'+(archived?' by archived rows':' by source')+', and Try again never repeats a removal',async({hq:{page,server}})=>{
 server.threads.set('jasper-long',[{role:'assistant',text:'A fictional long review.',row_id:1}]);server.titles.set('jasper-long','Long review')
 server.pinnedSessions.add('jasper-long')
 let count=92
 const answer=server.answer.bind(server)
 server.answer=(profile,method,params)=>{
  const result=answer(profile,method,params)
  if(method==='session.list')return {...result as object,sessions:(result as {sessions:{id:string}[]}).sessions.map(row=>row.id==='jasper-long'?{...row,source:'local',message_count:count}:row)}
  if(method==='session.resume'&&params.session_id==='jasper-long'){
   const snap=result as {info:object}
   const messages=Array.from({length:count+archived},(_,i)=>({role:'assistant',text:'Fictional row.',row_id:i+1,archived:i<archived}))
   return {...snap,info:{...snap.info,source:'gui'},message_count:count+archived,messages:archived?messages:[]}
  }
  return result
 }
 await jasper(page)
 await page.locator('.chat-tabs-all').click()
 const panel=otherChats(page),actions=panel.locator('.session-pair').filter({hasText:'Long review'}).getByRole('button',{name:'Session actions'})
 await actions.click()
 await page.getByRole('menuitem',{name:'Unpin chat',exact:true}).click()
 await expect.poll(()=>server.pinnedSessions.has('jasper-long')).toBe(false)
 await expect(panel.getByRole('alert')).toHaveCount(0)
 // A real change since the list was read still stops an archive or a delete.
 // Try again shows the chat as it is now and leaves that choice to the person.
 for(const [name,done] of [[/^Archive/,()=>server.archivedSessions.has('jasper-long')],[/^Delete/,()=>page.getByRole('button',{name:'Undo'}).isVisible()]] as const){
  await expect(actions).toBeEnabled()
  count+=3
  await actions.click()
  await page.getByRole('menuitem',{name}).click()
  const alert=panel.getByRole('alert')
  await expect(alert).toContainText('The conversation changed')
  await alert.getByRole('button',{name:'Try again'}).press('Enter')
  await expect(alert).toHaveCount(0)
  await expect(panel.locator('.session-pair').filter({hasText:'Long review'})).toContainText(count+' messages')
  await page.waitForTimeout(300)
  expect(await done()).toBe(false)
 }
 await actions.click()
 await page.getByRole('menuitem',{name:/^Archive/}).click()
 await expect.poll(()=>server.archivedSessions.has('jasper-long')).toBe(true)
})
test('Try again repeats a pin that did not reach the gateway',async({hq:{page,server}})=>{
 server.threads.set('jasper-long',[{role:'assistant',text:'A fictional long review.',row_id:1}]);server.titles.set('jasper-long','Long review')
 let fail=true
 const answer=server.answer.bind(server)
 server.answer=(profile,method,params)=>{
  if(fail&&method==='session.resume'&&params.session_id==='jasper-long')throw Error('The fictional gateway is busy.')
  return answer(profile,method,params)
 }
 await jasper(page)
 await page.locator('.chat-tabs-all').click()
 const panel=otherChats(page)
 await panel.locator('.session-pair').filter({hasText:'Long review'}).getByRole('button',{name:'Session actions'}).click()
 await page.getByRole('menuitem',{name:'Pin chat',exact:true}).click()
 await expect(panel.getByRole('alert')).toBeVisible()
 expect(server.pinnedSessions.has('jasper-long')).toBe(false)
 fail=false
 await panel.getByRole('alert').getByRole('button',{name:'Try again'}).click()
 await expect.poll(()=>server.pinnedSessions.has('jasper-long')).toBe(true)
 await expect(panel.getByRole('alert')).toHaveCount(0)
})
