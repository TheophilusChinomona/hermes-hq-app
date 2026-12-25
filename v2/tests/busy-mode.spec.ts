import {test,expect,jasper,type Fixture} from './support/fixture'
import type {Page} from 'playwright'
test.use({withAgent:true})
function authority(server:Fixture,answer:'accepted'|'ambiguous'|'refused'='accepted'){
 const base=server.answer.bind(server)
 server.answer=(profile,verb,p)=>{
   if(profile==='jasper'&&verb==='session.resume'){
     const snap=base(profile,verb,p) as {info:Record<string,unknown>}
     return {...snap,queue_held:false,info:{...snap.info,desktop_protocol:'hermes-gateway-v1'}}
   }
   if(profile==='jasper'&&(verb==='session.redirect'||verb==='session.steer'))
     return {...p,status:answer==='accepted'?'redirected':'rejected',...(answer==='refused'?{delivered:false}:{})}
   return base(profile,verb,p)
 }
 return ()=>server.calls.filter(q=>['session.redirect','session.steer','prompt.submit'].includes(q.method))
}
async function enter(page:Page,value:string,withKey='Enter'){
 const field=page.locator('#composer')
 await field.fill(value)
 await field.press(withKey)
 await expect(field).toHaveValue('')
}
async function mode(page:Page,choice:string){
 await page.getByRole('button',{name:'Settings',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Settings',exact:true})
 await dialog.getByRole('button',{name:'Typing & shortcuts',exact:true}).click()
 const field=dialog.getByRole('combobox',{name:'Send while replying'})
 await field.selectOption(choice)
 await expect(field).toHaveValue(choice)
 await page.keyboard.press('Escape')
 await expect(dialog).toHaveCount(0)
}
test('Auto guidance stays out of chat and a single command-return queues behind a correction',async({hq:{page,server}})=>{
 const calls=authority(server)
 await jasper(page)
 await mode(page,'auto')
 await enter(page,'hold the print')
 await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
 expect(calls()[0].params.api_text).toContain('[Hermes HQ Auto]')
 await expect(page.locator('.chat')).not.toContainText('delegate_task')
 await enter(page,'Use blue ink')
 await expect.poll(()=>calls().length).toBe(2)
 expect(calls()[1].method).toBe('session.redirect')
 expect(calls()[1].params).toMatchObject({execution_generation:1,text:'Use blue ink',session_id:'jasper-main'})
 await expect(page.locator('.chat')).toContainText('Use blue ink')
 await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
 await enter(page,'Prepare another print','Meta+Enter')
 await expect.poll(()=>calls().length).toBe(3)
 expect(calls()[2].params).toMatchObject({queued:true,text:'Prepare another print'})
 expect(calls()[2].params.api_text).toBeUndefined()
})
test('a link sent during a summary queues once in the same chat and keeps Auto',async({hq:{page,server}})=>{
 const calls=authority(server,'ambiguous')
 await jasper(page)
 await mode(page,'auto')
 await enter(page,'hold the proof')
 await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
 const field=page.locator('#composer')
 const link='https://example.org/print?size=a4'
 await field.fill(link)
 await expect(page.getByRole('button',{name:'Steer reply',exact:true})).toBeVisible()
 server.send('jasper','jasper-main','status.update',{kind:'compressing'})
 await expect(page.getByRole('button',{name:'Queue message',exact:true})).toBeVisible()
 await field.press('Enter')
 const row=page.locator('.message.user').filter({hasText:link})
 await expect(row.locator('.delivery')).toContainText('Queued')
 await expect(row).toHaveCount(1)
 await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
 expect(calls().map(q=>q.method)).toEqual(['prompt.submit','prompt.submit'])
 expect(calls()[1].params).toMatchObject({queued:true,session_id:'jasper-main',text:link,input_id:expect.any(String)})
 expect(calls()[1].params.input_id).not.toBe(calls()[0].params.input_id)
 expect(calls()[1].params.api_text).toContain('[Hermes HQ Auto]')
})
test('a saved Queue default can be steered once without changing the next message',async({hq:{page,server,resize}})=>{
 const calls=authority(server)
 await jasper(page)
 await mode(page,'queue')
 await page.reload()
 await expect(page.locator('.chat-title')).toContainText('Jasper')
 await enter(page,'hold for the next print')
 await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
 expect(calls()[0].params.api_text).toBeUndefined()
 await resize(520,500)
 await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
 const field=page.locator('#composer')
 await field.fill('Change to blue')
 await page.getByRole('button',{name:'Composer actions'}).click()
 await page.getByRole('menuitem',{name:'Send this message'}).press('ArrowRight')
 await page.screenshot({path:'test-results/steer-once.png',scale:'css'})
 await page.getByRole('menuitem',{name:/^Steer(?:\s|$)/}).click()
 await expect.poll(()=>calls().length).toBe(2)
 expect(calls()[1].method).toBe('session.redirect')
 await field.fill('Order envelopes')
 await page.getByRole('button',{name:'Queue message',exact:true}).click()
 await expect.poll(()=>calls().length).toBe(3)
 expect(calls()[2].params.queued).toBe(true)
})
for(const outcome of ['refused','ambiguous'] as const)
test((outcome==='ambiguous'?'an ':'a ')+outcome+' steer never duplicates a user message',async({hq:{page,server}})=>{
 const calls=authority(server,outcome)
 await jasper(page)
 await mode(page,'steer')
 await enter(page,'hold that page')
 await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
 expect(calls()[0].params.api_text).toBeUndefined()
 await enter(page,'Use binding')
 if(outcome==='refused'){
  await expect.poll(()=>calls().length).toBe(4)
  expect(calls().map(q=>q.method)).toEqual(['prompt.submit','session.redirect','session.steer','prompt.submit'])
  expect(calls()[3].params).toMatchObject({queued:true,text:'Use binding'})
 }else{
  await expect(page.locator('.chat')).toContainText('Delivery unconfirmed',{timeout:30000})
  expect(calls().map(q=>q.method)).toEqual(['prompt.submit','session.redirect'])
 }
 await expect(page.locator('.chat').getByText('Use binding',{exact:true})).toHaveCount(1)
})

test('reopening an Auto conversation shows the original request once', async ({hq:{page,server,resize}}) => {
  const row = server.threads.get('jasper-main')![0]
  const words = row.text
  row.display_metadata = {typed_ask: words}
  row.content = row.text = '[Hermes HQ Auto]\n\n' + words
  await jasper(page)
  await resize(520, 500)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({colorScheme, reducedMotion: 'reduce'})
    await expect(page.locator('.message').filter({hasText: words})).toHaveCount(1)
    await expect(page.locator('.chat')).not.toContainText('[Hermes HQ Auto]')
  }
})

test('reopening keeps a literal Auto example with no submission evidence', async ({hq:{page,server}}) => {
  const row = server.threads.get('jasper-main')![0]
  row.content = row.text = '[Hermes HQ Auto]\n\nExplain this tag.'
  await jasper(page)
  await expect(page.locator('.chat .user .bubble').filter({hasText:'Explain this tag.'})).toContainText('[Hermes HQ Auto]')
})

test('Auto teaches only on accepted delivery and remembers the session after a full quit',async ({
  hq:{page,server,relaunch},
}) => {
  const calls = authority(server)
  await jasper(page)
  await mode(page,'auto')
  const prompt = 'Check the binding.'
  server.failNext = true
  await enter(page,prompt)
  await expect(page.locator('.delivery')).toContainText('try again')
  const first = calls()[0].params
  expect(first.api_text).toContain('Use this guidance only')
  expect(first.text).toBe(prompt)
  await page.getByRole('button',{name:'Retry',exact:true}).click()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received '+prompt)
  expect(calls()).toHaveLength(2)
  expect(calls()[1].params).toMatchObject({input_id:first.input_id,text:prompt,api_text:first.api_text})
  // An older gateway can store the model input without a public display field.
  const saved = server.threads.get('jasper-main')!.findLast(row => row.role === 'user')!
  saved.input_id = first.input_id
  saved.content = saved.text = first.api_text
  const next = await relaunch()
  await expect(next.page.locator('.user .bubble').filter({hasText:prompt})).toHaveCount(1)
  await expect(next.page.locator('.assistant .bubble').filter({hasText:'Received '+prompt})).toHaveCount(1)
  await expect.poll(() => next.page.evaluate(() => JSON.stringify(localStorage)), 'Auto is kept').toMatch(/sendWhileBusy[^,}]*auto/)
  // The saved chat shows before Hermes has confirmed the session.
  await expect.poll(() => server.calls.filter(q => q.method === 'session.resume' && q.params.session_id === 'jasper-main').length).toBeGreaterThan(1)
  await enter(next.page,'Same book.')
  await expect(next.page.locator('.assistant .bubble').last()).toHaveText('Received Same book.')
  expect(calls()).toHaveLength(3)
  expect(calls()[2].params.api_text).toBe('[Hermes HQ Auto]\n\nSame book.')
  await expect(next.page.locator('.chat')).not.toContainText('Use this guidance only')
  await expect(next.page.locator('.chat')).not.toContainText('[Hermes HQ Auto]')
})
