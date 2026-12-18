import {randomUUID} from 'node:crypto'
import {open,type FileHandle} from 'node:fs/promises'
import {constants} from 'node:fs'
import {basename} from 'node:path'
import {Readable} from 'node:stream'
import type {FilePreview} from '../src/shared/types'

export function mediaRange(range:string|null,size:number){
  if(!range)return {start:0,end:size-1}
  const match=/^bytes=(\d*)-(\d*)$/.exec(range)
  if(!match||(!match[1]&&!match[2]))return
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]))
  const end=match[1]&&match[2]?Math.min(Number(match[2]),size-1):size-1
  if(start<0||end<start||!Number.isSafeInteger(start)||!Number.isSafeInteger(end))return
  return {start,end}
}

type RemoteRange=(start:number,end:number,signal:AbortSignal)=>Promise<ReadableStream<Uint8Array>>
type Entry={file?:FileHandle;source?:RemoteRange;mime:string;size:number;name:string;players:number;released:boolean}
// Keep a read handle to the verified file so seeking never resolves a path
// supplied by a chat or reopens a different file after an atomic replacement.
export class MediaStreams {
  protected entries=new Map<string,Entry>()
  private generation=0
  async open(path:string,mime:string):Promise<FilePreview>{
    if(!/^(?:audio|video)\/[a-z0-9.+-]+$/.test(mime))throw Error('Choose a video or audio file.')
    const generation=this.generation
    const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    try{
      const info=await file.stat()
      if(generation!==this.generation||!info.isFile()||!info.size)throw Error('This recording is empty or unavailable.')
      if(this.entries.size>=100)throw Error('Close another media preview first.')
      const ticket=randomUUID()
      const name=basename(path)
      this.entries.set(ticket,{file,mime,name,size:info.size,players:0,released:false})
      return {type:mime.startsWith('video/')?'video':'audio',name,size:info.size,ticket,data:'hq-media://preview/'+ticket}
    }catch(e){await file.close();throw e}
  }
  remote(name:string,mime:string,size:number,source:RemoteRange):FilePreview{
    if(!/^(?:audio|video)\/[a-z0-9.+-]+$/.test(mime)||!Number.isSafeInteger(size)||size<=0)throw Error('Choose a video or audio file.')
    if(this.entries.size>=100)throw Error('Close another media preview first.')
    const ticket=randomUUID()
    this.entries.set(ticket,{source,mime,name,size,players:0,released:false})
    return {type:mime.startsWith('video/')?'video':'audio',name,size,ticket,data:'hq-media://preview/'+ticket}
  }
  async serve(request:Request){
    const url=new URL(request.url)
    const entry=this.entries.get(url.pathname.slice(1))
    if(!entry||url.protocol!=='hq-media:'||url.host!=='preview'||!['HEAD','GET'].includes(request.method))
      return new Response(null,{status:404})
    const {file,mime,size}=entry
    const header=request.headers.get('Range')
    const range=mediaRange(header,size)
    if(!range)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}})
    const {start,end}=range
    const headers=new Headers({'Content-Type':mime,'Content-Length':String(end-start+1),
      'Cache-Control':'no-store','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'})
    const origin=request.headers.get('Origin')
    if(origin==='file://'||origin==='null')headers.set('Access-Control-Allow-Origin',origin)
    if(header)headers.set('Content-Range','bytes '+start+'-'+end+'/'+size)
    const init={headers,status:header?206:200}
    if(request.method==='HEAD')return new Response(null,init)
    if(entry.source){
      try{return new Response(await entry.source(start,end,request.signal),init)}
      catch{return new Response(null,{status:502})}
    }
    if(!file)return new Response(null,{status:404})
    const handle=file
    // Avoid file.createReadStream. Chromium cancels and replaces a range
    // request on seek, which must not close the player’s shared descriptor.
    async function* chunks(){
      for(let offset=start;offset<=end;){
        if(request.signal.aborted)return
        const bytes=new Uint8Array(Math.min(256*1024,end+1-offset))
        const result=await handle.read(bytes,0,bytes.length,offset)
        if(!result.bytesRead)return
        offset+=result.bytesRead
        yield bytes.subarray(0,result.bytesRead)
      }
    }
    return new Response(Readable.toWeb(Readable.from(chunks(),{objectMode:false})) as ReadableStream<Uint8Array>,init)
  }
  // Decode waveforms only after a user has opened a specific audio stream.
  // Reuse that stream's verified handle or range reader, never a supplied path.
  async memoAudio(ticket:string){
    const entry=this.entries.get(ticket)
    if(!entry||entry.released||!entry.mime.startsWith('audio/')||entry.size>24*1024*1024)return
    const request=new Request('hq-media://preview/'+ticket,{signal:AbortSignal.timeout(30000)})
    const response=await this.serve(request)
    if(!response.ok||!response.body)return
    const bytes=new Uint8Array(entry.size)
    const reader=response.body.getReader()
    let offset=0
    try{
      while(true){
        const {value,done}=await reader.read()
        if(done)break
        if(this.entries.get(ticket)!==entry||entry.released||value.byteLength>entry.size-offset)return
        bytes.set(value,offset)
        offset+=value.byteLength
      }
      if(offset===entry.size)return bytes.buffer
    }finally{await reader.cancel().catch(()=>{})}
  }
  release(ticket:string,player=false){
    const entry=this.entries.get(ticket)
    if(!entry)return
    if(player)entry.players--
    else entry.released=true
    if(!entry.players&&entry.released){
      this.entries.delete(ticket)
      void entry.file?.close().catch(()=>{})
    }
  }
  clear(){
    this.generation++
    for(const entry of this.entries.values())void entry.file?.close().catch(()=>{})
    this.entries.clear()
  }
}
