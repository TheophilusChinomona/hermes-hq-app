import { expect, isolateTestPointer, jasper, test } from './support/fixture'

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

test('the draft stays recoverable without rescanning metadata with Sessions docked', async ({ hq: { app, page, server } }) => {
  await isolateTestPointer(app, page)
  for(let i=0;i<120;i++) {
    const id='jasper-note-'+i
    server.threads.set(id,[{role:'assistant',row_id:i+1,text:'Day '+i}])
    server.titles.set(id,'Note '+i)
  }
  await jasper(page)
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'More',exact:true}).click()
  await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Sessions',exact:true}).click()
  const rows=page.locator('#session-list .session-conversation')
  await expect(rows.first()).toBeVisible()
  await expect.poll(()=>rows.count()).toBeGreaterThan(25)
  const box=page.locator('#composer')
  await box.focus()
  await delay(900)
  await page.evaluate(()=>{
    const get=Storage.prototype.getItem
    let reads=0, marks=0, samples=0
    Storage.prototype.getItem=function(key) {
      if(key.startsWith('hq.draft:')) reads++
      if(key.startsWith('hq.session-index.')) marks++
      return get.call(this,key)
    }
    const record=()=>{ samples++ }
    document.querySelector('#composer')?.addEventListener('input',record)
    Reflect.set(window,'hqReads',()=>{const out={reads,marks,samples}; reads=marks=samples=0;return out})
    Reflect.set(window,'hqFinish',()=>{Storage.prototype.getItem=get;document.querySelector('#composer')?.removeEventListener('input',record)})
  })
  await delay(700)
  const baseline=await page.evaluate(()=>Reflect.get(window,'hqReads')())
  await box.pressSequentially('auditcheck',{delay:30})
  await expect(box).toHaveValue('auditcheck')
  const typed=await page.evaluate(()=>Reflect.get(window,'hqReads')())
  await page.evaluate(()=>Reflect.get(window,'hqFinish')())
  expect(baseline).toEqual({reads:0,marks:0,samples:0})
  expect(typed).toEqual({reads:0,marks:0,samples:10})
  await page.reload()
  await expect(page.locator('#composer')).toHaveValue('auditcheck')
})

test('a delayed session resume exposes only inert text and never authorizes Send', async ({ hq: { app, page, server } }) => {
  await isolateTestPointer(app, page)
  // Make the shorter preview deterministic before holding the attach.
  await page.evaluate(() => window.hq.call('preview', { profile: 'jasper' }))
  const old=server.answer.bind(server)
  let release!: () => void
  const resume=new Promise<void>(resolve=>{release=resolve})
  server.answer=(profile,method,params)=>{
    const answer=old(profile,method,params)
    if(profile==='jasper'&&method==='session.resume') return resume.then(()=>answer)
    return answer
  }
  const start=server.calls.length
  await page.getByTitle('Jasper',{exact:true}).click()
  await expect.poll(()=>server.calls.slice(start).some(c=>c.profile==='jasper'&&c.method==='session.transcript')).toBe(true)
  await expect(page.locator('.chat .message[aria-busy=true]')).toHaveCount(13)
  await expect(page.locator('.chat .message button,.chat .message a')).toHaveCount(0)
  const rowsWhilePending=await page.locator('.chat .message').count()
  const composer=page.locator('#composer')
  const editable=await composer.isEditable()
  await composer.fill('Keep this draft')
  await composer.press('Enter')
  expect(server.calls.slice(start).filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  release()
  await expect(page.locator('.chat .message')).toHaveCount(13)
  expect(rowsWhilePending).toBe(13)
  expect(editable).toBe(true)
  await expect(page.locator('.chat .message[aria-busy=true]')).toHaveCount(0)
  await expect(composer).toHaveValue('Keep this draft')
})

test('one profile changing mid-refresh queues a single trailing lookup without refreshing the roster',async({hq:{app,page,server}})=>{
  await isolateTestPointer(app,page)
  await jasper(page)
  const base=server.answer.bind(server)
  let release!:()=>void
  const hold=new Promise<void>(resolve=>{ release=resolve })
  let calls=0
  server.answer=(profile,method,params)=>{
    const result=base(profile,method,params)
    if(profile==='atlas'&&method==='session.list'&&params.title&&++calls===1)
      return hold.then(()=>result)
    return result
  }
  const start=server.calls.length
  const change=()=>server.send('atlas','atlas-main','sessions.changed',{})
  change()
  await expect.poll(()=>calls).toBe(1)
  for(let i=0;i<50;i++)change()
  await delay(1000)
  expect(calls).toBe(1)
  release()
  await expect.poll(()=>calls).toBe(2)
  // Another Bot's first look can still be on its way when the machine is slow. None may be asked twice.
  const profiles=server.calls.slice(start).filter(c=>c.method==='session.list'&&c.params.title).map(c=>c.profile)
  expect(profiles.filter(p=>p==='atlas')).toEqual(['atlas','atlas'])
  const others=profiles.filter(p=>p!=='atlas')
  expect(others).toEqual([...new Set(others)])
})

test('a delayed startup preview cannot reload a newly attached chat and a later edit still refreshes it',async({hq:{page,server}})=>{
  await jasper(page)
  const base=server.answer.bind(server)
  let release!:()=>void, blocked=false
  const wait=new Promise<void>(resolve=>{release=resolve})
  server.answer=(profile,method,params)=>{
    const answer=base(profile,method,params)
    if(profile==='atlas'&&method==='session.list'&&params.title&&!blocked){
      blocked=true
      return wait.then(()=>answer)
    }
    return answer
  }
  const last=server.threads.get('jasper-main')!.at(-1)!
  last.text='A changed sample after reload'
  const first=server.calls.length
  await page.reload()
  await expect.poll(()=>blocked).toBe(true)
  const bubble=page.locator('.chat .assistant .bubble').last()
  await expect(bubble).toContainText(last.text)
  const opens=()=>server.calls.slice(first).filter(c=>c.profile==='jasper'&&c.method==='session.resume').length
  const known=opens()
  expect(known).toBeGreaterThan(0)
  release()
  await delay(500)
  expect(opens()).toBe(known)
  last.text='A later edit at the same timestamp'
  server.send('jasper','jasper-main','sessions.changed',{})
  await expect(bubble).toContainText(last.text)
  expect(opens()).toBeGreaterThan(known)
})
