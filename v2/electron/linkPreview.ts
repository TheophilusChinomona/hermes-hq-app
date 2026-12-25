import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import {BlockList,isIP} from 'node:net'
import type {LinkPreview} from '../src/shared/browser'
import {previewURL} from '../src/shared/browser'

// Preview traffic has no browser session or gateway credentials. Validate
// every DNS answer and pin the connection to the checked address on each hop.
const denied=new BlockList()
for (const item of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
  '192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15','198.51.100.0/24',
  '203.0.113.0/24','224.0.0.0/3','2001::/23','2001:db8::/32','2002::/16','3fff::/20']){
  const [ip,prefix]=item.split('/')
  denied.addSubnet(ip,Number(prefix),ip.includes(':')?'ipv6':'ipv4')
}
export function publicAddress(ip:string){
  return isIP(ip)===4?!denied.check(ip,'ipv4'):isIP(ip)===6 && /^[23][\da-f]{3}:/i.test(ip)&&!denied.check(ip,'ipv6')
}
export type Part = {mime:string;data:Buffer;url:URL;location?:string}
type Result = Part
type Want = {accept:string;limit:number;whole:boolean;type?:(mime:string)=>boolean}
async function fetchPart(url:URL,icon:boolean,signal:AbortSignal){
  return publicPart(url,{accept:icon?'image/png,image/x-icon,image/jpeg,image/webp':'text/html,application/xhtml+xml',
    limit:icon?96000:128000,whole:icon,type:icon?undefined:mime=>['text/html','application/xhtml+xml'].includes(mime)},signal)
}
// One hop, without cookies. `whole` refuses a body over the limit, otherwise it is cut there.
export async function publicPart(url:URL,want:Want,signal:AbortSignal){
  const {limit,whole}=want
  const addresses=await lookup(url.hostname,{all:true})
  if(!addresses.length||!addresses.every(a=>publicAddress(a.address)))throw Error('Private site')
  const target=addresses.find(a=>a.family===4)??addresses[0]
  signal.throwIfAborted()
  return new Promise<Result>((resolve,reject)=>{
    const req=request({
      protocol:'https:',hostname:target.address,port:443,servername:url.hostname,
      agent:false,method:'GET',path:url.pathname+url.search,signal,
      headers:{Host:url.host,Accept:want.accept,'Accept-Encoding':'identity'}
    },response=>{
      const code=response.statusCode||0
      const mime=(response.headers['content-type']||'').split(';')[0].toLowerCase()
      if([301,302,303,307,308].includes(code)&&response.headers.location){
        resolve({url,mime,location:response.headers.location,data:Buffer.alloc(0)})
        response.destroy()
        return
      }
      if(code!==200 || (want.type&&!want.type(mime))){
        response.destroy()
        reject(Error('No page'))
        return
      }
      const chunks:Buffer[]=[]
      let size=0,done=false
      const finish=()=>{done=true;resolve({url,mime,data:Buffer.concat(chunks)})}
      response.on('data',(chunk:Buffer)=>{
        chunks.push(chunk.subarray(0,limit-size))
        size+=chunk.length
        if(size>=limit){
          if(whole&&size>limit)reject(Error('File too large'))
          else finish()
          response.destroy()
        }
      })
      response.once('error',reject)
      response.once('end',finish)
      response.once('close',()=>{if(!done)reject(Error('Page interrupted'))})
    })
    req.once('error',reject)
    req.end()
  })
}

export function attribute(tag:string,name:string) {
  const m=new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))','i').exec(tag)
  return m?.[1]??m?.[2]??m?.[3]??''
}
export function title(raw:string){
  const codes:Record<string,string>={amp:'&',quot:'"',lt:'<',gt:'>',apos:"'",nbsp:' '}
  return raw.replace(/<[^<>]*>/g,' ').replace(/&(amp|quot|lt|gt|apos|nbsp|#\d{1,7}|#x[0-9a-f]{1,6});/gi,(_,s:string)=>{
    if(s[0]!=='#')return codes[s.toLowerCase()]
    const n=s[1].toLowerCase()==='x'?parseInt(s.slice(2),16):Number(s.slice(1))
    return n<=0x10ffff?String.fromCodePoint(n):''
  }).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,240)
}
function stripScripts(raw:string){
  const lower=raw.toLowerCase()
  let out=''
  let pos=0
  while(pos<raw.length){
    const start=lower.indexOf('<script',pos)
    if(start===-1){
      out+=raw.slice(pos)
      break
    }
    const next=lower[start+7]
    if(next&&!/[\s/>]/.test(next)){
      out+=raw.slice(pos,start+7)
      pos=start+7
      continue
    }
    const openEnd=raw.indexOf('>',start+7)
    if(openEnd===-1){
      out+=raw.slice(pos)
      break
    }
    let closeSearch=openEnd+1
    let closeEnd=-1
    while(closeSearch<raw.length){
      const closeStart=lower.indexOf('</script',closeSearch)
      if(closeStart===-1)break
      let cursor=closeStart+8
      while(cursor<raw.length&&/\s/.test(raw[cursor]))cursor++
      if(raw[cursor]==='>'){
        closeEnd=cursor+1
        break
      }
      closeSearch=cursor
    }
    out+=raw.slice(pos,start)
    if(closeEnd===-1)break
    pos=closeEnd
  }
  return out
}
export function pageMetadata(html:string){
  const bounded=html.length>256000?html.slice(0,256000):html
  const head=stripScripts(bounded.split(/<\/head\s*>/i,1)[0])
  let name='',icon=''
  for (const item of head.matchAll(/<(?:link|meta)\s[^<>]{1,4096}>/ig)){
    const tag=item[0]
    if(attribute(tag,'property').toLowerCase()==='og:title')name=attribute(tag,'content')
    if(!icon&&/\bicon\b/i.test(attribute(tag,'rel')))icon=attribute(tag,'href')
  }
  return {title:title(name||head.match(/<title\b[^<>]{0,512}>([^<]{1,2048})<\/title\s*>/i)?.[1]||''),icon}
}

function iconURL(icon:Result){
  const bytes=icon.data
  if(!bytes.length||bytes.length>96000)return
  const head=bytes.subarray(0,12).toString('hex')
  const type=head.startsWith('89504e470d0a1a0a')?'png':head.startsWith('00000100')?'x-icon':
    head.startsWith('ffd8ff')?'jpeg':/^52494646.{8}57454250/.test(head)?'webp':undefined
  return type?'data:image/'+type+';base64,'+bytes.toString('base64'):undefined
}

export class LinkPreviews {
  private cache=new Map<string,{until:number;value:Promise<LinkPreview>}>()
  private active=0
  constructor(private read=fetchPart){}
  async lookup(raw:string):Promise<LinkPreview>{
    const url=previewURL(raw)
    if(!url)return {}
    const found=this.cache.get(url.href)
    if(found&&found.until>Date.now())return found.value
    if(this.active>=5)return {}
    this.active++
    const entry={until:Date.now()+900000,value:this.load(url).catch(()=>({} as LinkPreview))}
    if(this.cache.size>=128)this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(url.href,entry)
    try{
      const result=await entry.value
      if(!result.title&&!result.icon)entry.until=Date.now()+30000
      return result
    }finally{this.active--}
  }
  private async load(url:URL):Promise<LinkPreview>{
    const signal=AbortSignal.timeout(6000)
    const fetch=async(first:URL,icon:boolean)=>{
      let next=first
      for(let i=0;i<5;i++){
        const response=await this.read(next,icon,signal)
        if(!response.location)return response
        const checked=previewURL(new URL(response.location,next).href)
        if(!checked)throw Error('Preview refused')
        next=checked
      }
      throw Error('Too many redirects')
    }
    const page=await fetch(url,false)
    const parsed=pageMetadata(page.data.toString('utf8'))
    const info:LinkPreview={title:parsed.title}
    try{
      const image=previewURL(new URL(parsed.icon||'/favicon.ico',page.url).href)
      if(image&&image.origin===page.url.origin)info.icon=iconURL(await fetch(image,true))
    }catch{/* Titles work without an icon. */}
    return info
  }
}
