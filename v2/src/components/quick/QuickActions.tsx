import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import {usePluginPages} from '../../pluginPages'
import {pageName,pagePlace} from './pages'
import {isPluginPage} from '../../shared/pluginPages'
import { windowHidden } from '../../windowVisibility'
import { placeTone } from '../../icons/catalog'
import {useCallback,useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Star,Zap,ChevronDown,ChevronRight,Copy,LayoutTemplate,MoreHorizontal,Pencil,Plus,RefreshCw,Rows3,Sparkles,Trash2} from 'lucide-react'
import {Choices} from './FavoriteFields'
import {pageSymbols,workIcons} from '../WorkSymbols'
import {get,pref,toast,useHQ} from '../../store'
import {createAction,duplicateAction,moveToPage,quickPageOf,quickRows,reposition,verifiedLink,removePage,resizeAction,shortenAction,tag,liveKinds,type QuickAction,type QuickBoard,type QuickPage,type QuickStep} from '../../shared/quickActions'
import {errorText} from '../../shared/identity'
import type {Bot} from '../../shared/types'
import {canShowFace,fromOtherGateway,pageBeside,pageNameOf,reorderPage,searchFavorites} from '../../shared/favoriteBoard'
import {anchor,Button,Dialog,keyboardContext,Menu,menuGroups,type MenuPoint} from '../ui'
import {GroupFace} from '../Sidebar'
import {cardMenu} from './cardMenu'
import {openCard} from './openCard'
import {AllChats} from '../ChatDirectory'
import {Review} from './Review'
import {ActivityProvider,reportsActivity} from './Activity'
import {favoriteSize,gatewayIssue,type ReviewedMessage} from './targets'
import {TaskCard} from './TaskCard'
import {LimitsCard} from './LimitsCard'
import {useUsageProfile} from '../useUsage'
import {LiveCards} from './LiveCards'
import {ActionEditor} from './ActionEditor'
import {CardCorner} from './CardCorner'
import {CustomTile} from './CustomTile'
import {Gallery,StarterLayouts} from './Gallery'
import {useGatewayWorld} from './gatewayWorld'
import {useFavoriteKeys} from './useFavoriteKeys'
import {Ask} from './Ask'
import {missingHere,showFound,unavailable,reviewRequired,launchAction,recordRoutine} from './launch'
import './quick.css'

function PageDialog({source,close,save,remove}:{source:QuickPage;close:()=>void;save:(page:QuickPage)=>void;remove:()=>void}){
 const [name,change]=useState(source.name)
 const [symbol,pick]=useState(source.symbol)
 const [confirm,ask]=useState(false)
 return <Dialog label={source.id?uiText("Edit page"):uiText("New page")} onClose={close} className="qa-dialog"
 footer={<>{source.id&&source.id!=='main'&&<button className="danger" onClick={()=>confirm?remove():ask(true)}>{confirm?uiText("Confirm removal"):uiText("Remove page")}</button>}
 <button className="secondary" onClick={close}>{uiText("Cancel")}</button>
 <button className="primary" disabled={!name.trim()} onClick={()=>save({...source,symbol:symbol||undefined,id:source.id||crypto.randomUUID(),name:name.trim()})}>{uiText("Save page")}</button></>}>
 <div className="qa-form"><label>Page name<input maxLength={60} value={name} onChange={e=>change(e.target.value)} data-focus/></label>
 <Choices label={uiText("Page symbol")} value={symbol} items={pageSymbols} empty={uiText("None")} change={pick}/>
 {confirm && <p>{uiText("Actions on this page will move to your first page.")}</p>}</div></Dialog>
}

// Renaming a routine or repairing a later step must not replay a completed
// send. Only reuse progress for the same account and the same completed steps.
function sameSteps(before:QuickStep[]=[],after:QuickStep[]=[],completed?:number){
 return JSON.stringify(before.slice(0,completed))===JSON.stringify(after.slice(0,completed))
}

// Cards of other gateways stay visible until this Mac says otherwise. The choice is not synced, as on the iPhone.
const gatewayOnlyKey='hq.quickActions.hideOtherGateways'
function readGatewayOnly(){try{return localStorage.getItem(gatewayOnlyKey)==='true'}catch{return false}}

export function QuickActions({bot,protect}:{bot:Bot;protect:(kind?:string)=>void}){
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
 const [gallery,browse]=useState<'all'|'layouts'|'custom'>(),[editor,edit]=useState<QuickAction>()
 const [pages,manage]=useState<QuickPage>()
 const [arrange,arranging]=useState(false)
 const [review,check]=useState<QuickAction>()
 const [expanded,expand]=useState<string>()
 const details=board.tiles.find(a=>a.id===expanded)
 const bots=useHQ(s=>s.bots)
 const [ask,asking]=useState<QuickAction>()
 const [feedback,say]=useState<Record<string,string[]>>({})
 const [running,track]=useState('')
 // Undo takes back only its own change, so a card edited or synced since stays as it is.
 const [undoable,undo]=useState<{text:string;added:string[];removed:{action:QuickAction;at:number}[]}>()
 const [gatewayOnly,only]=useState(readGatewayOnly)
 const [menu,showMenu]=useState<{page?:string;at:MenuPoint}>()
 const [sizing,resizing]=useState<QuickAction>()
 const corner=useRef(false)
 const draggedPage=useRef('')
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
 const subtitle=(a:QuickAction)=>[bots.find(b=>b.id===a.bot)?.name,a.folderName,a.jobName,a.pageName,a.projectName,a.sessionTitle,a.roomName,a.goalName,a.taskViewName,
  a.command,a.boardName,a.columnStatus,a.dashboardPageName,a.kind==='usage'?(a.days??7)+' days':'',verifiedLink(a.url)].filter(Boolean).join(' ')
 const term=query.trim()
 const everyCard=term?searchFavorites(board,term,subtitle):quickRows(board,page.id,arrange,gatewayId,nativeId)
 const world=useGatewayWorld(gatewayOnly&&online,everyCard,tick)
 const rows=gatewayOnly&&!arrange?everyCard.filter(a=>!fromOtherGateway(a,gatewayId,nativeId,item=>missingHere(item,world))):everyCard
 const foundIds=term?rows.map(a=>a.id):[]
 const foundKey=foundIds.join('\n')
 useEffect(()=>{
   // A card that is running stays allowed to finish after the search changes.
   showFound([...foundKey?foundKey.split('\n'):[],...running?[running]:[]])
   return ()=>showFound([])
 },[foundKey,running])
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
   if(write({...board,tiles:board.tiles.filter(t=>t.id!==a.id)}))
     undo({text:uiText('Removed %@').replace('%@',()=>a.name),added:[],removed:[{at:board.tiles.indexOf(a),action:a}]})
 }
 function takeBack(){
   if(!undoable)return
   const tiles=board.tiles.filter(t=>!undoable.added.includes(t.id))
   for(const {at,action} of undoable.removed)if(!tiles.some(t=>t.id===action.id))tiles.splice(at,0,action)
   write({...board,tiles})
   undo(undefined)
 }
 function addLayout(cards:QuickAction[],replace:boolean){
   const old=replace?board.tiles.flatMap((action,at)=>quickPageOf(board,action)===page.id?[{action,at}]:[]):[]
   const gone=new Set(old.map(({action})=>action.id))
   if(write({...board,tiles:[...board.tiles.filter(t=>!gone.has(t.id)),...cards]}))
     undo({text:uiText('Added layout'),added:cards.map(a=>a.id),removed:old})
   browse(undefined)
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
 const [options,choose]=useState<{id:string;at:MenuPoint}>()
 const picked=!arrange&&options?rows.find(a=>a.id===options.id):undefined
 const closeMenu=useCallback(()=>choose(undefined),[])
 function context(e:React.MouseEvent<HTMLElement>,a:QuickAction){
  // Text fields, links and selected words keep the Mac's own menu.
  if(arrange||e.defaultPrevented||(e.target as Element).closest('input,textarea,select,[contenteditable],a[href]'))return
  const words=getSelection()
  if(words?.toString()&&words.containsNode(e.currentTarget,true))return
  e.preventDefault()
  choose({id:a.id,at:{x:e.clientX,y:e.clientY}})
 }
 const change=(a:QuickAction)=>write({...board,tiles:board.tiles.map(t=>t.id===a.id?a:t)})
 const open=(a:QuickAction)=>void openCard(a).then(done=>{
   if(done)return
   if(a.kind==='limits')expand(a.id)
   else launch(a)
 }).catch(toast)
 const show=(id:string)=>{pref({quickPage:id});filter('')}
 const actionable=rows.filter(a=>a.kind!=='section')
 const field=useRef<HTMLInputElement>(null)
 useFavoriteKeys({
   add:()=>browse('all'),
   search:()=>{field.current?.focus();field.current?.select()},
   run:at=>{
     const a=arrange?undefined:actionable[at]
     if(!a)return
     const problem=unavailable(a)
     if(problem)toast(problem)
     else open(a)
   },
 })
 const pageMenu=(id:string)=>{
   const found=board.pages.find(p=>p.id===id)
   if(!found)return []
   const [left,right]=[pageBeside(board,id,-1),pageBeside(board,id,1)]
   return menuGroups(
     [{label:uiText('Edit page'),icon:Pencil,action:()=>manage(found)}],
     [...left?[{label:uiText('Move Left'),icon:ArrowLeft,action:()=>void write(reorderPage(board,id,left))}]:[],
      ...right?[{label:uiText('Move Right'),icon:ArrowRight,action:()=>void write(reorderPage(board,id,right))}]:[]])
 }
 const pageOptions=menuGroups(
   [...get().host?.readOnly?[]:[{label:uiText('Build Custom Tile…'),icon:Sparkles,action:()=>browse('custom')}],
    {label:uiText('Starter Layouts…'),icon:LayoutTemplate,action:()=>browse('layouts')},
    {label:uiText('New page'),icon:Plus,action:()=>manage({id:'',name:''})},
    {label:uiText('Add Section Header'),icon:Rows3,action:()=>edit({...createAction('section',page.id,bot.id),gatewayId})}],
   [{label:uiText('This Gateway Only'),choice:'checkbox',checked:gatewayOnly,action:()=>{
     only(!gatewayOnly)
     try{localStorage.setItem(gatewayOnlyKey,String(!gatewayOnly))}catch{/* It still applies until this page closes. */}
   }}])
 const usage=useUsageProfile(bot.id)
 usePluginPages(rows.some(a=>isPluginPage(a.page??'')))
 const hasLimits=online&&rows.some(a=>a.kind==='limits'&&!unavailable(a))
 // Share one refresh across duplicate cards and the sidebar. Ordinary Favorites
 // ticks should not ask the gateway for a new plan reading every 40 seconds.
 useEffect(()=>{
   if(!hasLimits||usage.catalog.pending)return
   const {at,loading}=usage.catalog.snapshot()
   if(at&&!loading&&Date.now()-at>=300_000)usage.refresh()
 },[tick,hasLimits,usage])
 const refreshCards=()=>{
   if(hasLimits)usage.refresh(true)
   refresh()
 }
 const activity=gallery==='all'||[...rows,details].some(a=>a&&reportsActivity(a)&&!unavailable(a)&&
   (details===a||favoriteSize(a)!=='mini'))
 return <ActivityProvider profile={bot.id} enabled={activity} tick={tick}>
 <div className="quick-actions">
 <div className="qa-toolbar">
  <div className="qa-pages" role="group" aria-label={uiText("Favorites pages")}>
  {board.pages.map(p=>{
    const Icon=p.symbol&&workIcons.get(p.symbol)
    return <button key={p.id} aria-pressed={!term&&page.id===p.id} className="secondary" onClick={()=>show(p.id)}
      onContextMenu={e=>{e.preventDefault();showMenu({page:p.id,at:{x:e.clientX,y:e.clientY}})}} onKeyDown={keyboardContext}
      draggable={p.id!=='main'}
      onDragStart={e=>{draggedPage.current=p.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',p.name)}}
      onDragOver={e=>{if(draggedPage.current&&p.id!=='main')e.preventDefault()}}
      onDrop={e=>{
        const id=draggedPage.current
        draggedPage.current=''
        if(!id||p.id==='main')return
        e.preventDefault()
        if(id!==p.id)write(reorderPage(board,id,p.id))
      }}
      onDragEnd={()=>{draggedPage.current=''}}>
      {Icon&&<Icon size={15} aria-hidden="true"/>}{p.name}
    </button>
  })}
  <Button icon={Plus} label={uiText("New page")} plain onClick={()=>manage({id:'',name:''})}/>
  <Button icon={Pencil} label={uiText("Edit page")} plain onClick={()=>manage(page)}/>
  </div>
  <div className="qa-buttons">
   <Button icon={RefreshCw} data-page-refresh label={uiText("Refresh cards")} plain onClick={refreshCards}/>
   <button className="secondary" aria-pressed={arrange} onClick={()=>arranging(!arrange)}>{arrange?uiText("Done"):'Arrange'}</button>
   <button className="primary" aria-keyshortcuts="Meta+D" onClick={()=>browse('all')}><Plus size={15}/> Add action</button>
   <Button icon={MoreHorizontal} label={uiText("Favorites Options")} plain aria-haspopup="menu" onClick={e=>showMenu(menu?undefined:{at:anchor(e,false,true)})}/>
  </div>
 </div>
 {(!!board.tiles.length||!!query)&&<input type="search" ref={field} value={query} aria-label={uiText("Search Favorites")} onChange={e=>filter(e.target.value)} placeholder={uiText("Search Favorites")}/>}
 {!online && <p role="status">{uiText("Offline · Reconnect for live updates.")}</p>}
 {undoable&&<div className="qa-buttons" role="status">{undoable.text}<button className="link" onClick={takeBack}>{uiText("Undo")}</button></div>}
 {!term&&rows.length<everyCard.length&&<div className="qa-buttons" role="status"><small>{uiText("Cards for other gateways are hidden.")}</small>
  <button className="link" onClick={()=>{only(false);try{localStorage.setItem(gatewayOnlyKey,'false')}catch{/* As above. */}}}>{uiText("Show all cards")}</button></div>}
 {!everyCard.length&&!term&&<div className="qa-empty">
  <Star size={30} data-hq-tone={placeTone('favorites')}/><h3>{uiText("Add to Favorites")}</h3>
  <p>Choose a starter layout or add a single action for {bot.name}.</p>
  <button className="secondary" onClick={()=>browse('all')}>{uiText("Browse actions")}</button>
 </div>}
 {!rows.length&&!!term&&<p role="status">{uiText("No Favorites match “%@”.").replace('%@',()=>term)}</p>}
 <div className="qa-grid">
 {rows.map((card,i)=>{
   const a=sizing?.id===card.id?sizing:card
   const slot=arrange?-1:actionable.indexOf(card)
   const face=a.showAvatar&&canShowFace(a)&&!gatewayIssue(a,gatewayId,nativeId)&&bots.find(b=>b.id===a.bot&&!b.members)
   const problem=unavailable(a),live=liveKinds.has(a.kind)
   const Icon=workIcons.get(a.symbol)??Zap
   const size=a.kind==='section'?'section':favoriteSize(a)
   const runState=a.kind==='routine'?progressFor(a):undefined
   const hints=runState?[...runState.lines,...(runState.result?[runState.result]:[])]:feedback[a.id]
   return <article className="qa-card" data-size={size} data-short={!live&&a.short||undefined} data-color={a.color} key={a.id} aria-label={a.name} aria-keyshortcuts={slot>=0&&slot<9?'Alt+Meta+'+(slot+1):undefined} draggable={arrange&&!term}
     onContextMenu={e=>context(e,a)} onKeyDown={keyboardContext}
     onDragStart={e=>{
       if(corner.current)return e.preventDefault()
       drag.current=a.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',a.name)}}
     onDragOver={e=>{if(arrange && drag.current)e.preventDefault()}}
     onDrop={e=>{if(arrange&&drag.current){e.preventDefault();move(drag.current,a.id);drag.current=''}}}
     onDragEnd={()=>{drag.current=''}}>
     <div className="qa-card-head">
      {a.kind==='section'&&!problem?<button className="qa-launch" aria-expanded={!a.collapsed} onClick={()=>save({...a,collapsed:!a.collapsed})}>{a.collapsed?<ChevronRight size={15}/>:<ChevronDown size={15}/>} {a.name}</button>
      :live && (size!=='mini'||a.kind==='limits')?<h3><Icon size={17}/>{a.name}</h3>:<button className="qa-launch" disabled={!!problem||!!running||runningRoutine||readOnly&&reviewRequired(a)}
      onClick={()=>live?expand(a.id):launch(a)}>{face?<GroupFace bot={face} size={22}/>:<Icon size={19}/>}{a.name}</button>}
      <Button icon={Pencil} label={'Edit '+a.name} plain size={14} onClick={()=>edit(a)}/>
     </div>
     {arrange && <div className="qa-buttons">
      <Button plain icon={ArrowLeft} label={'Move '+a.name+' earlier'} disabled={!i||!!term} onClick={()=>move(a.id,rows[i-1].id)}/>
      <Button plain icon={ArrowRight} label={'Move '+a.name+' later'} disabled={i===rows.length-1||!!term} onClick={()=>move(a.id,rows[i+1].id)}/>
      <Button plain icon={Copy} label={'Duplicate '+a.name} onClick={()=>write(duplicateAction(board,a.id))}/>
      <Button plain icon={Trash2} label={'Remove '+a.name} onClick={()=>remove(a)}/>
     </div>}
     {arrange&&a.kind!=='section'&&!a.unreadable&&<CardCorner a={card} held={corner} preview={resizing} save={change}/>}
     {!!term&&board.pages.length>1&&<small>{uiText('On %@').replace('%@',()=>pageNameOf(board,a))}</small>}
     {problem?<small role="status">{errorWords(problem)}</small>:a.kind==='limits'?<LimitsCard key={bot.id} bot={bot} action={a} open={()=>expand(a.id)}/>:live&&size!=='mini'?<LiveCards a={a} tick={tick} refresh={refresh} launch={launch}/>:
       size!=='section'&&size!=='mini'&&!a.short&&<small>{[a.name!==tag(a)?tag(a):'',a.bot?'@'+a.bot:'',a.folderName,a.jobName,a.kind==='page'?a.pageName||a.page&&pageName(pagePlace(a.page)):a.kind==='search'?'All chats':a.projectName,a.steps?.length?a.steps.length+' steps':''].filter(Boolean).join(' · ')}</small>}
     {running===a.id && <small role="status">{uiText("Working…")}</small>}
     {running===a.id&&a.kind==='routine'&&<button className="secondary" onClick={()=>owner.current?.abort()}>{uiText("Stop routine")}</button>}
     {!!hints?.length && <div role="status">{hints.map((line,i)=><p key={i}>{line}</p>)}</div>}
   </article>
 })}
 </div>
 {picked&&<Menu at={options!.at} close={closeMenu} items={cardMenu(picked,board,{
   open:()=>open(picked),toggle:()=>change({...picked,collapsed:picked.collapsed?undefined:true}),
   resize:size=>change(resizeAction(picked,size)),shorten:short=>change(shortenAction(picked,short)),
   edit:()=>edit(picked),duplicate:()=>write(duplicateAction(board,picked.id)),
   move:id=>write(moveToPage(board,picked.id,id)),remove:()=>remove(picked)},
   !unavailable(picked)&&!running&&!runningRoutine)}/>}
 {menu&&<Menu at={menu.at} close={()=>showMenu(undefined)} items={menu.page?pageMenu(menu.page):pageOptions}/>}
 {gallery==='all'&&<Gallery bot={bot} page={page.id} pins={board.tiles.flatMap(t=>t.kind==='dashboard-tile'&&t.pin?[t.pin]:[])}
  edit={a=>{browse(undefined);edit(a)}} close={()=>browse(undefined)} custom={()=>browse('custom')} addLayout={addLayout}
  add={a=>{if(write({...board,tiles:[...board.tiles,a]}))toast(uiText('Added %@').replace('%@',()=>a.name));browse(undefined)}}/>}
 {gallery==='layouts'&&<StarterLayouts bot={bot} page={page.id} addLayout={addLayout} close={()=>browse(undefined)}/>}
 {gallery==='custom'&&<CustomTile bot={bot} page={page.id} protect={protect} close={()=>browse(undefined)}/>}
 {pages&&<PageDialog source={pages} close={()=>manage(undefined)}
  save={p=>{write({...board,pages:pages.id?board.pages.map(v=>v.id===p.id?p:v):[...board.pages,p]},p.id);manage(undefined);filter('')}}
  remove={()=>{write(removePage(board,pages.id),'main');manage(undefined)}}/>}
 {editor&&<ActionEditor source={editor} save={save} close={()=>edit(undefined)}/>}
 {review&&<Review action={review} completed={completed(review).length} run={message=>void run(review,message)} close={()=>check(undefined)}/>}
 {searching&&<ChatSearch close={()=>search(false)}/>}
 {details&&<Dialog label={details.name} className="qa-dialog" onClose={()=>expand(undefined)} header><div className="dialog-body qa-form">
 {unavailable(details)?<small role="status">{unavailable(details)}</small>:details.kind==='limits'?<LimitsCard key={bot.id} bot={bot} action={details}/>:details.kind==='add-task'?<TaskCard a={details} tick={tick} refresh={refresh} close={()=>expand(undefined)}/>:<LiveCards a={details} tick={tick} refresh={refresh} launch={a=>{expand(undefined);launch(a)}}/>}
 </div></Dialog>}
 {ask&&<Ask a={ask} close={()=>asking(undefined)}/>}
 </div></ActivityProvider>
}

function ChatSearch({close}:{close:()=>void}){
 const body=useRef<HTMLDivElement>(null)
 useEffect(()=>{body.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()},[])
 return <Dialog label={uiText("Search all chats")} className="qa-dialog qa-search" onClose={close} header>
  <div className="dialog-body" ref={body}><AllChats/></div>
 </Dialog>
}
