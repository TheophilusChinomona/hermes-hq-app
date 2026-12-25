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
  // Enter would queue it (outbox.spec.ts). A draft that is only typed stays a draft.
  server.offline=false
  await page.locator('.offline-toast').click()
  await expect(page.locator('.cached-chat')).toHaveCount(0)
  await expect(page.locator('.message').filter({hasText:'Studio review'})).toHaveCount(1)
  await expect(page.locator('#composer')).toHaveValue('Pick up the notes tomorrow')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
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

test('the chat list and Jobs open from saved copies while the gateway is away', async ({ hq: { page, server, dir } }, info) => {
  server.threads.set('jasper-outline', [{ row_id: 1, role: 'user', text: 'Draft the outline' }])
  server.titles.set('jasper-outline', 'Book outline')
  await jasper(page)
  const workspace = page.getByRole('navigation', { name: 'Workspace' })
  const sessions = async () => {
    await workspace.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Sessions', exact: true }).click()
  }
  const jobs = page.locator('.jobs-workspace')
  await workspace.getByRole('button', { name: 'Jobs', exact: true }).click()
  await expect(jobs.locator('.job-summary')).toHaveCount(5)
  await sessions()
  await expect(page.getByText('Book outline', { exact: true }).first()).toBeVisible()
  await expect.poll(async () => (await readdir(dir)).includes('offline-pages.bin')).toBe(true)
  expect((await readFile(join(dir, 'offline-pages.bin'))).includes('Morning briefing')).toBe(false)

  server.offline = true
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (server.offline && method !== 'profiles.list') throw Error('The gateway is offline.')
    return answer(profile, method, params)
  }
  await page.reload()
  await expect(page.getByRole('button', { name: 'Offline · Reconnect' })).toBeEnabled()
  await page.locator('.bot-button[data-profile="jasper"]').click()
  await workspace.getByRole('button', { name: 'Jobs', exact: true }).click()
  await expect(jobs).toContainText('Morning briefing')
  await expect(jobs.getByText(/^Last saved .* Reconnect to refresh$/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('jobs-offline.png'), scale: 'css' })
  await sessions()
  await expect(page.getByText('Book outline', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/^Last saved .* Reconnect to refresh$/).first()).toBeVisible()
  await page.screenshot({ path: info.outputPath('sessions-offline.png'), scale: 'css' })

  server.offline = false
  await page.locator('.offline-toast').click()
  await expect(page.getByText(/Reconnect to refresh$/)).toHaveCount(0)
  await page.evaluate(() => window.hq.call('offlineCopies', { on: false }))
  await expect.poll(async () => (await readdir(dir)).filter((name) => name.startsWith('offline-'))).toEqual([])
})
