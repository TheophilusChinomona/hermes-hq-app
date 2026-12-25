import * as login from '../vendor/hermes/vault-login.generated'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

const agenda = 'https://studio.test/agenda'
const finishes = 'https://studio.test/finishes'

async function changeBrowserSetting(page: Page, name: string, value?: string) {
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Chat & browser', exact: true }).press('Enter')
  if (value) await panel.getByLabel(name, { exact: true }).selectOption(value)
  else await panel.getByRole('switch', { name, exact: true }).press('Space')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
}

async function openBrowser(app: ElectronApplication, page: Page) {
  // The embedded page has its own session, outside Playwright's main-window routing.
  // Intercept requests there before the first load. No web server or DNS is needed.
  await app.evaluate(({ app }) => {
    const installed = new WeakSet<Electron.Session>()
    app.on('web-contents-created', (_, contents) => {
      const session = contents.session
      if (installed.has(session)) return
      installed.add(session)
      session.protocol.handle('https', (request) => {
        const { hostname, pathname } = new URL(request.url)
        if (hostname !== 'studio.test') return new Response(null, { status: 404 })
        const title = pathname === '/agenda' ? 'Review agenda' : 'Brass finishes'
        return new Response(`<!doctype html><title>${title}</title><main>${title}</main>`, {
          headers: { 'Content-Type': 'text/html' },
        })
      })
    })
  })
  const toggle = page.locator('.chat-header').getByRole('button', { name: 'Browser', exact: true })
  const pane = page.getByRole('complementary', { name: 'Browser', exact: true })
  const button = (name: string) => pane.getByRole('button', { name, exact: true })
  const address = pane.getByRole('textbox', { name: 'Address or search' })
  const visit = async (url: string) => {
    await address.fill(url)
    await address.press('Enter')
    await expect.poll(() => guestURLs(app)).toEqual([url])
  }
  await toggle.press('Enter')
  await expect(pane).toBeVisible()
  return { toggle, pane, button, address, visit }
}

// An attached native view can cover a dialog even when the DOM looks correct.
function guestURLs(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, WebContentsView }) => {
    const shell = BrowserWindow.getAllWindows()[0]
    return shell.contentView.children.flatMap((child) => {
      if (!(child instanceof WebContentsView) || child.webContents === shell.webContents) return []
      const { width, height } = child.getBounds()
      if (!child.getVisible() || !width || !height || child.webContents.isLoadingMainFrame()) return []
      return [child.webContents.getURL()]
    })
  })
}

test('embedded pages navigate without desktop privileges and Ask appends a draft', async ({
  hq: { app, page, resize, server },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await prompt.fill('Keep the original draft.')
  const tools = page.getByRole('tab', { name: 'Tool calls' })
  await tools.click()
  const { pane, button, address, visit } = await openBrowser(app, page)
  await visit(agenda)
  const guest = await app.evaluate(async ({ webContents, session }, url) => {
    const page = webContents.getAllWebContents().find((entry) => entry.getURL() === url)!
    return {
      isolated: page.session !== session.defaultSession,
      content: await page.executeJavaScript('[document.title, typeof window.hq, typeof window.require]'),
    }
  }, agenda)
  expect(guest).toEqual({ isolated: true, content: ['Review agenda', 'undefined', 'undefined'] })
  await visit(finishes)
  await button('Back').click()
  await expect.poll(() => guestURLs(app)).toEqual([agenda])
  await button('Forward').click()
  await expect.poll(() => guestURLs(app)).toEqual([finishes])
  await expect(address).toHaveValue(finishes)
  await button('Ask Jasper').click()
  await expect(prompt).toHaveValue(
    /^Keep the original draft\.[\s\S]*Brass finishes[\s\S]*studio\.test\/finishes/,
  )
  expect(server.calls.some((entry) => entry.method === 'prompt.submit')).toBe(false)
  await address.fill('file:///blocked.html')
  await address.press('Enter')
  await expect(pane.getByRole('alert')).toBeVisible()
  await expect(prompt).toHaveValue(/Brass finishes/)
  expect(server.calls.some((entry) => entry.method === 'prompt.submit')).toBe(false)
  await button('Close browser').click()
  await expect.poll(() => guestURLs(app)).toEqual([])
  await expect(tools).toHaveAttribute('aria-selected', 'true')
})

test('tabs survive hiding the browser and stay with their own conversation', async ({
  hq: { app, page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const { toggle, pane, button, address, visit } = await openBrowser(app, page)
  await visit(agenda)
  await button('New tab').click()
  await expect(address).toHaveValue('')
  await visit(finishes)
  const agendaTab = pane.getByRole('tab', { name: 'Review agenda', exact: true })
  const finishTab = pane.getByRole('tab', { name: 'Brass finishes', exact: true })
  await finishTab.press('ArrowLeft')
  await expect(agendaTab).toBeFocused()
  // A later keyboard action in the same frame takes precedence over tab navigation.
  await agendaTab.evaluate(async (tab) => {
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    document.getElementById('browser-address')!.focus()
    await new Promise(requestAnimationFrame)
  })
  await expect(finishTab).toHaveAttribute('aria-selected', 'true')
  await expect(address).toBeFocused()
  await agendaTab.click()
  await expect.poll(() => guestURLs(app)).toEqual([agenda])
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings-dialog')).toBeVisible()
  await expect.poll(() => guestURLs(app)).toEqual([])
  await page.keyboard.press('Escape')
  await expect.poll(() => guestURLs(app)).toEqual([agenda])
  await toggle.click()
  await expect(pane).toBeHidden()
  await expect.poll(() => guestURLs(app)).toEqual([])
  await toggle.click()
  await expect.poll(() => guestURLs(app)).toEqual([agenda])
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(pane).toBeHidden()
  await expect.poll(() => guestURLs(app)).toEqual([])
  await toggle.click()
  await expect(address).toHaveValue('')
  await expect(pane.getByRole('tab', { name: 'Review agenda' })).toHaveCount(0)
  await button('Close browser').click()
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  if (!(await pane.isVisible())) await toggle.click()
  await pane.getByRole('tab', { name: 'Brass finishes', exact: true }).click()
  await expect.poll(() => guestURLs(app)).toEqual([finishes])
})

test('a draft keeps its tabs when Hermes assigns the chat, and the next draft starts clean', async ({
  hq: { app, page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const start = async () => {
    await page.getByRole('button', { name: 'Chat actions' }).click()
    await page.getByRole('menuitem', { name: 'New chat' }).click()
    await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  }
  await start()
  const { address, visit, toggle, button } = await openBrowser(app, page)
  await visit(agenda)
  const composer = page.locator('#composer')
  await composer.fill('Compare finishes')
  await composer.press('Enter')
  await expect(page.locator('.chat .assistant .bubble')).toHaveText('Received Compare finishes')
  await expect(address).toHaveValue(agenda)
  await expect.poll(() => guestURLs(app)).toEqual([agenda])
  await button('Close browser').click()
  await start()
  await toggle.click()
  await expect(address).toHaveValue('')
  await expect.poll(() => guestURLs(app)).toEqual([])
})

test('closing the last web tab returns to an empty address bar and releases its native view', async ({
  hq: { app, page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const { address, visit, button, pane } = await openBrowser(app, page)
  await visit(agenda)
  await expect(button('Close tab Review agenda')).toBeVisible()
  await page.mouse.move(8, 400)
  await page.screenshot({ path: 'test-results/browser-web.png', scale: 'css' })
  await button('Close tab Review agenda').click()
  await expect(address).toHaveValue('')
  await expect(pane.getByRole('tab')).toHaveCount(0)
  await expect.poll(() => guestURLs(app)).toEqual([])
})

test('a new draft respects a newer keyboard focus choice in the same frame', async ({ hq: { page } }) => {
  await jasper(page)
  await page.getByRole('button', { name: 'Chat actions' }).click()
  const start = page.getByRole('menuitem', { name: 'New chat' })
  const target = await start.evaluate(async (item) => {
    if (!(item instanceof HTMLButtonElement)) throw Error('Expected the new chat menu button')
    item.click()
    // Let the new chat mount, then move focus before the pending animation frame.
    await Promise.resolve()
    const button = document.getElementById('browser-toggle')!
    button.focus()
    await new Promise(requestAnimationFrame)
    return document.activeElement?.id
  })
  expect(target).toBe('browser-toggle')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('complementary', { name: 'Browser', exact: true })).toBeVisible()
})

test('a standalone URL gets a fixed preview, a labeled link stays inline and chat opening preserves the draft',async({hq:{app,page,server,resize}})=>{
  server.threads.get('jasper-main')![12].text=agenda+'\n\n[See options]('+finishes+')'
  await jasper(page)
  const {pane}=await openBrowser(app,page)
  const reply=page.locator('[data-mid="row:13"] .bubble')
  await expect(reply.locator('.link-chip')).toHaveCount(1)
  await expect(reply.locator('.link-chip')).toContainText('studio.test')
  await expect(reply.getByRole('link',{name:'See options'})).toBeVisible()
  await page.locator('#composer').fill('Draft for a page')
  await changeBrowserSetting(page, 'Open links in', 'chat')
  await page.reload()
  await expect(reply.locator('.link-chip')).toHaveCount(1)
  await resize(1200,820)
  await reply.locator('.link-chip').press('Enter')
  await expect(pane).toBeVisible()
  await expect.poll(()=>guestURLs(app)).toEqual([agenda])
  await pane.getByRole('button',{name:'Close browser'}).press('Enter')
  await expect(page.locator('#composer')).toHaveValue('Draft for a page')
  await changeBrowserSetting(page, 'Show link previews')
  await expect(reply.locator('.link-chip')).toHaveCount(0)
  await page.reload()
  await expect(reply.getByRole('link',{name:'See options'})).toBeVisible()
  await expect(reply.locator('.link-chip')).toHaveCount(0)
})

test('pinned pages and the exact selected tab outlive a reload, with website identity isolated by Bot',async({hq:{app,page,resize}})=>{
  await resize(1330,815)
  await jasper(page)
  await changeBrowserSetting(page, 'Keep website sign-ins')
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  const {toggle,pane,button,visit}=await openBrowser(app,page)
  await visit(agenda)
  const option=async(label:string)=>{
    await button('Browser options').press('Enter')
    await page.getByRole('menuitem',{name:label,exact:true}).press('Enter')
  }
  await option('Pin page for Jasper')
  await expect(pane.locator('[aria-label="Pinned"]')).toHaveCount(1)
  await app.evaluate(async({webContents},url)=>{
    const host=webContents.getAllWebContents().find(c=>c.getURL()===url)!
    await host.session.cookies.set({url,name:'fictional',value:'draft',expirationDate:Date.now()/1000+3600})
    await host.session.cookies.flushStore()
  },agenda)
  const cookies=()=>app.evaluate(async({webContents},url)=>{
    const host=webContents.getAllWebContents().find(c=>c.getURL().startsWith('https://studio.test/'))!
    return (await host.session.cookies.get({url,name:'fictional'})).length
  },agenda)
  await button('New tab').press('Enter')
  await visit(finishes)
  await option('Open in separate window')
  await expect(pane.getByRole('heading',{name:'Open in a separate window'})).toBeVisible()
  await expect.poll(()=>guestURLs(app)).toEqual([])
  await button('Return to chat').press('Enter')
  await expect.poll(()=>guestURLs(app)).toEqual([finishes])
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await toggle.click()
  await expect.poll(()=>guestURLs(app)).toEqual([finishes])
  await expect(pane.getByRole('tab')).toHaveCount(2)
  expect(await app.evaluate(({webContents},url)=>webContents.getAllWebContents().some(c=>c.getURL()===url),agenda)).toBe(false)
  expect(await cookies()).toBe(1)
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('studio.test')
  await changeBrowserSetting(page, 'Restore browser tabs')
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await toggle.click()
  await expect.poll(()=>guestURLs(app)).toEqual([agenda])
  await expect(pane.getByRole('tab')).toHaveCount(1)
  await expect(pane.locator('[aria-label="Pinned"]')).toHaveCount(1)
  await option('Clear chat tabs…')
  await page.getByRole('button',{name:'Clear tabs',exact:true}).click()
  await expect(pane.getByRole('heading',{name:'Browse beside your chat'})).toBeVisible()
  await page.getByTitle('Atlas',{exact:true}).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await toggle.click()
  await expect(pane.getByRole('tab')).toHaveCount(0)
  await visit(agenda)
  expect(await cookies()).toBe(0)
  await page.getByTitle('Jasper',{exact:true}).click()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await toggle.click()
  await visit(agenda)
  await option('Clear website data…')
  await page.getByRole('button',{name:'Clear data',exact:true}).click()
  await expect(pane.getByRole('heading',{name:'Browse beside your chat'})).toBeVisible()
  await visit(agenda)
  expect(await cookies()).toBe(0)
})

test('a shared page belongs to one visible chat and document, with no form contents in page reads',async({hq:{app,page,server,resize}})=>{
  await resize(1280,800)
  await jasper(page)
  const {button,visit,pane}=await openBrowser(app,page)
  await visit(agenda)
  const socket=server.sockets.get('jasper')!
  async function ask(method:string,params:Record<string,unknown>={}){
    const id=crypto.randomUUID()
    const pending=new Promise<Record<string,unknown>>((resolve,reject)=>{
      const take=(raw:unknown)=>{
        const frame=JSON.parse(String(raw))
        if(frame.id!==id)return
        clearTimeout(expired)
        socket.off('message',take)
        resolve(frame.result?.value?JSON.parse(frame.result.value):{})
      }
      const otherChat=!!params.session_id
      const expired=setTimeout(()=>{
        socket.off('message',take)
        if(otherChat)resolve({})
        else reject(Error('No preview response'))
      },otherChat?600:6000)
      socket.on('message',take)
    })
    socket.send(JSON.stringify({jsonrpc:'2.0',method,id,params:{session_id:'jasper-main',...params}}))
    return pending
  }
  const content=async(script:string)=>app.evaluate(({webContents},args)=>webContents.getAllWebContents().find(c=>c.getURL()===args.url)!.executeJavaScript(args.script),{url:agenda,script})
  await content(`document.querySelector('main').insertAdjacentHTML('beforeend',
    '<textarea>private notes</textarea><span hidden>secret</span><div data-private>bank</div><button id="task">Monday</button><input type="password" aria-label="private password">')`)
  expect(await ask('preview.read')).toMatchObject({success:false})
  await button('Browser options').press('Enter')
  await page.getByRole('menuitem',{name:'Share page with Jasper…'}).press('Enter')
  await page.getByRole('button',{name:'Share page',exact:true}).click()
  await expect(button('Stop sharing')).toBeVisible()
  await expect.poll(()=>guestURLs(app)).toEqual([agenda])
  expect(await ask('preview.read')).toMatchObject({url:agenda,text:'Review agenda\nMonday',kind:'url'})
  expect(await ask('preview.read',{start:7,count:6})).toMatchObject({start:7,end:13,text:'agenda'})
  expect(await ask('preview.read',{session_id:'another-chat'})).not.toHaveProperty('text')
  const result=await ask('preview.act',{action:'elements'})
  expect(result.elements).toMatchObject([{role:'textarea',label:''},{role:'button',label:'Monday'}])
  const ref=(result.elements as {ref:string}[])[1].ref
  expect(await ask('preview.act',{action:'pin',ref})).toMatchObject({success:true})
  expect(await content('document.getElementById("task").style.outline')).toContain('3px')
  // The outlines a Bot leaves can be taken away without the Bot.
  await button('Browser options').press('Enter')
  await page.getByRole('menuitem',{name:'Clear Highlights'}).press('Enter')
  await expect.poll(()=>content('document.getElementById("task").style.outline')).toBe('')
  await button('Browser options').press('Enter')
  await expect(page.getByRole('menuitem',{name:'Clear Highlights'})).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect.poll(()=>ask('preview.read')).toMatchObject({url:agenda})
  expect(await ask('preview.act',{action:'type',text:'test',selector:'#task',expression:'1'})).toMatchObject({success:false})
  expect(await ask('preview.act',{action:'pin',selector:'main:has(input)'})).toMatchObject({success:false})
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0,checkboxChecked:false})})
  await content('document.getElementById("task").onclick=()=>{document.title="Activated"}; true')
  expect(await ask('preview.act',{action:'click',ref})).toMatchObject({success:false})
  expect(await content('document.title')).toBe('Review agenda')
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false})})
  expect(await ask('preview.act',{action:'click',ref})).toMatchObject({success:true})
  expect(await content('document.title')).toBe('Activated')
  await visit(finishes)
  await expect(button('Stop sharing')).toHaveCount(0)
  expect(await ask('preview.read')).toMatchObject({success:false})
  await button('Close browser').click()
  // Where the page would cover a message being written, it is offered first.
  await resize(1000,800)
  await page.locator('#composer').focus()
  server.send('jasper','jasper-main','preview.open',{url:agenda,label:'Next meeting'})
  await expect(page.locator('.chat-notices')).toContainText('Next meeting · studio.test')
  await expect(pane).toHaveCount(0)
  await page.getByRole('button',{name:'Open page',exact:true}).press('Enter')
  await expect.poll(()=>guestURLs(app)).toEqual([agenda])
  expect(await ask('preview.read')).toMatchObject({success:false})
})

test('a page a Bot shows opens beside the chat by itself, unless it is turned off',async({hq:{app,page,server,resize}},info)=>{
  await resize(1280,800)
  await jasper(page)
  const {button,visit,pane}=await openBrowser(app,page)
  await visit(finishes)
  await button('Close browser').click()
  const composer=page.locator('#composer')
  await composer.fill('Half a thought')
  server.send('jasper','jasper-main','preview.open',{url:agenda,label:'Next meeting'})
  await expect(pane).toBeVisible()
  await expect(pane.getByRole('tab',{selected:true})).toContainText('Review agenda')
  await expect(page.locator('.chat-notices')).toHaveCount(0)
  await expect(composer).toBeFocused()
  await page.keyboard.type('.')
  await expect(composer).toHaveValue('Half a thought.')
  await page.screenshot({path:info.outputPath('opened.png')})
  await button('Close browser').click()
  await changeBrowserSetting(page,'Open pages a Bot shows you')
  server.send('jasper','jasper-main','preview.open',{url:agenda,label:'Next meeting'})
  await expect(page.locator('.chat-notices')).toContainText('Next meeting')
  await expect(pane).toHaveCount(0)
})

test('the login chooser is origin specific and a reload invalidates an outstanding selection',async({hq:{app,page,server,resize}})=>{
  const answer=server.answer.bind(server)
  const host='https://studio.test'
  const nonce='0123456789abcdef'
  const secret='Fictional example 615'
  const socket=()=>server.sockets.get('jasper')!
  const flow:string[]=[]
  const vault=async(target:string)=>{
    const ws=socket()
    const run=(code:string)=>new Promise<Record<string,unknown>>((resolve,reject)=>{
      const id=crypto.randomUUID()
      const take=(raw:unknown)=>{
        const f=JSON.parse(String(raw))
        if(f.id!==id)return
        clearTimeout(limit)
        ws.off('message',take)
        resolve(JSON.parse(f.result.value))
      }
      const limit=setTimeout(()=>{ws.off('message',take);reject(Error('Login operation timed out.'))},5000)
      ws.on('message',take)
      const template=code.replaceAll('@ORIGIN@',host).replaceAll('@NONCE@',nonce)
      const expression=template.includes('@FIELDS@')?
        '(() => { try { return ('+template.replace('@FIELDS@',JSON.stringify([{index:0,token:'current-password',value:secret}]))+'); } catch (_) { return { __proto__: null, hermes_vault_eval_failed: true }; } })()':template
      ws.send(JSON.stringify({jsonrpc:'2.0',id,method:'preview.act',params:{session_id:'',action:'vault',vault:{target,operation:'evaluate',expression}}}))
    })
    for(const [step,code] of Object.entries({address:'window.location.href',inspect:login.inspect,fill:login.fill,verify:login.verify,remove:login.remove})){
      const reply=await run(code)
      if(!reply.success||JSON.stringify(reply).includes(secret))return {success:false,error:'unavailable'}
      flow.push(step)
    }
    return {success:true,origin:host,filled_fields:1}
  }
  server.answer=(profile,method,q)=>{
    if(method==='vault.list')return {items:[
      {id:'one',origin:host,kind:'login',label:'Studio login',backend:'Demo'},
      {id:'two',origin:'https://account.studio.test',kind:'login',label:'Other login',backend:'Demo'}]}
    if(method==='vault.preview.fill'&&q.handle==='one')return vault(String(q.target))
    return answer(profile,method,q)
  }
  await resize(1280,800)
  await jasper(page)
  const {button,visit}=await openBrowser(app,page)
  await visit(agenda)
  const guest=async(script:string)=>app.evaluate(({webContents},args)=>webContents.getAllWebContents().find(c=>c.getURL()===args.url)!.executeJavaScript(args.script),{url:agenda,script})
  const loginForm=()=>guest(`document.querySelector('main').innerHTML='<form><label>Password<input type="password" autocomplete="current-password"></label></form>'`)
  const chooser=async()=>{
    await button('Browser options').click()
    const choice=page.getByRole('menuitem',{name:'Fill saved login…'})
    await expect(choice).toBeEnabled()
    await choice.press('Enter')
    const picker=page.getByRole('dialog',{name:'Fill saved login'})
    await expect(picker).toContainText('Studio login')
    await expect(picker).not.toContainText('Other login')
    return picker.getByRole('button',{name:/Studio login/})
  }
  await loginForm()
  const stale=await chooser()
  await app.evaluate(({webContents},url)=>new Promise<void>(resolve=>{
    const tab=webContents.getAllWebContents().find(c=>c.getURL()===url)!
    tab.once('did-finish-load',()=>resolve())
    tab.reload()
  }),agenda)
  await loginForm()
  await expect(stale).toHaveCount(0)
  await expect(page.getByRole('dialog',{name:'Fill saved login'})).toHaveCount(0)
  await expect(page.getByText(/page changed.*login again/)).toBeVisible()
  expect(flow).toEqual([])
  expect(await guest('document.querySelector("input").value.length')).toBe(0)
  await (await chooser()).click()
  await expect.poll(()=>flow.slice()).toEqual(['address','inspect','fill','verify','remove'])
  expect(await guest('document.querySelector("input").value.length')).toEqual(secret.length)
  expect(await guest('document.querySelector("input").getAttributeNames().some(n=>n.startsWith("data-hermes-vault"))')).toBe(false)
  expect(await page.locator('body').innerText()).not.toContain(secret)
  expect(JSON.stringify(server.calls)).not.toContain(secret)
})

test('page Find, match navigation, Escape and reload stay in the selected embedded document', async ({
  hq: { app, page, resize, server },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep the chat draft separate')
  const { pane, button, address, visit } = await openBrowser(app, page)
  await visit(agenda)
  const menu = (label: string) => app.evaluate(({ Menu }, label) => {
    const command = Menu.getApplicationMenu()!.items.flatMap((entry) => entry.submenu?.items ?? [])
      .find((entry) => entry.label === label)
    if (!command || !command.enabled) throw Error('Expected ' + label)
    command.click()
  }, label)
  const shortcut = (keyCode: string) => app.evaluate(({ webContents }, { url, keyCode }) => {
    const guest = webContents.getAllWebContents().find((entry) => entry.getURL() === url)!
    guest.focus()
    const modifiers: ('meta'|'control')[] = keyCode === 'Escape' ? [] : [process.platform === 'darwin' ? 'meta' : 'control']
    guest.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    guest.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }, { url: agenda, keyCode })
  const epoch = () => app.evaluate(({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find((entry) => entry.getURL() === url)!
    return guest.executeJavaScript('performance.timeOrigin')
  }, agenda)
  const search = pane.getByRole('textbox', { name: 'Find in page' })
  const status = pane.getByRole('search').getByRole('status')
  await shortcut('F')
  await expect(search).toBeFocused()
  await search.fill('not-here')
  await expect(status).toHaveText('0')
  await search.fill('e')
  await expect(status).toHaveText('1 / 3')
  await search.press('Enter')
  await expect(status).toHaveText('2 / 3')
  await menu('Find Next')
  await expect(status).toHaveText('3 / 3')
  await menu('Find Previous')
  await expect(status).toHaveText('2 / 3')
  await search.press('Shift+Enter')
  await expect(status).toHaveText('1 / 3')
  await shortcut('G')
  await expect(status).toHaveText('2 / 3')
  await shortcut('Escape')
  await expect(search).toHaveCount(0)
  await expect(pane).toBeVisible()
  await button('Browser options').click()
  await page.getByRole('menuitem', { name: 'Find in page…' }).click()
  await expect(search).toBeFocused()
  await search.fill('review')
  await expect(status).toHaveText('1 / 1')
  const before = await epoch()
  await address.fill('Unfinished search')
  await menu('Refresh')
  await expect.poll(epoch).toBeGreaterThan(before)
  await expect(address).toHaveValue('Unfinished search')
  await expect(search).toHaveValue('review')
  await expect(status).toHaveText('1 / 1')
  await menu('Find in chat…')
  await expect(search).toBeFocused()
  await expect(page.locator('.chat .find-bar')).toHaveCount(0)
  await resize(520, 500)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect.poll(() => guestURLs(app)).toEqual([agenda])
    expect(await pane.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    // Chromium's DOM screenshot excludes the native WebContentsView. Check
    // the actual view bounds against the Find controls as well.
    await expect.poll(async () => {
      const field = await search.boundingBox()
      const surface = await app.evaluate(({ BrowserWindow, WebContentsView }) => {
        const shell = BrowserWindow.getAllWindows()[0]
        const child = shell.contentView.children.find((view) => view instanceof WebContentsView && view.webContents !== shell.webContents)
        return child?.getBounds()
      })
      return !!field && !!surface && surface.y >= field.y + field.height && surface.height > 100
    }).toBe(true)
    await page.screenshot({ path: 'test-results/browser-find-' + colorScheme + '.png', scale: 'css' })
  }
  await search.press('Escape')
  await expect(search).toHaveCount(0)
  await expect(pane).toBeVisible()
  await menu('Find in chat…')
  await search.fill('unshared page query')
  await button('New tab').click()
  await expect(search).toHaveCount(0)
  await visit(finishes)
  await menu('Find in chat…')
  await expect(search).toHaveValue('')
  await search.fill('brass')
  await expect(status).toHaveText('1 / 1')
  await pane.getByRole('tab', { name: 'Review agenda' }).click()
  await expect(search).toHaveCount(0)
  await button('Close browser').click()
  await expect(draft).toHaveValue('Keep the chat draft separate')
  expect(server.calls.some((entry) => entry.method === 'prompt.submit')).toBe(false)
})

test('suspended pages restore safe history across chats while an edited form and playing media stay live', async ({
  hq: { app, page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const { toggle, pane, visit, button } = await openBrowser(app, page)
  const form = 'https://studio.test/form'
  const music = 'https://studio.test/music'
  await visit(agenda)
  await visit(finishes)
  await button('New tab').click()
  await visit(form)
  await app.evaluate(async ({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find(w => w.getURL() === url)!
    await guest.executeJavaScript(`document.body.innerHTML = '<textarea></textarea>'
      document.querySelector('textarea').value = 'Keep this draft'`)
  }, form)
  await button('New tab').click()
  await visit(music)
  await app.evaluate(({ webContents }, url) => {
    webContents.getAllWebContents().find(w => w.getURL() === url)!.emit('media-started-playing')
  }, music)
  await button('Close browser').click()
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await toggle.click()
  for (let i = 0; i < 17; i++) {
    if (i) await button('New tab').press('Enter')
    await visit('https://studio.test/page-' + i)
  }
  const live = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
    .map(w => w.getURL()).filter(url => url.startsWith('https://studio.test/')))
  await expect.poll(async () => (await live()).length).toBeLessThanOrEqual(8)
  expect(await live()).toEqual(expect.arrayContaining([form, music]))
  expect(await live()).not.toContain(finishes)
  await button('Close browser').click()
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  if (!(await pane.isVisible())) await toggle.click()
  await pane.getByRole('tab').first().press('Enter')
  await expect.poll(() => guestURLs(app)).toEqual([finishes])
  await button('Back').click()
  await expect.poll(() => guestURLs(app)).toEqual([agenda])
  await button('Forward').click()
  await expect.poll(() => guestURLs(app)).toEqual([finishes])
  await pane.getByRole('tab').nth(1).press('Enter')
  await expect.poll(() => guestURLs(app)).toEqual([form])
  expect(await app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
    .find(w => w.getURL() === url)!.executeJavaScript('document.querySelector("textarea").value'), form))
    .toBe('Keep this draft')
})

test('a committed page failure and process loss allow an explicit retry without restoring a share', async ({
  hq: { app, page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const { pane, visit, button } = await openBrowser(app, page)
  await visit(agenda)
  await button('Browser options').click()
  await page.getByRole('menuitem', { name: 'Share page with Jasper…' }).press('Enter')
  await page.getByRole('button', { name: 'Share page', exact: true }).press('Enter')
  await expect(pane.getByText('Sharing with Jasper')).toBeVisible()
  for (const failure of ['committed', 'crash']) {
    await app.evaluate(({ webContents }, { url, failure }) => {
      const guest = webContents.getAllWebContents().find(w => w.getURL() === url)!
      if (failure === 'crash') guest.forcefullyCrashRenderer()
      else guest.emit('did-fail-load', {}, -354, 'ERR_CONTENT_LENGTH_MISMATCH', url, true)
    }, { url: agenda, failure })
    await expect(pane.getByRole('alert')).toBeVisible()
    await expect(pane.getByText('Sharing with Jasper')).toHaveCount(0)
    await expect.poll(() => guestURLs(app)).toEqual([])
    await button('Try again').press('Enter')
    await expect.poll(() => guestURLs(app)).toEqual([agenda])
    await expect(pane.getByRole('alert')).toHaveCount(0)
    await expect(pane.getByText('Sharing with Jasper')).toHaveCount(0)
  }
})
