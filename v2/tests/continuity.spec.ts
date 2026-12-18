import { expect, test, jasper } from './support/fixture'
import { readFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'

test.use({withAgent:true})

test('a saved conversation reopens offline and refreshes once without losing the draft', async ({hq})=>{
  const {server,page,dir}=hq
  await jasper(page)
  await page.locator('#composer').fill('Pick up the notes tomorrow')
  await expect.poll(async()=>page.evaluate(async()=>(await window.hq.call('recentChats',undefined))?.selected)).toBe('jasper::')
  const encrypted=await readFile(join(dir,'recent-chats.bin'))
  expect(encrypted.includes('Friday')).toBeFalsy()
  server.offline=true
  await page.reload()
  await expect(page.getByRole('button',{name:'Offline · Reconnect'})).toBeEnabled()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(page.locator('.cached-chat')).toContainText('Last saved')
  await expect(page.locator('.message').filter({hasText:'Studio review'})).toHaveCount(1)
  await expect(page.locator('#composer')).toHaveValue('Pick up the notes tomorrow')
  await page.locator('#composer').press('Enter')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  server.offline=false
  await page.locator('.offline-toast').click()
  await expect(page.locator('.cached-chat')).toHaveCount(0)
  await expect(page.locator('.message').filter({hasText:'Studio review'})).toHaveCount(1)
  await expect(page.locator('#composer')).toHaveValue('Pick up the notes tomorrow')
})

test('pasted files survive reload and a missing selection can be removed separately',async ({hq})=>{
  const {page,dir}=hq
  await jasper(page)
  await page.locator('#composer').fill('Two files for review')
  await page.locator('#composer').evaluate(el=>{
    const data=new DataTransfer()
    for(const name of ['first.txt','second.txt']) data.items.add(new File([name],name,{type:'text/plain'}))
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(2)
  await expect.poll(async()=>page.evaluate(async()=> (await window.hq.call('draftIndex',undefined)).flatMap(d=>d.labels.map(f=>f.name)))).toEqual(['first.txt','second.txt'])
  const folder=join(dir,'Attachments')
  for(const part of await readdir(folder)) await rm(join(folder,part,'second.txt'),{force:true})
  await page.reload()
  await expect(page.getByRole('button',{name:'Choose second.txt again'})).toBeVisible()
  await expect(page.locator('#composer')).toHaveValue('Two files for review')
  await page.getByRole('button',{name:'Remove second.txt'}).click()
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
  await expect(page.locator('.attachment-tray')).toContainText('first.txt')
  await page.reload()
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
  await page.getByRole('button',{name:'Remove first.txt'}).click()
  await expect.poll(async()=>page.evaluate(()=>window.hq.call('draftIndex',undefined))).toEqual([])
})
