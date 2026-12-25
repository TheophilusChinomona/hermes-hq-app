import type {Message} from './types'
import {record,string} from './identity'
export const actionNames={
 'new-chat':'New Chat',memo:'Voice Memo',talk:'Voice Chat',send:'Send Message','open-chat':'Open Bot Chat',
 'add-task':'Add Task','run-job':'Run Job',page:'Open Page',search:'Search','dashboard-tile':'Open Tile',tasks:'Tasks',
 goal:'Goal','needs-you':'Needs You','bot-card':'Bot Status','group-chat':'Open Group','chat-session':'Open Session',
 'job-card':'Jobs',kanban:'Kanban','gateway-status':'Gateway Status',usage:'Token Usage',approvals:'Approvals',
 'active-runs':'Active Runs','inline-ask':'Ask Here','live-peek':'Live Update',proactivity:'Check-ins',prompt:'Saved Prompt',
 'slash-command':'Run Command','quick-ask':'Quick Ask','dashboard-page':'Tile Page','files-folder':'Files Folder',
 link:'Open Link',routine:'Routine',section:'Section',limits:'Limits'
} as const
export type QuickKind=keyof typeof actionNames
export const quickSizes={mini:'Mini',small:'Small',wide:'Wide','tall-card':'Vertical',large:'Large',banner:'Banner','extra-large':'Extra Large'} as const
export const quickColors=['accent','red','orange','yellow','green','teal','indigo','pink','gray'] as const
export type QuickPage={id:string;name:string;symbol?:string}
export type QuickStep={id:string;kind:string;bot?:string;botName?:string;message?:string;command?:string;job?:string;jobName?:string;page?:string;pageName?:string;pin?:string;pinName?:string}
export type QuickAction=QuickStep & {
 name:string;symbol:string;color:string;wide:boolean;short:boolean;size?:keyof typeof quickSizes;pageId?:string;gatewayId?:string
 project?:string;projectId?:string;projectName?:string;flag?:boolean;draftOnly?:boolean;taskView?:string;taskViewName?:string;goalId?:string;goalName?:string
 roomKey?:string;roomName?:string;sessionId?:string;sessionTitle?:string;boardSlug?:string;boardName?:string;columnStatus?:string
 promptId?:string;url?:string;folderPath?:string;folderName?:string;dashboardPageId?:string;dashboardPageName?:string
 days?:number;steps?:QuickStep[];collapsed?:boolean;showAvatar?:boolean;unreadable?:unknown
}
export type QuickBoard={tiles:QuickAction[];pages:QuickPage[]}
export async function nativeFavoriteGateway(board:QuickBoard,hash:string){
 const ids=new Set(board.tiles.map(t=>t.gatewayId))
 for(const id of ids){
   if(!id||id.length>4096||!id.includes('|'))continue
   const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id))
   if(Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')===hash)return id
 }
}
export const defaultPage:QuickPage={id:'main',name:'Home',symbol:'house.fill'}
const stringFields='id kind bot botName message command job jobName page pageName pin pinName name symbol color size pageId gatewayId project projectId projectName taskView taskViewName goalId goalName roomKey roomName sessionId sessionTitle boardSlug boardName columnStatus promptId url folderPath folderName dashboardPageId dashboardPageName'.split(' ')
const flags=['wide','short','flag','draftOnly','collapsed','showAvatar']
const fields=new Set([...stringFields,...flags,'days','steps','unreadable'])
// Keep action targets atomic when the same tile is edited on two devices.
// New fields from a newer client survive a local rename, move or resize.
export function keepFavoriteExtensions(local:unknown,remote:unknown,baseline:unknown,step=false):unknown {
 const left=record(local),right=record(remote),before=record(baseline)
 if(!left.id||left.id!==right.id||left.kind!==right.kind||left.gatewayId!==right.gatewayId)return local
 const extra=Object.entries(right).filter(([k])=>!fields.has(k)&&
   (!Object.hasOwn(left,k)||JSON.stringify(left[k])===JSON.stringify(before[k])))
 const result={...left,...Object.fromEntries(extra)}
 if(!step&&Array.isArray(left.steps)&&Array.isArray(right.steps)){
   const byId=(steps:unknown[])=>new Map(steps.map(item=>[record(item).id,item]))
   const latest=byId(right.steps),old=byId(Array.isArray(before.steps)?before.steps:[])
   result.steps=left.steps.map(s=>keepFavoriteExtensions(s,latest.get(s?.id),old.get(s?.id),true))
 }
 return result
}
function hasTypes(item:Record<string,unknown>){
 return stringFields.every(k=>item[k]==null||typeof item[k]==='string') && flags.every(k=>item[k]==null||typeof item[k]==='boolean')
}
function unique(rows:unknown){
 const result:Record<string,unknown>[]=[],seen=new Set<string>()
 if(!Array.isArray(rows))return result
 for(const item of rows){
   const id=string(item?.id)
   if(!id||!string(item?.name)||seen.has(id)||Object.hasOwn(Object.prototype,id))continue
   seen.add(id)
   result.push(record(item))
 }
 return result
}
// Preserve unknown kinds and fields. Never reinterpret a malformed record as a
// valid command or a routine with the offending step silently omitted.
export function readQuickBoard(raw:unknown):QuickBoard{
 const b=record(raw)
 const pages=unique(b.pages).filter(hasTypes) as QuickPage[]
 const tiles=unique(b.tiles).map(row=>{
   if(hasTypes(row) && string(row.kind) && !row.unreadable &&
    (row.days==null || typeof row.days==='number' && Number.isInteger(row.days) && row.days>0 && row.days<=365) &&
    (row.steps==null||Array.isArray(row.steps)&&row.steps.every(s=>string(s?.id)&&string(s?.kind)&&hasTypes(s)&&!s.gatewayId)))
     return row as QuickAction
   return {...createAction('section',string(row.pageId)||'main','',string(row.id)),kind:'unavailable',name:string(row.name),unreadable:row.unreadable||row}
 })
 return {pages:[pages.find(p=>p.id==='main')??defaultPage,...pages.filter(p=>p.id!=='main')],tiles}
}
export function quickReply(rows:Message[],answer:{id:string;run?:string;at:number}){
 const start=rows.findIndex(r=>r.id===answer.id)
 if(start<0)return answer.run?rows.findLast(r=>r.run===answer.run && (r.role==='assistant'||r.role==='error')):undefined
 let result:Message|undefined
 for(let i=start+1;i<rows.length;i++){
   const r=rows[i]
   if(r.role==='user')break
   if((r.role==='assistant'||r.role==='error') && (r.run?r.run===answer.run:r.time>=answer.at))result=r
 }
 return result
}

export const symbols:Record<QuickKind,[string,typeof quickColors[number]]>={
 'new-chat':['square.and.pencil','accent'],memo:['mic.fill','red'],talk:['waveform','green'],send:['paperplane.fill','indigo'],
 'open-chat':['bubble.left.fill','green'],'add-task':['checklist','teal'],'run-job':['bolt.fill','orange'],page:['square.grid.2x2.fill','gray'],
 search:['magnifyingglass','gray'],'dashboard-tile':['chart.xyaxis.line','accent'],tasks:['checklist','orange'],goal:['target','green'],
 'needs-you':['bell.badge.fill','orange'],'bot-card':['person.crop.circle.fill','accent'],'group-chat':['person.2.fill','teal'],
 'chat-session':['bubble.left.and.bubble.right.fill','indigo'],'job-card':['calendar.badge.clock','orange'],kanban:['rectangle.split.3x1.fill','yellow'],
 'gateway-status':['gauge.with.dots.needle.67percent','gray'],usage:['chart.bar.fill','accent'],limits:['gauge.with.dots.needle.33percent','accent'],approvals:['checkmark.shield.fill','orange'],
 'active-runs':['bolt.horizontal.circle.fill','accent'],'inline-ask':['text.bubble.fill','indigo'],'live-peek':['display','teal'],
 proactivity:['clock.badge.checkmark','orange'],prompt:['text.quote','indigo'],'slash-command':['command','pink'],'quick-ask':['sparkles','accent'],
 'dashboard-page':['rectangle.3.group.fill','orange'],'files-folder':['folder.fill','accent'],link:['globe','teal'],routine:['wand.and.stars','pink'],section:['line.3.horizontal','gray']
}
export const botTargets=new Set(['new-chat','talk','memo','send','open-chat','bot-card','chat-session','prompt','slash-command','quick-ask','inline-ask','live-peek','run-job','job-card','usage','proactivity','kanban'])
// V1 can omit a profile for account overviews. A deleted explicit target
// never becomes an overview or falls through to the default Bot.
const overviewKinds=new Set(['usage','kanban','proactivity','live-peek'])
export const stepKinds=['send','run-job','slash-command','open-page','open-chat','open-tile'] as const
export const liveKinds=new Set(['tasks','goal','needs-you','bot-card','job-card','kanban','gateway-status','usage','limits','approvals','active-runs','inline-ask','live-peek','proactivity','group-chat','chat-session','dashboard-tile'])
export function createAction(kind:QuickKind,pageId:string,profile:string,id:string=crypto.randomUUID()):QuickAction {
 const wide=['section','inline-ask','needs-you','approvals'].includes(kind)
 return {id,kind,name:actionNames[kind],symbol:symbols[kind][0],color:symbols[kind][1],short:false,wide,pageId,
    size:kind==='section'?'banner':wide?'wide':'small',bot:botTargets.has(kind)||kind==='files-folder'?profile:undefined,
    ...(kind==='new-chat'?{flag:false}:{}),...(kind==='quick-ask'?{flag:true}:{}),
    ...(kind==='tasks'?{taskView:'today',taskViewName:'Today'}:{}),
    ...(kind==='routine'?{steps:[]}:{}),...(kind==='usage'?{days:7}:{}),...(kind==='page'?{page:'jobs'}:{})}
}
export function quickPageOf(board:QuickBoard,item:QuickAction){return board.pages.find(p=>p.id===item.pageId)?.id??'main'}
export function quickRows(board:QuickBoard,page:string,editing=false,gatewayId?:string,nativeId?:string){
 const rows:QuickAction[]=[]
 let collapsed=false
 for(const item of board.tiles){
   if(quickPageOf(board,item)!==page)continue
   if(item.kind==='section'){
     collapsed=item.collapsed===true&&(!item.gatewayId||item.gatewayId===gatewayId||item.gatewayId===nativeId)
     rows.push(item)
   }else if(editing || !collapsed)rows.push(item)
 }
 return rows
}
export function reposition(board:QuickBoard,id:string,target:string){
 const next=[...board.tiles]
 const from=next.findIndex(t=>t.id===id),to=next.findIndex(t=>t.id===target)
 if(from<0||to<0||from===to||quickPageOf(board,next[from])!==quickPageOf(board,next[to]))return board
 next.splice(to,0,next.splice(from,1)[0])
 return {...board,tiles:next}
}
export type QuickSize=keyof typeof quickSizes
const spans=new Set<QuickSize>(['wide','large','banner','extra-large'])
const tall=new Set<QuickSize>(['tall-card','large','extra-large'])
// The sizes, defaults and stored fields below match the iPhone and iPad.
export function sizeChoices(kind:string):QuickSize[]{
 if(kind==='section')return []
 return liveKinds.has(kind)?['small','wide','tall-card','large','banner','extra-large']:['mini','small','wide','banner']
}
export function sizeOf(a:QuickAction):QuickSize{
 const size=a.size||(a.wide?'wide':'small')
 if(size==='mini'&&liveKinds.has(a.kind))return 'small'
 return tall.has(size)&&!liveKinds.has(a.kind)?'wide':size
}
export function resizeAction(a:QuickAction,size:QuickSize):QuickAction{
 if(!sizeChoices(a.kind).includes(size))return a
 const {size:_,...rest}=a
 return {...rest,wide:spans.has(size),short:size==='mini'||liveKinds.has(a.kind)?false:a.short,
   ...(size==='small'||size==='wide'?{}:{size})}
}
export function shortenAction(a:QuickAction,short:boolean):QuickAction{
 if(a.kind==='section'||liveKinds.has(a.kind))return a
 const {size,...rest}=a
 return {...rest,short,...(size&&!(short&&size==='mini')?{size}:{})}
}
export function duplicateAction(board:QuickBoard,id:string,copy:string=crypto.randomUUID()):QuickBoard{
 const at=board.tiles.findIndex(t=>t.id===id)
 if(at<0)return board
 const source=board.tiles[at]
 return {...board,tiles:board.tiles.toSpliced(at+1,0,{...source,id:copy,name:source.name?source.name+' Copy':'Copy'})}
}
export function moveToPage(board:QuickBoard,id:string,page:string):QuickBoard{
 if(!board.pages.some(p=>p.id===page))return board
 return {...board,tiles:board.tiles.map(t=>{
   if(t.id!==id)return t
   const {pageId:_,...rest}=t
   return page==='main'?rest:{...rest,pageId:page}
 })}
}
export function removePage(board:QuickBoard,id:string):QuickBoard{
 if(id==='main')return board
 return {pages:board.pages.filter(p=>p.id!==id),tiles:board.tiles.map(t=>t.pageId===id?{...t,pageId:'main'}:t)}
}
export function jobKey(s:QuickStep){
 const [profile,...tail]=string(s.job).split('|')
 const id=tail.join('|')
 if(!profile||!id||s.bot && s.bot!==profile)return
 return {profile,id}
}
export const tag=(action:QuickStep)=>Object.hasOwn(actionNames,action.kind)?actionNames[action.kind as QuickKind] :
 action.kind==='open-tile'?'Open Tile':action.kind==='open-page'?'Open Page':'Unavailable'
export function stepIssue(action:QuickStep,profiles:string[],isStep=false) {
 const {kind}=action
 if((isStep ? !stepKinds.some(k=>k===kind) : !Object.hasOwn(actionNames,kind))||tag(action)==='Unavailable')return 'This action is unavailable in this version.'
 if(overviewKinds.has(kind)&&!action.bot){
   if(kind==='live-peek'?!profiles.length:!profiles.includes('default'))return 'Choose an available Bot.'
 }else if(botTargets.has(kind) && !(kind==='job-card'||kind==='run-job') && (!action.bot||!profiles.includes(action.bot)))return 'Choose an available Bot.'
 if(action.bot && ['add-task','files-folder','tasks','job-card','needs-you','gateway-status','active-runs','approvals'].includes(kind) && !profiles.includes(action.bot))return 'Choose an available Bot.'
 if(kind==='run-job' || (kind==='job-card' && action.job)){
   const target=jobKey(action)
   if(!target || !profiles.includes(target.profile))return 'Choose an available job and its Bot.'
 }
 if(kind==='send' && !string(action.message).trim())return 'Enter a message.'
 if(kind==='slash-command' && !/^\/[a-z0-9_-]+(?:[ \t][^\r\n]*)?$/i.test(string(action.command)))return 'Enter a single slash command.'
 if((kind==='page'||kind==='open-page')&&!action.page)return 'Choose a page.'
 if((kind==='dashboard-tile'||kind==='open-tile')&&!action.pin)return 'Choose a tile.'
}
export function routineIssue(steps:QuickStep[],profiles:string[]){
 if(!steps.length ||steps.length>16)return 'Choose 1 to 16 steps.'
 if(new Set(steps.map(s=>s.id)).size!==steps.length)return 'Each step needs a unique ID.'
 for(const [index,s] of steps.entries()){
   const issue=stepIssue(s,profiles,true)
   if(issue)return 'Step '+(index+1)+' · '+issue
   if(index!==steps.length-1 && s.kind.startsWith('open-'))return 'Only the last step can open a destination.'
 }
}
export function verifiedLink(input:unknown){
 try{
   const url=new URL(string(input))
   if((url.protocol==='https:'||url.protocol==='http:') && !url.username&&!url.password)return url.href
 }catch{/* Keep the original action for repair. */}
}

