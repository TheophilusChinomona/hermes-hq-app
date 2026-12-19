import { test, expect, isolateTestPointer } from './support/fixture'
import { makeVoiceRecord } from '../src/shared/voiceRecord'

const sid = 'jasper-main'
const time = Math.floor(Date.now() / 1000) - 5000
const rows = (length: number) =>
  Array.from({ length }, (_, i) => ({
    row_id: i + 1,
    timestamp: time + i,
    role: i % 2 ? 'assistant' : 'user',
    text:
      i === 3 || i === length - 1
        ? 'Polished **cópper** sample ' + i
        : 'Studio sample ' + i + (i % 7 ? '' : ' with several lines of notes'.repeat(12)),
  }))

test('ten real pages retain the reader, focus, selection, Find and the latest message', async ({
  hq: { app, page, server, resize },
}) => {
  await isolateTestPointer(app, page)
  server.threads.set(sid, rows(900))
  await page.getByTitle('Jasper', { exact: true }).click()
  const pane = page.getByRole('log', { name: 'Messages' })
  const messages = pane.locator('.message')
  await expect(pane.locator('.chat-history')).toHaveAttribute('data-groups','90')
  expect(await messages.count()).toBeLessThan(90)
  const latest = pane.locator('[data-mid="row:900"] .bubble')
  await latest.focus()
  const settle = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  for (let i = 1; i <= 9; i++) {
    const first = pane.locator('[data-mid="row:' + (901 - 90 * i) + '"]')
    await pane.evaluate((el) => {
      el.scrollTop = 0
    })
    await expect
      .poll(() => server.calls.filter((c) => c.method === 'session.transcript' && c.params.cursor).length)
      .toBe(i)
    await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(2000)
    await settle()
    await expect(first).toBeInViewport()
    await expect(latest).toBeFocused()
    expect(await messages.count()).toBeLessThan(90)
    expect(await pane.locator('*').count()).toBeLessThan(2000)
  }
  await expect(pane.locator('.earlier')).toHaveCount(0)
  await pane.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 2
  })
  await settle()
  await latest.evaluate((el) => el.blur())
  const anchor = await pane.evaluate((el) => {
    const area = el.getBoundingClientRect()
    const node = [...el.querySelectorAll<HTMLElement>('.message')].find(
      (n) => n.getBoundingClientRect().top > area.top + 85,
    )!
    const row = node.closest('.history-row')!
    const y = node.getBoundingClientRect().top
    const before = [...el.querySelectorAll<HTMLElement>('.history-row')].find(
      (n) => n !== row && n.getBoundingClientRect().bottom < area.top,
    )!
    before.style.paddingTop = '183px'
    return { id: node.dataset.mid!, y }
  })
  await settle()
  const kept = pane.locator('[data-mid="' + anchor.id + '"]')
  expect(Math.abs((await kept.boundingBox())!.y - anchor.y)).toBeLessThan(2)
  await kept.locator('.bubble').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).click()
  await expect(page.locator('#composer')).toBeFocused()
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'Find in chat' }).click()
  const field = page.getByRole('textbox', { name: 'Find in chat' })
  await field.fill('polished copper')
  await expect(page.locator('.find-bar [role=status]')).toHaveText('2 / 2')
  await field.press('Enter')
  await expect(pane.locator('[data-mid="row:4"]')).toBeInViewport()
  await field.press('Escape')
  await settle()
  await expect(pane.locator('[data-mid="row:4"]')).toBeInViewport()
  expect(await messages.count()).toBeLessThan(90)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await pane.focus()
  await pane.press('Control+a')
  const selected = await page.evaluate(() => window.getSelection()!.toString())
  expect(selected).toContain('Studio sample 0 ')
  expect(selected).toContain('Studio sample 450')
  expect(selected).toContain('cópper sample 899')
  await page.evaluate(() => window.getSelection()!.removeAllRanges())
  await expect.poll(() => messages.count()).toBeLessThan(90)
  await page.getByRole('button', { name: 'Scroll to bottom' }).click()
  await expect(latest).toBeInViewport()
  await settle()
  expect(await pane.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2)
})

for (const linked of [false, true]) {
  test(
    'five live deltas leave settled bubbles alone ' +
      (linked ? 'with a real reply marker' : 'without replies'),
    async ({ hq: { page, server } }) => {
      server.threads.set(sid, rows(90))
      if (linked) {
        await page.addInitScript(() => {
          const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
          prefs.replyLinks = {
            [JSON.stringify(['jasper', 'jasper-main', 'row:72'])]: { sid: 'jasper-child' },
          }
          localStorage.setItem('hq.settings', JSON.stringify(prefs))
        })
        await page.reload()
      }
      await page.getByTitle('Jasper', { exact: true }).click()
      // Exercise all 90 mounted rows so windowing cannot mask excess work.
      await page.getByRole('button',{name:'Show all loaded messages'}).press('Space')
      await expect(page.locator('.chat .message')).toHaveCount(90)
      const marker = page.locator('[data-mid="row:72"] .thread-marker')
      await expect(marker).toHaveCount(linked ? 1 : 0)
      server.send('jasper', sid, 'message.start', {}, 'sample')
      await expect(page.locator('.chat .working-indicator')).toBeVisible()
      await page.evaluate((first) => {
        const original = Date.prototype.toISOString
        let calls = 0
        Date.prototype.toISOString = function () {
          const stamp = this.getTime() / 1000
          if (stamp >= first && stamp < first + 90) calls++
          return original.call(this)
        }
        Reflect.set(window, 'formats', () => calls)
      }, time)
      for (let i = 0; i < 5; i++) {
        server.send('jasper', sid, 'message.delta', { text: 'ok ', segment: 1, offset: i * 3 }, 'sample')
        await expect(page.locator('.chat .assistant .bubble').last()).toHaveText('ok '.repeat(i + 1).trim())
        expect(await page.evaluate(() => Reflect.get(window, 'formats')())).toBe(0)
      }
      await expect(marker).toHaveCount(linked ? 1 : 0)
    },
  )
}

test('pending older history and live updates keep a moved reader and selected excerpt in place', async ({
  hq: { app, page, server },
}) => {
  await isolateTestPointer(app, page)
  const history = rows(180)
  history[100].text = makeVoiceRecord([{ role: 'user', text: 'Disclosed café.' }], 30)!.text
  server.threads.set(sid, history)
  const answer = server.answer.bind(server)
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  server.answer = (profile, method, params) => {
    if (method === 'session.transcript' && params.cursor)
      return wait.then(() => answer(profile, method, params))
    return answer(profile, method, params)
  }
  await page.getByTitle('Jasper', { exact: true }).click()
  const pane = page.getByRole('log', { name: 'Messages' })
  const current = pane.locator('[data-mid="row:102"]')
  await expect(pane.locator('.chat-history')).toHaveAttribute('data-groups','90')
  await pane.evaluate((el) => {
    el.scrollTop = 0
  })
  await expect(pane.locator('.earlier')).toBeDisabled()
  await current.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(current).toBeInViewport()
  const y = (await current.boundingBox())!.y
  release()
  await expect(pane.locator('.earlier')).toHaveCount(0)
  const check = async () => {
    await expect(current).toBeInViewport()
    expect(Math.abs((await current.boundingBox())!.y - y)).toBeLessThan(2)
  }
  await check()
  server.send('jasper', sid, 'message.start', {}, 'live')
  server.send('jasper', sid, 'message.delta', { text: 'Streaming', segment: 1, offset: 0 }, 'live')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await check()
  const transcript = pane.locator('.voice-record')
  await transcript.locator('summary').click()
  await pane.focus()
  await current.locator('p').evaluate((el) => window.getSelection()!.selectAllChildren(el))
  await pane.evaluate((el) => {
    el.scrollTop = 0
  })
  await expect(pane.locator('[data-mid="row:1"]')).toBeInViewport()
  expect(await page.evaluate(() => window.getSelection()!.toString())).toContain('Studio sample 101')
  await expect(transcript).toHaveAttribute('open')
  expect(await pane.locator('.message').count()).toBeLessThan(90)
  await page.evaluate(() => window.getSelection()!.removeAllRanges())
  await pane.focus()
  await page.keyboard.press('Tab')
  const all = pane.getByRole('button', { name: 'Show all loaded messages' })
  await expect(all).toBeFocused()
  await all.press('Space')
  await expect(pane.locator('[data-mid="row:90"]')).toHaveCount(1)
  await all.press('Space')
  await expect(pane.locator('[data-mid="row:90"]')).toHaveCount(0)
})

test('empty Find after a width change preserves a mid-history reading position', async ({
  hq: { app, page, server, resize },
}) => {
  await isolateTestPointer(app, page)
  server.threads.set(sid, rows(450))
  await page.getByTitle('Jasper', {exact:true}).click()
  const pane = page.getByRole('log', {name:'Messages'})
  const history = pane.locator('.chat-history')
  for (let i = 1; i <= 5; i++) {
    await expect(history).toHaveAttribute('data-groups',String(90*i))
    if (i < 5) await pane.locator('.earlier').evaluate((el:HTMLButtonElement)=>el.click())
  }
  await pane.evaluate(el=>{el.scrollTop = el.scrollHeight / 2})
  const settled = ()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await settled()
  await resize(640,600)
  await settled()
  const anchor = await pane.evaluate(el=>{
    const box=el.getBoundingClientRect()
    const row=[...el.querySelectorAll<HTMLElement>('.message')].find(r=>r.getBoundingClientRect().top>box.top+92)!
    return {id:row.dataset.mid!,top:row.getBoundingClientRect().top}
  })
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:'Find in chat'}).click()
  const find=page.getByRole('textbox',{name:'Find in chat'})
  await find.fill('not-in-this-chat')
  await find.press('Escape')
  await settled()
  const kept=pane.locator('[data-mid="'+anchor.id+'"]')
  await expect(kept).toBeInViewport()
  expect(Math.abs((await kept.boundingBox())!.y-anchor.top)).toBeLessThan(3)
})

test('a closed review releases its row while an edited variant stays mounted when scrolled away', async ({
  hq: { page, server },
}) => {
  const offer = (id:number) => ({
    role:'tool', row_id:id, name:'show_products', tool_call_id:'offer-'+id, text:'{"ok":true}',
    timestamp:time+id,
    args:{products:[{title:'Notebook '+id,price:28,stock:'in',store:'Sample studio',url:'https://shop.example.test/',
      options:[{name:'Cover',value:'Plum',values:['Plum','Ochre']}]}]},
  })
  server.threads.set(sid,[...rows(88),offer(89),offer(90)])
  await page.getByTitle('Jasper',{exact:true}).click()
  const pane=page.getByRole('log',{name:'Messages'})
  const first=pane.locator('.result-card').filter({hasText:'Notebook 89'})
  const last=pane.locator('.result-card').filter({hasText:'Notebook 90'})
  await first.getByRole('button',{name:'Watch price'}).click()
  await first.getByRole('button',{name:'Back',exact:true}).click()
  const cover=last.getByRole('combobox',{name:'Cover'})
  await cover.selectOption('Ochre')
  await pane.focus()
  await pane.evaluate(el=>{el.scrollTop=0})
  await expect(pane.locator('[data-mid="row:1"]')).toBeInViewport()
  await expect(first).toHaveCount(0)
  await expect(cover).toHaveValue('Ochre')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('full history is keyboard accessible at 520px with large text, high contrast and reduced motion', async ({
  hq: { app, page, server, resize },
}, info) => {
  await isolateTestPointer(app,page)
  server.threads.set(sid,rows(90))
  await page.addInitScript(()=>{
    const saved=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    saved.interfaceStyle={...saved.interfaceStyle,scale:'largest'}
    saved.chatStyle={...saved.chatStyle,size:'larger'}
    localStorage.setItem('hq.settings',JSON.stringify(saved))
  })
  await page.reload()
  await page.getByTitle('Jasper',{exact:true}).click()
  const pane=page.getByRole('log',{name:'Messages'})
  await expect(pane.locator('.chat-history')).toHaveAttribute('data-groups','90')
  await resize(520,500)
  const cdp=await page.context().newCDPSession(page)
  try {
    for(const scheme of ['light','dark']){
      await cdp.send('Emulation.setEmulatedMedia',{features:[
        {name:'prefers-color-scheme',value:scheme},
        {name:'prefers-contrast',value:'more'},
        {name:'prefers-reduced-transparency',value:'reduce'},
        {name:'prefers-reduced-motion',value:'reduce'},
      ]})
      const root=page.locator('html')
      await expect(root).toHaveAttribute('data-theme',scheme)
      await expect(root).toHaveAttribute('data-contrast','high')
      await expect(root).toHaveAttribute('data-ui-scale','largest')
      await expect(root).toHaveAttribute('data-chat-size','larger')
      await pane.focus()
      await page.keyboard.press('Tab')
      const all=pane.getByRole('button',{name:'Show all loaded messages'})
      await expect(all).toBeFocused()
      await expect(all).toBeInViewport({ratio:0.99})
      await all.press('Space')
      await expect(all).toHaveAttribute('aria-pressed','true')
      await expect(pane.locator('.message')).toHaveCount(90)
      expect(await pane.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
      await page.screenshot({path:info.outputPath('chat-large-'+scheme+'.png'),scale:'css'})
      await all.press('Space')
      await expect(all).toHaveAttribute('aria-pressed','false')
      await expect.poll(()=>pane.locator('.message').count()).toBeLessThan(90)
    }
  } finally {
    await cdp.detach()
  }
})

for (const leave of [false, true]) test('merging earlier tool steps keeps reading position and ' +
  (leave ? 'leaves focus with the composer' : 'returns keyboard focus to the log'), async ({
  hq: { app, page, server },
}) => {
  await isolateTestPointer(app, page)
  const history = rows(180)
  for (let i = 88; i < 92; i++) {
    Object.assign(history[i], { role: 'tool', name: 'read_file', text: 'ok', tool_call_id: 'read-' + i })
  }
  server.threads.set(sid, history)
  const answer = server.answer.bind(server)
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  server.answer = (profile, method, params) => method === 'session.transcript' && params.cursor
    ? wait.then(() => answer(profile, method, params)) : answer(profile, method, params)
  await page.getByTitle('Jasper', { exact: true }).click()
  const pane = page.getByRole('log', { name: 'Messages' })
  const button = pane.getByRole('button', { name: 'Load earlier messages' })
  await expect(button).toBeAttached()
  await button.evaluate(el => el.focus({ preventScroll: true }))
  await page.keyboard.press('Enter')
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  await pane.evaluate(el => { el.scrollTop = 0 })
  const next = pane.locator('[data-mid="row:93"] .bubble')
  await expect(next).toBeInViewport()
  await expect(pane.locator('[data-history]').first()).toHaveAttribute('data-history', 'row:91')
  const composer = page.locator('#composer')
  if (leave) await composer.focus()
  const top = (await next.boundingBox())!.y
  release()
  await expect(button).toHaveCount(0)
  await expect(leave ? composer : pane).toBeFocused()
  await expect(next).toBeInViewport()
  await expect.poll(async () => Math.abs((await next.boundingBox())!.y - top)).toBeLessThan(2)
  expect(server.calls.filter(c => c.method === 'session.transcript' && c.params.cursor)).toHaveLength(1)
})
