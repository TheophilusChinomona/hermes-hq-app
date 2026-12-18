import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BrowserLogins,loginMatches,loginProgram} from '../electron/browserLogin'
import {fill,verify} from '../vendor/hermes/vault-login.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const origin='https://studio.test',nonce='0123456789abcdef'
const item={kind:'login',origin,id:'studio',label:'Demo',backend:'fictional'}
function program(code:string,fields:unknown){
  return '(() => { try { return ('+code.replaceAll('@ORIGIN@',origin).replaceAll('@NONCE@',nonce).replace('@FIELDS@',()=>JSON.stringify(fields))+'); } catch (_) { return { __proto__: null, hermes_vault_eval_failed: true }; } })()'
}
test('the chooser honors exact origins and explicitly associated sites only',()=>{
  assert.ok(loginMatches(item,origin))
  assert.ok(loginMatches({...item,origin:'https://other.test',allowed_origins:[origin]},origin))
  for(const other of ['http://studio.test','https://sub.studio.test','https://studio.test:4000','https://studio.test.invalid'])
    assert.ok(!loginMatches(item,other))
  assert.ok(!loginMatches({...item,kind:'payment'},origin))
})
test('only pinned login programs run and only typed JSON can populate their slots',()=>{
  const sample=[{token:'current-password',index:2,value:'demo "$& ) ( \n @FIELDS@'}]
  const valid=program(fill,sample)
  assert.ok(loginProgram(valid,'fill',nonce,origin))
  assert.ok(loginProgram(program(verify,sample),'verify',nonce,origin))
  assert.equal(loginProgram(valid,'verify',nonce,origin),undefined)
  for(const invalid of [valid+'1',valid.replace('use strict','anything'),valid.replace(nonce,'f'.repeat(16)),valid.replace(origin,origin+'.test'),
    program(fill,[...sample,...sample]),program(fill,[{index:1,token:'cc-number',value:'fictional'}]),program(fill,null)])
    assert.equal(loginProgram(invalid,'fill',nonce,origin),undefined)
})
test('revoking the document before verification blocks late requests and drops backend diagnostics',async()=>{
  const manager=new BrowserLogins()
  const calls:string[]=[]
  const client={request:async(method:string,q:Record<string,string>)=>{
    if(method==='vault.list')return {items:[item]}
    manager.revoke()
    await manager.handle('jasper',{method:'preview.act',id:'1',params:{action:'vault',vault:{target:q.target,operation:'evaluate',expression:'window.location.href'}},
      respond:reply=>{assert.equal(JSON.parse(String(reply.value)).success,false)},fail:()=>assert.fail()})
    throw Error('fixture-only')
  }} as unknown as GatewayClient
  await assert.rejects(manager.fill(client,{valid:()=>true,profile:'jasper',execute:async code=>calls.push(code)},origin,item.id),/page changed/)
  assert.deepEqual(calls,[])
})
