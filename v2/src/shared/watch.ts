import {record,string} from './identity'
import {browserURL} from './browser'

export const watchBase='/api/plugins/hermes-hq-browser'
export const oldWatchBase='/api/plugins/dispatch-browser'
export type BrowserSource={id:string;name:string;account?:string;review?:string}
export type BrowserChoice={source?:BrowserSource;copiedAt?:number;normal:boolean;changeable:boolean;reason?:string;takeover:boolean;hosted:boolean}
export type BrowserChange={mode:'own'|'cloud'|'refresh'|'takeover'}|{mode:'copy';source:string}|{mode:'window';normal:boolean}
export type BrowserConfig={review?:string;setup:'missing'|'old'|'off'|'ready';fixable?:boolean;cloudHost?:boolean;version?:string;choice?:BrowserChoice;cloud?:boolean;sources?:BrowserSource[];reason?:string;program?:string}
export type BrowserSession={id:string;url?:string;ask?:string;active:boolean;agentAt:number;driver?:string}
export type WatchDialog={id:number;kind:string;message:string;site?:string;text?:string;accounts:string[]}
export type WatchState={tabs:{id:string;title:string;url:string}[];tab:string;ask?:string;follow:boolean;owner:'bot'|'waiting'|'person';mine:boolean;epoch?:number;dialog?:WatchDialog}
export type WatchFrame={seq:number;width:number;height:number;image:string;epoch?:number;tab?:string}
export type WatchInput=
  | {type:'take'|'give'|'follow'|'copy'|'select_all'}
  | {type:'tab';id:string}
  | {type:'nav';action:'back'|'forward'|'reload'}
  | {type:'go';url:string}
  | {type:'text';text:string}
  | {type:'key';key:string}
  | {type:'answer';id:number;accept:boolean;text?:string;account?:number}
  | {type:'move'|'tap'|'down'|'up'|'scroll';x:number;y:number;dx?:number;dy?:number}
  | {type:'view';width:number;height:number;scale:number}
  | {type:'ack';seq:number}
export type WatchRequest={id:string}&(
  |{action:'start';profile:string;sid?:string;chatOnly:boolean}
  |{action:'join';session:string}
  |{action:'close'}
  |{action:'visibility';visible:boolean}
  |{action:'send';input:WatchInput;epoch?:number;tab?:string})
export type WatchEvent={kind:'watch';id:string}&(
  |{sessions:BrowserSession[]}|{state:WatchState}|{frame:WatchFrame}|{ended:string}|{warning:string}|{copied:string})
const short=(s:unknown,n=300)=>string(s).slice(0,n).trim()
const list=(v:unknown,n=64)=>Array.isArray(v)?v.slice(0,n).map(record):[]
const integer=(v:unknown):number|undefined=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:undefined
const dimension=(v:unknown):number|undefined=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=8192?v:undefined
export function validWatchId(v:unknown):v is string{return typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)}
function browserSource(value:unknown){
  const row=record(value),id=string(row.dir)
  if(!id||id.length>255||/[/\\\x00-\x1f]/.test(id)||id==='.'||id==='..')return
  return {id,name:short(row.name,120)||id,account:short(row.account,160)||undefined}
}
export function profileSources(value:unknown){
  const items=list(record(value).profiles).flatMap(row=>browserSource(row)??[])
  return items.filter(item=>items.filter(other=>other.id===item.id).length===1)
}
export function browserChoice(profile:string,value:unknown):BrowserChoice|undefined{
  const row=record(value)
  if(row.schema!=='hermes-hq-browser.choice.v1'||row.profile!==profile)return
  return {source:row.mode==='copy'?browserSource(row.source):undefined,copiedAt:typeof row.copied_at==='number'?row.copied_at:undefined,
    normal:row.window==='normal',changeable:row.changeable===true,reason:short(row.blocked,40)||undefined,
    takeover:row.can_take_over===true,hosted:row.hosted===true}
}

export function browserSessions(value:unknown,profile:string,sid?:string):BrowserSession[]|undefined{
  const data=record(value)
  if(data.schema!=='dispatch-browser.list.v3'||!Array.isArray(data.browsers))return
  const ids=new Set<string>()
  return list(data.browsers).flatMap(r=>{
    if(!validWatchId(r.id)||ids.has(r.id)||r.profile!==profile)return []
    const history=Array.isArray(r.session_ids)?r.session_ids.filter(s=>typeof s==='string'&&!!s&&s.length<=512).slice(-16):[]
    const driver=string(r.session_id)||history.at(-1)||''
    if(sid!==undefined&&(!sid||driver!==sid&&!history.includes(sid)))return []
    ids.add(r.id)
    const agentAt=typeof r.agent_at==='number'?r.agent_at:0
    return [{id:r.id,url:browserURL(short(r.url,4096)),ask:short(r.ask,200)||undefined,driver,
      active:typeof r.active==='boolean'?r.active:!!r.busy||agentAt>Date.now()/1000-90,agentAt}]
  }).sort((a,b)=>b.agentAt-a.agentAt)
}

function parseDialog(v:unknown):WatchDialog|undefined{
  const d=record(v),kind=string(d.kind),id=integer(d.id)
  if(id===undefined||!['alert','confirm','prompt','leave','accounts','signin','signin_error'].includes(kind))return
  const accounts=list(d.accounts,20).map(item=>[short(item.name,200),short(item.email,200)].filter(Boolean).join(' · '))
  if(kind==='accounts'&&(!accounts.length||accounts.some(name=>!name)))return
  return {id,kind,message:short(d.message,2000),site:short(d.site,253)||undefined,accounts,text:kind==='prompt'?string(d.default).slice(0,2000):undefined}
}
export function watchState(o:Record<string,unknown>):WatchState|undefined{
  const c=record(o.control),owner=c.state
  if(!Array.isArray(o.tabs)||!['bot','person','waiting'].includes(string(owner)))return
  const tabs=list(o.tabs).flatMap(tab=>{
    const id=string(tab.id)
    if(!id||id.length>256)return []
    return [{id,title:short(tab.title),url:browserURL(short(tab.url,4096))??''}]
  })
  return {tabs,tab:string(o.tab),follow:o.follow!==false,ask:short(o.ask,200)||undefined,mine:c.mine===true,owner:owner as WatchState['owner'],
    epoch:integer(c.epoch),dialog:parseDialog(o.dialog)}
}
export function watchFrame(o:Record<string,unknown>):WatchFrame|undefined{
  const seq=integer(o.seq),width=dimension(o.width),height=dimension(o.height),image=string(o.image)
  if(!seq||!width||!height||image.length>4194304||!/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(image))return
  return {seq,width,height,image,epoch:integer(o.epoch),tab:string(o.tab)||undefined}
}

export function watchWire(q:Extract<WatchRequest,{action:'send'}>,s:WatchState|undefined,readOnly:boolean){
  const a=q.input,type=a.type
  if(type==='view'&&integer(a.width)&&integer(a.height)&&Number.isFinite(a.scale))
    return {type:'view' as const,width:Math.min(8192,a.width),height:Math.min(8192,a.height),scale:Math.min(3,Math.max(1,a.scale))}
  if(type==='ack'&&integer(a.seq))return {type,seq:a.seq}
  if(!s)return
  if(type==='follow')return {type}
  if(type==='tab'&&s.tabs.some(t=>t.id===a.id))return {type,id:a.id}
  if(type==='give'&&s.mine&&s.owner!=='bot')return {type}
  if(readOnly)return
  if(type==='take'&&s.owner==='bot')return {type}
  if(!s.mine||s.owner!=='person'||s.epoch===undefined||q.epoch!==s.epoch||s.tab!==q.tab)return
  const epoch=s.epoch
  if(s.dialog){
    if(type!=='answer'||s.dialog.id!==a.id||typeof a.accept!=='boolean')return
    if(s.dialog.kind==='accounts'&&a.accept&&(integer(a.account)===undefined||a.account!>=s.dialog.accounts.length))return
    return {type,epoch,id:a.id,accept:a.accept,account:s.dialog.kind==='accounts'?integer(a.account):undefined,text:s.dialog.kind==='prompt'?string(a.text).slice(0,2000):undefined}
  }
  switch(type){
    case 'key':if(/^(Enter|Tab|Escape|Backspace|Delete|Home|End|PageUp|PageDown|Arrow(Left|Right|Up|Down))$/.test(a.key))return {type,epoch,key:a.key};break
    case 'text':if(typeof a.text==='string'&&a.text.length&&a.text.length<=4096&&new TextEncoder().encode(a.text).length<=8192)return {type,epoch,text:a.text};break
    case 'nav':if(['back','forward','reload'].includes(a.action))return {type,epoch,action:a.action};break
    case 'go':if(typeof a.url==='string'&&a.url.length<=4096&&browserURL(a.url))return {type,epoch,url:browserURL(a.url)};break
    case 'copy':case 'select_all':return {type,epoch}
    case 'move':case 'tap':case 'down':case 'up':case 'scroll':{
      if(![a.x,a.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))return
      const coords={type,epoch,x:a.x,y:a.y}
      if(type!=='scroll')return coords
      const pixels=(v?:number)=>Math.round(Math.min(5000,Math.max(-5000,Number.isFinite(v)?v!:0)))
      return {...coords,dx:pixels(a.dx),dy:pixels(a.dy)}
    }
  }
}
