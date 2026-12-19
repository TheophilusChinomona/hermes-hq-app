import { windowHidden } from '../../windowVisibility'
import { placeTone } from '../../icons/catalog'
import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Zap,SquarePen,Mic,AudioLines,Send,ListChecks,Grid2X2,Search,ChartLine,Target,Bell,Users,UserCircle,MessagesSquare,CalendarClock,Columns3,Gauge,ChartColumn,ShieldCheck,Activity,MessageSquareText,Monitor,Clock,Quote,Command,Sparkles,LayoutDashboard,Folder,Menu,Briefcase,Calendar,ChevronDown,ChevronRight,Copy,Globe,Heart,House,MessageCircle,Pencil,Plus,RefreshCw,Star,Trash2,WandSparkles,type LucideIcon} from 'lucide-react'
import {get,pref,toast,useHQ} from '../../store'
import {quickPageOf,quickRows,reposition,removePage,tag,liveKinds,type QuickAction,type QuickBoard,type QuickPage,type QuickStep} from '../../shared/quickActions'
import {errorText} from '../../shared/identity'
import type {Bot} from '../../shared/types'
import {Button,Dialog} from '../ui'
import {AllChats} from '../ChatDirectory'
import {Review} from './Review'
import {ActivityProvider,reportsActivity} from './Activity'
import {favoriteSize,type ReviewedMessage} from './targets'
import {TaskCard} from './TaskCard'
import {LiveCards} from './LiveCards'
import {ActionEditor,Gallery} from './ActionEditor'
import {Ask} from './Ask'
import {unavailable,reviewRequired,launchAction,recordRoutine} from './launch'
import './quick.css'

const icons:Record<string,LucideIcon>={'bolt.fill':Zap,
 'square.and.pencil':SquarePen,'mic.fill':Mic,waveform:AudioLines,'paperplane.fill':Send,checklist:ListChecks,'square.grid.2x2.fill':Grid2X2,
 magnifyingglass:Search,'chart.xyaxis.line':ChartLine,target:Target,'bell.badge.fill':Bell,'person.crop.circle.fill':UserCircle,'person.2.fill':Users,
 'bubble.left.and.bubble.right.fill':MessagesSquare,'calendar.badge.clock':CalendarClock,'rectangle.split.3x1.fill':Columns3,'gauge.with.dots.needle.67percent':Gauge,
 'chart.bar.fill':ChartColumn,'checkmark.shield.fill':ShieldCheck,'bolt.horizontal.circle.fill':Activity,'text.bubble.fill':MessageSquareText,display:Monitor,
 'clock.badge.checkmark':Clock,'text.quote':Quote,command:Command,sparkles:Sparkles,'rectangle.3.group.fill':LayoutDashboard,'folder.fill':Folder,'line.3.horizontal':Menu,
 'star.fill':Star,'bubble.left.fill':MessageCircle,'heart.fill':Heart,
 'briefcase.fill':Briefcase,'house.fill':House,calendar:Calendar,globe:Globe,'wand.and.stars':WandSparkles}
function PageDialog({source,close,save,remove}:{source:QuickPage;close:()=>void;save:(page:QuickPage)=>void;remove:()=>void}){
 const [name,change]=useState(source.name)
 const [confirm,ask]=useState(false)
 return <Dialog label={source.id?'Edit page':'New page'} onClose={close} className="qa-dialog"
 footer={<>{source.id&&source.id!=='main'&&<button className="danger" onClick={()=>confirm?remove():ask(true)}>{confirm?'Confirm removal':'Remove page'}</button>}
 <button className="secondary" onClick={close}>Cancel</button>
 <button className="primary" disabled={!name.trim()} onClick={()=>save({...source,id:source.id||crypto.randomUUID(),name:name.trim()})}>Save page</button></>}>
 <div className="qa-form"><label>Page name<input maxLength={60} value={name} onChange={e=>change(e.target.value)} data-focus/></label>
 {confirm && <p>Actions on this page will move to your first page.</p>}</div></Dialog>
}

// Renaming a routine or repairing a later step must not replay a completed
// send. Only reuse progress for the same account and the same completed steps.
function sameSteps(before:QuickStep[]=[],after:QuickStep[]=[],completed?:number){
 return JSON.stringify(before.slice(0,completed))===JSON.stringify(after.slice(0,completed))
}

export function QuickActions({bot}:{bot:Bot}){
 const board=useHQ(s=>s.prefs.quickBoard)
 const chosen=useHQ(s=>s.prefs.quickPage)
 const online=useHQ(s=>s.status==='online')
 const readOnly=useHQ(s=>s.host?.readOnly)
 const gatewayId=useHQ(s=>s.host?.gatewayId)
 const nativeId=useHQ(s=>s.quickNativeGateway)
 const routines=useHQ(s=>s.quickRoutines)
 const runningRoutine=Object.values(routines||{}).some(r=>r.running)
 const [searching,search]=useState(false)
 const page=board.pages.find(p=>p.id===chosen)??board.pages[0]
 const [gallery,browse]=useState(false),[editor,edit]=useState<QuickAction>()
 const [pages,manage]=useState<QuickPage>()
 const [arrange,arranging]=useState(false)
 const [review,check]=useState<QuickAction>()
 const [expanded,expand]=useState<string>()
 const details=board.tiles.find(a=>a.id===expanded)
 useHQ(s=>s.bots)
 const [ask,asking]=useState<QuickAction>()
 const [feedback,say]=useState<Record<string,string[]>>({})
 const [running,track]=useState('')
 const [removed,undo]=useState<{action:QuickAction;at:number}>()
 const [tick,bump]=useState(0)
 const [query,filter]=useState('')
 const owner=useRef<AbortController|undefined>(undefined)
 useEffect(()=>()=>owner.current?.abort(),[bot.id,page.id])
 const progressFor=(a:QuickAction)=>{
   const routine=routines?.[a.id]
   return routine&&a.gatewayId===routine.action.gatewayId&&sameSteps(routine.action.steps,a.steps,
     !routine.finished&&routine.lines.length?routine.lines.length:undefined)?routine:undefined
 }
 const completed=(a:QuickAction)=>{
   const routine=progressFor(a)
   return routine&&!routine.finished?routine.lines:[]
 }
 const drag=useRef('')
 const refresh=()=>bump(n=>n+1)
 useEffect(()=>{
   if(!online)return
   const id=window.setInterval(()=>{if(!windowHidden()&&document.hasFocus())refresh()},40000)
   window.addEventListener('focus',refresh)
   return ()=>{clearInterval(id);window.removeEventListener('focus',refresh)}
 },[online])
 const rows=quickRows(board,page.id,arrange||!!query,gatewayId,nativeId).filter(item=>(item.name+' '+tag(item)+' '+(item.bot||'')).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
 const write=(next:QuickBoard,pageId=page.id)=>{
   if(board!==get().prefs.quickBoard){toast('The page changed on another device. Review the current actions.');return false}
   pref({quickBoard:next,quickPage:pageId})
   return true
 }
 function save(action:QuickAction){
   const found=board.tiles.findIndex(t=>t.id===action.id)
   if(editor && found>=0 && editor.id===action.id && JSON.stringify(editor)!==JSON.stringify(board.tiles[found]))return toast('This action changed. Close and edit the latest version.')
   if(write({...board,tiles:found>=0?board.tiles.with(found,action):[...board.tiles,action]},quickPageOf(board,action)))edit(undefined)
 }
 function move(source:string,target:string){write(reposition(board,source,target))}
 function remove(a:QuickAction){
   undo({at:board.tiles.indexOf(a),action:a})
   write({...board,tiles:board.tiles.filter(t=>t.id!==a.id)})
 }
 async function run(a:QuickAction,message?:ReviewedMessage){
  if(owner.current||Object.values(get().quickRoutines||{}).some(r=>r.running))return
  const original=get().prefs.quickBoard.tiles.find(t=>t.id===a.id)
  check(undefined)
  const botShortcut=original?.kind==='bot-card'&&['new-chat','memo','talk'].includes(a.kind)&&original.bot===a.bot
  if(!original || !botShortcut&&JSON.stringify(original)!==JSON.stringify(a))return toast('This action changed. Review the latest version.')
  const controller=new AbortController()
  owner.current=controller
  track(a.id)
  const lines=[...completed(a)]
  const report=(values:string[])=>say(prev=>({...prev,[a.id]:values}))
  const record=(result?:string,finished=false)=>{
    if(a.kind==='routine')recordRoutine(a,lines,result,finished)
    else report(result?[result]:[])
  }
  record()
  try{
   const result=await launchAction(a,bot.id,values=>{lines.splice(0,lines.length,...values);record()},
    {original,message,completed:lines,signal:controller.signal})
   if(result)record(result,true)
   refresh()
  }catch(e){record(errorText(e))}
  finally{owner.current=undefined;track('')}
 }
 function launch(a:QuickAction){
  if(unavailable(a)||owner.current||runningRoutine)return
  if(a.kind==='add-task')expand(a.id)
  else if(a.kind==='quick-ask')asking(a)
  else if(a.kind==='search')search(true)
  else if(reviewRequired(a))check(a)
  else void run(a)
 }
 const show=(id:string)=>{pref({quickPage:id});filter('')}
 const activity=[...rows,details].some(a=>a&&reportsActivity(a)&&!unavailable(a)&&
   (details===a||favoriteSize(a)!=='mini'))
 return <ActivityProvider profile={bot.id} enabled={activity} tick={tick}>
 <div className="quick-actions">
 <div className="qa-toolbar">
  <div className="qa-pages" role="group" aria-label="Favorites pages">
  {board.pages.map(p=><button key={p.id} aria-pressed={page.id===p.id} className="secondary" onClick={()=>show(p.id)}>{p.name}</button>)}
  <Button icon={Plus} label="New page" plain onClick={()=>manage({id:'',name:''})}/>
  <Button icon={Pencil} label="Edit page" plain onClick={()=>manage(page)}/>
  </div>
  <div className="qa-buttons">
   <Button icon={RefreshCw} data-page-refresh label="Refresh cards" plain onClick={refresh}/>
   <button className="secondary" aria-pressed={arrange} onClick={()=>arranging(!arrange)}>{arrange?'Done':'Arrange'}</button>
   <button className="primary" onClick={()=>browse(true)}><Plus size={15}/> Add action</button>
  </div>
 </div>
 {board.tiles.length>5&&<input type="search" value={query} aria-label="Filter Favorites" onChange={e=>filter(e.target.value)} placeholder="Filter this page"/>}
 {!online && <p role="status">Offline · Reconnect for live updates.</p>}
 {removed&&<div className="qa-buttons" role="status">Removed {removed.action.name}<button className="link" onClick={()=>{
   if(!board.tiles.some(t=>t.id===removed.action.id))write({...board,tiles:board.tiles.toSpliced(removed.at,0,removed.action)})
   undo(undefined)
 }}>Undo</button></div>}
 {!rows.length&&!query&&<div className="qa-empty">
  <Star size={30} data-hq-tone={placeTone('favorites')}/><h3>Add to Favorites</h3>
  <p>Choose a starter set or add a single action for {bot.name}.</p>
  <button className="secondary" onClick={()=>browse(true)}>Browse actions</button>
 </div>}
 {!rows.length&&query&&<p>No matching actions on this page.</p>}
 <div className="qa-grid">
 {rows.map((a,i)=>{
   const problem=unavailable(a),live=liveKinds.has(a.kind)
   const Icon=Object.hasOwn(icons,a.symbol)?icons[a.symbol]:Zap
   const size=a.kind==='section'?'section':favoriteSize(a)
   const runState=a.kind==='routine'?progressFor(a):undefined
   const hints=runState?[...runState.lines,...(runState.result?[runState.result]:[])]:feedback[a.id]
   return <article className="qa-card" data-size={size} data-color={a.color} key={a.id} aria-label={a.name} draggable={arrange}
     onDragStart={e=>{drag.current=a.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',a.name)}}
     onDragOver={e=>{if(arrange && drag.current)e.preventDefault()}}
     onDrop={e=>{if(arrange&&drag.current){e.preventDefault();move(drag.current,a.id);drag.current=''}}}
     onDragEnd={()=>{drag.current=''}}>
     <div className="qa-card-head">
      {a.kind==='section'&&!problem?<button className="qa-launch" aria-expanded={!a.collapsed} onClick={()=>save({...a,collapsed:!a.collapsed})}>{a.collapsed?<ChevronRight size={15}/>:<ChevronDown size={15}/>} {a.name}</button>
      :live && size!=='mini'?<h3><Icon size={17}/>{a.name}</h3>:<button className="qa-launch" disabled={!!problem||!!running||runningRoutine||readOnly&&reviewRequired(a)}
      onClick={()=>live?expand(a.id):launch(a)}><Icon size={19}/>{a.name}</button>}
      <Button icon={Pencil} label={'Edit '+a.name} plain size={14} onClick={()=>edit(a)}/>
     </div>
     {arrange && <div className="qa-buttons">
      <Button plain icon={ArrowLeft} label={'Move '+a.name+' earlier'} disabled={!i} onClick={()=>move(a.id,rows[i-1].id)}/>
      <Button plain icon={ArrowRight} label={'Move '+a.name+' later'} disabled={i===rows.length-1} onClick={()=>move(a.id,rows[i+1].id)}/>
      <Button plain icon={Copy} label={'Duplicate '+a.name} onClick={()=>save({...a,name:a.name+' copy',id:crypto.randomUUID()})}/>
      <Button plain icon={Trash2} label={'Remove '+a.name} onClick={()=>remove(a)}/>
     </div>}
     {problem?<small role="status">{problem}</small>:live&&size!=='mini'?<LiveCards a={a} tick={tick} refresh={refresh} launch={launch}/>:
       size!=='section'&&size!=='mini'&&<small>{[a.name!==tag(a)?tag(a):'',a.bot?'@'+a.bot:'',a.folderName,a.jobName,a.kind==='page'?a.pageName||a.page:a.kind==='search'?'All chats':a.projectName,a.steps?.length?a.steps.length+' steps':''].filter(Boolean).join(' · ')}</small>}
     {running===a.id && <small role="status">Working…</small>}
     {running===a.id&&a.kind==='routine'&&<button className="secondary" onClick={()=>owner.current?.abort()}>Stop routine</button>}
     {!!hints?.length && <div role="status">{hints.map((line,i)=><p key={i}>{line}</p>)}</div>}
   </article>
 })}
 </div>
 {gallery&&<Gallery profile={bot.id} page={page.id} edit={a=>{browse(false);edit(a)}} close={()=>browse(false)}
 add={tiles=>{write({...board,tiles:[...board.tiles,...tiles]});browse(false)}}/>}
 {pages&&<PageDialog source={pages} close={()=>manage(undefined)}
  save={p=>{write({...board,pages:pages.id?board.pages.map(v=>v.id===p.id?p:v):[...board.pages,p]},p.id);manage(undefined);filter('')}}
  remove={()=>{write(removePage(board,pages.id),'main');manage(undefined)}}/>}
 {editor&&<ActionEditor source={editor} save={save} close={()=>edit(undefined)}/>}
 {review&&<Review action={review} completed={completed(review).length} run={message=>void run(review,message)} close={()=>check(undefined)}/>}
 {searching&&<ChatSearch close={()=>search(false)}/>}
 {details&&<Dialog label={details.name} className="qa-dialog" onClose={()=>expand(undefined)} header><div className="dialog-body qa-form">
 {unavailable(details)?<small role="status">{unavailable(details)}</small>:details.kind==='add-task'?<TaskCard a={details} tick={tick} refresh={refresh} close={()=>{expand(undefined);toast('Task added.')}}/>:<LiveCards a={details} tick={tick} refresh={refresh} launch={a=>{expand(undefined);launch(a)}}/>}
 </div></Dialog>}
 {ask&&<Ask a={ask} close={()=>asking(undefined)}/>}
 </div></ActivityProvider>
}

function ChatSearch({close}:{close:()=>void}){
 const body=useRef<HTMLDivElement>(null)
 useEffect(()=>{body.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()},[])
 return <Dialog label="Search all chats" className="qa-dialog qa-search" onClose={close} header>
  <div className="dialog-body" ref={body}><AllChats/></div>
 </Dialog>
}
