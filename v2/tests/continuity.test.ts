import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Continuity, SealedFile } from '../electron/continuity'
import { Files } from '../electron/files'
import { snapshot, warmStart } from '../src/continuity'
import { emptyThread } from '../src/shared/messages'
import { keyFor, toBot } from '../src/shared/identity'
import type { Message } from '../src/shared/types'
import type { State } from '../src/store'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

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
  assert.equal(statSync(path).mode & 0o777,0o600)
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
  assert.deepEqual(await restarted.restore({...ref,key:keyFor(profile,'other')}),[])
  assert.throws(()=>restarted.remember({...ref,ids:['/ungranted/file']}))
  assert.throws(()=>restarted.remember({...ref,profile:'another',ids:[]}))
  assert.doesNotMatch(JSON.stringify(restarted.index()),/path|sandbox|Attachments/)
  rmSync(b.path!)
  const restored=await restarted.restore(ref)
  assert.equal(restored[0].path,a.path)
  assert.equal(restored[1].missing,true)
  assert.equal(restored[1].path,undefined)
  assert.throws(()=>reopened.grant(b.id))
  writeFileSync(a.path!,new Uint8Array([5,4,3]))
  assert.ok((await restarted.restore(ref))[0].missing)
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
