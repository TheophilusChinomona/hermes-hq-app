import { execFileSync } from 'node:child_process'
import { AxeBuilder } from '@axe-core/playwright'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test } from './support/fixture'
import { gateway, sid } from './support/open-claw'

// Real IPC and two independent fictional websocket endpoints, not a title-only assertion.
test('owner routing keeps duplicate Jasper sends, stops, approvals and reload drafts on their own gateway', async ({hq}, info) => {
  const {page, app, dir, resize} = hq
  const a = await gateway(false)
  const b = await gateway(false)
  try {
    await jasper(page)
    const quiet = await app.evaluate(({BrowserWindow}) => ({loaded:!!process.env.Q_ELECTRON_QUIET_LOADED,
      windows:BrowserWindow.getAllWindows().map(w => ({opacity:w.getOpacity(), focusable:w.isFocusable(), focused:w.isFocused()}))}))
    if (quiet.loaded) expect(quiet.windows).toEqual([{opacity:0, focusable:false, focused:false}])
    for (const [server, name] of [[a,'Gateway A'],[b,'Gateway B']] as const) {
      server.methods['agents.list'] = () => ({defaultId:'main', mainKey:'main', agents:[{id:'main',identity:{name:'Jasper'}}]})
      await page.evaluate(({address,name}) => window.hq.call('openClawAdd', {
        address,name,method:'token',secret:'fictional-token',stayInPicker:true,
      }), {address:server.address,name})
    }
    await page.getByRole('button',{name:'Search',exact:true}).click()
    const search = page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
    await search.fill('Add Bots from gateways')
    await search.press('Enter')
    const picker = page.getByRole('dialog',{name:'Add Bots from gateways'})
    for (const name of [/Jasper.*Gateway A/, /Jasper.*Gateway B/]) {
      const toggle = picker.getByRole('switch',{name})
      await toggle.click()
      await expect(toggle).toBeChecked()
    }
    await page.getByRole('button',{name:'Done',exact:true}).click()
    const row = (name:string) => page.getByTitle('Jasper · @main · Gateway '+name,{exact:true})
    const chat = page.locator('dialog.linked-chat')
    const input = chat.getByRole('textbox',{name:'Message Jasper'})
    await row('A').click()
    await expect(input).toBeEnabled()
    await input.fill('Draft for A only')
    await page.keyboard.press('Escape')
    await row('B').click()
    await expect(input).toHaveValue('')
    await input.fill('Draft for B only')
    await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      prefs.interfaceStyle = {...prefs.interfaceStyle,scale:'largest'}
      localStorage.setItem('hq.settings',JSON.stringify(prefs))
    })
    await page.reload()
    await row('A').click()
    await expect(input).toHaveValue('Draft for A only')
    await page.keyboard.press('Escape')
    await row('B').click()
    await expect(input).toHaveValue('Draft for B only')
    const file = join(dir,'fictional-proof.txt')
    await writeFile(file,'Fictional proof for B only')
    await app.evaluate(({dialog}, file) => {dialog.showOpenDialog = async () => ({filePaths:[file],canceled:false})},file)
    await chat.getByRole('button',{name:'Attach files',exact:true}).click()
    await expect(chat).toContainText('fictional-proof.txt')
    await chat.getByRole('button',{name:'Send message',exact:true}).click()
    await expect.poll(() => b.calls.filter(c=>c.method==='chat.send').length).toBe(1)
    expect(a.calls.filter(c=>c.method==='chat.send')).toEqual([])
    expect(b.calls.find(c=>c.method==='chat.send')?.params).toMatchObject({sessionKey:sid,message:'Draft for B only',
      attachments:[{fileName:'fictional-proof.txt'}]})
    await resize(520,500)
    const stop = chat.getByRole('button',{name:'Stop reply',exact:true})
    await stop.focus()
    await expect(stop).toBeFocused()
    for (const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      await chat.screenshot({path:info.outputPath('owner-stop-'+colorScheme+'.png')})
    }
    const {violations} = await new AxeBuilder({page}).include('dialog.linked-chat')
      .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).setLegacyMode().analyze()
    expect(violations.filter(v=>['serious','critical'].includes(v.impact || ''))).toEqual([])
    if (process.env.HQ_OWNER_AX_PROBE) {
      await app.evaluate(({app}) => app.setAccessibilitySupportEnabled(true))
      const output = execFileSync(process.env.HQ_OWNER_AX_PROBE, [String(app.process().pid)], {encoding:'utf8',timeout:15000})
      expect(output).toContain('NATIVE_AX_PASSED')
      await writeFile(info.outputPath('native-owner-accessibility.txt'), output)
      await info.attach('native-owner-accessibility',{body:output,contentType:'text/plain'})
    }
    await stop.press('Enter')
    await expect.poll(() => b.calls.filter(c=>c.method==='chat.abort').length).toBe(1)
    expect(a.calls.filter(c=>c.method==='chat.abort')).toEqual([])
    b.event('exec.approval.requested',{sessionKey:sid,id:'fictional-approval',expiresAtMs:Date.now()+60000,
      request:{agentId:'main',command:'echo fictional-proof',allowedDecisions:['deny','allow-once']}})
    // Preserve the adapter's deliberate approval restriction. An owner handle
    // is not a new capability grant (Hermes decisions are covered separately).
    await expect(chat).toContainText('Respond in OpenClaw.')
    await expect(chat.getByRole('region',{name:'Review approval'}).getByRole('button')).toHaveCount(0)
    expect(b.calls.filter(c=>c.method==='approval.resolve')).toEqual([])
    expect(a.calls.filter(c=>c.method==='approval.resolve')).toEqual([])
    await resize(520,500)
    for (const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      await chat.screenshot({path:info.outputPath('owner-routing-'+colorScheme+'.png')})
    }
    await page.keyboard.press('Escape')
    // Check the main IPC boundary as well: a renderer cannot substitute A for B.
    const result = await page.evaluate(async () => {
      const sources = await window.hq.call('linkedBots',{})
      const source = sources.sources.find(s=>s.name==='Gateway B')!
      const view = (await window.hq.call('linkedChat',{action:'open',id:source.id,profile:'main',token:'forged-owner-test'}))!
      try {
        await window.hq.call('linkedChat',{action:'send',token:'forged-owner-test',scope:view.scope,
          owner:{...view.owner!,generation:'stale-generation'},text:'Never send this'})
        return 'unexpectedly accepted'
      } catch { return 'rejected' }
      finally { await window.hq.call('linkedChat',{action:'close',token:'forged-owner-test'}) }
    })
    expect(result).toBe('rejected')
    expect(b.calls.filter(c=>c.method==='chat.send')).toHaveLength(1)
    expect(a.calls.filter(c=>c.method==='chat.send')).toHaveLength(0)
    expect(app.windows()).toHaveLength(1)
  } finally { a.close(); b.close() }
})
