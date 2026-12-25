import { keysHere } from '../src/shared/computer'
import { expect, jasper, test } from './support/fixture'
import type { Locator, Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'

async function nativeSelectionAX(app:import('@playwright/test').ElectronApplication, path:string) {
  const probe=process.env.HQ_SELECTION_AX_PROBE
  if(!probe)return
  await app.evaluate(({app})=>app.setAccessibilitySupportEnabled(true))
  const output=execFileSync(probe,[String(app.process().pid)],{encoding:'utf8'})
  await writeFile(path,output)
  expect(output).toContain('trusted=true')
  expect(output).toContain('Reply to this')
}

async function selectText(content: Locator, text?: string) {
  await content.scrollIntoViewIfNeeded()
  await content.evaluate((node, text) => {
    node.closest<HTMLElement>('.bubble')?.focus({preventScroll:true})
    const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT)
    let target:Node|null
    while((target=walk.nextNode())) {
      const at=text ? target.textContent!.indexOf(text) : 0
      if(at<0)continue
      const range=document.createRange()
      range.setStart(target,at);range.setEnd(target,at+(text?.length ?? target.textContent!.length))
      const selection=getSelection()!;selection.removeAllRanges();selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      return
    }
    throw Error('Fixture text not found')
  },text)
}
const bar=(page:Page)=>page.locator('.selection-quote-bar')
test.beforeEach(async({hq:{page}})=>{
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
})

test('quote appends interleaved excerpts, retains native undo, and renders after reload',async({hq:{page,server,resize}},info)=>{
  await resize(1440,900);await jasper(page)
  const draft=page.locator('#composer')
  await draft.fill('Before')
  const content=page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first()
  await selectText(content,'a pencil')
  await expect(bar(page)).toBeVisible()
  await page.screenshot({path:info.outputPath('above.png')})
  await bar(page).getByRole('button',{name:'Quote',exact:true}).click()
  await expect(draft).toHaveValue('Before\n\n> a pencil\n\n')
  await draft.press('ControlOrMeta+z');await expect(draft).toHaveValue('Before')
  await draft.press('ControlOrMeta+Shift+z');await expect(draft).toHaveValue('Before\n\n> a pencil\n\n')
  await draft.press('End');await draft.pressSequentially('Between a > b')
  await selectText(content,'white card')
  await bar(page).getByRole('button',{name:'Quote',exact:true}).click()
  const expected='Before\n\n> a pencil\n\nBetween a > b\n\n> white card\n\n'
  await expect(draft).toHaveValue(expected)
  await page.screenshot({path:info.outputPath('interleaved-composer.png')})
  await draft.press('Enter')
  const sent=page.locator('.chat .user-content').filter({hasText:'Between a > b'})
  await expect(sent.locator('blockquote')).toHaveText(['a pencil','white card'])
  await expect(sent).toContainText('Between a > b')
  await page.screenshot({path:info.outputPath('interleaved-sent.png')})
  await page.reload();await expect(page.locator('.chat .user-content blockquote')).toHaveText(['a pencil','white card'])
  expect(server.calls.filter(call=>call.method==='prompt.submit').at(-1)?.params.text).toContain('> white card')
})

test('inline reply preserves composer text and grows for typed and soft-wrapped lines',async({hq:{app,page,server,resize}},info)=>{
  await resize(1440,900);await jasper(page)
  const quiet=await app.evaluate(({BrowserWindow})=>({loaded:process.env.Q_ELECTRON_QUIET_LOADED==='1',
    windows:BrowserWindow.getAllWindows().map(window=>({id:window.id,opacity:window.getOpacity(),focusable:window.isFocusable(),focused:window.isFocused()}))}))
  await writeFile(info.outputPath('quiet-window.json'),JSON.stringify(quiet,null,2))
  if(quiet.loaded)expect(quiet.windows).toEqual([expect.objectContaining({opacity:0,focusable:false,focused:false})])
  const draft=page.locator('#composer');await draft.fill('Keep this draft')
  await selectText(page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first(),'a pencil')
  await page.keyboard.press('Tab')
  const field=bar(page).getByRole('textbox',{name:'Reply to this'})
  await expect(field).toBeFocused()
  await nativeSelectionAX(app,info.outputPath('native-ax-quote.txt'))
  expect(await page.evaluate(()=>{
    const highlights=(CSS as unknown as {highlights:Map<string,Iterable<Range>>}).highlights
    return Array.from(highlights.get('hq-selection-quote')??[]).map(range=>range.toString()).join('')
  })).toBe('a pencil')
  const short=(await bar(page).boundingBox())!.height
  await field.pressSequentially('Can you describe the next demo step and explain how the sample will work?')
  expect((await bar(page).boundingBox())!.height).toBeGreaterThan(short)
  expect(await field.evaluate(node=>node.scrollHeight<=node.clientHeight+1)).toBe(true)
  await page.screenshot({path:info.outputPath('typing-reply.png')})
  await nativeSelectionAX(app,info.outputPath('native-ax-send.txt'))
  await field.fill(Array(20).fill('Long demo reply').join('\n'))
  expect((await bar(page).boundingBox())!.height).toBeLessThanOrEqual(132)
  expect(await field.evaluate(node=>node.scrollHeight>node.clientHeight)).toBe(true)
  await field.fill('Please bring two.');await field.press('Enter')
  await expect(bar(page)).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this draft')
  expect(server.calls.filter(call=>call.method==='prompt.submit').at(-1)?.params.text).toContain('> a pencil\n\nPlease bring two.')
})

test('plain clicks, composer and multi-message selections never offer the bar; Escape and chat switches dismiss',async({hq:{page,resize}})=>{
  await resize(1440,900);await jasper(page)
  const content=page.locator('.chat .assistant .markdown').last()
  await content.click();await expect(bar(page)).toHaveCount(0)
  await selectText(content);await expect(bar(page)).toBeVisible()
  await page.keyboard.press('Escape');await expect(bar(page)).toHaveCount(0)
  await page.locator('#composer').fill('Nothing selected here');await page.locator('#composer').press('ControlOrMeta+a')
  await expect(bar(page)).toHaveCount(0)
  await page.locator('.chat').evaluate(root=>{
    const messages=root.querySelectorAll('.assistant .markdown')
    const r=document.createRange();r.setStart(messages[messages.length-2].firstChild!,0);r.setEndAfter(messages[messages.length-1])
    const s=getSelection()!;s.removeAllRanges();s.addRange(r);document.dispatchEvent(new Event('selectionchange'))
  })
  await expect(bar(page)).toHaveCount(0)
  await selectText(content);await expect(bar(page)).toBeVisible()
  await page.getByTitle('Scout',{exact:true}).click();await expect(bar(page)).toHaveCount(0)
})

test('bar flips below near the transcript top, fits compact dark, and dismisses offscreen',async({hq:{page,resize}},info)=>{
  await jasper(page)
  await page.evaluate(()=>{
    const saved=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    saved.interfaceStyle={...saved.interfaceStyle,scale:'largest'}
    saved.chatStyle={...saved.chatStyle,size:'larger'}
    localStorage.setItem('hq.settings',JSON.stringify(saved))
  })
  await page.reload();await resize(520,500)
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  const content=page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first()
  await selectText(content,'a pencil')
  await expect(bar(page)).toBeVisible()
  await expect.poll(async()=>{
    const bounds=await bar(page).boundingBox()
    const bottom=await page.evaluate(()=>getSelection()!.getRangeAt(0).getBoundingClientRect().bottom)
    return !!bounds && bounds.y>bottom
  }).toBe(true)
  await page.screenshot({path:info.outputPath('below-dark-compact.png')})
  await bar(page).getByRole('textbox').fill('Compact reply')
  const field=await bar(page).boundingBox()
  expect(field!.x).toBeGreaterThanOrEqual(0)
  expect(field!.x+field!.width).toBeLessThanOrEqual(520)
  await expect(bar(page).getByRole('textbox')).toBeFocused()
  expect(await bar(page).getByRole('textbox').evaluate(node=>getComputedStyle(node).outlineStyle)).toBe('none')
  await page.screenshot({path:info.outputPath('typing-dark-compact.png')})
  await page.locator('.transcript').evaluate(node=>node.scrollTop=0)
  await expect(bar(page)).toHaveCount(0)
})

test('mouse selection keeps a streaming reply stable until dismissal',async({hq:{page,server,resize}})=>{
  await resize(1440,900);await jasper(page)
  server.send('jasper','jasper-main','message.start',{},'quote-stream')
  server.send('jasper','jasper-main','message.delta',{text:'A stable selection in a streaming answer.',offset:0,segment:1},'quote-stream')
  const content=page.locator('.chat .assistant .markdown').last()
  await expect(content).toContainText('A stable selection')
  const rect=(await content.boundingBox())!
  await page.mouse.move(rect.x+3,rect.y+10);await page.mouse.down()
  await page.mouse.move(rect.x+110,rect.y+10,{steps:10})
  server.send('jasper','jasper-main','message.delta',{text:' New words arrive.',offset:'A stable selection in a streaming answer.'.length,segment:1},'quote-stream')
  await page.mouse.up()
  await expect(bar(page)).toBeVisible()
  const selected=await page.evaluate(()=>getSelection()?.toString())
  server.send('jasper','jasper-main','message.complete',{text:'A stable selection in a streaming answer. New words arrive.',status:'completed'},'quote-stream')
  await expect.poll(()=>page.evaluate(()=>getSelection()?.toString())).toBe(selected)
  await page.keyboard.press('Escape')
  await expect(content).toContainText('New words arrive.')
})

test('keyboard extension and the existing right-click Copy selection use the exact excerpt',async({hq:{page,resize}})=>{
  await resize(1440,900);await jasper(page)
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{Reflect.set(window,'selectionCopyFixture',text)}})
  const content=page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first()
  await selectText(content,'a pencil')
  await page.keyboard.press('Shift+ArrowLeft')
  const excerpt=await page.evaluate(()=>getSelection()?.toString()??'')
  expect(excerpt).not.toBe('a pencil')
  expect(excerpt).toContain('penci')
  await expect(bar(page)).toBeVisible()
  const selectedRect=await page.evaluate(()=>{
    const rect=getSelection()!.getRangeAt(0).getBoundingClientRect()
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2}
  })
  await page.mouse.click(selectedRect.x,selectedRect.y,{button:'right'})
  await page.getByRole('menuitem',{name:'Copy selection',exact:true}).click()
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'selectionCopyFixture'))).toBe(excerpt)
  await selectText(content,'white card')
  await content.click({button:'right'})
  await expect(page.getByRole('menuitem',{name:'Reply to selection',exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
})

async function pasteFile(target:Locator) {
  await target.evaluate(node=>{
    const data=new DataTransfer()
    data.items.add(new File(['Fictional studio note'],'sample.txt',{type:'text/plain'}))
    node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
}

test('attachment handoff keeps the quote and both drafts; direct send leaves main files and links alone',async({hq:{page,server,resize}})=>{
  await resize(1440,900);await jasper(page)
  const draft=page.locator('#composer');await draft.fill('Existing draft')
  await page.getByRole('button',{name:'Composer actions'}).click()
  await page.getByRole('menuitem',{name:'Add link…'}).click()
  await page.getByRole('textbox',{name:'Web address'}).fill('https://example.com/studio')
  await page.getByRole('button',{name:'Attach',exact:true}).click()
  await pasteFile(draft)
  await expect(page.locator('.composer .file-chip').filter({hasText:'sample.txt'})).toHaveCount(1)
  const content=page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first()
  await selectText(content,'a pencil')
  await bar(page).getByRole('textbox').fill('Inline reply')
  await bar(page).getByRole('textbox').press('Enter')
  await expect(bar(page)).toHaveCount(0)
  await expect(draft).toHaveValue('Existing draft')
  await expect(page.locator('.composer .file-chip').filter({hasText:'sample.txt'})).toHaveCount(1)
  await expect(page.locator('.composer .draft-link')).toHaveCount(1)
  const request=server.calls.filter(call=>call.method==='prompt.submit').at(-1)!
  expect(request.params.text).not.toContain('example.com')
  expect(request.params.attachments??[]).toEqual([])
  await selectText(content,'white card')
  await bar(page).getByRole('textbox').fill('Attachment comment')
  await pasteFile(bar(page).getByRole('textbox'))
  await expect(bar(page)).toHaveCount(0)
  await expect(draft).toHaveValue('Existing draft\n\n> white card\n\nAttachment comment')
  await expect(page.locator('.composer .file-chip').filter({hasText:'sample.txt'})).toHaveCount(2)
  await expect(page.locator('.composer .draft-link')).toHaveCount(1)
})

test('dropping a real fictional file hands the excerpt and inline text to the composer',async({hq:{page,resize}},info)=>{
  await resize(1440,900);await jasper(page)
  const path=info.outputPath('drop.txt')
  await writeFile(path,'Fictional studio attachment')
  await page.locator('#composer').fill('Existing draft')
  await page.evaluate(()=>{
    const input=document.createElement('input');input.type='file';input.id='quote-drop-fixture';input.hidden=true
    document.body.append(input)
  })
  await page.locator('#quote-drop-fixture').setInputFiles(path)
  await selectText(page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first(),'white card')
  await bar(page).getByRole('textbox').fill('Dropped file comment')
  await bar(page).evaluate(node=>{
    const input=document.querySelector<HTMLInputElement>('#quote-drop-fixture')!
    const data=new DataTransfer();data.items.add(input.files![0])
    node.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))
    input.remove()
  })
  await expect(bar(page)).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Existing draft\n\n> white card\n\nDropped file comment')
  await expect(page.locator('.composer .file-chip').filter({hasText:'drop.txt'})).toHaveCount(1)
})

test('a reply thread selection sends only to that thread and preserves both composer drafts',async({hq:{page,server,resize}})=>{
  await resize(1440,900);await jasper(page)
  await page.locator('#composer').fill('Main draft')
  await page.locator('.chat .assistant .bubble').last().click({button:'right'})
  await page.getByRole('menuitem',{name:'Reply in a thread'}).click()
  const pane=page.locator('.reply-pane'), draft=pane.locator('#reply-composer')
  await draft.fill('Start the thread');await draft.press('Enter')
  await expect(pane.locator('.assistant .markdown')).toContainText('Received Start the thread')
  const first=server.calls.filter(call=>call.method==='prompt.submit').at(-1)!
  await draft.fill('Thread draft')
  await selectText(pane.locator('.assistant .markdown'),'Start the thread')
  await bar(page).getByRole('textbox').fill('Only in this thread')
  await bar(page).getByRole('textbox').press('Enter')
  await expect(bar(page)).toHaveCount(0)
  const sent=server.calls.filter(call=>call.method==='prompt.submit').at(-1)!
  expect(sent.params.session_id).toBe(first.params.session_id)
  expect(sent.params.session_id).not.toBe('jasper-main')
  await expect(draft).toHaveValue('Thread draft')
  await expect(page.locator('#composer')).toHaveValue('Main draft')
  await selectText(pane.locator('.assistant .markdown').first(),'Start the thread')
  await selectText(page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first(),'a pencil')
  await page.keyboard.press('Tab')
  expect(await page.evaluate(()=>Array.from((CSS as unknown as {highlights:Map<string,Iterable<Range>>}).highlights.get('hq-selection-quote')??[]).map(range=>range.toString()).join(''))).toBe('a pencil')
  await bar(page).getByRole('textbox').fill('Only in the main chat')
  await bar(page).getByRole('textbox').press('Enter')
  await expect(bar(page)).toHaveCount(0)
  expect(server.calls.filter(call=>call.method==='prompt.submit').at(-1)?.params.session_id).toBe('jasper-main')
  await expect(draft).toHaveValue('Thread draft')
  await expect(page.locator('#composer')).toHaveValue('Main draft')
})

test('a selected group excerpt replies to its room, not the previously open Bot',async({hq:{page,server,resize}})=>{
  await resize(1440,900);await jasper(page)
  await page.locator('#composer').fill('Bot draft')
  const room_id='quote-studio'
  server.rooms.push({room_id,name:'Studio group',revision:2,latest_seq:1,updated_at:Date.now()/1000,
    members:[{profile:'default',member_id:'seat-a',handle:'hermes',display_name:'HQ'},{profile:'jasper',member_id:'seat-b',handle:'jasper',display_name:'Jasper'}]})
  server.roomDrivers.set(room_id,{routing_modes:['everyone','auto','lead'],pending_actions:[],working:false,blocked:false})
  server.roomLogs.set(room_id,[{kind:'message.member',seq:1,event_id:'quote-example',actor:{kind:'member',id:'seat-b',profile:'jasper'},
    payload:{text:'Compare the brass samples in daylight.'},created_at:Date.now()/1000}])
  server.send('default','','groups.changed',{room_ids:[room_id]})
  await page.getByTitle('Studio group',{exact:true}).click()
  const content=page.locator('.chat .assistant .markdown')
  await expect(content).toContainText('brass samples')
  await page.locator('#composer').fill('Group draft')
  await selectText(content,'brass samples')
  await bar(page).getByRole('textbox').fill('Use the second sample')
  await bar(page).getByRole('textbox').press('Enter')
  await expect.poll(()=>server.calls.filter(call=>call.method==='groups.send').length).toBe(1)
  expect(server.calls.find(call=>call.method==='groups.send')?.params).toMatchObject({room_id,payload:{text:'> brass samples\n\nUse the second sample'}})
  expect(server.calls.filter(call=>call.method==='prompt.submit')).toHaveLength(0)
  await expect(page.locator('#composer')).toHaveValue('Group draft')
  await page.getByTitle('Jasper',{exact:true}).click()
  await expect(page.locator('#composer')).toHaveValue('Bot draft')
})

async function typingSettings(page:Page,action:(dialog:Locator)=>Promise<void>) {
  await page.getByRole('button',{name:'Settings',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Settings',exact:true})
  await dialog.getByRole('button',{name:'Typing & shortcuts',exact:true}).click()
  await action(dialog)
  await page.keyboard.press('Escape')
}

test('Command-Return preference, IME, accessibility and offline recovery keep inline text',async({hq:{app,page,server,resize}},info)=>{
  await resize(1440,900);await jasper(page)
  await typingSettings(page,async dialog=>{await dialog.getByRole('switch',{name:keysHere('Send with ⌘ Return',process.platform),exact:true}).click()})
  const content=page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first()
  await selectText(content,'a pencil')
  await page.keyboard.press('Tab')
  const field=bar(page).getByRole('textbox')
  await field.fill('First line');await field.press('Enter');await field.pressSequentially('Second line')
  await expect(field).toHaveValue('First line\nSecond line')
  await field.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,isComposing:true,bubbles:true})))
  expect(server.calls.filter(call=>call.method==='prompt.submit')).toHaveLength(0)
  const scan=await new AxeBuilder({page}).setLegacyMode().include('.selection-quote-bar').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
  expect(scan.violations).toEqual([])
  await field.press('ControlOrMeta+Enter');await expect(bar(page)).toHaveCount(0)
  expect(server.calls.filter(call=>call.method==='prompt.submit').at(-1)?.params.text).toContain('First line\nSecond line')
  await selectText(content,'white card')
  await bar(page).getByRole('textbox').fill('Keep this offline reply')
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('hq:event',{kind:'utilityAccess',readOnly:true}))
  await expect(bar(page).getByRole('button')).toBeDisabled()
  await bar(page).getByRole('textbox').press('ControlOrMeta+Enter')
  await expect(bar(page).getByRole('textbox')).toHaveValue('Keep this offline reply')
  await nativeSelectionAX(app,info.outputPath('native-ax-readonly.txt'))
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('hq:event',{kind:'utilityAccess',readOnly:false}))
  await expect(bar(page).getByRole('button')).toBeEnabled()
  server.gateway.on('connection',socket=>socket.close())
  for(const socket of server.gateway.clients)socket.close()
  await expect(bar(page).getByRole('button')).toBeDisabled()
  await bar(page).getByRole('textbox').press('ControlOrMeta+Enter')
  await expect(bar(page).getByRole('textbox')).toHaveValue('Keep this offline reply')
  await page.screenshot({path:info.outputPath('offline-reply.png')})
})

test('largest text, contrast and reduced transparency keep compact replies reachable in both themes',async({hq:{page,resize}},info)=>{
  await jasper(page)
  await page.evaluate(()=>{
    const saved=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    saved.interfaceStyle={...saved.interfaceStyle,scale:'largest'}
    saved.chatStyle={...saved.chatStyle,size:'larger'}
    localStorage.setItem('hq.settings',JSON.stringify(saved))
  })
  await page.reload();await resize(520,500)
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  const cdp=await page.context().newCDPSession(page)
  try {
    for(const scheme of ['light','dark']) {
      await cdp.send('Emulation.setEmulatedMedia',{features:[
        {name:'prefers-color-scheme',value:scheme},{name:'prefers-contrast',value:'more'},
        {name:'prefers-reduced-transparency',value:'reduce'},{name:'prefers-reduced-motion',value:'reduce'},
      ]})
      await expect(page.locator('html')).toHaveAttribute('data-theme',scheme)
      await expect(page.locator('html')).toHaveAttribute('data-ui-scale','largest')
      await expect(page.locator('html')).toHaveAttribute('data-contrast','high')
      await selectText(page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first(),'a pencil')
      await expect(bar(page)).toBeVisible()
      await page.keyboard.press('Tab')
      await bar(page).getByRole('textbox').fill('Review the larger studio sample together.')
      await expect(bar(page)).toHaveCSS('backdrop-filter','none')
      expect(await bar(page).evaluate(node=>node.getAnimations({subtree:true}).length)).toBe(0)
      const bounds=(await bar(page).boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x+bounds.width).toBeLessThanOrEqual(520)
      const scan=await new AxeBuilder({page}).setLegacyMode().include('.selection-quote-bar').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
      expect(scan.violations).toEqual([])
      await page.screenshot({path:info.outputPath('largest-contrast-'+scheme+'.png')})
      await page.keyboard.press('Escape')
    }
  } finally {await cdp.detach()}
})

test.describe('busy selection replies',()=>{
  test.use({withAgent:true})
  test('uses the same queue and one-shot steer rules without consuming a draft',async({hq:{page,server,resize}})=>{
    const base=server.answer.bind(server)
    server.answer=(profile,verb,params)=>{
      if(profile==='jasper'&&verb==='session.resume') {
        const snap=base(profile,verb,params) as {info:Record<string,unknown>}
        return {...snap,queue_held:false,info:{...snap.info,desktop_protocol:'hermes-gateway-v1'}}
      }
      if(profile==='jasper'&&(verb==='session.redirect'||verb==='session.steer'))return {...params,status:'redirected'}
      return base(profile,verb,params)
    }
    await resize(1440,900);await jasper(page)
    await typingSettings(page,async dialog=>{await dialog.getByRole('combobox',{name:'Send while replying'}).selectOption('queue')})
    const draft=page.locator('#composer');await draft.fill('hold the proof');await draft.press('Enter')
    await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
    await draft.fill('Keep this draft')
    const content=page.locator('.chat .assistant .markdown').filter({hasText:'Bring both samples'}).first()
    await selectText(content,'a pencil')
    await bar(page).getByRole('textbox').fill('Change to blue')
    await expect(bar(page).getByRole('button',{name:'Queue message'})).toBeEnabled()
    await bar(page).getByRole('textbox').press('ControlOrMeta+Enter')
    await expect.poll(()=>server.calls.filter(call=>call.method==='session.redirect').length).toBe(1)
    expect(server.calls.find(call=>call.method==='session.redirect')?.params).toMatchObject({session_id:'jasper-main',text:'> a pencil\n\nChange to blue'})
    await expect(draft).toHaveValue('Keep this draft')
    await selectText(content,'white card')
    await bar(page).getByRole('textbox').fill('Order more paper')
    await bar(page).getByRole('textbox').press('Enter')
    await expect.poll(()=>server.calls.filter(call=>call.method==='prompt.submit').length).toBe(2)
    expect(server.calls.filter(call=>call.method==='prompt.submit').at(-1)?.params).toMatchObject({session_id:'jasper-main',queued:true,text:'> white card\n\nOrder more paper'})
    await expect(draft).toHaveValue('Keep this draft')
  })
})
