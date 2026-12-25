import type {Attachment,Message} from './types'
import {attachmentOf,fileLinks} from './messages'
import {record,string} from './identity'
import {maskSecrets} from './maskSecrets'
import {generatedImage} from './generatedImage'
import {generatedVideo} from './generatedVideo'
import {webLink} from './tiles'

export type ArtifactRef={profile:string;sid:string;path:string}
export type ArtifactSource={profile:string;sid:string;title:string;time:number}
export type ArtifactRecord=ArtifactSource&{file:Attachment;count:number;author:string;link?:boolean}
export type ArtifactResult={profile:string;items:ArtifactRecord[];scanned:number;failed:number;cached:boolean;warning?:string}
export type ArtifactQuery={profile:string;cacheOnly?:boolean;force?:boolean}
// What the Files list can show before anyone opens a file. A picture that is gone says so.
export type ArtifactThumbnail={type:'image'|'page'|'missing';data:string}
export const picturePreview=(path:string)=>/\.(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(path)
export const pagePreview=(path:string)=>/\.html?$/i.test(path)
export const artifactID=(profile:string,path:string)=>JSON.stringify([profile,path])
export const artifactKey=(ref:ArtifactRef)=>JSON.stringify([ref.profile,ref.sid,ref.path])

const picture=/\.(png|jpe?g|avif|gif|webp|heic|bmp|tiff?|svg)$/i
const useful=/\.(png|jpe?g|gif|webp|avif|svg|heic|bmp|tiff?|mp[34]|m4[av]|aac|wav|flac|ogg|opus|webm|mov|pdf|md|txt|html?|json|csv|tsv|docx?|xlsx?|pptx?|rtf|zip|tar\.gz|pages|key|numbers)$/i
const isProducer=/(?:^|_)(?:creat(?:e|ion)|write|render|produc(?:e|tion)|generat(?:e|ion)|save|export|download|build|record|synthesize|text_to_speech|bfl_flux3)(?:_|$)/i
const privatePath=/(?:^|\/)(?:\.ssh|\.gnupg|\.aws|\.kube|\.docker|\.netrc|\.npmrc|\.git-credentials|\.(?:(?:zsh|bash|sh)_history|history)|\.env(?:\.[^/]*)?|id_(?:rsa|ed25519|ecdsa|dsa)|credentials(?:\.json)?|webhooks\.json|[^/]+\.(?:pem|key)|gh\/hosts\.yml|proc\/(?:self|thread-self|\d+)\/environ|\.hermes\/(?:[^/]+\/)*(?:auth\.json|config\.yaml|state\.db|webhooks\.json|secrets|keys))(?:\/|$)/i
const noise=/(?:\.hermes\/(?:[^/]+\/)*(?:[^/]*_state|state|cache\/(?:images|screenshots))|\.cache\/pip|library\/caches\/pip|[^/]*email[_-]?evidence[^/]*)\/|(?:mail|outlook|inbox|icloud)[^/]*\/.*(?:part-?\d+|image\d\d\d)\.[a-z]+$|(?:^|\/)(?:favicon|apple-touch-icon)[^/]*\.(?:png|ico|svg)$/i
export function safeArtifactPath(value:string){
  return !!value&&value.length<=4096&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)&&
    !privatePath.test(value.replaceAll('\\','/'))&&maskSecrets(value)===value
}

function structured(raw:unknown,producer:boolean,push:(value:string)=>void){
  let remaining=400
  function visit(value:unknown,key:string,depth:number){
    if(--remaining<0||depth>6)return
    if(typeof value==='string'){
      if(/^(?:artifact_(?:path|url|image|file)|files?_(?:created|written|generated|modified)|output_(?:file|path)|saved_path)$/i.test(key)||
        producer&&/^(?:paths?|file(?:name|s)?|file_path|url|image(?:s|_path)?|video|audio|media|artifacts?|attachments?|output|result|download_url)$/i.test(key))
        push(value)
      return
    }
    if(Array.isArray(value)){for(const entry of value.slice(0,100))visit(entry,key,depth+1);return}
    const obj=record(value)
    if(obj.success===false||obj.error)return
    for(const [k,item] of Object.entries(obj).slice(0,100))if(!/^(?:input|args|env|request|history|context|reasoning|thinking|metadata)$/i.test(k))visit(item,k,depth+1)
  }
  visit(raw,'',0)
}

// Only collect user-visible products, never tool inputs or titles of failed
// operations. A record is metadata. Discovering it does not open a local path.
export function messageArtifacts(m:Message){
  if(m.delivery||m.pending||m.toolFailed||m.commentary||!['user','assistant','tool'].includes(m.role))return []
  const tool=m.role==='tool'
  const terminal=tool&&m.name==='terminal'
  const producer=tool&&isProducer.test(m.name??'')
  const results=new Map<string,Attachment>()
  let text=(tool?m.result:m.text)?.slice(0,512000)??''
  const add=(input:string,explicit=false,original?:Attachment)=>{
    if(!input||input.length>4096||results.size>=256)return
    let value=input.trim().replace(/^(?:file:\/\/|sandbox:)(?=\/)/i,'')
    if(!safeArtifactPath(value))return
    const normalized=value.replaceAll('\\','/')
    if(!explicit&&noise.test(normalized))return
    if(/^https?:\/\//i.test(value)){
      const url=webLink(value)
      if(!url||terminal||url.search||url.hash||/^https?:\/\/(?:localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(value))return
      value=url.href
      const label=(url.hostname+(url.pathname==='/'?'':url.pathname)).slice(0,260)
      results.set(value,{path:value,id:'url:'+value,name:label,mime:'text/uri-list',bytes:0})
      return
    }
    if((!original&&!/^([A-Za-z]:[\\/]|\\\\|\/|~\/|\.{1,2}\/)/.test(value))||terminal&&picture.test(value))return
    if(!original&&!explicit&&!useful.test(value))return
    if(results.has(value))return
    const file=attachmentOf(value)
    if(original){
      file.bytes=Number.isSafeInteger(original.bytes)?original.bytes:0
      if(original.mime==='inode/directory')file.mime=original.mime
    }
    results.set(value,file)
  }
  if(tool){
    let data:unknown
    try{data=JSON.parse(text)}catch{/* plain tool output */}
    const info=record(data)
    if(info.success===false||info.error)return []
    if(/^(computer_use|browser_.+|vision_analyze)$/i.test(m.name??''))return []
    if(data){
      structured(data,producer,v=>add(v))
      // Never scan a JSON stringification for paths. It often includes input
      // files and request context alongside the actual product.
      text=terminal?[string(info.output),string(info.stdout)].join('\n'):''
    }
    const image = generatedImage(m) ?? generatedVideo(m)
    if (image?.source) {
      for (const alias of image.aliases) results.delete(alias)
      add(image.source, true)
    } else if (producer && m.imagePath && m.name !== 'image_generate') add(m.imagePath, true)
    if(!producer&&!terminal)return [...results.values()]
  }else for(const file of m.files??[])if(!file.roomFile&&file.path)add(file.path,true,file)
  for(const file of fileLinks(text))if(file.path)add(file.path,false,file)
  for(const match of text.matchAll(/(?:^|\s)(?:MEDIA:|::preview\s+)(?:\s*)["'`]?([^\r\n"'`]+)["'`]?/gi))add(match[1],!terminal)
  const unlinked=text.replace(/\[[^\]\n]*\]\([^\n)]*\)/g,' ')
  for(const match of unlinked.matchAll(/(?:^|[\s("'`])((?:\/|~\/|\.{1,2}\/|[a-z]:[\\/]|\\\\)[^\s"'`<>()[\]]{1,4096})/gi))add(match[1].replace(/[.,:;!?]+$/,''))
  if(!terminal)for(const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'`)\]]{1,4096}/gi))add(match[0].replace(/[.,:;!?]+$/,''))
  return [...results.values()]
}

export function collectArtifacts(source:ArtifactSource,rows:Message[],resolve?:(v:string)=>string|undefined){
  const results=new Map<string,ArtifactRecord>()
  for(const message of rows)for(const file of messageArtifacts(message)){
    if(!file.path)continue
    const link=file.mime==='text/uri-list'
    const path=link||!resolve?file.path:resolve(file.path)
    if(!path||!safeArtifactPath(path))continue
    const prev=results.get(path)
    const time=message.time||source.time
    if(prev&&prev.time>time){prev.count++;continue}
    results.set(path,{...source,time,link,file:path===file.path?file:{...file,path,id:'path:'+path},count:(prev?.count??0)+1,
      author:string(message.author)||(message.role==='user'?'You':'')})
  }
  return [...results.values()]
}

export function groupArtifacts(records:ArtifactRecord[]){
  type Group=ArtifactRecord&{identity:string;sources:ArtifactSource[]}
  const grouped=new Map<string,Group>()
  for(const item of records){
    const {profile,sid,title,time}=item
    const identity=artifactID(profile,item.file.path||item.file.id)
    const prev=grouped.get(identity)
    const sources=prev?.sources??[]
    if(sid&&!sources.some(s=>s.sid===sid))sources.push({profile,sid,title,time})
    const count=(prev?.count??0)+item.count
    if(prev&&prev.time>=time){prev.count=count;continue}
    grouped.set(identity,{...item,count,identity,sources})
  }
  return [...grouped.values()].sort((a,b)=>b.time-a.time)
}
