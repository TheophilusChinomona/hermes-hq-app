import {hiddenBody} from '../src/shared/displayContent'
import {randomUUID} from 'node:crypto'
import {record,string} from '../src/shared/identity'
import {plain} from '../src/shared/messages'
import {localPage,outputLimit,outputPageSize,type OutputPage} from '../src/shared/toolOutput'
import type {Ops} from '../src/shared/types'
import {GatewayHttpError,type GatewayHttp} from './gatewayHttp'

type Entry={profile:string;owner:string;bytes:number;body?:string;path?:string;tooLarge?:boolean}
const expired='This output is no longer available. Reload the original chat and try again.'
const missing='This gateway can’t load the full output for this step.'
const tooLarge='This output is too large to copy. Read it one page at a time.'
const invalid='The output changed or the gateway returned an invalid page. Reopen the step.'
const natural=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0

// Only a displayed, public tool row can grant a read. IPC takes an opaque
// capability, never a profile, URL, plugin name, row ID, or path.
export class ToolOutputs {
 private cache=new Map<string,Entry>()
 private routes=new Map<string,string>()
 private size=0
 constructor(private service?:GatewayHttp,private owner:(profile:string)=>string|undefined=p=>p){}
 ready(profile:string,value:unknown){
   const perf=record(value)
   const dispatch=perf.version===1&&perf.history_path==='dispatch-performance.v1'
   this.routes.set(profile,dispatch?'dispatch-performance':'hermes-hq-performance')
 }
 private remove(token:string){
   this.size-=this.cache.get(token)?.bytes??0
   this.cache.delete(token)
 }
 forget(profile?:string){
   for(const [token,entry] of this.cache)if(!profile||entry.profile===profile)this.remove(token)
   if(profile)this.routes.delete(profile)
   else this.routes.clear()
 }
 capture(profile:string,sid:string,row:Record<string,unknown>,value:string){
   if(!sid||hiddenBody(row)||Object.hasOwn(row,'display_content')||
      row.role&&!['tool','function'].includes(string(row.role)))return
   const ref=record(row.display_payload_ref)
   const external=ref.schema==='tool.content.v1'
   if(!external&&!row.truncated&&value.length<=outputPageSize)return
   const owner=this.owner(profile)
   if(!owner)return
   const entry:Entry={profile,owner,bytes:0}
   if(external||row.truncated){
     const id=external?ref.row_id:row.row_id
     const valid=natural(id)&&id>0&&sid.length<=512&&sid!=='.'&&sid!=='..'&&!/[\u0000-\u001f/\\]/.test(sid)
     if(valid&&(!external||ref.profile===profile&&ref.session_id===sid&&natural(ref.bytes)&&
         (row.row_id==null||row.row_id===id))){
        const route=this.routes.get(profile)??'hermes-hq-performance'
        entry.path='/api/plugins/'+route+'/sessions/'+encodeURIComponent(sid)+'/messages/'+id+'/content'
        entry.tooLarge=external&&Number(ref.bytes)>outputLimit
     }
   }else{
     const size=Buffer.byteLength(value)
     if(size<=outputLimit){entry.bytes=size;entry.body=value}
     else entry.tooLarge=true
   }
   const token=randomUUID()
   this.cache.set(token,entry)
   this.size+=entry.bytes
   while(this.size>24*1024*1024||this.cache.size>384)this.remove(this.cache.keys().next().value!)
   return token
 }
 async read({token,offset=0,full=false}:Ops['toolOutput'][0]):Promise<OutputPage>{
   const entry=this.cache.get(token)
   if(!entry||!entry.owner||this.owner(entry.profile)!==entry.owner)throw Error(expired)
   if(!natural(offset)||offset>1000000000||(full&&offset!==0))throw Error(invalid)
   if(entry.tooLarge&&(full||!entry.path))throw Error(entry.path?tooLarge:'This output is too large to keep here. Reopen it from the original chat.')
   if(entry.body!==undefined)return full?{text:entry.body,offset:0}:localPage(entry.body,offset)
   if(!entry.path||!this.service)throw Error(missing)
   let row:Record<string,unknown>
   try{
     row=await this.service({profile:entry.profile,path:entry.path+(full?'':'/preview'),largeToolOutput:!!full,
      query:full?undefined:{offset:String(offset),max_chars:String(outputPageSize)},includeDefaultProfile:true})
   }catch(e){
     if(e instanceof GatewayHttpError){
       if(e.status===404||e.status===410)throw Error(expired)
       if(e.status===413)throw Error(tooLarge)
       if(e.status===422)throw Error('This output can’t be displayed as text.')
       if(e.status===503||e.status===405)throw Error(missing)
     }
     throw e
   }
   if(this.cache.get(token)!==entry||this.owner(entry.profile)!==entry.owner)throw Error(expired)
   if(full){
     if(!Object.hasOwn(row,'content')||row.truncated)throw Error(missing)
     const text=plain(row.content)
     if(Buffer.byteLength(text)>outputLimit)throw Error(tooLarge)
     return {text,offset:0}
   }
   const next=row.next_offset??undefined,total=row.total_chars??undefined
   if(row.schema!=='tool.preview.v1'||typeof row.content!=='string'||row.content.length>outputPageSize*2||
      row.offset!=null&&row.offset!==offset||total!==undefined&&(!natural(total)||total<offset)||
      next!==undefined&&(!natural(next)||next<=offset||next>offset+outputPageSize||
      total!==undefined&&next>=total||!row.content))throw Error(invalid)
   return {text:row.content,offset,next,total}
 }
}
