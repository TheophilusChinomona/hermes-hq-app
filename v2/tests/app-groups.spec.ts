import {test,expect,jasper,type Fixture} from './support/fixture'
import type {Page} from '@playwright/test'
test.use({withAgent:true})
const meta='hermes-bots-groups'
function seedGroup(server:Fixture){
 server.hostedAvailable=false
 for(const member of server.profiles.filter(p=>p.name==='jasper'||p.name==='atlas'))member.ui_meta['hermes-bots'].groups=['Studio notes']
 const root=server.profiles.find(p=>p.name==='default')!
 root.ui_meta[meta]={version:2,extra:'keep',deleted:{Old:2},rooms:{'Studio notes':{revision:3,unrecognized:{value:42},
  members:[{name:'jasper',handle:'jasper',color:'blue'},{name:'atlas',handle:'atlas'}],
  log:[{id:'previous',at:Date.now()-5000,from:{name:'Jasper',kind:'member'},text:'The old draft is ready.'}]}}}
 root.ui_meta_revisions[meta]=4
 return root
}
async function openLegacy(page:Page,server:Fixture){
 await jasper(page)
 const root=seedGroup(server)
 await page.reload()
 const row=page.getByTitle('Studio notes',{exact:true})
 await expect(row).toHaveCount(1,{timeout:30000})
 await row.click()
 await expect(page.locator('.bubble')).toHaveText('The old draft is ready.')
 return {root,row}
}
for (const covered of [true, false]) test(
  covered ? 'a covered app-run group alerts once across a changed revision'
    : 'a background app-run group alerts once when its retained history stays at 400',
  async ({ hq: { app, page, server } }) => {
    await app.evaluate(({ Notification }) => {
      const alerts: string[] = []
      Reflect.set(globalThis, 'appGroupAlerts', alerts)
      Notification.isSupported = () => true
      Notification.prototype.show = function () { alerts.push(this.title) }
    })
    const notices = () => app.evaluate(() => Reflect.get(globalThis, 'appGroupAlerts'))
    await jasper(page)
    const root = seedGroup(server)
    const room = root.ui_meta[meta].rooms['Studio notes']
    const from = { name: 'Jasper', kind: 'member' }
    const start = Date.now() - 60_000
    if (!covered) room.log = Array.from({ length: 400 }, (_, i) => ({
      id: 'earlier-' + i, at: start + i, from, text: 'Note ' + i,
    }))
    await page.reload()
    const row = page.getByTitle('Studio notes', { exact: true })
    await expect(row).toBeVisible()
    if (covered) {
      await row.click()
      await expect(page.locator('.bubble')).toHaveText('The old draft is ready.')
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }
    const refresh = () => server.send('default', '', 'groups.changed', {})
    expect(await notices()).toEqual([])
    room.log.push({ id: 'from-ipad', at: Date.now(), from, text: 'New review from iPad' })
    room.revision++
    root.ui_meta_revisions[meta]++
    refresh()
    if (covered) await expect(page.locator('.bubble').last()).toHaveText('New review from iPad')
    else await expect(row).toContainText('New review from iPad')
    await expect.poll(notices).toEqual(['Studio notes'])
    const reads = () => server.calls.filter(c => c.method === 'groups.list').length
    const before = reads()
    refresh()
    await expect.poll(reads).toBeGreaterThan(before)
    expect(await notices()).toEqual(['Studio notes'])
  },
)
test('an older app-run room reopens and continues once, with per-member hidden sessions and no private chat crossover',async({hq:{page,server}})=>{
 const {root,row}=await openLegacy(page,server)
 const input=page.locator('#composer')
 const directCopy=JSON.stringify(server.threads.get('jasper-main'))
 await input.fill('@jasper Share the new drawing.')
 await input.press('Enter')
 await expect(page.locator('.assistant .bubble').last()).toHaveText('Jasper checked the drawing.',{timeout:30000})
 const prompts=()=>server.calls.filter(c=>c.method==='prompt.submit')
 expect(prompts()).toHaveLength(1)
 expect(prompts()[0].profile).toBe('jasper')
 expect(prompts()[0].params.text).toContain('The old draft is ready.')
 expect(prompts()[0].params.text).not.toContain('Friday')
 expect(prompts()[0].params.session_id).not.toBe('jasper-main')
 expect(server.calls.filter(c=>c.method==='session.create')).toMatchObject([{profile:'jasper',params:{title:expect.stringMatching(/^Group: Studio notes · /),hidden:true}}])
 expect(root.ui_meta[meta]).toMatchObject({version:3,extra:'keep',deleted:{'name:Old':2},rooms:{'name:Studio notes':{unrecognized:{value:42}}}})
 expect(root.ui_meta[meta].rooms['name:Studio notes'].log).toHaveLength(3)
 expect(server.calls.filter(c=>c.method==='groups.send'||c.method==='groups.create')).toHaveLength(0)
 await page.reload()
 await expect(row).toHaveCount(1,{timeout:30000})
 await expect(page.locator('.assistant .bubble')).toHaveText(['The old draft is ready.','Jasper checked the drawing.'])
 await page.locator('.assistant .bubble').last().click({button:'right'})
 await page.getByRole('menuitem',{name:'Reply',exact:true}).click()
 await input.fill('@jasper Revise it.')
 await input.press('Enter')
 await expect.poll(()=>prompts().length,{timeout:30000}).toBe(2)
 expect(prompts()[1].params.session_id).toBe(prompts()[0].params.session_id)
 await expect.poll(()=>root.ui_meta[meta].rooms['name:Studio notes'].log.length,{timeout:30000}).toBe(5)
 expect(server.calls.filter(c=>c.method==='session.create')).toHaveLength(1)
 expect(JSON.stringify(server.threads.get('jasper-main'))).toBe(directCopy)
})
test('a dropped receipt can be checked after a reload without replaying the group prompt',async({hq:{page,server}})=>{
 const {row}=await openLegacy(page,server)
 server.loseGroupReceipt=true
 await page.locator('#composer').fill('@jasper Check the drawing.')
 await page.locator('#composer').press('Enter')
 const check=page.getByRole('button',{name:'Check reply'})
 await expect(check).toBeVisible({timeout:30000})
 await page.reload()
 await expect(row).toHaveCount(1,{timeout:30000})
 await check.press('Enter')
 await expect(page.locator('.assistant .bubble').last()).toHaveText('Jasper checked the drawing.',{timeout:30000})
 await expect(check).toHaveCount(0)
 expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(1)
})
test('an explicit fallback group updates member profiles and can pause, resume, rename and disband',async({hq:{page,server}})=>{
 await jasper(page)
 server.hostedAvailable=false
 await page.getByRole('button',{name:'Create chat or group'}).click()
 await page.getByRole('menuitem',{name:'New group chat'}).click()
 await page.getByLabel('Group name').fill('Paper club')
 await page.locator('.group-editor').getByRole('button',{name:/Atlas/}).click()
 await page.getByRole('button',{name:'Create app-run group'}).click()
 const row=(name:string)=>page.getByTitle(name,{exact:true})
 await expect(row('Paper club')).toHaveCount(1,{timeout:30000})
 const groups=(name:string)=>server.profiles.find(p=>p.name===name)!.ui_meta['hermes-bots'].groups
 expect(groups('jasper')).toContain('Paper club')
 expect(groups('atlas')).toContain('Paper club')
 expect(groups('default')??[]).not.toContain('Paper club')
 await page.locator('#composer').fill('@all pause')
 await page.locator('#composer').press('Enter')
 const resume=page.getByRole('button',{name:'Resume all'})
 await expect(resume).toBeVisible({timeout:30000})
 expect(server.calls.some(c=>c.method==='prompt.submit')).toBe(false)
 await resume.press('Enter')
 await expect.poll(()=>server.calls.filter(c=>c.method==='prompt.submit').length,{timeout:30000}).toBeGreaterThanOrEqual(2)
 await expect(page.getByRole('button',{name:'Stop reply'})).toHaveCount(0,{timeout:30000})
 await row('Paper club').click({button:'right'})
 await page.getByRole('menuitem',{name:'Group info',exact:true}).click()
 let dialog=page.getByRole('dialog',{name:'Group info'})
 await dialog.locator('summary').filter({hasText:'Name and photo'}).click()
 await dialog.getByLabel('Group name').fill('Drawing club')
 await dialog.getByRole('button',{name:'Save name and photo'}).click()
 await expect(row('Drawing club')).toHaveCount(1,{timeout:30000})
 await expect(dialog.getByRole('heading',{name:'Drawing club'})).toBeVisible()
 expect(groups('jasper')).toEqual(['Drawing club'])
 expect(groups('atlas')).toEqual(['Drawing club'])
 await dialog.locator('summary').filter({hasText:'Disband group'}).click()
 await dialog.getByLabel('Type Drawing club to confirm').fill('Drawing club')
 await dialog.getByRole('button',{name:'Disband group',exact:true}).click()
 await expect(row('Drawing club')).toHaveCount(0,{timeout:30000})
 expect(groups('jasper')).toEqual([])
 expect(groups('atlas')).toEqual([])
 expect(server.calls.some(c=>c.method==='groups.disband'||c.method==='groups.create')).toBe(false)
})

test('dismissing a member question leaves a local receipt and no additional group message', async ({ hq: { page, server } }) => {
  const { root } = await openLegacy(page, server)
  server.groupReply = (profile, _text, sid) => {
    server.send(profile, sid, 'clarify.request', { prompt_id: 'agenda', reason: 'The team needs a location for the review.', question: 'Where should we meet?' })
    return undefined
  }
  await page.locator('#composer').fill('@jasper Check the plans.')
  await page.locator('#composer').press('Enter')
  const prompt = page.getByRole('group', { name: 'Hermes request' })
  await expect(prompt).toContainText('Where should we meet?', { timeout: 30000 })
  await prompt.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(prompt).toHaveCount(0)
  const receipt = page.locator('.dismissed-question')
  await expect(receipt).toContainText('Where should we meet?')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Decision received.', { timeout: 30000 })
  await page.reload()
  await expect(receipt).toHaveCount(1, { timeout: 30000 })
  expect(server.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(1)
  expect(server.calls.filter(c => c.method === 'clarify.respond').map(c => c.params.answer)).toEqual([''])
  const log = root.ui_meta[meta].rooms['name:Studio notes'].log
  expect(log).toHaveLength(3)
  expect(JSON.stringify(log)).not.toMatch(/Dismissed|Where should we meet/)
  // The local receipt belongs on the same history page as the original turn.
  for (let i = 0; i < 181; i++) {
    log.push({ id: 'later-' + i, at: Date.now() + i, from: { name: 'Jasper', kind: 'member' }, text: 'Update ' + i })
  }
  await page.reload()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Update 180')
  await expect(receipt).toHaveCount(0)
  // Scrolling the button into view can itself load the last page and remove
  // it before a click. Exercise explicit keyboard paging without that race.
  const earlier = page.getByRole('button', { name: 'Load earlier messages' })
  await earlier.evaluate((button) => button.focus({ preventScroll: true }))
  await expect(earlier).toBeFocused()
  await page.keyboard.press('Enter')
  // Loading above the current reading position preserves that position.
  // Move to the newly loaded page before checking its virtualized rows.
  await expect(page.locator('.transcript .earlier')).toHaveCount(0)
  await page.getByRole('log', { name: 'Messages' }).evaluate((pane) => { pane.scrollTop = 0 })
  await expect(receipt).toHaveCount(1)
  await expect(receipt).toContainText('Where should we meet?')
  expect(server.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(1)
})
