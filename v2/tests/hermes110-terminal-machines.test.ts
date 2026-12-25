import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import WS from 'ws'
import {GatewayHttpError} from '../electron/gatewayHttp'
import {shellMachines,type ShellMachines} from '../electron/shellMachines'
import {shellConsent,Shells,type ShellConsent} from '../electron/shells'
import {shellAddOn,shellRoute,tabForCommand,type ShellEvent,type ShellHandshake} from '../src/shared/shells'
import {allowsRead} from '../src/shared/readOnly'

const cipher={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s),decryptString:(b:Buffer)=>b.toString()}
const size={cols:88,rows:30}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve))
const settle=async()=>{for(let n=0;n<5;n++)await tick()}
class Socket extends EventEmitter{
 readyState=WS.OPEN
 bufferedAmount=0
 isPaused=false
 frames:(string|Buffer)[]=[]
 closed=false
 terminate(){this.closed=true;this.emit('close',1006)}
 close(){this.closed=true;this.emit('close',1000)}
 send(data:string|Buffer){this.frames.push(data)}
 pause(){}
 resume(){}
 ready(){this.emit('message',Buffer.from(JSON.stringify({type:'ready',offset:0,resumed:false,shell:'zsh'})),false)}
}
type Machine={name:string;owner:string;blocked?:boolean;consent:ShellConsent;status:Record<string,unknown>|number}
async function setup(t:TestContext,own:Record<string,unknown>|number={terminal:true}){
 const dir=await mkdtemp(join(tmpdir(),'hq-terminal-machines-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const dialed:{to:string;params:ShellHandshake;socket:Socket}[]=[]
 const events:ShellEvent[]=[]
 const released:string[]=[]
 const front={focused:true,agree:true,unlocks:0,asked:[] as string[]}
 const consent=(allowed:boolean,requireUnlock:boolean):ShellConsent=>{const c={allowed,requireUnlock,allow:()=>{c.allowed=true}};return c}
 const saved=new Map<string,Machine>([
  ['studio',{name:'Studio',owner:'ivy@studio',consent:consent(true,false),status:{terminal:true}}],
  ['lab',{name:'Lab',owner:'wren@lab',consent:consent(false,true),status:{terminal:true}}],
 ])
 const dial=(to:string)=>async(path:string,_limit:number,params?:ShellHandshake)=>{
  assert.equal(path,shellRoute)
  const socket=new Socket()
  dialed.push({to,params:params!,socket})
  return socket as unknown as WS
 }
 const answer=(status:Record<string,unknown>|number)=>{if(typeof status==='number')throw new GatewayHttpError(status);return status}
 const machines:ShellMachines={
  list:()=>[...saved].filter(([,m])=>!m.blocked).map(([id,{name}])=>({id,name})),
  name:id=>saved.get(id)?.name??'',
  owner:id=>saved.get(id)?.owner,
  consent:id=>saved.get(id)!.consent,
  confirm:id=>{front.asked.push(id);return front.agree},
  status:async id=>answer(saved.get(id)!.status),
  dial,
  release:id=>{released.push(id)},
  changed:()=>{},
 }
 const make=()=>{const shells=new Shells(dir,cipher,async()=>answer(own),dial('own'),e=>{events.push(e)},{owner:'mac',computer:()=>'Local Hermes',
  foreground:()=>front.focused,confirm:()=>true,unlock:async()=>{front.unlocks++}},machines)
  t.after(()=>shells.lock())
  return shells
 }
 const page=randomUUID()
 const shells=make()
 await shells.command({action:'allow'})
 await shells.command({action:'lock',enabled:false})
 front.unlocks=0
 return {dir,shells,make,page,saved,front,dialed,events,released}
}
const statuses=(events:ShellEvent[],key:string)=>events.flatMap(e=>e.type==='status'&&e.key===key?[e]:[])

test('a tab opens on the chosen gateway and its keys go nowhere else',async t=>{
 const {shells,page,dialed,released,make}=await setup(t)
 assert.equal((await shells.command({action:'inspect'}))?.machines,undefined)
 const first=(await shells.command({action:'open',page}))!
 assert.deepEqual(first.machines,[{id:'studio',name:'Studio'},{id:'lab',name:'Lab'}])
 const own=first.selected!
 await shells.command({action:'attach',page,key:own,size})
 const view=(await shells.command({action:'addOn',page,machine:'studio'}))!
 const there=view.selected!
 assert.deepEqual(view.tabs.map(tab=>tab.machine),[undefined,'Studio'])
 assert.ok(!JSON.stringify(view).includes('ivy@studio'))
 await shells.command({action:'attach',page,key:there,size})
 await settle()
 assert.deepEqual(dialed.map(d=>d.to),['own','studio'])
 assert.notEqual(dialed[0].params.session,dialed[1].params.session)
 for(const {socket} of dialed)socket.ready()
 await shells.command({action:'keys',page,key:there,bytes:Buffer.from('ls\n')})
 assert.deepEqual(dialed.map(d=>d.socket.frames.length),[0,1])
 assert.equal(shells.uses('studio'),true)
 shells.lock()
 assert.equal(shells.uses('studio'),false)
 assert.deepEqual(released,['studio'])
 // The tab comes back to the same shell on the same gateway.
 const again=make()
 const reopened=(await again.command({action:'open',page}))!
 assert.deepEqual(reopened.tabs.map(tab=>tab.machine),[undefined,'Studio'])
 await again.command({action:'attach',page,key:there,size})
 await settle()
 assert.equal(dialed[2].to,'studio')
 assert.equal(dialed[2].params.session,dialed[1].params.session)
 again.lock()
})

test('each gateway keeps its own permission and lock',async t=>{
 const {shells,page,front,saved,events,dialed}=await setup(t)
 await shells.command({action:'open',page})
 front.agree=false
 assert.equal((await shells.command({action:'addOn',page,machine:'lab'}))?.tabs.length,1)
 assert.deepEqual([front.asked,front.unlocks],[['lab'],0])
 front.agree=true
 const view=(await shells.command({action:'addOn',page,machine:'lab'}))!
 assert.equal(saved.get('lab')!.consent.allowed,true)
 assert.equal(front.unlocks,1)
 await shells.command({action:'addOn',page,machine:'lab'})
 assert.deepEqual([front.asked.length,front.unlocks],[2,1])
 // Withdrawing permission there stops the shell here.
 const key=view.selected!
 await shells.command({action:'attach',page,key,size})
 await settle()
 assert.equal(dialed.length,1)
 saved.get('lab')!.consent={...saved.get('lab')!.consent,allowed:false}
 shells.machinesChanged()
 assert.equal(dialed[0].socket.closed,true)
 assert.equal(statuses(events,key).at(-1)?.phase,'stopped')
 await shells.command({action:'attach',page,key,size})
 await settle()
 assert.equal(dialed.length,1)
 assert.match(statuses(events,key).at(-1)!.message,/allow Terminal there again/)
 // A saved tab on a locked gateway makes the page ask for an unlock.
 saved.get('lab')!.consent={...saved.get('lab')!.consent,allowed:true}
 shells.lock()
 await shells.command({action:'open',page})
 assert.equal(front.unlocks,2)
 await assert.rejects(shells.command({action:'addOn',page,machine:'unknown'}),/signed-in gateway/)
 front.focused=false
 await assert.rejects(shells.command({action:'addOn',page,machine:'studio'}),/Return/)
})

test('a removed or replaced sign-in closes its tabs, and a sleeping one only stops them',async t=>{
 const {shells,page,saved,events,dialed}=await setup(t)
 await shells.command({action:'open',page})
 const key=(await shells.command({action:'addOn',page,machine:'studio'}))!.selected!
 await shells.command({action:'attach',page,key,size})
 await settle()
 saved.get('studio')!.blocked=true
 shells.machinesChanged()
 assert.equal(dialed[0].socket.closed,true)
 assert.match(statuses(events,key).at(-1)!.message,/asleep, signed out or read-only/)
 assert.equal(events.at(-1)?.type,'changed')
 const view=(await shells.command({action:'inspect'}))!
 assert.equal(view.tabs.length,2)
 assert.deepEqual(view.machines?.map(m=>m.id),['lab'])
 const count=events.length
 shells.machinesChanged()
 assert.equal(events.length,count)
 saved.get('studio')!.owner='juno@studio'
 shells.machinesChanged()
 assert.deepEqual((await shells.command({action:'inspect'}))?.tabs.map(tab=>tab.machine),[undefined])
})

test('a missing add-on is said on that tab, and one here does not hide tabs elsewhere',async t=>{
 const {shells,page,saved,events,dialed}=await setup(t)
 const own=(await shells.command({action:'open',page}))!.selected!
 saved.get('studio')!.status=404
 const key=(await shells.command({action:'addOn',page,machine:'studio'}))!.selected!
 await shells.command({action:'attach',page,key,size})
 await settle()
 assert.equal(dialed.length,0)
 assert.match(statuses(events,key).at(-1)!.message,/^The Terminal needs version .* on %@\./)
 await shells.command({action:'attach',page,key:own,size})
 await settle()
 assert.deepEqual(dialed.map(d=>d.to),['own'])
 for(let n=2;n<8;n++)await shells.command({action:'add',page})
 await assert.rejects(shells.command({action:'addOn',page,machine:'studio'}),/End a shell/)
})

test('the choices leave out this gateway, OpenClaw, and gateways that are asleep or read-only',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hq-terminal-choices-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const row=(id:string,engine?:'openclaw')=>({id,name:id.toUpperCase(),...(engine?{engine}:{})})
 let locked=false
 const machines=shellMachines({
  self:'here',root:dir,cipher,hermes:{} as never,
  accounts:{list:()=>{if(locked)throw Error('Unlock Keychain');return {gateways:[row('here'),row('studio'),row('claw','openclaw'),row('asleep')]}}} as never,
  identity:id=>'ivy@'+id,blocked:id=>id==='asleep',open:()=>undefined,confirm:()=>true,release:()=>{},changed:()=>{},
 })
 assert.deepEqual(machines.list(),[{id:'studio',name:'STUDIO'}])
 assert.deepEqual(['studio','asleep','claw','here','gone'].map(id=>machines.owner(id)),['ivy@studio','ivy@asleep',undefined,undefined,undefined])
 await assert.rejects(machines.dial('asleep')(shellRoute,1024,{...size,session:'a'.repeat(32),since:0}),/asleep/)
 // The permission is the one that gateway's own Terminal page reads.
 assert.deepEqual([machines.consent('studio').allowed,machines.consent('studio').requireUnlock],[false,true])
 machines.consent('studio').allow()
 assert.equal(shellConsent(join(dir,'gateways','studio'),cipher,'ivy@studio').allowed,true)
 assert.equal(shellConsent(join(dir,'gateways','studio'),cipher,'juno@studio').allowed,false)
 locked=true
 assert.deepEqual(machines.list(),[])
 assert.throws(()=>machines.owner('studio'),/Keychain/)
 assert.equal(allowsRead('shells',{action:'addOn',page:randomUUID(),machine:'studio'}),false)
})

test('main closes tabs on a hosted gateway that goes to sleep',async()=>{
 const source=await readFile(resolve(process.cwd(),'electron/main.ts'),'utf8')
 const slept=source.slice(source.indexOf('new CloudSleep('),source.indexOf('new CloudManager('))
 assert.match(slept,/shellMachinesChanged\(\)/)
})

test('a missing add-on on this gateway offers its update',async t=>{
 const {shells,page}=await setup(t,404)
 await assert.rejects(shells.command({action:'open',page}),{message:shellAddOn})
})

test('a command for this gateway never goes to a tab on another one',()=>{
 const own={key:'a',name:'Shell 1'},other={key:'b',name:'Shell 2',machine:'Studio'},third={key:'c',name:'Shell 3'}
 assert.equal(tabForCommand({tabs:[own,other,third],selected:'c'}),third)
 assert.equal(tabForCommand({tabs:[own,other,third],selected:'b'}),own)
 assert.equal(tabForCommand({tabs:[other],selected:'b'}),undefined)
})
