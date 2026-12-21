import { expect, test, jasper } from './support/fixture'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

test.use({withAgent:true})

test('an interrupted turn that reached the chat is settled without a second submit', async ({hq:{page,server}})=>{
  await jasper(page)
  const draft=page.locator('#composer')
  server.interruptSubmit='after'
  await draft.fill('Check the seats')
  await draft.press('Enter')
  await expect(page.locator('.assistant .bubble').last()).toContainText('I received the notes.')
  await expect(page.locator('.delivery')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.assistant .bubble').last()).toContainText('I received the notes.')
  await expect(page.locator('.user .bubble').filter({hasText:'Check the seats'})).toHaveCount(1)
  await expect(draft).toHaveValue('')
  expect(await page.evaluate(()=>window.hq.call('recoveryList',undefined))).toEqual([])
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(1)
})

test('a matching message without the input ID requires review before a possible duplicate', async ({hq:{page,server}})=>{
  await jasper(page)
  server.interruptSubmit = 'unidentified'
  const draft = page.locator('#composer')
  await draft.fill('Check the seats')
  await draft.press('Enter')
  await expect(page.locator('.assistant .bubble').last()).toContainText('I received the notes.')
  const delivery = page.locator('.delivery')
  await delivery.getByRole('button', {name: 'Check delivery'}).click()
  await expect(delivery.getByRole('alert')).toContainText('may duplicate')
  await expect(delivery.getByRole('button', {name: 'Send anyway'})).toBeEnabled()
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(1)
  expect(await page.evaluate(()=>window.hq.call('recoveryList',undefined))).toHaveLength(1)
})

test('an identical previous turn cannot swallow an interrupted one after restart',async ({hq:{page,server}})=>{
  const sid='jasper-main', rows=server.threads.get(sid)!
  rows.push({row_id:rows.length+1,role:'user',text:'Yes',timestamp:Date.now()/1000})
  await page.getByTitle('Jasper',{exact:true}).click()
  await expect(page.locator('.user .bubble').last()).toHaveText('Yes')
  const draft=page.locator('#composer')
  server.interruptSubmit='before'
  await draft.fill('Yes')
  await draft.press('Enter')
  await expect(page.locator('.delivery')).toContainText('Delivery unconfirmed')
  await page.reload()
  await expect(page.locator('.delivery')).toHaveCount(1)
  await expect(draft).toHaveValue('')
  await expect(page.locator('.delivery')).not.toContainText('Send again')
  await page.locator('.delivery').getByRole('button',{name:'Check delivery'}).click()
  await page.locator('.delivery').getByRole('button',{name:'Send again'}).click()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received Yes')
  await expect(page.locator('.delivery')).toHaveCount(0)
  const submits=server.calls.filter(c=>c.method==='prompt.submit')
  expect(submits).toHaveLength(2)
  expect(submits[0].params.input_id).toBe(submits[1].params.input_id)
  expect(submits[0].params.session_id).toBe(sid)
  expect(submits[1].params.session_id).toBe(sid)
  await expect.poll(async()=>page.evaluate(()=>window.hq.call('recoveryList',undefined))).toEqual([])
})

test('a changed attachment can be removed without losing other files or sending automatically',async ({hq:{page,server,dir}})=>{
  await jasper(page)
  const draft=page.locator('#composer')
  await draft.fill('Check both files')
  await draft.evaluate(el=>{
    const data=new DataTransfer()
    for(const name of ['one.txt','two.txt']) data.items.add(new File([name],name,{type:'text/plain'}))
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(2)
  server.interruptSubmit='before'
  await draft.press('Enter')
  await expect(page.locator('.delivery')).toContainText('Delivery unconfirmed')
  const folder=join(dir,'Attachments')
  for(const part of await readdir(folder)){
    const path=join(folder,part,'two.txt')
    if(await readFile(path).catch(()=>null))await writeFile(path,'Changed since sending')
  }
  await page.reload()
  await expect(page.locator('.delivery')).toContainText('missing files')
  const list=await page.evaluate(()=>window.hq.call('recoveryList',undefined))
  expect(JSON.stringify(list)).not.toContain(dir)
  expect(list[0].files).toEqual(['one.txt','two.txt'])
  await page.locator('.delivery').getByRole('button',{name:'Edit'}).click()
  await expect(draft).toHaveValue('Check both files')
  await expect(page.getByRole('button',{name:'Choose two.txt again'})).toBeVisible()
  await page.getByRole('button',{name:'Remove two.txt'}).click()
  await expect(page.locator('.attachment-tray')).toContainText('one.txt')
  await page.reload()
  await expect(draft).toHaveValue('Check both files')
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
  await expect(page.locator('.attachment-tray')).toContainText('one.txt')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(1)
})

test('reopening checks past a long reply before offering to resend', async ({ hq: { page, server } }) => {
  await jasper(page)
  const draft = page.locator('#composer')
  server.interruptSubmit = 'before'
  await draft.fill('Review the build logs')
  await draft.press('Enter')
  await expect(page.locator('.delivery')).toContainText('Delivery unconfirmed')
  const rows = server.threads.get('jasper-main')!
  const send = server.calls.find(c => c.method === 'prompt.submit')!
  rows.push({ row_id: rows.length + 1, role: 'user', text: send.params.text, input_id: send.params.input_id, timestamp: Date.now() / 1000 })
  for (let i = 0; i < 100; i++)
    rows.push({ row_id: rows.length + 1, role: 'assistant', text: 'Checked file ' + i, timestamp: Date.now() / 1000 })
  await page.reload()
  await expect(page.locator('.assistant .bubble').last()).toContainText('Checked file 99')
  await expect(page.locator('.delivery')).toHaveCount(0)
  expect(await page.evaluate(() => window.hq.call('recoveryList', undefined))).toEqual([])
  expect(server.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(1)
})
