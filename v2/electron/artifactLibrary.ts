import {createHash} from 'node:crypto'
import {isAbsolute,posix,win32} from 'node:path'
import {SealedFile,type VaultCipher} from './continuity'
import {validProfile} from './connection'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {CanonicalListResult,CanonicalSessionListRow as Session} from '../vendor/hermes/gateway-contract.generated'
import {artifactKey,collectArtifacts,safeArtifactPath,type ArtifactQuery,type ArtifactRecord,type ArtifactRef,type ArtifactResult} from '../src/shared/artifacts'
import {millis,record,storedId,string} from '../src/shared/identity'
import {maskSecrets} from '../src/shared/maskSecrets'
import {readTranscriptPage} from './transcriptPage'
import {toMessages} from '../src/shared/messages'

type Entry={sid:string;stamp?:string;items:ArtifactRecord[]}
type Index={owner:string;version:number;entries:Entry[]}
type Task= {session:Session;sid:string;stamp?:string}
const version=1
const stamp=(s:Session)=>s.running||!s.last_active_at||!Number.isSafeInteger(s.message_count)?undefined:
  JSON.stringify([s.last_active_at,s.message_count,s.cwd,s.workspace,s.title])
const invalid='The Bot or gateway changed. Reopen Files.'
const pathFor=(s:Session,path:string)=>{
  if(isAbsolute(path)||path.startsWith('~/')||win32.isAbsolute(path))return path
  const cwd=s.cwd||s.workspace
  if(!cwd||!safeArtifactPath(cwd))return
  if(posix.isAbsolute(cwd))return posix.resolve(cwd,path)
  if(win32.isAbsolute(cwd))return win32.resolve(cwd,path)
}
function ownership(row:unknown,profile:string){
  const r=record(row)
  if(r.profile!=null&&r.profile!==profile||r.profile_name!=null&&r.profile_name!==profile)throw Error(invalid)
}

async function sessionFiles(client:GatewayClient,profile:string,task:Task,check:()=>void){
  const {session,sid,stamp}=task
  const title=maskSecrets(string(session.title)||string(session.root_title)||'Untitled chat').slice(0,256)
  const source={profile,sid,title,time:millis(session.last_active_at)||millis(session.started_at)}
  const map=new Map<string,ArtifactRecord>()
  const seen=new Set<string>()
  let cursor:string|undefined
  do{
    check()
    const page=await readTranscriptPage(client,sid,100,cursor)
    ownership(page,profile)
    if(page.session_id&&page.session_id!==sid||page.reset||page.available===false||!Array.isArray(page.rows)||
        page.rows.length>1000||JSON.stringify(page.rows).length>32000000)throw Error('This chat changed during indexing.')
    const found=collectArtifacts(source,toMessages(page.rows),path=>pathFor(session,path))
    for(const item of found){
      const key=item.file.path!
      const newer=map.get(key)
      if(newer)newer.count+=item.count
      else map.set(key,item)
    }
    cursor=page.next_cursor??undefined
    if(cursor){
      if(seen.has(cursor)||seen.size>=1000||!page.rows.length)throw Error('Could not read the entire chat.')
      seen.add(cursor)
    }
  }while(cursor)
  return {sid,stamp,items:[...map.values()]}
}

// No subscriptions, resuming a session, loading previews or opening a local
// file during indexing. Only validated reference metadata survives this scan.
export class ArtifactLibrary{
  private active=new Map<string,Promise<ArtifactResult>>()
  private grants=new Map<string,{owner:string;items:Map<string,ArtifactRecord>}>()
  private running=0
  private waiting:(()=>void)[]=[]
  constructor(private root:string,private cipher:VaultCipher,private owner:(p:string)=>string|undefined,
    private client:(p:string)=>GatewayClient){}
  private async read<T>(work:()=>Promise<T>){
    if(this.running>=3)await new Promise<void>(done=>this.waiting.push(done))
    else this.running++
    try{return await work()}
    finally{const next=this.waiting.shift();if(next)next();else this.running--}
  }
  resolve(ref:ArtifactRef){
    const grant=this.grants.get(ref.profile)
    const item=grant?.items.get(artifactKey(ref))
    if(!grant||grant.owner!==this.owner(ref.profile)||!item||item.link||!safeArtifactPath(ref.path))
      throw Error('Select the file from this Bot’s library again.')
    return item
  }
  // The last full list, also when secure storage can't keep one.
  private latest=new Map<string,{owner:string;entries:Entry[]}>()
  forget(profile:string){this.grants.delete(profile);this.latest.delete(profile)}
  async list(q:ArtifactQuery):Promise<ArtifactResult>{
    const {profile}=q
    const owner=this.owner(profile)
    if(!owner||!validProfile(profile))throw Error(invalid)
    const key=JSON.stringify([profile,owner])
    if(!q.cacheOnly){
      const active=this.active.get(key)
      if(active)return active
    }
    const work=this.index(q,owner)
    if(!q.cacheOnly)this.active.set(key,work)
    try{return await work}finally{if(this.active.get(key)===work)this.active.delete(key)}
  }
  private async index({profile,force,cacheOnly}:ArtifactQuery,owner:string):Promise<ArtifactResult>{
    const file='artifacts-'+createHash('sha256').update(profile).digest('hex')
    const vault=new SealedFile<Index>(this.root,this.cipher,file)
    const cached=new Map<string,Entry>()
    let warning:string|undefined
    try{
      const data=vault.read()
      if(data?.owner===owner&&data.version===version)for(const entry of data.entries)cached.set(entry.sid,entry)
    }catch{warning='Unlock secure storage to use the offline file index.'}
    const check=()=>{if(this.owner(profile)!==owner)throw Error(invalid)}
    const publish=(entries:Entry[],failed:number,offline:boolean)=>{
      check()
      const items=entries.flatMap(row=>row.items).filter(item=>!!item.file.path&&item.profile===profile)
      const grants=new Map<string,ArtifactRecord>()
      for(const item of items)grants.set(artifactKey({profile,sid:item.sid,path:item.file.path!}),item)
      this.grants.set(profile,{owner,items:grants})
      return {profile,items,scanned:entries.length,failed,cached:offline,warning}
    }
    const latest=this.latest.get(profile)
    if(cacheOnly)return publish(latest?.owner===owner?latest.entries:[...cached.values()],0,true)
    const client=this.client(profile)
    const tasks:Task[]=[]
    const known=new Set<string>()
    const seen=new Set<string>()
    let cursor:string|undefined
    try{
      do{
        check()
        const list:CanonicalListResult=await this.read(()=>client.request<CanonicalListResult>('session.list',
          {scope:'stored',picker:true,limit:100,...(cursor?{cursor}:{})}))
        ownership(list,profile)
        if(!Array.isArray(list.sessions)||list.scope&&list.scope!=='stored')throw Error(invalid)
        for(const session of list.sessions){
          ownership(session,profile)
          const sid=storedId(session)
          const meta=record(session)
          if(!sid||sid==='draft-new'||sid.length>256||/[\x00-\x1f]/.test(sid)||known.has(sid)||
            meta.hidden===true||meta.archived===true||meta.parent_session_id&&meta.source==='subagent')continue
          known.add(sid)
          tasks.push({session,sid,stamp:stamp(session)})
        }
        cursor=list.next_cursor??undefined
        if(cursor){
          if(seen.has(cursor)||seen.size>=1000||!list.sessions.length)throw Error(invalid)
          seen.add(cursor)
        }
      }while(cursor)
    }catch(e){
      if(!cached.size)throw e
      warning='Showing the last saved index. Refresh when this Bot reconnects.'
      return publish([...cached.values()],0,true)
    }
    let failed=0,offset=0
    const entries:Entry[]=[]
    const next=async()=>{
      while(offset<tasks.length){
        const task=tasks[offset++]
        const entry=cached.get(task.sid)
        if(!force&&entry?.stamp&&entry.stamp===task.stamp){entries.push(entry);continue}
        try{
          const current=await this.read(()=>sessionFiles(client,profile,task,check))
          entries.push(current)
        }catch{
          check()
          failed++
          if(entry)entries.push({...entry,stamp:undefined})
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,tasks.length)},next))
    check()
    entries.sort((a,b)=>(b.items[0]?.time||0)-(a.items[0]?.time||0))
    this.latest.set(profile,{owner,entries})
    // Cap the offline copy, not the visible library. An uncached session is
    // looked up on the next visit. Never truncate a session and keep its stamp.
    let budget=4*1024*1024
    const keep=entries.filter(entry=>{
      const bytes=Buffer.byteLength(JSON.stringify(entry))+1
      if(bytes>budget)return false
      budget-=bytes
      return true
    })
    try{vault.save({version,owner,entries:keep})}
    catch{warning='Files are available now. Unlock secure storage to keep the index offline.'}
    return publish(entries,failed,false)
  }
}
