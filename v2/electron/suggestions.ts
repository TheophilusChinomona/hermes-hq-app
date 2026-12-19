import {createHash} from 'node:crypto'
import {record,string} from '../src/shared/identity'
import {atLeast,readStates,mergeStates,validDeckId,type DeckRequest,type DeckSnapshot,type SuggestionState} from '../src/shared/checkins'
import {type GatewayHttp,GatewayHttpError} from './gatewayHttp'
import {checkPath} from './checkins'
import {SealedFile,type VaultCipher} from './continuity'
import type {Receipt} from '../src/shared/types'

type Waiting={id:string;verb:'hide'|'start';sent?:boolean}
type Ledger={states:Record<string,SuggestionState>;waiting:Waiting[];canUndo:boolean}
type Call=(path:string,method?:'GET'|'POST'|'PUT')=>Promise<Record<string,unknown>>
type Capability={scope:string;until:number;version:string;enabled?:boolean;acknowledged:boolean}
const empty=():Ledger=>({states:{},waiting:[],canUndo:false})

// The durable queue carries only IDs and decisions. A pending Start is a
// receipt to the plugin, never a request to submit a chat message again.
export class Suggestions{
 private tails=new Map<string,Promise<unknown>>()
 private checked=new Map<string,Capability>()
 private announcing=new Map<string,{scope:string;until:number}>()
 constructor(private root:string,private cipher:VaultCipher,private home:(profile:string)=>string|undefined,private http:GatewayHttp,
   private writable:(profile:string)=>string|undefined=home){}
 private owner(profile:string){
  const home=this.home(profile)
  if(!home)throw Error('Reopen this Bot to confirm its identity.')
  return createHash('sha256').update(JSON.stringify([home,profile])).digest('hex')
 }
 private async exclusive<T>(profile:string,work:(bound:Call,ledger:Ledger,save:()=>void,scope:string|undefined)=>Promise<T>){
  const owner=this.owner(profile)
  const scope=this.writable(profile)
  const valid=()=>this.owner(profile)===owner&&this.writable(profile)===scope
  const check=()=>{if(!valid())throw Error('The Bot changed. Reopen this conversation.')}
  const current=this.tails.get(owner)||Promise.resolve()
  const next=current.catch(()=>{}).then(()=>{
   check()
   const disk=new SealedFile<Ledger>(this.root,this.cipher,'suggestions-'+owner)
   const ledger=disk.read()??empty()
   function trim(){
    const waiting=new Set(ledger.waiting.map(a=>a.id))
    const entries=Object.entries(ledger.states)
    if(entries.length>1500)ledger.states=Object.fromEntries(entries.filter(([id],i)=>waiting.has(id)||i>=entries.length-1500))
   }
   const save=()=>{trim();disk.save(ledger)}
   const bound=async(path:string,method:'GET'|'POST'|'PUT'='GET')=>{
    if(!scope)throw Error('The Bot changed. Reopen this conversation.')
    check()
    // Even a late 404 must not expire a queued decision for another login.
    const r=await this.http({profile,path:checkPath+path,method,timeout:12000,current:valid}).finally(check)
    if(r.ok===false)throw Error('The plugin did not confirm this change.')
    return r
   }
   return work(bound,ledger,save,scope)
  })
  this.tails.set(owner,next)
  try{return await next}finally{if(this.tails.get(owner)===next)this.tails.delete(owner)}
 }
 private async reconcile(call:(path:string,method?:'POST')=>Promise<Record<string,unknown>>,ledger:Ledger,save:()=>void,flush:boolean){
   const remote=readStates(await call('/tasks/states'))
   ledger.states=mergeStates(ledger.states,remote)
   for(const action of [...ledger.waiting]){
     const id=action.id
     const settled=remote.states[id]==='started'||remote.states[id]==='expired'||action.verb==='hide'&&remote.states[id]==='hidden'
     if(!settled){
       ledger.states[id]=action.verb==='hide'?'hidden':'started'
       if(!flush)continue
       action.sent=true
       save()
       try{
        const reply=await call('/tasks/'+id+'/'+action.verb,'POST')
        const status=string(record(reply.task).status)
        if(['expired','started'].includes(status))ledger.states[id]=status as SuggestionState
       }catch(e){
         if(!(e instanceof GatewayHttpError&&[404,410].includes(e.status)))throw e
         ledger.states[id]='expired'
       }
     }
     ledger.waiting=ledger.waiting.filter(a=>a.id!==id)
     save()
   }
   save()
   return remote.complete
 }
 // This must also run before the first deck exists. Otherwise a new
 // installation can wait forever for a capability it has never seen.
 async announce(profile:string){
   const scope=this.writable(profile)
   const cached=this.checked.get(profile)
   const attempted=this.announcing.get(profile)
   if(!scope||cached?.scope===scope&&cached.until>Date.now()||attempted?.scope===scope&&attempted.until>Date.now())return
   this.announcing.set(profile,{scope,until:Date.now()+60000})
   await this.exclusive(profile,async (call,ledger,save)=>{
     await this.discover(profile,scope,call,ledger,save,false)
   })
 }
 // Proactive and Push are independent plugins. Share Proactive discovery
 // with deck sync under its ledger lock, never with Push's /status.
 private async discover(profile:string,scope:string,call:Call,ledger:Ledger,save:()=>void,existing:boolean){
   let check=this.checked.get(profile)
   try{
     if(check?.scope!==scope||check.until<=Date.now()){
       const status=await call('/status')
       const version=string(status.version)
       const enabled=typeof status.deckCards==='boolean'?status.deckCards:undefined
       const acknowledged=status.deckCardsShown===true||status.deckCardsShown==null&&check?.scope===scope&&
         check.version===version&&check.acknowledged
       check={scope,until:Date.now()+300000,version,enabled,acknowledged:enabled!==false&&acknowledged}
       this.checked.set(profile,check)
     }
     // Old versions omit the flag but may already have a saved deck.
     if(check.enabled===false||!existing&&check.enabled!==true)return false
     if(!check.acknowledged){
       await call('/cards','PUT')
       check.acknowledged=true
     }
     const canUndo=atLeast(check.version,'0.8.0-beta.1')
     if(ledger.canUndo!==canUndo){ledger.canUndo=canUndo;save()}
     return true
   }catch(error){
     if(error instanceof GatewayHttpError&&error.status===404){
       this.checked.set(profile,{scope,until:Date.now()+300000,version:'',enabled:false,acknowledged:false})
       return false
     }
     throw error
   }
 }
 async apply(q:DeckRequest):Promise<DeckSnapshot>{
  return this.exclusive(q.profile,async (call,ledger,save,scope)=>{
    const id=q.id||''
    const snapshot=(complete=false,available=true)=>({states:{...ledger.states},complete,canUndo:ledger.canUndo||ledger.waiting.some(a=>a.verb==='hide'&&!a.sent),available})
    if(q.action==='read')return snapshot()
    if(q.action==='hide'||q.action==='undo'){
      if(!validDeckId(id))throw Error('Invalid suggestion.')
      if(q.action==='hide'){
       if(!['started','expired','hidden'].includes(ledger.states[id])){
         if(ledger.waiting.length>=500)throw Error('Reconnect to finish syncing your decisions first.')
         ledger.states[id]='hidden'
         ledger.waiting.push({id,verb:'hide'})
         save()
       }
      }else{
       if(ledger.states[id]!=='hidden')return snapshot()
       const local=ledger.waiting.some(a=>a.id===id&&!a.sent&&a.verb==='hide')
       if(!local){
        if(!ledger.canUndo)throw Error('Update the check-ins plugin to undo a synced choice.')
        const reply=await call('/tasks/'+id+'/unhide','POST')
        const status=string(record(reply.task).status)
        if(status==='started'||status==='expired')ledger.states[id]=status
        else if(status!=='pending')throw Error('Could not confirm Undo. Refresh to check the suggestion.')
       }
       if(ledger.states[id]==='hidden')delete ledger.states[id]
       ledger.waiting=ledger.waiting.filter(a=>a.id!==id)
       save()
      }
      return snapshot()
    }
    if(q.action!=='sync')throw Error('Unsupported suggestion action.')
    try{
     if(!scope||!await this.discover(q.profile,scope,call,ledger,save,true))return snapshot(false,false)
     return snapshot(await this.reconcile(call,ledger,save,true))
    }catch(e){
     if(e instanceof GatewayHttpError&&e.status===404)return snapshot(false,false)
     throw e
    }
  })
 }
 start(profile:string,id:string,send:()=>Promise<Receipt>){
  if(!validDeckId(id))throw Error('Invalid suggestion.')
  return this.exclusive(profile,async(call,ledger,save,scope)=>{
    const complete=await this.reconcile(call,ledger,save,true)
    if(['hidden','expired','started'].includes(ledger.states[id]))throw Error('This suggestion was already handled or expired.')
    if(!complete){
      const confirmed=await call('/overview')
      if(!Array.isArray(confirmed.deck_tasks)||!confirmed.deck_tasks.some(r=>r?.card_id===id&&r.status==='pending'))throw Error('This suggestion could not be confirmed. Refresh the chat.')
    }
    if(!scope||scope!==this.writable(profile))throw Error('The Bot changed. Reopen this conversation.')
    const receipt=await send()
    if(receipt.status==='unknown')return receipt
    ledger.states[id]='started'
    ledger.waiting.push({id,verb:'start'})
    // Failure to deliver the secondary receipt cannot turn a successful
    // submission into a retry. The accepted chat mark remains authoritative.
    try{save();await this.reconcile(call,ledger,save,true)}catch{/* retry only the plugin receipt at the next sync */}
    return receipt
  })
 }
}
