import {randomUUID} from 'node:crypto'
import {posix,win32} from 'node:path'
import {record,string} from '../src/shared/identity'
import type {FolderRef,FolderRow} from '../src/shared/types'
import {safeArtifactPath} from '../src/shared/artifacts'
import {gatewayFilePath,type RemoteFiles} from './remoteFiles'

const expired='Choose this Bot’s working folder again.'
const outside='This folder is outside a Git repository.'
export function pathStyle(root:string){return /^[A-Za-z]:[\\/]|^\\\\/.test(root)?win32:posix}
function parts(path:string){
  if(path==='')return []
  if(typeof path!=='string'||path.includes('\\')||!safeArtifactPath(path)||path.split('/').some(name=>!name||name==='.'||name==='..'||name.toLowerCase()==='.git'||name.includes(':')))
    throw Error('Choose a visible entry in this folder.')
  return path.split('/')
}
type Selection={grant:string;profile:string;owner:string;root:string;sid:string}

export class RemoteFolders{
  private selected?:Selection
  constructor(private files:RemoteFiles){}
  async open(profile:string,sid?:string,knownRoot?:string){
    const root=knownRoot||string((await this.files.http({profile,path:'/api/fs/default-cwd',includeDefaultProfile:true})).cwd)
    if(!gatewayFilePath(root)||!pathStyle(root).isAbsolute(root)||root.split(/[\\/]/).includes('..'))throw Error('The Bot has no available working directory.')
    const normalized=pathStyle(root).normalize(root)
    if(!gatewayFilePath(normalized))throw Error('The Bot has no available working directory.')
    const owner=this.files.identity({profile,sid:sid||'',path:normalized})
    const grant=randomUUID()
    this.selected={profile,root:normalized,grant,owner,sid:sid||''}
    return {profile,root:normalized,grant,remote:true}
  }
  clear(grant?:string){if(!grant||this.selected?.grant===grant)this.selected=undefined}
  resolve(q:FolderRef){
    const session=this.selected
    if(!session||session.grant!==q.grant||session.profile!==q.profile)throw Error(expired)
    const path=pathStyle(session.root).join(session.root,...parts(q.path))
    const ref={profile:q.profile,sid:session.sid,path}
    if(this.files.identity(ref)!==session.owner)throw Error(expired)
    return ref
  }
  private async read(q:FolderRef,endpoint:string,query:Record<string,string>){
    this.resolve(q)
    const answer=await this.files.http({profile:q.profile,path:'/api/'+endpoint,query,includeDefaultProfile:true})
    this.resolve(q)
    if(answer.error)throw Error('This Bot cannot read the selected folder. Check access on the gateway.')
    return answer
  }
  async list(q:FolderRef&{hidden:boolean}){
    const {path}=this.resolve(q)
    const {entries}=await this.read(q,'fs/list',{path})
    if(!Array.isArray(entries)||entries.length>5000)throw Error('Choose a smaller folder with up to 5,000 items.')
    const rows:FolderRow[]=[]
    const style=pathStyle(path)
    for(const raw of entries){
      const item=record(raw),name=string(item.name)
      if(name.startsWith('.')&&!q.hidden)continue
      try{
        if(parts(name).length!==1||item.path&&style.normalize(string(item.path))!==style.join(path,name))continue
      }catch{continue}
      rows.push({name,kind:item.isSymlink||item.isLink?'link':item.isDirectory===true?'folder':'file'})
    }
    return rows.sort((a,b)=>Number(b.kind==='folder')-Number(a.kind==='folder')||a.name.localeCompare(b.name,undefined,{numeric:true}))
  }
  async file(q:FolderRef){
    const ref=this.resolve(q)
    if(!q.path)throw Error('Choose a regular file.')
    const info=await this.files.stat(ref)
    const style=pathStyle(ref.path)
    if(style.normalize(info.path)!==ref.path)throw Error('Links are not followed. Choose the linked folder separately.')
    this.resolve(q)
    return ref
  }
  async preview(q:FolderRef){
    const ref=await this.file(q)
    const result=await this.files.preview(ref,true,this.selected?.root)
    this.resolve(q)
    return result
  }
  private async changed(q:FolderRef){
    const {path}=this.resolve(q),style=pathStyle(path)
    const root=string((await this.read(q,'fs/git-root',{path})).root)
    const relative=root&&style.relative(root,path)
    if(!root||!style.isAbsolute(root)||!gatewayFilePath(root)||relative==='..'||relative.startsWith('..'+style.sep)||style.isAbsolute(relative))
      throw Error(outside)
    const [changes,status]=await Promise.all([
      this.read(q,'git/review/list',{path:root,scope:'uncommitted'}),
      this.read(q,'git/status',{path:root})
    ])
    if(!Array.isArray(changes.files)||!Array.isArray(status.files))throw Error('Cannot read Git changes for this Bot.')
    const states=new Map(status.files.map(raw=>{const item=record(raw);return [string(item.path),item]}))
    const prefix=relative?relative.replaceAll('\\','/')+'/':''
    const files=new Map<string,{name:string;file:string;code:string}>()
    for(const raw of changes.files){
      const row=record(raw)
      const file=string(row.path)
      if(!file.startsWith(prefix))continue
      const name=file.slice(prefix.length)
      try{if(!parts(name).length)continue}catch{continue}
      const state=states.get(file)
      const letter=string(row.status).charAt(0)||'M'
      const staged=row.staged===true||state?.staged===true
      const working=!staged||state?.unstaged===true
      const code=letter==='?'?'??':letter==='U'?'UU':(staged?letter:' ')+(working?staged?'M':letter:' ')
      files.set(name,{name,file,code})
    }
    return {root,files,branch:string(status.branch),head:string(status.head)||string(status.commit)}
  }
  async patch(q:FolderRef,staged:boolean){
    const {root,files,branch,head}=await this.changed(q)
    const selected=[...files.values()].filter(item=>item.code!=='??' && item.code[staged?0:1]!==' ')
    if(selected.length>100)throw Error('Review a smaller set of changes before attaching it.')
    const results:string[]=new Array(selected.length)
    let cursor=0,bytes=0
    const abort=new AbortController()
    let failure:unknown
    const worker=async()=>{
      while(!abort.signal.aborted && cursor<selected.length){
        const index=cursor++
        const item=selected[index]
        try{
          const reply=await this.read(q,'git/review/diff',{path:root,file:item.file,scope:'uncommitted',staged:String(staged)})
          if(abort.signal.aborted)return
          if(typeof reply.diff!=='string'||reply.truncated||reply.binary||reply.error||
              reply.file&&reply.file!==item.file||typeof reply.staged==='boolean'&&reply.staged!==staged)
            throw Error('This change cannot be reviewed in full. Check the file on the gateway.')
          bytes+=Buffer.byteLength(reply.diff)
          if(bytes>256*1024)throw Error('These changes are too large. Choose a smaller folder.')
          results[index]=reply.diff
        }catch(err){
          if(!abort.signal.aborted){failure=err;abort.abort()}
          return
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(4,selected.length)},worker))
    if(failure!==undefined)throw failure
    return {text:results.filter(diff=>diff?.trim()).join('\n'),repository:JSON.stringify([root,branch,head])}
  }
  async changes(q:FolderRef){return [...(await this.changed(q)).files.values()].map(({name,code})=>({name,code}))}
  async diff(q:FolderRef&{name:string}){
    const {root,files}=await this.changed(q)
    const item=files.get(q.name)
    if(!item||item.code==='??')throw Error('This change moved or disappeared. Refresh Changes.')
    const get=async(staged:boolean)=>{
      if(item.code[staged?0:1]===' ')return ''
      const result=await this.read(q,'git/review/diff',{path:root,file:item.file,scope:'uncommitted',staged:String(staged)})
      if(typeof result.diff!=='string')throw Error('Could not load this diff.')
      return result.diff
    }
    const [staged,working]=await Promise.all([get(true),get(false)])
    return {staged,working}
  }
}
