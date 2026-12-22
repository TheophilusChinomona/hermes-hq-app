import type { BrowseSection } from '../src/shared/gateways'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.use({ withWorkspace: true })

test('Browse all Bots independently replaces an open and closed source with one real batch and no windows', async ({hq:{app,page,server,resize}}, info) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  let release: (() => void) | undefined
  try {
    await installStudio(app, studio)
    // Count authenticated HTTP setup separately from metadata RPC batches.
    await app.evaluate((_, base) => {
      const previous = globalThis.fetch
      const state = globalThis as typeof globalThis & {brokerHttp:{method:string; route:string}[]}
      state.brokerHttp = []
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin === base) state.brokerHttp.push({method:init?.method ?? 'GET', route:url.pathname})
        return previous(input, init)
      }
    }, base)
    await app.evaluate(() => { (globalThis as typeof globalThis & {studioAttempts:number}).studioAttempts = 1 })
    await jasper(page)
    await page.locator('#composer').fill('Keep this local draft')
    await page.evaluate(address => window.hq.call('gatewayAdd', {address, name:'Studio'}), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find(w => w !== page)!
    await jasper(remote)
    const id = await remote.evaluate(async () => (await window.hq.call('gatewayList', undefined)).active)
    await remote.close()
    await expect.poll(() => app.windows().length).toBe(1)
    await expect.poll(() => studio.gateway.clients.size).toBe(0)

    const answer = studio.answer.bind(studio)
    const gate = new Promise<void>(resolve => { release = resolve })
    let blocked = true
    studio.answer = (profile, method, params) => method === 'profiles.list' && blocked
      ? gate.then(() => answer(profile, method, params)) : answer(profile, method, params)
    await app.evaluate(() => { (globalThis as typeof globalThis & {brokerHttp:unknown[]}).brokerHttp = [] })
    const before = studio.calls.length
    const localBefore = server.calls.filter(c => c.method === 'profiles.list').length
    const windowIds = await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().map(w => w.id))
    await resize(520,500)
    await page.emulateMedia({colorScheme:'light', reducedMotion:'reduce'})
    await page.locator('.place-bar').getByRole('button', {name:'More',exact:true}).click()
    await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Gateways',exact:true}).click()
    await page.getByRole('button',{name:/Browse all Bots/}).click()
    const dialog = page.getByRole('dialog',{name:'All Gateways',exact:true})
    await expect(dialog.getByRole('button',{name:/Jasper/})).toHaveCount(1)
    await expect(dialog).toContainText('Connecting…')
    await expect.poll(() => studio.calls.slice(before).filter(c => c.method === 'profiles.list').length).toBe(1)
    // The existing picker and explicit refresh share the same in-flight batch.
    const legacy = page.evaluate(() => window.hq.call('gatewayDirectory',{refresh:true}))
    await dialog.getByRole('searchbox').fill('Jasper')
    expect(studio.calls.slice(before).filter(c => c.method === 'profiles.list')).toHaveLength(1)
    blocked = false
    release!()
    await legacy
    await expect(dialog.getByRole('button',{name:/Jasper/})).toHaveCount(2)
    expect(studio.calls.slice(before).filter(c => c.method === 'profiles.list')).toHaveLength(1)
    const openDirectoryRoster = server.calls.filter(c => c.method === 'profiles.list').length-localBefore
    expect(openDirectoryRoster).toBe(0)
    expect(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().map(w => w.id))).toEqual(windowIds)
    await page.screenshot({path:info.outputPath('browse-light-compact.png')})

    // Run past the former 25 s renderer poll twice. No browse poll survives.
    await page.clock.install()
    await page.clock.fastForward(80_000)
    expect(studio.calls.slice(before).filter(c => c.method === 'profiles.list')).toHaveLength(1)
    await dialog.getByRole('searchbox').clear()
    studio.offline = true
    await dialog.getByRole('button',{name:'Refresh',exact:true}).click()
    await expect(dialog.getByRole('button',{name:/Jasper/})).toHaveCount(1)
    await expect(dialog).toContainText('Offline')
    await dialog.getByRole('searchbox').fill('Studio Jasper')
    await expect(dialog.getByRole('button',{name:/Jasper/})).toHaveCount(0)
    await dialog.getByRole('searchbox').clear()
    const sections = await page.evaluate(() => window.hq.call('gatewayDirectory',{refresh:false}))
    expect(sections.find(s => s.id === id)?.bots).toEqual([])
    expect(studio.calls.slice(before).filter(c => c.method === 'profiles.list')).toHaveLength(2)
    await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
    await dialog.getByRole('button',{name:'Open gateway',exact:true}).scrollIntoViewIfNeeded()
    await page.screenshot({path:info.outputPath('browse-dark-partial-error.png')})
    studio.offline = false
    await dialog.getByRole('button',{name:'Refresh',exact:true}).click()
    await expect(dialog.getByRole('button',{name:/Jasper/})).toHaveCount(2)
    expect(studio.calls.slice(before).filter(c => c.method === 'profiles.list')).toHaveLength(3)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect.poll(() => studio.gateway.clients.size).toBe(0)
    await expect(page.locator('#composer')).toHaveValue('Keep this local draft')
    expect(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().map(w => w.id))).toEqual(windowIds)
    expect(studio.calls.slice(before).some(c => c.method === 'inbox.list' || c.method === 'session.transcript' || c.method === 'prompt.submit')).toBe(false)
    const counts = Object.fromEntries([...new Set(studio.calls.slice(before).map(c => c.method))].map(method => [method, studio.calls.slice(before).filter(c => c.method === method).length]))
    const http = await app.evaluate(() => (globalThis as typeof globalThis & {brokerHttp:{method:string; route:string}[]}).brokerHttp)
    const measured = {closedSourceRpc:counts,closedSourceRpcTotal:studio.calls.length-before,closedSourceHttp:http,openDirectoryRoster,openRoutineRoster:server.calls.filter(c=>c.method==='profiles.list').length-localBefore-openDirectoryRoster,newWindows:0}
    await info.attach('request-counts', {body:JSON.stringify(measured),contentType:'application/json'})
    console.log('BROKER_REQUEST_COUNTS', JSON.stringify(measured))
  } finally {
    release?.()
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('broker IPC refuses forged operations, cross-window offers, obsolete views and subframes', async ({hq:{app,page}}) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => { (globalThis as typeof globalThis & {studioAttempts:number}).studioAttempts = 1 })
    await jasper(page)
    await page.evaluate(address => window.hq.call('gatewayAdd',{address,name:'Studio'}),base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find(w => w !== page)!
    await jasper(remote)
    const {sections} = await page.evaluate(() => window.hq.call('gatewayBrowse',{action:'start',view:'fixture-a'}))
    const row = sections!.find(s => s.id === '')!.bots.find(b => b.profile === 'jasper')!.row
    await remote.evaluate(() => window.hq.call('gatewayBrowse',{action:'start',view:'fixture-a'}))
    await expect(remote.evaluate(row => window.hq.call('gatewayBrowse',{action:'open',view:'fixture-a',row}),row)).rejects.toThrow(/gateway changed/)
    await expect(page.evaluate(() => window.hq.call('gatewayBrowse', {action:'write',view:'fixture-a'} as never))).rejects.toThrow()
    await expect(page.evaluate(() => window.hq.call('gatewayBrowse', {action:'refresh',view:'fixture-a',url:'https://other.example.invalid'} as never))).rejects.toThrow()
    await page.evaluate(() => window.hq.call('gatewayBrowse',{action:'stop',view:'fixture-a'}))
    await expect(page.evaluate(row => window.hq.call('gatewayBrowse',{action:'open',view:'fixture-a',row}),row)).rejects.toThrow(/gateway changed/)
    // Real Electron IPC with the correct sender but a foreign main-frame URL.
    const untrusted = await app.evaluate(async ({BrowserWindow}) => {
      const win = new BrowserWindow({show:false,webPreferences:{nodeIntegration:true,contextIsolation:false}})
      await win.loadURL('about:blank')
      try { return await win.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke('hq:call','gatewayBrowse',{action:'start',view:'foreign'})`).then(() => 'accepted', e => String(e)) }
      finally { win.destroy() }
    })
    expect(untrusted).toContain('did not come from the desktop app')
    // Structural main-frame guard also rejects frames belonging to an owned WebContents.
    const frameGuard = await app.evaluate(async ({ipcMain,BrowserWindow}) => {
      const owner = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('file:'))!
      const handler = (ipcMain as unknown as {_invokeHandlers:Map<string,(event:unknown,key:string,payload:unknown)=>unknown>})._invokeHandlers.get('hq:call')!
      try { await handler({sender:owner.webContents,senderFrame:{url:owner.webContents.getURL()}},'gatewayBrowse',{action:'start',view:'frame'}); return 'accepted' }
      catch(e) { return String(e) }
    })
    expect(frameGuard).toContain('did not come from the desktop app')
    const result = await remote.evaluate(() => window.hq.call('gatewayBrowse',{action:'refresh',view:'fixture-a'}))
    expect((result.sections as BrowseSection[]).length).toBe(2)
    await remote.evaluate(() => window.hq.call('gatewayBrowse',{action:'stop',view:'fixture-a'}))
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
