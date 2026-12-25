import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import WS from 'ws'
import {Shells} from '../electron/shells'
import {ShellLink} from '../electron/shellLink'
import {GatewayHttpError} from '../electron/gatewayHttp'
import {maxKeys,shellCopyOffer,pasteText,shellFailure,shellRoute,type ShellEvent,type ShellHandshake} from '../src/shared/shells'
import {allowsRead} from '../src/shared/readOnly'

test('shell clipboard offers require bounded UTF-8 text and never answer reads',()=>{
 const offer=(s:string)=>'c;'+Buffer.from(s).toString('base64')
 assert.equal(shellCopyOffer(offer('two\nlines ✨')),'two\nlines ✨')
 for(const raw of ['c;?',';?', 'c;/w==','c;#',offer('x'.repeat(maxKeys+1)),offer('\u001b[2J')])
   assert.equal(shellCopyOffer(raw),undefined)
})

const size={cols:88,rows:30}
class Socket extends EventEmitter{
 readyState=WS.OPEN
 bufferedAmount=0
 isPaused=false
 frames:(string|Buffer)[]=[]
 terminate(){this.emit('close',1006)}
 close(){this.emit('close',1000)}
 send(data:string|Buffer){this.frames.push(data)}
 pause(){this.isPaused=true}
 resume(){this.isPaused=false}
 ready(offset=0,resumed=false){this.emit('message',Buffer.from(JSON.stringify({type:'ready',offset,resumed,shell:'zsh'})),false)}
}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve))
const cipher={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s),decryptString:(b:Buffer)=>b.toString()}
test('Terminal refuses unapproved or unavailable computers, stale owners and late unlocks',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hq-terminal-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 let grants=false,approved=false,foreground=true
 let status:Record<string,unknown>|number={terminal:true}
 const calls:ShellHandshake[]=[]
 const messages:ShellEvent[]=[]
 const sockets:Socket[]=[]
 let delay:Promise<void>|undefined
 const make=(owner:string)=>new Shells(dir,cipher,async q=>{
  assert.equal(q.profile,'default')
  assert.equal(q.path,'/api/plugins/hermes-hq-push/status')
  if(typeof status==='number')throw new GatewayHttpError(status)
  return status
 },async(path,_limit,params)=>{
   assert.equal(path,shellRoute)
   calls.push(params!)
   const ws=new Socket()
   sockets.push(ws)
   return ws as unknown as WS
 },e=>messages.push(e),{owner,computer:()=>owner,foreground:()=>foreground,confirm:()=>grants,
   unlock:async()=>{await delay;if(!approved)throw Error('Canceled.')}})
 const page=randomUUID()
 const client=make('Studio')
 const open=()=>client.command({action:'open',page})
 await assert.rejects(open(),/Enable/)
 assert.equal((await client.command({action:'allow'}))?.allowed,false)
 grants=true
 assert.equal((await client.command({action:'allow'}))?.allowed,true)
 await assert.rejects(open(),/Canceled/)
 await assert.rejects(client.command({action:'lock',enabled:false}),/Canceled/)
 await assert.rejects(make('Guest').command({action:'open',page}),/Enable/)
 approved=true
 let done!:()=>void
 delay=new Promise(r=>{done=r})
 const pending=open()
 client.lock()
 done()
 await assert.rejects(pending,/Open Terminal again/)
 assert.equal(calls.length,0)
 for(const [value,re] of [[404,/update/],[{},/update/],[{terminal:false},/support/],[{terminal:true,terminalOff:true},/turned off/],[403,/access/]] as const){
   status=value
   await assert.rejects(open(),re)
 }
 status={terminal:true}
 const result=await open()
 const key=result!.selected!
 assert.ok(key)
 const attach={action:'attach' as const,key,page,size}
 await assert.rejects(client.command({...attach,page:randomUUID()}))
 await assert.rejects(client.command({...attach,size:{cols:-4,rows:25}}))
 await client.command(attach)
 await tick()
 assert.match(calls[0].session,/^[0-9a-f]{32}$/)
 assert.ok(!JSON.stringify(result).includes(calls[0].session))
 sockets[0].ready()
 const next=await client.command({action:'add',page})
 const second=next!.selected!
 const moved=await client.command({action:'move',page,key:second,by:-1})
 assert.equal(moved?.selected,second)
 assert.deepEqual(moved?.tabs.map(t=>t.key),[second,key])
 await assert.rejects(client.command({action:'move',page,key:second,by:-1}),/further/)
 await assert.rejects(client.command({action:'keys',page,key,bytes:Buffer.from('a')}),/Choose/)
 await client.command({action:'select',page,key})
 await client.command({action:'keys',page,key,bytes:Buffer.from('b')})
 assert.deepEqual(sockets[0].frames,[Buffer.from('b')])
 foreground=false
 await assert.rejects(client.command({action:'keys',page,key,bytes:Buffer.from('c')}),/Return/)
 assert.equal(messages.at(-1)?.type,'lock')
 assert.deepEqual(sockets[0].frames,[Buffer.from('b')])
 assert.deepEqual((await client.command({action:'inspect'}))?.tabs,[])
 foreground=true
 const again=make('Studio')
 const view=await again.command({action:'open',page})
 assert.equal(view?.selected,key)
 assert.deepEqual(view?.tabs.map(t=>t.key),[second,key])
 await again.command(attach)
 assert.equal(calls[1].session,calls[0].session)
 for(let n=2;n<8;n++)await again.command({action:'add',page})
 await assert.rejects(again.command({action:'add',page}),/End/)
 await again.command({action:'forget'})
 await assert.rejects(make('Studio').command({action:'open',page}),/Enable/)
})
test('Reconnect counts bytes, resets a truncated stream and never replays input into a replacement shell',async t=>{
 const opened=new EventEmitter()
 const phases:string[]=[]
 const calls:ShellHandshake[]=[]
 const sockets:Socket[]=[]
 const resets:boolean[]=[]
 const link=new ShellLink(async(_path,_limit,q)=>{
  calls.push(q!)
  const ws=new Socket()
  sockets.push(ws)
  setImmediate(()=>opened.emit('ready'))
  return ws as unknown as WS
 },'b'.repeat(32),size,(phase,_message,reset)=>{phases.push(phase);if(phase==='connected')resets.push(!!reset)},()=>{},()=>true)
 t.after(()=>link.detach())
 await link.start()
 await once(opened,'ready')
 sockets[0].ready()
 const bytes=Buffer.from('one ✨')
 sockets[0].emit('message',bytes,true)
 sockets[0].terminate()
 link.keys(Buffer.from('a'))
 assert.throws(()=>link.keys(Buffer.alloc(maxKeys)))
 await once(opened,'ready')
 assert.equal(calls[1].since,bytes.length)
 sockets[1].ready(bytes.length,true)
 assert.deepEqual(sockets[1].frames,[Buffer.from('a')])
 sockets[1].terminate()
 link.keys(Buffer.from('b'))
 await once(opened,'ready')
 sockets[2].ready(0)
 assert.deepEqual(sockets[2].frames,[])
 assert.deepEqual(resets,[false,false,true])
 sockets[2].emit('close',4409)
 assert.equal(phases.at(-1),'stopped')
 assert.throws(()=>link.keys(Buffer.from('c')))
})
test('Special key and multiline paste rules keep hidden escape sequences out of reviewed text',()=>{
 assert.equal(pasteText('a\r\n\x1b[201~b\x00\rc\t'),'a\n[201~b\nc\t')
 for(const code of [4400,4403,4409,4500,4501,4429,1000,404])assert.ok(shellFailure(code))
 assert.equal(shellFailure(1006),undefined)
 for(const action of ['open','allow','end','keys','attach','lock','add','rename','move','font','unknown'])assert.equal(allowsRead('shells',{action}),false)
 for(const action of ['close','inspect','forget'])assert.equal(allowsRead('shells',{action}),true)
})


test('a command from a chat opens in its own shell, until all eight are in use',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hq-terminal-fresh-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const client=new Shells(dir,cipher,async()=>({terminal:true}),async()=>new Socket() as unknown as WS,()=>{},
   {owner:'Studio',computer:()=>'Studio',foreground:()=>true,confirm:()=>true,unlock:async()=>{}})
 const page=randomUUID()
 await client.command({action:'allow'})
 const first=(await client.command({action:'open',page,fresh:true}))!
 assert.equal(first.fresh,true)
 assert.equal(first.tabs.length,1)
 const second=(await client.command({action:'open',page,fresh:true}))!
 assert.equal(second.tabs.length,2)
 assert.equal(second.selected,second.tabs[1].key)
 assert.equal((await client.command({action:'open',page}))!.tabs.length,2)
 for(let i=2;i<8;i++)await client.command({action:'add',page})
 const full=(await client.command({action:'open',page,fresh:true}))!
 assert.equal(full.tabs.length,8)
 assert.equal(full.fresh,undefined)
})
