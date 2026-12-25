import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OwnedViewing, type ViewingOwner } from '../electron/ownedViewing'
import type { HttpRequest } from '../electron/gatewayHttp'
const chat = {profile:'jasper', session:'same-session'}
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const gate = () => { let release!:()=>void; const promise = new Promise<void>(r=>{release=r}); return {promise,release} }
function fixture(block?: (source:string,q:HttpRequest)=>Promise<void>) {
  const calls:{source:string;q:HttpRequest}[]=[]
  let focused=true
  const valid=new Map([['A',true],['B',true]])
  const bind=(source:string):ViewingOwner=>({key:source+':session',
    owner:()=>valid.get(source)?source:undefined,current:()=>valid.get(source)===true,
    http:async q=>{calls.push({source,q}); await block?.(source,q); return {ok:true}}})
  const a=bind('A'),b=bind('B')
  const viewing=new OwnedViewing(()=>focused,a)
  return {calls,a,b,viewing,valid,focus:(v:boolean)=>{focused=v}}
}
test('one window reporter switches duplicate-named owners only after prior withdrawal',async()=>{
  const deleted=gate()
  const f=fixture(async(source,q)=>{if(source==='A'&&q.method==='DELETE')await deleted.promise})
  await f.viewing.update([chat],f.a)
  const b=f.viewing.update([chat],f.b)
  await tick()
  assert.deepEqual(f.calls.map(x=>[x.source,x.q.method]),[['A','PUT'],['A','DELETE']])
  deleted.release(); await b
  assert.deepEqual(f.calls.map(x=>[x.source,x.q.method]),[['A','PUT'],['A','DELETE'],['B','PUT']])
  await f.viewing.retire()
})
test('A to B to A while withdrawal waits never reports B',async()=>{
  const deleted=gate()
  const f=fixture(async(source,q)=>{if(source==='A'&&q.method==='DELETE')await deleted.promise})
  await f.viewing.update([chat],f.a)
  const b=f.viewing.update([chat],f.b); await tick()
  const a=f.viewing.update([chat],f.a)
  deleted.release(); await Promise.all([a,b])
  assert.equal(f.calls.some(x=>x.source==='B'),false)
  assert.equal(f.calls.filter(x=>x.q.method==='PUT').length,2)
  await f.viewing.retire()
})
test('native blur fences the CAS current check after its GET, not just before read admission',async()=>{
  const fetched=gate(),started=gate()
  const f=fixture()
  let wrote=false
  f.b.read=async current=>{started.release(); await fetched.promise; if(current())wrote=true}
  const b=f.viewing.update([chat],f.b)
  await started.promise
  f.focus(false)
  const blur=f.viewing.update([])
  fetched.release(); await Promise.all([b,blur])
  assert.equal(wrote,false)
  assert.deepEqual(f.calls.map(x=>[x.source,x.q.method]),[['B','PUT'],['B','DELETE']])
  await f.viewing.retire()
})
test('release drains an overtaken PUT and DELETE before the linked client may close',async()=>{
  const sent=gate(),deleted=gate()
  const f=fixture(async(_source,q)=>{if(q.method==='PUT')await sent.promise;else await deleted.promise})
  const b=f.viewing.update([chat],f.b); await tick()
  let closed=false
  const end=f.viewing.release('B').then(()=>{closed=true})
  assert.equal(f.calls[0].q.current!(),false)
  sent.release(); await tick()
  assert.equal(f.calls.at(-1)?.q.method,'DELETE')
  assert.equal(closed,false)
  deleted.release(); await Promise.all([b,end])
  assert.equal(closed,true)
})
test('revoked owner never puts or withdraws with replacement credentials',async()=>{
  const sent=gate()
  const f=fixture(async()=>{await sent.promise})
  const b=f.viewing.update([chat],f.b); await tick()
  f.valid.set('B',false)
  const end=f.viewing.release('B')
  sent.release(); await Promise.all([b,end])
  assert.deepEqual(f.calls.map(x=>[x.source,x.q.method]),[['B','PUT']])
  await f.viewing.update([chat],f.b)
  assert.equal(f.calls.length,1)
  await f.viewing.retire()
})
test('closing a previously selected owner waits for its already-draining DELETE',async()=>{
  const deleted=gate()
  const f=fixture(async(source,q)=>{if(source==='A'&&q.method==='DELETE')await deleted.promise})
  await f.viewing.update([chat],f.a)
  const b=f.viewing.update([chat],f.b); await tick()
  let closed=false
  const end=f.viewing.release('A').then(()=>{closed=true})
  await tick(); assert.equal(closed,false)
  deleted.release(); await Promise.all([b,end])
  assert.equal(closed,true)
  assert.deepEqual(f.calls.map(x=>[x.source,x.q.method]),[['A','PUT'],['A','DELETE'],['B','PUT']])
  await f.viewing.retire()
})
