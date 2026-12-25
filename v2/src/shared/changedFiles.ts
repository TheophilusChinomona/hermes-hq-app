import { absoluteFolder, insideFolder, plainFolder } from './folderPath'
import type {Message} from './types'
import type {Card} from './chatCards'
import {record,string} from './identity'
import {generatedImage} from './generatedImage'
import {generatedVideo,videoTools} from './generatedVideo'

export const editTools=new Set(['patch','apply_patch','edit_file','write_file'])
type Extra=Pick<Message,'imagePath'|'inlineDiff'>
export function displayExtras(name:string|undefined,data:Record<string,unknown>):Extra{
  if (Object.hasOwn(data, 'display_content')) data = record(data.display_content)
  if(name==='image_generate'){
    const raw = data.result ?? data.result_text ?? data.content ?? data.text
    const image = generatedImage({ name, imagePath: string(data.image_path), result: raw })
    if (image?.source && !/^https:/i.test(image.source)) return { imagePath: image.source }
  }
  if (videoTools.has(name ?? '')) {
    const { source } = generatedVideo({ name, result: data.result ?? data.result_text ?? data.content ?? data.text }) ?? {}
    if (source && /^~?\//.test(source)) return { imagePath: source }
  }
  const diff=string(data.inline_diff)||string(record(data.result).inline_diff)
  if(name&&editTools.has(name)&&diff&&diff.length<=1048576)return {inlineDiff:diff}
  return {}
}

// A reconnect may drop the event's inline diff. Cache only display data,
// bound to the profile, session, call ID and tool, never the raw result.
export class EditCache{
  private items=new Map<string,Extra>()
  private size=0
  private remove(key:string){
    const entry=this.items.get(key)
    if(!entry)return
    this.size-=(entry.inlineDiff||entry.imagePath||'').length
    this.items.delete(key)
  }
  capture(profile:string,sid:string,id:string,name:string,extra:Extra){
    if(!id||!sid||!name||!profile)return
    const key=JSON.stringify([profile,sid,id,name])
    this.remove(key)
    const n=(extra.inlineDiff||extra.imagePath||'').length
    if(!n||n>1048576)return
    while(this.items.size>=200||this.size+n>1048576)this.remove(this.items.keys().next().value!)
    this.items.set(key,extra)
    this.size+=n
  }
  apply(profile:string,sid:string,rows:Message[]){
    for(const row of rows){
      if(row.role!=='tool'||!row.callId||row.toolFailed||row.pending||row.stopped||row.protectedTurn)continue
      const extra=this.items.get(JSON.stringify([profile,sid,row.callId,row.name]))
      if(extra?.inlineDiff&&!row.inlineDiff)row.inlineDiff=extra.inlineDiff
      if(extra?.imagePath&&!row.imagePath)row.imagePath=extra.imagePath
    }
  }
  clear(profile?:string,sid?:string){
    if(!profile){this.items.clear();this.size=0;return}
    for(const key of this.items.keys()){
      const [p,s]=JSON.parse(key)
      if(p===profile&&(!sid||s===sid))this.remove(key)
    }
  }
}
export function plainDiff(raw:string){
  return raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\r\n?/g,'\n')
    .split('\n').filter(line=>!line.trimStart().startsWith('┊')).map(line=>{
      const header=/^\s*(?:a\/.+|\/dev\/null) → (b\/.+|\/dev\/null)$/.exec(line)
      return header?'+++ '+header[1]:line
    }).join('\n')
}
export function editSample(args:Record<string,unknown>,result:Record<string,unknown>){
  if(result.ok!==true&&result.success!==true&&!result.bytes_written)return ''
  const before=string(args.old_string)||string(args.old_text)
  const after=string(args.new_string)||string(args.new_text)
  if(!before&&!after)return ''
  const lines=(text:string,prefix:string)=>text?text.split('\n').map(line=>prefix+line):[]
  return [...lines(before,'-'),...lines(after,'+')].join('\n')
}
export function splitEdits(path:string,raw:string){
  const body=plainDiff(raw)
  const delimiter=/^diff --git /m.test(body)?/(?=^diff --git )/m:
    /^\*\*\* (?:Update|Add|Delete) File: /m.test(body)?/(?=^\*\*\* (?:Update|Add|Delete) File: )/m:/(?=^--- .+\n\+\+\+ )/m
  const pieces=body.split(delimiter).filter(s=>s.trim()&&s.trim()!=='*** Begin Patch')
  if(!pieces.length)return [{path,body:''}]
  return pieces.map(part=>{
    const name=/^\*\*\* (?:Update|Add|Delete) File: ([^\n]+)/m.exec(part)?.[1]||
      /^\+\+\+ (?!\/dev\/null)(?:b\/)?([^\t\n]+)/m.exec(part)?.[1]||
      /^--- (?!\/dev\/null)(?:a\/)?([^\t\n]+)/m.exec(part)?.[1]
    return {path:pieces.length===1&&path?path:name?.trim()||path,body:part.trimEnd()}
  })
}
export function combineEdits(input:Card[]){
  const files=new Map<string,Card>()
  for(const card of input){
    const old=files.get(card.title)
    if(!old)files.set(card.title,{...card})
    else{
      old.edits=(old.edits??1)+1
      old.body=[old.body,card.body].filter(Boolean).join('\n')
    }
  }
  return [...files.values()]
}

export function editLines(raw:string,limit=8){
  const lines:{kind:'added'|'removed'|'context';text:string}[]=[]
  let added=0,removed=0,context:string|undefined,more=false
  const rows=plainDiff(raw).split('\n')
  // An edited line can itself start with -- or ++. Only a pair of paths
  // outside the counted lines of a hunk is a file header.
  let old=0,fresh=0,open=false,paths=false
  for(const [i,line] of rows.entries()){
    const hunk=/^@@(?: -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@)?/.exec(line)
    if(hunk||/^(?:diff |index |\\|Binary files|\*\*\*)/.test(line)){
      if(hunk){
        const counted=hunk[0]!=='@@'
        old=counted?Number(hunk[1]??1):0;fresh=counted?Number(hunk[2]??1):0
      }else if(!line.startsWith('\\'))old=fresh=0
      if(!line.startsWith('\\')){open=hunk?.[0]==='@@';paths=false}
      context=undefined
      continue
    }
    const next=rows[i+1]??''
    const git=/^--- (?:a\/|\/dev\/null)/.test(line)&&/^\+\+\+ (?:b\/|\/dev\/null)/.test(next)&&/^@@/.test(rows[i+2]??'')
    const inside=old>0||fresh>0
    if(git||!inside&&/^--- /.test(line)&&/^\+\+\+ /.test(next)){paths=true;old=fresh=0;context=undefined;continue}
    if(/^\+\+\+ /.test(line)&&(paths||!inside&&(!open||/^@@/.test(next)))){paths=open=false;context=undefined;continue}
    if(line.startsWith('-'))old--
    else if(line.startsWith('+'))fresh--
    else{old--;fresh--}
    const plus=line.startsWith('+')
    if(plus||line.startsWith('-'))open=true
    if(!plus&&!line.startsWith('-')){context=line.trim()?line:undefined;continue}
    if(plus)added++
    else removed++
    if(lines.length>=limit){more=true;continue}
    if(context&&lines.length<limit-1)lines.push({kind:'context',text:' '+context.replace(/^ /,'')})
    context=undefined
    lines.push({kind:plus?'added':'removed',text:(plus?'+':'−')+line.slice(1)})
  }
  return {lines,added,removed,more}
}

// Match only a real entry from the selected directory. Refuse traversal,
// absolute paths outside it and ambiguous filename-only matches.
export function matchChange(path:string,root:string,paths:string[],cwd?:string){
  // Git and the folder list name files with forward slashes on Windows too.
  const windows=!root.startsWith('/')&&absoluteFolder(root)
  if(windows){
    path=path.replaceAll('\\','/')
    root=plainFolder(root).replaceAll('\\','/')
    cwd=cwd&&plainFolder(cwd).replaceAll('\\','/')
    if(absoluteFolder(path)&&insideFolder(path,root))path=root.replace(/\/+$/,'')+path.slice(root.replace(/\/+$/,'').length)
  }
  const absolute=(text?:string)=>windows?absoluteFolder(text):text?.startsWith('/')
  let target=path.replace(/^\.\//,'')
  if(!target||target.startsWith('~')||target.includes('\0')||target.includes('\\')||
    target.split('/').some(s=>s==='..'||s==='.'||s.toLowerCase()==='.git'))return
  const base=root.replace(/\/+$/,'')+'/'
  if(!absolute(target)&&cwd&&absolute(cwd)&&cwd.startsWith(base))target=cwd.replace(/\/+$/,'')+'/'+target
  if(absolute(target)){
    if(!target.startsWith(base))return
    target=target.slice(base.length)
  }
  if(paths.includes(target))return target
  const choices=paths.filter(file=>file.endsWith('/'+target)||target.endsWith('/'+file))
  return choices.length===1?choices[0]:undefined
}
