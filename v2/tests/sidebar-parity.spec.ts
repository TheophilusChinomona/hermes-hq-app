import { test, expect, jasper, Fixture } from './support/fixture'
import { base, installStudio } from './support/studio'
import type { Locator, Page } from '@playwright/test'

test.use({withWorkspace:true})

const command=(page:Page,name:string)=>page.getByRole('menuitem',{name,exact:true})
const rail=(page:Page)=>page.getByRole('navigation',{name:'Workspace'})
const order=(page:Page)=>rail(page).locator('.place-bar button[data-place]').evaluateAll(
  items=>items.map(row=>row.getAttribute('data-place')),
)

async function contextOnBlank(page:Page,area:Locator,exclusions:string) {
  const point=await area.evaluate((root,exclude)=>{
    const r=root.getBoundingClientRect()
    for(let y=r.bottom-7;y>r.top+3;y-=3){
      for(const x of [r.left+r.width/2,r.left+2,r.right-3]){
        const item=document.elementFromPoint(x,y)
        if(item&&root.contains(item)&&!item.closest(exclude))return {x,y}
      }
    }
  },exclusions)
  if(!point)throw Error('No accessible space between controls')
  await page.mouse.click(point.x,point.y,{button:'right'})
}

test('drag a destination between pins, add from empty rail space and restore the mixed order on restart',async({
  hq:{page,server,resize,relaunch},
})=>{
  await jasper(page)
  await resize(1260,840)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  const field=page.locator('#composer')
  await field.fill('Keep this rail note')
  const button=(name:string)=>rail(page).getByRole('button',{name,exact:true})
  await page.getByRole('button',{name:'Toggle compact sidebar'}).press('Enter')
  await contextOnBlank(page,rail(page),'button,[popover],.usage-limits')
  await command(page,'Add to sidebar').press('ArrowRight')
  await command(page,'Sessions').press('Enter')
  await expect(button('Sessions')).toBeVisible()
  const before=await order(page)
  const source=before.indexOf('sessions')
  expect(source).toBeGreaterThan(1)
  await button('Sessions').dragTo(rail(page).locator('.place-bar button[data-place]').nth(1))
  const expected=before.filter(i=>i!=='sessions')
  expected.splice(1,0,'sessions')
  await expect.poll(()=>order(page)).toEqual(expected)
  await button('More').press('Shift+F10')
  await command(page,'Sidebar settings…').press('Enter')
  await expect(page.getByRole('dialog',{name:'Edit pins'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('Keep this rail note')
  const next=await relaunch()
  await expect(next.page.locator('#composer')).toHaveValue('Keep this rail note')
  await expect.poll(()=>order(next.page)).toEqual(expected)
  await expect(next.page.getByRole('button',{name:'Expand sidebar'})).toBeVisible()
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('a gateway list that arrives late joins the open rail menu without taking the keyboard',async({
  hq:{page,app,resize},
})=>{
  await jasper(page)
  await resize(1260,840)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Toggle compact sidebar'}).press('Enter')
  await app.evaluate(({BrowserWindow,ipcMain})=>{
    type Handler=(event:unknown,key:string,payload:unknown)=>unknown
    const handler=(ipcMain as unknown as {_invokeHandlers:Map<string,Handler>})._invokeHandlers.get('hq:call')!
    const held=globalThis as unknown as {showGateways:()=>void}
    const ready=new Promise<void>(done=>{held.showGateways=done})
    BrowserWindow.getAllWindows()[0].webContents.ipc.handle('hq:call',async(event,key:string,payload:unknown)=>{
      if(key!=='gatewayList')return handler(event,key,payload)
      await ready
      return {active:'local',gateways:[{id:'local',name:'Local gateway',kind:'local'}]}
    })
  })
  await rail(page).getByRole('button',{name:'More',exact:true}).press('Shift+F10')
  const settings=command(page,'Sidebar settings…')
  await expect(settings).toBeVisible()
  await expect(command(page,'Switch gateway')).toHaveCount(0)
  await settings.focus()
  await app.evaluate(()=>(globalThis as unknown as {showGateways:()=>void}).showGateways())
  await expect(command(page,'Switch gateway')).toBeVisible()
  await expect(settings).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog',{name:'Edit pins'})).toBeVisible()
})

test('blank-space Bot menu changes sorting, grouping and visibility without losing manual order or hidden Bots',async({
  hq:{page,server,resize},
},info)=>{
  await resize(1320,900)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await jasper(page)
  const draft=page.locator('#composer')
  await draft.fill('Do not change the current Bot')
  const side=page.locator('.side-scroll')
  const item=(name:string)=>command(page,name)
  const button=(id:string)=>side.locator('.bot-button[data-profile="'+id+'"]')
  const open=()=>page.locator('.side-top').getByRole('button',{name:'New Bot',exact:true}).press('Shift+F10')
  const option=async(name:string,choice:string)=>{
    await open()
    await item(name).press('ArrowRight')
    await page.getByRole('menuitemradio',{name:choice,exact:true}).press('Enter')
  }
  const visible=()=>side.locator('.bot-button:not([data-hidden])').evaluateAll(items=>items.map(b=>b.getAttribute('data-profile')))
  await contextOnBlank(page,side,'button,.bot-entry,.group-title')
  for(const label of ['New Bot','New chat','New group chat','New section','Sort by','Group by','Bots in sidebar','Chats under Bots'])
    await expect(page.getByRole('menuitem',{name:new RegExp('^'+label+'(?: ⌥| Ctrl|$)')})).toBeVisible()
  await expect(page.getByRole('menuitemcheckbox',{name:'Show hidden Bots'})).toBeVisible()
  await page.keyboard.press('Escape')
  await button('tulip').click({button:'right'})
  await item('Hide from Bots').press('Enter')
  const hidden=side.getByRole('button',{name:/Hidden Bots 1/}).first()
  await expect(hidden).toBeVisible()
  await open()
  await page.getByRole('menuitemcheckbox',{name:'Show hidden Bots'}).press('Enter')
  await expect(hidden).toHaveCount(0)
  await open()
  await page.getByRole('menuitemcheckbox',{name:'Show hidden Bots'}).press('Enter')
  await expect(hidden).toBeVisible()
  const before=await visible()
  const sections=()=>side.locator('.bot-group').evaluateAll(groups=>groups.map(group=>[
    group.querySelector('.group-title button')?.textContent,
    Array.from(group.querySelectorAll('.bot-button'),b=>b.getAttribute('data-profile')).sort(),
  ]))
  const bySection=await sections()
  const pins=await side.locator('.pin-grid .bot-button,.pin-rows .bot-button').evaluateAll(
    items=>items.map(b=>b.getAttribute('data-profile')),
  )
  expect(pins.length).toBeGreaterThan(0)
  await option('Bots in sidebar','Pinned Bots only')
  await expect.poll(visible).toEqual(pins)
  await option('Bots in sidebar','None')
  await expect.poll(visible).toEqual([])
  await expect(side.getByRole('button',{name:'Show all Bots'})).toBeVisible()
  await option('Bots in sidebar','All Bots')
  await expect.poll(visible).toEqual(before)
  await option('Group by','None')
  await expect(side.locator('.bot-group:not(:has(.group-title))')).toHaveCount(1)
  await expect(side.locator('.group-title')).toHaveCount(1)
  await expect(hidden).toBeVisible()
  await option('Sort by','Manual')
  const plain=side.locator('.bot-group .bot-button:not([data-hidden])')
  const sequence=()=>plain.evaluateAll(items=>items.map(b=>b.getAttribute('data-profile')))
  const original=await sequence()
  expect(original.length).toBeGreaterThan(2)
  await plain.last().dragTo(plain.first())
  const manual=[original.at(-1),...original.slice(0,-1)]
  await expect.poll(sequence).toEqual(manual)
  await option('Sort by','Recent activity')
  await open()
  await item('Sort by').press('ArrowRight')
  await expect(page.getByRole('menuitemradio',{name:'Recent activity'})).toHaveAttribute('aria-checked','true')
  await page.screenshot({path:info.outputPath('sort-bots.png'),scale:'css'})
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await option('Sort by','Manual')
  await expect.poll(sequence).toEqual(manual)
  await option('Group by','Sections')
  await expect.poll(sections).toEqual(bySection)
  expect((await visible()).sort()).toEqual([...before].sort())
  await expect(side.locator('.bot-group').filter({hasText:'Work'}).first()).toBeVisible()
  await option('Chats under Bots','Pinned only')
  await expect(draft).toHaveValue('Do not change the current Bot')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('Recent activity places a newly created Bot above older chats after restart', async ({
  hq: { page, relaunch },
}) => {
  await jasper(page)
  await page.evaluate(() => window.hq.call('create', {
    id: 'nova', name: 'Nova', shape: 'sun', color: '#334499', section: 'Home',
  }))
  const { page: next } = await relaunch()
  const rows = next.locator('.side-scroll .bot-group .bot-button:not([data-hidden])')
  await expect(next.locator('.bot-button[data-profile="nova"]')).toBeVisible()
  for (const [menu, choice] of [['Group by', 'None'], ['Sort by', 'Recent activity']]) {
    await next.locator('.side-top').getByRole('button', { name: 'New Bot', exact: true }).press('Shift+F10')
    await command(next, menu).press('ArrowRight')
    await next.getByRole('menuitemradio', { name: choice, exact: true }).press('Enter')
  }
  await expect(rows.first()).toHaveAttribute('data-profile', 'nova')
  await expect(next.locator('.chat-title')).toContainText('Jasper')
})

test('switch gateways on a collapsed rail and return to each account’s unsent draft',async({
  hq:{page,app,server,resize},
})=>{
  const studio=new Fixture()
  try{
    await installStudio(app,studio)
    await app.evaluate(()=>{
      ;(globalThis as typeof globalThis&{studioAttempts:number}).studioAttempts=1
    })
    await resize(1250,830)
    await jasper(page)
    await page.locator('#composer').fill('Local draft on this Mac')
    await page.evaluate(address=>window.hq.call('gatewayAdd',{address,name:'Studio'}),base)
    await expect.poll(()=>app.windows().length).toBe(2)
    const remote=app.windows().find(w=>w!==page)!
    await jasper(remote)
    await remote.locator('#composer').fill('Independent Studio draft')
    await remote.close()
    await expect.poll(()=>app.windows().length).toBe(1)
    await page.getByRole('button',{name:'Toggle compact sidebar'}).press('Enter')
    await contextOnBlank(page,rail(page),'button,[popover],.usage-limits')
    await command(page,'Switch gateway').press('ArrowRight')
    if(process.platform!=='linux'){
      await expect(page.getByRole('menuitemradio',{name:'Local Hermes'})).toBeChecked()
      await page.getByRole('menuitemradio',{name:'Studio'}).press('Enter')
    }else{
      await expect(command(page,'Local Hermes')).toBeDisabled()
      await command(page,'Studio').press('Enter')
    }
    await expect.poll(()=>app.windows().length).toBe(2)
    const reopened=app.windows().find(w=>w!==page)!
    await expect(reopened.locator('#composer')).toHaveValue('Independent Studio draft')
    await expect(page.locator('#composer')).toHaveValue('Local draft on this Mac')
    expect([...server.calls,...studio.calls].filter(c=>c.method==='prompt.submit')).toHaveLength(0)
    await reopened.close()
  }finally{studio.gateway.close()}
})
