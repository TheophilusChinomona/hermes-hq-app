import {randomBytes, randomUUID} from 'node:crypto'
import {SealedFile,type VaultCipher} from './continuity'
import {GatewayHttpError,type GatewayHttp} from './gatewayHttp'
import type {ConnectPlugin} from './pluginSocket'
import {ShellLink} from './shellLink'
import {faces,maxKeys,maxShells,shellFailure,shellRoute,validSize,type Face,type ShellEvent,type ShellRequest,type ShellTab,type ShellView} from '../src/shared/shells'

type Settings={owner:string;allowed:boolean;requireUnlock:boolean;size:number;face:Face;tabs:(ShellTab&{session:string})[];selected?:string}
type Context={
 owner:string
 computer:()=>string
 foreground:()=>boolean
 confirm:(action:'allow'|'disable'|'forget')=>boolean
 unlock:()=>Promise<void>
}
type Active={page:string;links:Map<string,ShellLink>}
const message='Open Terminal again to continue.'
const newTab=(settings:Settings)=>{
 if(settings.tabs.length>=maxShells)throw Error('End a shell before opening another.')
 const names=new Set(settings.tabs.map(t=>t.name))
 let i=1
 while(names.has('Shell '+i))i++
 const tab={name:'Shell '+i,key:randomUUID(),session:randomBytes(16).toString('hex')}
 settings.tabs.push(tab)
 settings.selected=tab.key
}
export class Shells{
 private file:SealedFile<Settings>
 private settings?:Settings
 private active?:Active
 private pending?:string
 constructor(root:string,cipher:VaultCipher,private service:GatewayHttp,private dial:ConnectPlugin,private emit:(e:ShellEvent)=>void,private auth:Context){
   this.file=new SealedFile(root,cipher,'terminal-sessions')
 }
 private load(){
   if(this.settings)return this.settings
   const saved=this.file.read()
   return this.settings=saved?.owner===this.auth.owner?saved:{
     owner:this.auth.owner,allowed:false,requireUnlock:true,size:14,face:'SF Mono',tabs:[]
   }
 }
 private save(settings:Settings){
   this.file.save(settings)
   this.settings=settings
   return this.view()
 }
 private view():ShellView{
   const {allowed,requireUnlock,size,face,tabs,selected}=this.load()
   return {computer:this.auth.computer(),allowed,requireUnlock,size,face,open:!!this.active,
     ...(this.active?{tabs:tabs.map(({key,name})=>({key,name})),selected}:{tabs:[]})}
 }
 // An OS authentication prompt may briefly take focus while opening.
 blur(){if(this.active)this.lock()}
 lock(page?:string){
   if(!page||page===this.pending)this.pending=undefined
   const current=this.active
   if(!current||page&&current.page!==page)return
   this.active=undefined
   for(const link of current.links.values())link.detach()
   this.emit({kind:'shells',type:'lock',page:current.page})
 }
 private checkFront(){
   if(!this.auth.foreground()){
     this.lock()
     throw Error('Return to this window to open Terminal.')
   }
 }
 private async available(){
   const update='Install or update the HQ add-on on this computer to use Terminal.'
   let status
   try{
     status=await this.service({profile:'default',path:shellRoute.replace(/terminal$/,'status'),timeout:12_000})
   }catch(err){
     if(err instanceof GatewayHttpError && err.status===404)throw Error(update)
     if(err instanceof GatewayHttpError && [401,403].includes(err.status))throw err
     // A relay may not expose the status endpoint. The ticketed socket also
     // reports availability and enforces the computer's own access policy.
     return
   }
   if(typeof status.terminal!=='boolean')throw Error(update)
   if(!status.terminal)throw Error(shellFailure(4501))
   if(status.terminalOff===true)throw Error(shellFailure(4403))
 }
 async command(q:ShellRequest):Promise<ShellView|undefined>{
   if(q.action==='close'){
     if(typeof q.page==='string'&&q.page)this.lock(q.page)
     return
   }
   if(q.action==='inspect')return this.view()
   this.checkFront()
   if(q.action==='forget'){
     if(!this.auth.confirm('forget'))return this.view()
     this.lock()
     this.file.clear()
     this.settings=undefined
     return this.view()
   }
   const settings=this.load()
   if(q.action==='allow'){
     if(settings.allowed||!this.auth.confirm('allow'))return this.view()
     return this.save({...settings,allowed:true})
   }
   if(!settings.allowed)throw Error('Enable Terminal on this computer first.')
   if(q.action==='lock'){
     if(typeof q.enabled!=='boolean'||q.enabled===settings.requireUnlock)return this.view()
     if(!q.enabled){
       if(!this.active)await this.auth.unlock()
       if(this.load()!==settings)throw Error(message)
       this.checkFront()
       if(!this.auth.confirm('disable'))return this.view()
     }
     return this.save({...settings,requireUnlock:q.enabled})
   }
   if(!('page' in q)||typeof q.page!=='string'||!/^[a-f0-9-]{36}$/.test(q.page))throw Error(message)
   if(q.action==='open'){
     if(this.pending)throw Error('Finish unlocking Terminal first.')
     this.lock()
     this.pending=q.page
     try{
       if(settings.requireUnlock)await this.auth.unlock()
       this.checkFront()
       if(this.pending!==q.page||this.load()!==settings)throw Error(message)
       await this.available()
       this.checkFront()
       if(this.pending!==q.page||this.load()!==settings)throw Error(message)
       if(!settings.tabs.length){
         const started=structuredClone(settings)
         newTab(started)
         this.save(started)
       }
       this.active={page:q.page,links:new Map()}
       return this.view()
     }finally{if(this.pending===q.page)this.pending=undefined}
   }
   const window=this.active
   if(!window||window.page!==q.page)throw Error(message)
   if(q.action==='font'){
     if(!faces.includes(q.face)||!Number.isInteger(q.size)||q.size<8||q.size>32)throw Error('Choose a terminal font and size.')
     return this.save({...settings,face:q.face,size:q.size})
   }
   if(q.action==='add'){
     const next=structuredClone(settings)
     newTab(next)
     return this.save(next)
   }
   if(!('key' in q))throw Error(message)
   const key=q.key,tab=settings.tabs.find(t=>t.key===key)
   if(!tab)throw Error('This shell tab has closed.')
   const link=window.links.get(key)
   switch(q.action){
     case 'select':return this.save({...settings,selected:key})
     case 'move':{
       const index=settings.tabs.indexOf(tab)
       if(q.by!==1&&q.by!==-1||!settings.tabs[index+q.by])throw Error('Cannot move this shell further.')
       const tabs=settings.tabs.slice()
       tabs.splice(index+q.by,0,...tabs.splice(index,1))
       return this.save({...settings,tabs})
     }
     case 'rename':{
       const name=typeof q.name==='string'?q.name.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,60):''
       if(!name)throw Error('Name this shell.')
       return this.save({...settings,tabs:settings.tabs.map(t=>t===tab?{...tab,name}:t)})
     }
     case 'remove':case 'end':{
       if(q.action==='end'){
         if(!link)throw Error('Connect before ending this shell.')
         link.end()
       }else link?.detach()
       window.links.delete(key)
       const tabs=settings.tabs.filter(t=>t!==tab)
       return this.save({...settings,tabs,selected:settings.selected===key?tabs.at(-1)?.key:settings.selected})
     }
     case 'attach':{
       if(!validSize(q.size))throw Error('Invalid window size.')
       link?.detach()
       const current:ShellLink=new ShellLink(this.dial,tab.session,{cols:q.size.cols,rows:q.size.rows},
         (phase,message,reset)=>this.emit({kind:'shells',type:'status',page:q.page,key,phase,message,reset}),
         data=>this.emit({kind:'shells',type:'output',page:q.page,key,data}),
         ()=>this.active===window&&window.links.get(key)===current)
       window.links.set(key,current)
       void current.start()
       return
     }
     case 'resize':if(validSize(q.size))link?.resize({cols:q.size.cols,rows:q.size.rows});return
     case 'keys':
       if(!link||!(q.bytes instanceof Uint8Array)||q.bytes.length>maxKeys||key!==settings.selected)throw Error('Choose a connected shell first.')
       link.keys(q.bytes)
       return
     case 'consumed':
       if(Number.isSafeInteger(q.bytes)&&q.bytes>0)link?.consume(q.bytes)
       return
     default:throw Error(message)
   }
 }
}
