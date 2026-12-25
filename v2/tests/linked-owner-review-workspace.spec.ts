import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test('linked read surface retains compact accessibility and safe failure recovery', async ({hq}, info) => {
  test.setTimeout(120000)
  const {app,page,resize}=hq
  const studio=new Fixture()
  const receipt:Record<string,unknown>={}
  try {
    await installStudio(app,studio)
    await app.evaluate(()=>{(globalThis as typeof globalThis & {studioAttempts:number}).studioAttempts=1})
    await page.addInitScript(()=>{
      const p=JSON.parse(localStorage.getItem('hq.settings')||'{}')
      p.interfaceStyle={...p.interfaceStyle,scale:'largest'}
      p.chatStyle={...p.chatStyle,size:'larger'}
      localStorage.setItem('hq.settings',JSON.stringify(p))
    })
    await page.reload();await jasper(page)
    await page.locator('#composer').fill('Fictional host draft')
    await page.evaluate(address=>window.hq.call('gatewayAdd',{address,name:'Gateway B'}),base)
    await expect.poll(()=>app.windows().length).toBe(2)
    const remote=app.windows().find(w=>w!==page)!
    await jasper(remote)
    await remote.evaluate(()=>{
      const p=JSON.parse(localStorage.getItem('hq.settings')||'{}');p.synced=[]
      localStorage.setItem('hq.settings',JSON.stringify(p))
    })
    await remote.reload();await jasper(remote)
    await page.getByRole('button',{name:'Search',exact:true}).click()
    const search=page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
    await search.fill('Add Bots from gateways');await search.press('Enter')
    await page.getByRole('dialog',{name:'Add Bots from gateways'}).getByRole('switch',{name:/Jasper.*Gateway B/}).click()
    await page.getByRole('button',{name:'Done',exact:true}).click()
    const row=page.getByTitle('Jasper · @jasper · Gateway B',{exact:true})
    await row.click()
    const chat=page.locator('dialog.linked-chat')
    const input=chat.getByRole('textbox',{name:'Message Jasper'})
    await expect(input).toBeEnabled();await expect(input).toBeFocused()
    await input.fill('Fictional review draft')
    await resize(520,500)
    const cdp=await page.context().newCDPSession(page)
    const capture=async (state:string)=>{
      for(const scheme of ['light','dark']) {
        await cdp.send('Emulation.setEmulatedMedia',{features:[
          {name:'prefers-color-scheme',value:scheme},{name:'prefers-contrast',value:'more'},
          {name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-reduced-transparency',value:'reduce'},
        ]})
        await expect(page.locator('html')).toHaveAttribute('data-ui-scale','largest')
        await expect(page.locator('html')).toHaveAttribute('data-theme',scheme)
        await expect(page.locator('html')).toHaveAttribute('data-contrast','high')
        expect(await chat.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
        const metrics=await chat.locator('button,textarea').evaluateAll(nodes=>nodes.map(el=>{
          const b=el.getBoundingClientRect();const s=getComputedStyle(el)
          return {label:el.getAttribute('aria-label')||el.textContent?.trim(),x:b.x,y:b.y,width:b.width,height:b.height,
            disabled:(el as HTMLButtonElement).disabled,hidden:s.visibility==='hidden'||s.display==='none'}
        }).filter(b=>b.width>0&&b.height>0&&!b.hidden))
        receipt[state+'-'+scheme]={metrics,media:await page.evaluate(()=>({
          contrast:matchMedia('(prefers-contrast: more)').matches,motion:matchMedia('(prefers-reduced-motion: reduce)').matches,
          transparency:matchMedia('(prefers-reduced-transparency: reduce)').matches,
          chatFont:getComputedStyle(document.querySelector('dialog.linked-chat .transcript')!).fontSize,
          bubbleFont:getComputedStyle(document.querySelector('dialog.linked-chat .bubble')||document.querySelector('dialog.linked-chat .transcript')!).fontSize,
        }))}
        // Desktop pointer review records all targets, including the intentional narrow edge gesture.
        for(const m of metrics.filter(m=>['Close dialog','Attach files','Send message','Reconnect'].includes(m.label||''))) {
          expect(m.width).toBeGreaterThanOrEqual(24);expect(m.height).toBeGreaterThanOrEqual(24)
        }
        await page.screenshot({path:info.outputPath(state+'-'+scheme+'.png'),scale:'css'})
        const {violations}=await new AxeBuilder({page}).include('dialog.linked-chat').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).setLegacyMode().analyze()
        receipt[state+'-'+scheme+'-axe']=violations.map(v=>({id:v.id,impact:v.impact}))
        expect(violations.filter(v=>['serious','critical'].includes(v.impact||''))).toEqual([])
      }
      if(process.env.HQ_OWNER_AX_PROBE && state!=='sync-disabled') {
        await app.evaluate(({app})=>app.setAccessibilitySupportEnabled(true))
        const output=execFileSync(process.env.HQ_OWNER_AX_PROBE,[String(app.process().pid)],{encoding:'utf8',timeout:15000})
        expect(output).toContain('NATIVE_AX_PASSED')
        expect(output).toMatch(/AXTextArea \| Message Jasper.*enabled=Optional\(false\)/)
        await writeFile(info.outputPath('native-'+state+'.txt'),output)
      }
    }
    // Disabled sync is deliberately not a send error: the chat remains usable.
    await capture('sync-disabled')
    const keyboard:string[]=[]
    await input.focus()
    for(let i=0;i<64;i++) {
      await page.keyboard.press('Tab')
      expect(await chat.evaluate(el=>el.contains(document.activeElement))).toBe(true)
      const label=await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent?.trim()||'')
      keyboard.push(label)
      if(label==='Message Jasper')break
    }
    receipt.keyboard=keyboard
    expect(keyboard).toContain('Close dialog');expect(keyboard).toContain('Message Jasper')
    await input.press('Shift+Tab')
    await expect(chat.getByRole('button',{name:'Attach files',exact:true})).toBeFocused()
    await page.keyboard.press('Tab');await expect(input).toBeFocused()
    await chat.getByRole('button',{name:'Chats',exact:true}).focus()
    await page.keyboard.press('Enter')
    await expect(chat).toHaveClass(/session-drawer/)
    await page.keyboard.press('Escape')
    await expect(chat).not.toHaveClass(/session-drawer/)
    await expect(input).toHaveValue('Fictional review draft')
    await input.focus()
    if(process.env.HQ_OWNER_AX_PROBE) {
      await app.evaluate(({app})=>app.setAccessibilitySupportEnabled(true))
      const output=execFileSync(process.env.HQ_OWNER_AX_PROBE,[String(app.process().pid)],{encoding:'utf8',timeout:15000})
      expect(output).toContain('NATIVE_AX_PASSED')
      await writeFile(info.outputPath('native-accessibility.txt'),output)
    }
    await page.keyboard.press('Escape');await expect(chat).toHaveCount(0)
    await expect(page.locator('#composer')).toHaveValue('Fictional host draft')
    const expand=page.getByRole('button',{name:'Show sidebar',exact:true})
    if(await expand.isVisible())await expand.click()
    await row.click();await expect(input).toHaveValue('Fictional review draft')
    // A real source credential refresh invalidates the previously issued owner generation.
    await page.evaluate(address=>window.hq.call('gatewayAdd',{address,name:'Gateway B'}),base)
    await expect(chat).toContainText('This link changed. Reopen the Bot from the list.')
    await expect(input).toBeDisabled()
    await capture('stale-connection')
    await chat.getByRole('button',{name:'Reconnect',exact:true}).click()
    await expect(input).toBeEnabled();await expect(input).toHaveValue('Fictional review draft')
    for(const socket of studio.gateway.clients)socket.terminate()
    await expect(chat).toContainText('Connection lost. Reopen the chat to reconnect.')
    await expect(input).toBeDisabled()
    await capture('owner-offline')
    await page.keyboard.press('Escape');await expect(chat).toHaveCount(0)
    await expect(page.locator('#composer')).toHaveValue('Fictional host draft')
    receipt.quiet=await app.evaluate(({BrowserWindow})=>({loaded:!!process.env.Q_ELECTRON_QUIET_LOADED,
      windows:BrowserWindow.getAllWindows().map(w=>({opacity:w.getOpacity(),focused:w.isFocused(),focusable:w.isFocusable()}))}))
    await writeFile(info.outputPath('review-receipt.json'),JSON.stringify(receipt,null,2))
    await cdp.detach()
  } finally {for(const socket of studio.gateway.clients)socket.terminate();studio.gateway.close()}
})
