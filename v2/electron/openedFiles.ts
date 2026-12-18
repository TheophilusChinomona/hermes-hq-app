import {randomUUID} from 'node:crypto'
import {constants} from 'node:fs'
import {open,realpath,stat} from 'node:fs/promises'
import {posix,win32} from 'node:path'
import {safeArtifactPath,type ArtifactRef} from '../src/shared/artifacts'
import type {FilePreview} from '../src/shared/types'
import type {RemoteFiles} from './remoteFiles'

type Handle={path:string;root:string;name:string;stamp?:string;ref?:ArtifactRef;owner?:string;links:Map<string,string>}
const limit=150*1024*1024
const unavailable='Reopen the original file before continuing.'
const invalid='This note is outside the selected folder or is no longer linked.'
const style=(path:string)=>/^[A-Za-z]:[\\/]|^\\\\/.test(path)?win32:posix
const stamp=(info:{dev:number;ino:number;size:number;mtimeMs:number;ctimeMs:number})=>JSON.stringify([info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs])
export function noteLinks(text:string,path:string,root:string){
  const paths=new Map<string,string>()
  const os=style(path)
  // The note gives permission to follow its relative Markdown links only.
  for(const match of text.matchAll(/(?:\[[^\]\n]*\]\(\s*|\[[^\]\n]+\]:\s*)(?:<([^>\n]+)>|([^\s)\n]+))/g)){
    if(paths.size>=2000)break
    const raw=(match[1]||match[2]).split('#')[0]
    try{
      const rel=decodeURIComponent(raw)
      if(!/\.(?:md|markdown|mdx|txt)$/i.test(rel)||/^[\\/~]|[:?\\\x00-\x1f]/.test(rel))continue
      const resolved=os.resolve(os.dirname(path),rel)
      const inside=os.relative(root,resolved)
      if(!inside||os.isAbsolute(inside)||inside.split(os.sep).some(v=>v.startsWith('.'))||!safeArtifactPath(resolved))continue
      paths.set(rel,resolved)
    }catch{/* Invalid percent escape. */}
  }
  return paths
}

// Opaque, short-lived handles bind follow-link, export and share to a file
// the user just opened. The renderer never supplies a replacement path.
export class OpenedFiles{
  private entries=new Map<string,Handle>()
  constructor(private remote?:RemoteFiles){}
  clear(){this.entries.clear()}
  close(token:string){this.entries.delete(token)}
  private get(token:string){
    const item=this.entries.get(token)
    if(!item||item.ref&&this.remote?.identity(item.ref)!==item.owner)throw Error(unavailable)
    return item
  }
  private remember<T extends FilePreview>(preview:T,entry:Omit<Handle,'links'|'name'>):T{
    const sourceId=randomUUID()
    const links=preview.type==='text'&&preview.data&&/\.(?:md|markdown|mdx|txt)$/i.test(preview.name)?
      noteLinks(preview.data,entry.path,entry.root):new Map<string,string>()
    this.entries.set(sourceId,{...entry,links,name:preview.name})
    if(this.entries.size>100)this.entries.delete(this.entries.keys().next().value!)
    return {...preview,sourceId}
  }
  async local<T extends FilePreview>(preview:T,path:string,root=style(path).dirname(path)):Promise<T>{
    const info=await stat(path)
    if(!info.isFile())return preview
    return this.remember(preview,{path,root,stamp:stamp(info)})
  }
  gateway<T extends FilePreview>(preview:T,ref:ArtifactRef,root=style(ref.path).dirname(ref.path)):T{
    if(!this.remote)return preview
    return this.remember(preview,{path:ref.path,root,ref,owner:this.remote.identity(ref)})
  }
  page(token:string,profile:string,path:string){
    const {ref}=this.get(token)
    if(!ref||ref.profile!==profile||ref.path!==path||!/\.html?$/i.test(path))throw Error(unavailable)
    return ref
  }
  name(token:string){return this.get(token).name}
  async bytes(token:string){
    const item=this.get(token)
    if(item.ref&&this.remote)return this.remote.bytes(item.ref,limit)
    if(await realpath(item.path)!==item.path)throw Error(unavailable)
    const file=await open(item.path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    try{
      const info=await file.stat()
      if(!info.isFile()||stamp(info)!==item.stamp)throw Error(unavailable)
      if(info.size>limit)throw Error('This file exceeds the 150 MB export limit.')
      const data=await file.readFile()
      if(stamp(await file.stat())!==item.stamp||this.get(token)!==item)throw Error(unavailable)
      return data
    }finally{await file.close()}
  }
  async note(token:string,href:string):Promise<FilePreview&{path:string}>{
    const item=this.get(token)
    const path=item.links.get(decodeURIComponent(href.split('#')[0]))
    if(!path)throw Error(invalid)
    if(item.ref&&this.remote){
      const ref={...item.ref,path}
      const info=await this.remote.stat(ref)
      if(info.path!==path||info.size>2*1024*1024)throw Error(invalid)
      const preview=await this.remote.preview(ref,false)
      if(this.get(token)!==item||preview.type!=='text')throw Error(invalid)
      return this.gateway(preview,ref,item.root)
    }
    if(await realpath(path)!==path||stamp(await stat(item.path))!==item.stamp)throw Error(invalid)
    const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    try{
      const info=await file.stat()
      if(!info.isFile()||info.size>2*1024*1024)throw Error(invalid)
      const data=await file.readFile('utf8')
      if(stamp(await file.stat())!==stamp(info)||await realpath(path)!==path||data.includes('\0')||this.get(token)!==item)throw Error(invalid)
      return this.remember({type:'text',path,name:style(path).basename(path),size:info.size,data},{path,root:item.root,stamp:stamp(info)})
    }finally{await file.close()}
  }
}
