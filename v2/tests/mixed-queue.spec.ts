import { test, expect, jasper } from './support/fixture'
import { linkedHistory } from './support/linked-history'
import { mixed, mixedRow } from './support/mixed-queue'

const photo = mixed.replace('Check the sample.','Check the sample.\n@image:/fixture/sample.png')

test.use({withAgent:true})
const words = 'Check the sample.\n\nUse blue.'

test('mixed saved and live turns show human words, a closed background row, Copy and Find', async ({hq:{page,server,resize}},info) => {
  server.threads.set('jasper-main',[{...mixedRow,text:photo,content:photo,timestamp:Date.now()/1000}])
  await page.locator('.bot-button[data-profile="jasper"]').click()
  const user = page.locator('.chat .message.user')
  const notice = page.locator('details.chat-update').filter({hasText:'Background task finished'})
  await expect(user.locator('.user-content')).toHaveText(words)
  await expect(user.locator('.file-chip')).toContainText('sample.png')
  await expect(notice).toHaveCount(1)
  await expect(notice).not.toHaveAttribute('open','')
  await expect(user).not.toContainText(/User message|Hermes HQ Auto|Internal notification|proc_sample|sample":true/)
  await page.evaluate(() => {navigator.clipboard.writeText = async text => { (window as any).copiedSample = text }})
  await user.locator('.bubble').click({button:'right'})
  await page.getByRole('menuitem',{name:'Copy',exact:true}).click()
  await expect.poll(() => page.evaluate(() => (window as any).copiedSample)).toBe(words)
  await page.getByText('Copied to clipboard',{exact:true}).click()
  await page.getByRole('button',{name:'Chat actions',exact:true}).click()
  await page.getByRole('menuitem',{name:/^Find in chat/}).click()
  const find = page.getByRole('textbox',{name:'Find in chat'})
  await find.fill('Use blue')
  await expect(page.locator('.find-bar [role=status]')).toHaveText('1 / 1')
  await find.fill('Internal notification')
  await expect(page.locator('.find-bar [role=status]')).toHaveText('0')
  await find.press('Escape')
  for (const colorScheme of ['light','dark'] as const) {
    await resize(520,500)
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
    await page.mouse.move(0,0)
    await page.screenshot({path:info.outputPath('mixed-'+colorScheme+'.png')})
  }
  await page.reload()
  await expect(user.locator('.user-content')).toHaveText(words)
  await expect(user.locator('.file-chip')).toContainText('sample.png')
  await expect(notice).toHaveCount(1)
  // A second mixed drain arrives while this same conversation is open.
  const live = {...mixedRow,row_id:43,text:mixed.replace('Check the sample.','Review the print.'),
    content:mixed.replace('Check the sample.','Review the print.'),display_metadata:{typed_ask:'Review the print.'}}
  server.active.set('jasper-main','mixed-live')
  server.threads.get('jasper-main')!.push(live)
  server.send('jasper','jasper-main','message.start',live,'mixed-live')
  await expect(user.filter({hasText:'Review the print.'}).locator('.bubble')).toHaveText('Review the print.\n\nUse blue.')
  await expect(notice).toHaveCount(2)
  server.send('jasper','jasper-main','message.complete',{text:'The print is ready.'},'mixed-live')
  server.active.delete('jasper-main')
  await page.reload()
  await expect(user).toHaveCount(2)
  await expect(notice).toHaveCount(2)
})

test('LinkedChat uses the same mixed projection live and after reopening', async ({hq}) => {
  const linked = await linkedHistory(hq,[{...mixedRow,text:photo,content:photo}])
  try {
    const user = linked.chat.locator('.message.user .user-content')
    const notice = linked.chat.locator('details.chat-update').filter({hasText:'Background task finished'})
    await expect(user).toHaveText(words)
    await expect(linked.chat.locator('.message.user .file-chip')).toContainText('sample.png')
    await expect(notice).toHaveCount(1)
    await expect(notice).not.toHaveAttribute('open','')
    const live = {...mixedRow,row_id:43,text:mixed.replace('Check the sample.','Review the print.'),
      content:mixed.replace('Check the sample.','Review the print.'),display_metadata:{typed_ask:'Review the print.'}}
    linked.studio.threads.get('jasper-main')!.push(live)
    linked.studio.active.set('jasper-main','mixed-live')
    linked.studio.send('jasper','jasper-main','message.start',live,'mixed-live')
    await expect(user).toHaveText([words,'Review the print.\n\nUse blue.'])
    await expect(notice).toHaveCount(2)
    linked.studio.send('jasper','jasper-main','message.complete',{text:'Ready.'},'mixed-live')
    linked.studio.active.delete('jasper-main')
    await hq.page.keyboard.press('Escape')
    await hq.page.getByTitle('Jasper · @jasper · Studio',{exact:true}).click()
    await expect(user).toHaveText([words,'Review the print.\n\nUse blue.'])
    await expect(notice).toHaveCount(2)
    expect(linked.studio.calls.some(call=>call.method==='prompt.submit')).toBe(false)
  } finally { linked.close() }
})

test('Sessions list previews verify the queued turn instead of exposing a clipped envelope', async ({hq:{page,server,app}}) => {
  const sid = 'jasper-queued-samples'
  server.threads.set(sid,[{...mixedRow,text:mixed}])
  server.titles.set(sid,'Queued samples')
  server.sessionPreviews.set(sid,mixed.slice(0,100))
  await jasper(page)
  const pageResult = await page.evaluate(() => window.hq.call('sessions',{profile:'jasper',scope:'stored'}))
  expect(pageResult.sessions.find(row=>row.session_id==='jasper-queued-samples')?.preview).toBe(words)
  await app.evaluate(({Menu}) => {
    const item = Menu.getApplicationMenu()!.items.flatMap(item=>item.submenu?.items??[]).find(item=>item.label==='Search Sessions…')!
    item.click()
  })
  const list = page.getByRole('main',{name:'Sessions'})
  const row = list.locator('.session-conversation').filter({hasText:'Queued samples'})
  await expect(row).toContainText('Check the sample.')
  await expect(row).toContainText('Use blue.')
  await expect(row).not.toContainText(/User message|Hermes HQ Auto|Internal notification/)
})

test('an explicitly typed complete envelope stays literal in the bubble and Copy', async ({hq:{page,server}}) => {
  server.threads.set('jasper-main',[{...mixedRow,text:mixed,display_metadata:{typed_ask:mixed}}])
  await page.locator('.bot-button[data-profile="jasper"]').click()
  const user = page.locator('.chat .message.user .bubble')
  // Typed Markdown draws blank lines as space between paragraphs, and a long message offers Show more.
  const lines = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean)
  await expect.poll(async () => lines((await user.innerText()).replace(/\s*Show more$/, ''))).toEqual(lines(mixed))
  await expect(page.locator('details.chat-update')).toHaveCount(0)
  await page.evaluate(() => {navigator.clipboard.writeText = async text => { (window as any).copiedSample = text }})
  await user.click({button:'right'})
  await page.getByRole('menuitem',{name:'Copy',exact:true}).click()
  await expect.poll(() => page.evaluate(() => (window as any).copiedSample)).toBe(mixed)
})

test('a delayed queue event cannot let a later typed message overtake the waiting receipt', async ({hq:{page,server}}) => {
  const answer = server.answer.bind(server)
  server.answer = (profile,method,p) => {
    if (method==='session.resume') {
      const snap = answer(profile,method,p) as any
      return {...snap,queue_held:false,info:{...snap.info,desktop_protocol:'hermes-gateway-v1'}}
    }
    if (method==='session.redirect'||method==='session.steer') return {...p,status:'redirected'}
    return answer(profile,method,p)
  }
  await jasper(page)
  await page.getByRole('button',{name:'Settings',exact:true}).click()
  const settings = page.getByRole('dialog',{name:'Settings',exact:true})
  await settings.getByRole('button',{name:'Typing & shortcuts',exact:true}).click()
  await settings.getByRole('combobox',{name:'Send while replying'}).selectOption('steer')
  await page.keyboard.press('Escape')
  const field = page.locator('#composer')
  await field.fill('hold the sample')
  await field.press('Enter')
  await expect(page.getByRole('button',{name:'Stop reply'})).toBeVisible()
  const send = server.send.bind(server)
  server.send = (profile,sid,type,p,run) => {if (type!=='session.info') send(profile,sid,type,p,run)}
  await field.fill('First waiting message')
  await field.press('ControlOrMeta+Enter')
  await expect(page.locator('.message.user').filter({hasText:'First waiting message'}).locator('.delivery')).toContainText('Queued')
  await field.fill('Second waiting message')
  await field.press('Enter')
  await expect(page.locator('.message.user').filter({hasText:'Second waiting message'}).locator('.delivery')).toContainText('Queued')
  const sends = server.calls.filter(call=>['prompt.submit','session.redirect','session.steer'].includes(call.method))
  expect(sends.map(call=>call.method)).toEqual(['prompt.submit','prompt.submit','prompt.submit'])
  expect(sends.slice(1).map(call=>[call.params.text,call.params.queued])).toEqual([['First waiting message',true],['Second waiting message',true]])
})
