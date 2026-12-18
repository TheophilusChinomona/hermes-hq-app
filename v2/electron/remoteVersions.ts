import {posix,win32} from 'node:path'
import type {ArtifactRef} from '../src/shared/artifacts'
import type {VersionRequest} from '../src/shared/tiles'
import {record} from '../src/shared/identity'
import {GatewayHttpError} from './gatewayHttp'
import {fileParams,gatewayFilePath,type RemoteFiles} from './remoteFiles'
import {versionFiles,type VersionStore} from './tile-versions'

const changed='The gateway page or its history changed. Refresh versions before continuing.'
const invalid='The gateway could not verify the page’s version files.'
const stale='Open the page from its original Bot again.'

// Use the exact session that resolved the opened page. Keep sibling reads
// private to this operation, outside the set of ordinary attachment grants.
export async function gatewayVersions(files:RemoteFiles,ref:ArtifactRef,req:VersionRequest,
  confirm:(path:string,number?:number)=>Promise<boolean>, active:()=>boolean){
  const owner=files.identity(ref)
  function check(){
    if(!active()||files.identity(ref)!==owner||req.profile!==ref.profile)throw Error(stale)
  }
  check()
  const original=await files.stat(ref)
  const style=/^[A-Za-z]:[\\/]/.test(original.path)?win32:posix
  const path=style.normalize(original.path)
  const portable=ref.path.replaceAll('\\','/')
  if(!style.isAbsolute(path)||!gatewayFilePath(path)||!/\.(?:htm|html)$/i.test(path)||
    /(?:^|\/)\.\.?(?:\/|$)|^\/\//.test(portable)||
    (portable.startsWith('~/')?!path.replaceAll('\\','/').endsWith(portable.slice(1)):path!==style.normalize(ref.path)))throw Error(invalid)
  const dir=path.replace(/\.html?$/i,'.versions')
  const make=(file:string):ArtifactRef=>({...ref,path:file})
  const send=async(route:string,query?:Record<string,string>,body?:unknown)=>{
    check()
    const result=await files.http({profile:ref.profile,path:'/api/'+route,method:body?'POST':'GET',
      includeDefaultProfile:true,query,body,timeout:45000})
    check()
    return result
  }
  async function metadata(file:string){
    check()
    try{
      const info=await files.stat(make(file))
      check()
      if(style.normalize(info.path)!==file||!info.stamp)throw Error(invalid)
      return info
    }catch(error){
      if(!(error instanceof GatewayHttpError&&error.status===404))throw error
      check()
    }
  }
  async function folderExists(){
    const {entries,error}=await send('fs/list',{path:style.dirname(dir)})
    if(error||!Array.isArray(entries))throw Error(invalid)
    const item=entries.map(record).find(e=>e.name===style.basename(dir))
    if(!item)return false
    if(!item.isDirectory||item.isLink||item.isSymlink||typeof item.path!=='string'||style.normalize(item.path)!==dir)
      throw Error(invalid)
    return true
  }
  const storage:VersionStore={
    join:style.join,
    async folder(folder,create){
      if(folder!==dir)throw Error(invalid)
      if(await folderExists())return true
      if(!create)return false
      // The managed mkdir route is host-only. A separately mounted SSH
      // filesystem must already contain the history directory.
      if(!original.hostFile)throw Error('Create the .versions folder beside the page on the remote workspace first.')
      const reply=await send('files/mkdir',undefined,{path:dir})
      if(reply.ok!==true||!(await folderExists()))throw Error(invalid)
      return true
    },
    async exists(file){return !!await metadata(file)},
    async read(file,limit){
      const state=await metadata(file)
      if(!state)return
      if(state.size>=limit)throw Error('This page or its version history is too large to verify.')
      const bytes=await files.bytes(make(file),limit)
      check()
      const content=bytes.toString('utf8')
      if(bytes.length!==state.size||!content.trim()||!Buffer.from(content).equals(bytes))throw Error(invalid)
      if((await metadata(file))?.stamp!==state.stamp)throw Error(changed)
      return content
    },
    async write(file,content,previous,live){
      if(live?file!==path:style.dirname(file)!==dir||!await folderExists())throw Error(invalid)
      // fs/write-text is atomic but has no server-side precondition. Re-read
      // immediately before writing and verify the acknowledgement and bytes.
      const limit=2*1024*1024
      if(await storage.read(file,limit)!==previous)throw Error(changed)
      const reply=await send('fs/write-text',undefined,{...fileParams(make(file)),content})
      if(reply.ok!==true||typeof reply.path!=='string'||style.normalize(reply.path)!==file||
        reply.byteSize!==Buffer.byteLength(content)||await storage.read(file,limit)!==content)throw Error(changed)
    }
  }
  return versionFiles(path,req,confirm,storage)
}
