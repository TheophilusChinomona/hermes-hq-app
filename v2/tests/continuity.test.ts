import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Continuity, SealedFile } from '../electron/continuity'
import { Files } from '../electron/files'
import { hold } from './support/hold'
import { persistFiles, restoreAttachments, snapshot, warmStart, takeReplySelection, waitingForFiles, watchContinuity } from '../src/continuity'
import { threadKey } from '../src/shared/threads'
import { emptyThread } from '../src/shared/messages'
import { keyFor, toBot } from '../src/shared/identity'
import type { Message, Ops } from '../src/shared/types'
import type { State } from '../src/store'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { assertPrivate } from './support/platform'

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
}
function fixture(t: TestContext) {
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'hqbot-offline-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const files=new Files(dir)
  const continuity=new Continuity(dir,cipher,files,()=>'/sandbox')
  return {dir,files,continuity}
}
const profile='echo', sid='lesson',key=keyFor(profile,sid)
const ref={profile,key}

test('a fast gateway reopen preserves the last Bot draft ahead of a stale offline selection', () => {
  const last = 'ivy', main = keyFor(last)
  const bots = [profile, last].map(name => toBot({name} as never))
  const offline = snapshot({key, bots, threads: {
    [key]: {...emptyThread(profile, sid), sid},
    [main]: {...emptyThread(last), sid: 'garden'},
  }} as unknown as State)
  const read = (k:string) => k === main ? 'Water the garden' : ''
  const view = warmStart(offline, read, last)!
  assert.equal(view.active, last)
  assert.equal(view.key, main)
  assert.equal(view.threads?.[main].draft, 'Water the garden')
  assert.equal(view.threads?.[key].draft, '')
  const older = {...offline, chats: offline.chats.filter(c => c.key !== main)}
  const uncached = warmStart(older, read, last)!
  assert.equal(uncached.key, main)
  assert.equal(uncached.threads?.[main], undefined)
  assert.equal(warmStart(offline, () => '', last)?.key, key)
  assert.equal(warmStart(offline, () => 'another draft', profile)?.key, key)
  assert.equal(warmStart(offline, () => 'another draft', 'removed')?.key, key)
  const hidden = bots.map(b => ({...b, hidden: b.id === last}))
  assert.equal(warmStart({...offline, bots: hidden}, read, last)?.key, key)
})

test('offline copy is bounded and includes only settled, public text and inert labels', t=>{
  const {dir,continuity}=fixture(t)
  const file={id:'local-id',name:'brief.pdf',mime:'application/pdf',bytes:434,path:'/secret-location',url:'data:secret-body'}
  const rows:Message[]=[
    {id:'q',role:'user',text:'Hello',time:12,files:[file]},
    {id:'hidden',role:'tool',text:'private tool',time:16,result:'secret'},
    {id:'incomplete',role:'assistant',text:'private partial',pending:true,time:16},
    {id:'choice',role:'user',text:'private decision',decision:{id:'m',kind:'draft',choice:'send'},time:17},
    {id:'inflight',role:'user',text:'private reply',delivery:'unknown',time:18},
    {id:'answer',role:'assistant',time:23,text:'Public text',thought:'private analysis',result:'secret tool'},
  ]
  const data = snapshot({key, bots:[toBot({name:profile} as never)],threads:{
    [key]:{...emptyThread(profile,sid),sid,rows,draft:'private unsent',segmentBuffer:'private reasoning',files:[file]},
  }} as unknown as State)
  continuity.keep(data)
  const path=join(dir,'recent-chats.bin')
  assertPrivate(path)
  assert.ok(!readFileSync(path).includes('Public text'))
  const restored=new Continuity(dir,cipher,new Files(dir),()=>'/sandbox').recent()!
  assert.doesNotMatch(JSON.stringify(restored),/private|secret|local-id.*path/)
  const view=warmStart(restored,()=> 'Separate draft')!
  assert.equal(view.key,key)
  assert.deepEqual(view.threads?.[key].rows.map(m=>m.text),['Hello','Public text'])
  assert.ok(view.threads?.[key].rows[0].files?.[0].cached)
  assert.ok(view.threads?.[key].cachedAt)
  assert.equal(view.threads?.[key].draft,'Separate draft')
  continuity.keep({...data,chats:Array.from({length:50},(_,i)=>({...data.chats[0],key:keyFor(profile,''+i)}))})
  assert.equal(continuity.recent()?.chats.length,24)
  continuity.clear()
  assert.equal(existsSync(path),false)
  const bad=new SealedFile(dir,{...cipher,getSelectedStorageBackend:()=> 'basic_text'},'weak')
  assert.throws(()=>bad.save(data))
  assert.equal(existsSync(join(dir,'weak.bin')),false)
})

test('restore individual grants by account, profile, home and chat and require a new pick for missing or changed files',async t=>{
  const {dir,continuity,files}=fixture(t)
  const a=await files.stage('one.txt',new Uint8Array([1,2,3]).buffer)
  const b=await files.stage('two.txt',new Uint8Array([4,5]).buffer)
  continuity.remember({...ref,ids:[a.id,b.id]})
  const reopened=new Files(dir)
  const restarted=new Continuity(dir,cipher,reopened,()=>'/sandbox')
  assert.equal(new Continuity(dir,cipher,reopened,()=>'/other').index().length,0)
  assert.equal(new Continuity(join(dir,'elsewhere'),cipher,reopened,()=>'/sandbox').index().length,0)
  restarted.index('initial')
  assert.equal(await restarted.restore({...ref,generation:'initial',key:keyFor(profile,'other')}),undefined)
  assert.throws(()=>restarted.remember({...ref,ids:['/ungranted/file']}))
  assert.throws(()=>restarted.remember({...ref,profile:'another',ids:[]}))
  assert.doesNotMatch(JSON.stringify(restarted.index()),/path|sandbox|Attachments/)
  rmSync(b.path!)
  restarted.index('missing')
  const restored=await restarted.restore({...ref,generation:'missing'})
  assert.ok(restored)
  assert.equal(restored[0].path,a.path)
  assert.equal(restored[1].missing,true)
  assert.equal(restored[1].path,undefined)
  assert.throws(()=>reopened.grant(b.id))
  writeFileSync(a.path!,new Uint8Array([5,4,3]))
  restarted.index('changed')
  assert.ok((await restarted.restore({...ref,generation:'changed'}))?.[0].missing)
  await assert.rejects(reopened.attach({} as GatewayClient,sid,[a],'send-1'),/changed/)
  restarted.remember({...ref,ids:[]})
  assert.equal(existsSync(join(dir,'draft-attachments.bin')),false)
})

test('retry resumes after the last confirmed file, without reusing it on a different send or session',async t=>{
  const {dir}=fixture(t)
  const status:string[]=[]
  const files=new Files(dir,true,(_,__,s)=>status.push(s))
  const a=await files.stage('one.txt',new Uint8Array([1]).buffer)
  const b=await files.stage('two.txt',new Uint8Array([2]).buffer)
  const calls:string[]=[]
  const client={request:async (_:string,params:{name:string; data_url:string; path?:string})=>{
    assert.ok(params.data_url.startsWith('data:'))
    assert.equal(params.path,undefined)
    calls.push(params.name)
    if(calls.length===2)throw Error('Temporary upload failure')
    return {attached:true,ref_text:'@file:'+params.name}
  }} as unknown as GatewayClient
  await assert.rejects(files.attach(client,sid,[a,b],'send-a'),/Temporary/)
  const first=await files.attach(client,sid,[a,b],'send-a')
  assert.deepEqual(first.refs,['@file:one.txt','@file:two.txt'])
  assert.deepEqual(calls,['one.txt','two.txt','two.txt'])
  assert.ok(status.includes('failed') && status.at(-1)==='uploaded')
  await files.attach(client,'different',[a,b],'send-a')
  await files.attach(client,sid,[a,b],'send-b')
  assert.equal(calls.length,7)
})

test('an older offline copy rechecks visible text before showing bubbles and previews', t => {
  const {dir,continuity}=fixture(t)
  const data = {
    selected:key,
    bots:[{...toBot({name:profile} as never),preview:'Hello\n[Hermes HQ app note, not from the person: private]'}],
    chats:[{...ref,sid,savedAt:1,rows:[
      {role:'user',id:'u',time:1,text:'Question\n<MEMORY-CONTEXT>private</MEMORY-CONTEXT>'},
      {role:'assistant',id:'a',time:2,text:'Answer <think>private</think>done.'},
      {role:'assistant',id:'b',time:3,text:'[SILENT]'},
      {role:'assistant',id:'c',time:4,text:'MEDIA:/tmp/private/note.pdf'},
    ]}],
  }
  new SealedFile(dir,cipher,'recent-chats').save(data)
  const recent=continuity.recent()!
  assert.equal(recent.bots[0].preview,'Hello')
  assert.deepEqual(recent.chats[0].rows.map(m=>m.text),['Question','Answer done.','note.pdf'])
})

test('unchanged shelves skip encryption, background settlement and failed saves survive exit', async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000})
  const secondary=keyFor(profile,'second')
  const chat={...emptyThread(profile,sid),sid,rows:[{id:'one',role:'user' as const,text:'First',time:10}]}
  let state={key,bots:[toBot({name:profile} as never)],prefs:{offlineChats:true},status:'online',
    threads:{[key]:chat,[secondary]:{...emptyThread(profile,'second'),sid:'second',submitting:true}}} as unknown as State
  let notify!:(s:State,old:State)=>void
  const saves:ReturnType<typeof snapshot>[]=[]
  const view=new EventTarget()
  let fail=false
  Object.assign(view,{hq:{call:async (method:string,data:ReturnType<typeof snapshot>)=>{
    assert.equal(method,'keepChats')
    saves.push(data)
    if(fail)throw Error('Busy')
  }}})
  const prior=Object.getOwnPropertyDescriptor(globalThis,'window')
  Object.defineProperty(globalThis,'window',{configurable:true,value:view})
  t.after(()=>{if(prior)Object.defineProperty(globalThis,'window',prior);else Reflect.deleteProperty(globalThis,'window')})
  const stop=watchContinuity(()=>state,f=>{notify=f;return ()=>{}},()=>{})
  const update=(next:State)=>{
    const old=state
    state=next
    notify(next,old)
    t.mock.timers.tick(3000)
  }
  update({...state,bots:[...state.bots]})
  for(let i=0;i<50;i++){
    const pending:Message={id:'partial',role:'assistant',time:20,text:'Token '+i,pending:true}
    update({...state,threads:{...state.threads,[key]:{...chat,rows:[...chat.rows,pending],running:true}}})
  }
  assert.equal(saves.length,1)
  fail=true
  update({...state,threads:{...state.threads,[secondary]:{...state.threads[secondary],submitting:false,
    rows:[{id:'two',role:'assistant',text:'Background finished',time:50}]}}})
  await Promise.resolve()
  assert.equal(saves.length,2)
  fail=false
  view.dispatchEvent(new Event('pagehide'))
  stop()
  assert.equal(saves.length,3)
  assert.equal(saves.at(-1)?.chats.find(c=>c.key===secondary)?.rows[0].text,'Background finished')
})

function restoreWindow(t: TestContext, continuity: Continuity, pauseIndex?: Promise<void>) {
  let state = {
    key, active: profile, status: 'online', host: { gatewayId: 'local', favoriteAccountDigest: 'test-account' },
    bots: [toBot({ name: profile } as never)], threads: { [key]: emptyThread(profile, sid) },
  } as unknown as State
  const requested: string[] = []
  const get = () => state
  const set = (change: Partial<State>) => { state = { ...state, ...change } }
  const call = async (method: string, input: Ops['restoreFiles'][0]) => {
    if (method === 'draftIndex') {
      const rows = continuity.index(input.generation)
      await pauseIndex
      return rows
    }
    if (method === 'draftFiles') return continuity.remember(input as unknown as Ops['draftFiles'][0])
    assert.equal(method, 'restoreFiles')
    if ('key' in input) requested.push(input.key)
    return continuity.restore(input)
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { hq: { call } } })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'window', prior)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const run = (valid = () => true) => restoreAttachments(get, set, () => 'saved text', valid)
  return { get, set, requested, run }
}

test('unopened replies recover their own files once and never create an unanchored chat', async t => {
  const { continuity, files } = fixture(t)
  const file = await files.stage('reply.txt', new Uint8Array([1]).buffer)
  const reply = threadKey(profile, sid, 'row:42')
  continuity.remember({ key: reply, profile, ids: [file.id], links: ['https://example.org'] })
  const { run, get, set } = restoreWindow(t, continuity)
  await run()
  assert.equal(get().threads[reply], undefined)
  const saved = takeReplySelection(get(), reply, profile)
  assert.equal(saved?.files[0].id, file.id)
  assert.deepEqual(saved?.links, ['https://example.org'])
  assert.equal(takeReplySelection(get(), reply, profile), undefined)
  await run()
  set({host: undefined})
  assert.equal(takeReplySelection(get(), reply, profile), undefined)
})

test('a failed file check leaves a blocking missing chip without leaking a grant', async t => {
  const { continuity, files } = fixture(t)
  const file = await files.stage('receipt.txt', new Uint8Array([1]).buffer)
  continuity.remember({ key, profile, ids: [file.id] })
  t.mock.method(files, 'prepareRecovery', async () => { throw Error('volume disconnected') })
  const { run, get } = restoreWindow(t, continuity)
  await assert.rejects(run(), /Unable to restore/)
  assert.equal(get().threads[key].files[0].missing, true)
  assert.equal(get().threads[key].files[0].path, undefined)
  assert.equal(waitingForFiles(get(), key), false)
})

test('25 attachment drafts decrypt once, prioritize the visible chat and share three file checks', async t => {
  const { dir, continuity, files } = fixture(t)
  const first = await files.stage('first.txt', new Uint8Array([1]).buffer)
  const second = await files.stage('moved.txt', new Uint8Array([2]).buffer)
  const keys = [key, ...Array.from({ length: 24 }, (_, i) => keyFor(profile, 'chat-' + i))]
  for (const key of keys)
    continuity.remember({ key, profile, ids: [first.id, second.id], links: ['https://example.org'] })
  renameSync(second.path!, second.path! + '.moved')
  let decryptions = 0, active = 0, peak = 0
  const reopened = new Files(dir)
  const restarted = new Continuity(dir, {
    ...cipher, decryptString: bytes => {
      decryptions++
      return cipher.decryptString(bytes)
    },
  }, reopened, () => '/sandbox')
  const started = hold(), release = hold()
  const prepare = reopened.prepareRecovery.bind(reopened)
  t.mock.method(reopened, 'prepareRecovery', async (grant: Parameters<typeof prepare>[0]) => {
    peak = Math.max(peak, ++active)
    if (active === 3) started.resolve()
    await release.promise
    try { return await prepare(grant) } finally { active-- }
  })
  const { get, set, requested, run } = restoreWindow(t, restarted)
  const pending = run()
  assert.equal(waitingForFiles(get(), key), true)
  await started.promise
  assert.equal(waitingForFiles(get(), key), true)
  assert.equal(waitingForFiles(get(), keys[1]), true)
  assert.equal(waitingForFiles(get(), 'unrelated'), false)
  assert.equal(requested.length, 3)
  assert.equal(requested[0], key)
  set({ key: keys[1], threads: { [key]: { ...get().threads[key], draft: 'typed while restoring' } } })
  release.resolve()
  await pending
  assert.equal(requested[3], keys[1])
  assert.equal(waitingForFiles(get(), key), false)
  assert.equal(peak, 3)
  assert.equal(decryptions, 1)
  assert.equal(requested.length, 25)
  assert.equal(get().threads[key].draft, 'typed while restoring')
  assert.equal(get().threads[keys[1]].draft, 'saved text')
  for (const key of keys) {
    const thread = get().threads[key]
    assert.deepEqual(thread.links, ['https://example.org'])
    assert.deepEqual(thread.files.map(f => f.id), [first.id, second.id])
    assert.equal(thread.files[0].path, first.path)
    assert.equal(thread.files[1].missing, true)
    assert.equal(thread.files[1].path, undefined)
  }
  assert.throws(() => reopened.grant(second.id))
})

test('revocation, new owners and superseded generations cannot install partially recovered grants', async t => {
  const { dir, continuity, files } = fixture(t)
  const first = await files.stage('first.txt', new ArrayBuffer(2))
  const last = await files.stage('last.txt', new ArrayBuffer(3))
  for (const action of ['clear', 'forget', 'logout', 'replace', 'account', 'lock', 'finish', 'supersede']) {
    continuity.remember({ ...ref, ids: [first.id, last.id], links: ['https://example.org'] })
    let owner: string | undefined = '/sandbox'
    const reopened = new Files(dir)
    let account = 'first', unlocked = true
    const restarted = new Continuity(dir, { ...cipher, isEncryptionAvailable: () => unlocked },
      reopened, () => owner, () => account)
    const started = hold(), release = hold()
    const prepare = reopened.prepareRecovery.bind(reopened)
    t.mock.method(reopened, 'prepareRecovery', async (grant: Parameters<typeof prepare>[0]) => {
      if (grant.file.id === last.id) {
        started.resolve()
        await release.promise
      }
      return prepare(grant)
    })
    restarted.index('old')
    const pending = restarted.restore({ ...ref, generation: 'old' })
    await started.promise
    if (action === 'clear') restarted.remember({ ...ref, ids: [] })
    if (action === 'forget') restarted.forget(profile)
    if (action === 'logout') owner = undefined
    if (action === 'replace') owner = '/another'
    if (action === 'account') account = 'different'
    if (action === 'lock') unlocked = false
    if (action === 'finish') await restarted.restore({ generation: 'old', finish: true })
    if (action === 'supersede') restarted.index('new')
    release.resolve()
    if (action === 'lock') await assert.rejects(pending, /Unlock secure storage/)
    else assert.equal(await pending, undefined, action)
    assert.throws(() => reopened.grant(first.id))
    assert.throws(() => reopened.grant(last.id))
    if (action === 'supersede') {
      await restarted.restore({ generation: 'old', finish: true })
      assert.equal((await restarted.restore({ ...ref, generation: 'new' }))?.length, 2)
    }
    restarted.endRestore()
  }
})

test('an edit or removal during indexing wins, including a new selection cleared before recovery', async t => {
  const { files, continuity } = fixture(t)
  const file = await files.stage('saved.txt', new ArrayBuffer(1))
  const other = keyFor(profile, 'other')
  for (const id of [key, other]) continuity.remember({ key: id, profile, ids: [file.id] })
  const pause = hold()
  const { get, set, requested, run } = restoreWindow(t, continuity, pause.promise)
  const pending = run()
  set({ threads: { [key]: { ...get().threads[key], files: [] } } })
  await persistFiles(other, profile, [file], () => assert.fail())
  await persistFiles(other, profile, [], () => assert.fail())
  pause.resolve()
  await pending
  assert.deepEqual(requested, [])
  assert.deepEqual(get().threads[key].files, [])
  assert.equal(get().threads[other], undefined)
})

test('late restore results leave a new selection, a submitting draft and logged-out views alone', async t => {
  const { files, continuity } = fixture(t)
  const saved = await files.stage('saved.txt', new ArrayBuffer(2))
  const picked = await files.stage('new.txt', new ArrayBuffer(2))
  continuity.remember({ ...ref, ids: [saved.id], links: ['https://example.org'] })
  const prepare = files.prepareRecovery.bind(files)
  const { get, set, run } = restoreWindow(t, continuity)
  const original = get()
  for (const action of ['pick', 'links', 'submit', 'logout', 'removed', 'roster']) {
    set(original)
    const started = hold(), release = hold()
    const mock = t.mock.method(files, 'prepareRecovery', async (grant: Parameters<typeof prepare>[0]) => {
      started.resolve()
      await release.promise
      return prepare(grant)
    })
    let valid = true
    const pending = run(() => valid)
    await started.promise
    const initial = get().threads[key]
    if (action === 'pick') set({ threads: { [key]: { ...initial, files: [picked] } } })
    if (action === 'links') set({ threads: { [key]: { ...initial, links: ['https://example.net'] } } })
    if (action === 'submit') set({ threads: { [key]: { ...initial, submitting: true } } })
    if (action === 'logout') set({ host: undefined })
    if (action === 'removed') set({ bots: [] })
    if (action === 'roster') valid = false
    const expected = get()
    release.resolve()
    await pending
    assert.equal(get().threads, expected.threads, action)
    assert.deepEqual(get(), { ...expected, restoringFiles: undefined }, action)
    mock.mock.restore()
  }
})

test('link-only selections need a live owner and restore index, and cannot be replayed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { continuity } = fixture(t)
  const links = ['https://example.org/plan']
  continuity.remember({ ...ref, ids: [], links })
  const expired = { ...ref, generation: 'expired' }
  continuity.index(expired.generation)
  t.mock.timers.tick(61_000)
  assert.equal(await continuity.restore(expired), undefined)
  const active = { ...ref, generation: 'active' }
  continuity.index(active.generation)
  assert.deepEqual(continuity.index(), [{ ...ref, labels: [], links }])
  await assert.rejects(continuity.restore({ ...active, profile: 'another' }), /valid chat/)
  assert.deepEqual(await continuity.restore(active), [])
  assert.equal(await continuity.restore(active), undefined)
  const { run, get } = restoreWindow(t, continuity)
  await run()
  assert.deepEqual(get().threads[key].links, links)
})
