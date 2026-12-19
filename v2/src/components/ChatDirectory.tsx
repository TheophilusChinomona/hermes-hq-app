import { threadList } from '../threadViews'
import { MutedBot } from './BotMute'
import { draftInList, listDraftTitle } from '../sessionMetadata'
import {ProjectReview} from './ProjectReview'
import { ProjectIconButton } from './ProjectIconPicker'
import {orderedGroups,useSessionFilters,sessionFolder,sessionOrder,statusOf,details,metrics} from './SessionView'
import {useChatMenu} from './SessionMenu'
import { ChatColor, ProjectLook } from './SessionMarks'
import {archivedPage,sessionIndex,sessionPage} from '../sessionPage'
import {searchRank,sessionMatchesText} from '../shared/sessionSearch'
import {primaryChat,visibleSource,mergeSession,ordinaryChat,sessionOrderKey} from '../shared/sessionVisibility'
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {LoaderCircle,BellOff,Pin,PinOff,Check,Undo2,ChevronLeft,ChevronDown,MessageSquare,Plus,RefreshCw,Search,Star} from 'lucide-react'
import type {ProjectInfo} from '../../vendor/hermes/gateway-contract.generated'
import {record,string,keyFor,storedId,millis} from '../shared/identity'
import {cleanPreviewText} from '../hq/bot-preview'
import {short} from '../shared/messages'
import {projectAutoDone,projectConversations,projectInRecent,projectKey,treeChats} from '../shared/projectChats'
import {searchText} from '../shared/searchText'
import {stringList} from '../shared/sync'
import type {Bot} from '../shared/types'
import {get,hasUnread,openAgent,pref,selectBot,set,startDraft,toast,toggle,useHQ} from '../store'
import {sessionListMarks,changeSession,type SessionRow} from '../sessionActions'
import {useSessionChanges} from '../sessionChanges'
import {keyboardContext,Button,Feedback,highlightMatch,Row,Section,Select,useResource} from './ui'
import {Face,faceSize} from './Face'
import {shortcutAction,useAttention} from './BotChats'
import { collect, projectBotChoice, useDirectory, useProfileResults } from './sessionDirectory'

// Keep the rows and scroll extent through a refresh, but never reuse a
// different gateway, project, filter or set of message search hits.
function useDirectoryPage<T>(load:()=>Promise<T>,scope:unknown[],refresh:unknown[]){
 const key=JSON.stringify(scope)
 const page=useResource(async()=>({key,data:await load()}),[key,...refresh],true)
 const value=page.value?.key===key?page.value.data:undefined
 return {...page,value,loading:page.loading&&!value}
}
function Query({q,change,refresh,hint,submit}:{q:string;change:(s:string)=>void;refresh:()=>void;hint:string;submit?:()=>void}){
 return <div className="library-search"><label className="search-field">
  <Search size={16}/><input type="search" placeholder={hint} aria-label={hint} value={q} maxLength={200} onChange={e=>change(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&submit){e.preventDefault();submit()}}}/>
 </label><Button plain icon={RefreshCw} data-page-refresh label="Refresh list" size={16} onClick={refresh}/></div>
}
function useSessionDates(){
 const language=useHQ(s=>s.prefs.language)
 const timezone=useHQ(s=>s.prefs.timezone)
 return useMemo(() => {
   const format = (options: Intl.DateTimeFormatOptions) =>
     new Intl.DateTimeFormat(language || undefined, {timeZone: timezone || undefined, ...options})
   return {
     day: new Intl.DateTimeFormat('sv-SE', { timeZone: timezone || undefined }),
     clock: format({timeStyle:'short'}),
     date: format({month:'short', day:'numeric'}),
   }
 }, [language, timezone])
}
function sessionPreview(row: Pick<SessionRow, 'preview' | 'last_reply'>) {
  return short(cleanPreviewText(row.last_reply) || cleanPreviewText(row.preview))
}
export function SessionWorking({label = 'Working'}: {label?: 'Running' | 'Working'}) {
  return <span className="session-working"><LoaderCircle className="spin" size={12} aria-hidden="true"/>{label}</span>
}

export function sessionDetail(row: Pick<SessionRow, 'preview' | 'last_reply'>, title: string, metadata: React.ReactNode) {
  const preview = sessionPreview(row)
  if (!preview || preview === title) return metadata
  return <><span className="session-preview ellipsis">{preview}</span>{metadata}</>
}

export function AllChats({workspace = false}: {workspace?: boolean} = {}){
 const selected=useHQ(s=>workspace&&!s.noChat?s.key:undefined)
 const menu=useChatMenu()
 const {bots,profiles,signature}=useDirectory()
 const [localQuery,writeLocal]=useState('')
 const saved=useHQ(s=>workspace&&s.directoryQuery?.gateway===s.host?.gatewayId?s.directoryQuery?.text:undefined)
 const q=workspace?saved??'':localQuery
 const text=q.trim()
 const claw=useHQ(s=>s.host?.engine==='openclaw')
 const write=(text:string)=>workspace?set({directoryQuery:{gateway:get().host?.gatewayId,text}}):writeLocal(text)
 const [search,find]=useState(q.trim())
 const [filter,choose]=useState('all')
 const [limit,more]=useState(1)
 const {version,pending}=useSessionChanges()
 const needs=useAttention()
 const threads=useHQ(threadList)
 const prefs=useHQ(s=>s.prefs)
 const readOnly=useHQ(s=>s.host?.readOnly)
 const submit=()=>{if(text!==search){find(text);more(1)}}
 useEffect(()=>{
   if(text===search)return
   const timer=setTimeout(submit,180)
   return ()=>clearTimeout(timer)
 },[text,search])
 const sources=prefs.sessionSources
 // Local filters share a page. Refetching it would replace the available folder
 // choices with draft-only rows while a keyboard user opens the next submenu.
 const scope=filter==='pinned'||filter==='unread'||filter==='archived'?filter:'stored'
 const includeRuns=filter==='all'&&!!sources?.runs
 const includeArchive=filter==='all'&&!!sources?.archive
 // The directory filters local titles as the user types. Keep a focused
 // match mounted when the debounced request catches up. OpenClaw returns
 // query-specific snippets in the list itself.
 const listScope=[signature,scope,includeArchive,includeRuns]
 if(!workspace||claw)listScope.push(claw?text:search)
 const list=useProfileResults(profiles,async (profile,signal)=>{
  const rows:SessionRow[]=[]
  let cursor:string|undefined
  let partial=false
  // Keep successful pages even if another session source fails.
  const unavailable:string[]=[]
  let pages=0
  try{
    do{
      const reply=await sessionIndex({profile,scope,query:search||undefined,cursor},includeRuns,signal)
      if(reply.partial)partial=true
      rows.push(...reply.sessions)
      if(cursor&&cursor===reply.next_cursor)throw Error('The session list changed.')
      cursor=reply.next_cursor||undefined
    }while(cursor&&++pages<limit)
  }catch{
    unavailable.push(cursor?'Older chats':'Saved chats')
    cursor=undefined
  }
  signal.throwIfAborted()
  if(scope==='stored'){
    try{
      const live=await window.hq.call('sessions',{profile,scope:'live'})
      rows.push(...live.sessions)
    }catch{ unavailable.push('Live chats') }
  }
  const archivedIds=new Set<string>()
  let archiveCursor:string|undefined
  if(includeArchive)try{
    const present=new Set(rows.map(storedId))
    for(let i=0;i<limit;i++){
      const page=await archivedPage(profile,search,archiveCursor,includeRuns,signal)
      if(page.partial)partial=true
      for(const row of page.sessions){
        const id=storedId(row)
        if(id&&!present.has(id)){archivedIds.add(id);rows.push(row)}
      }
      archiveCursor=page.next_cursor||undefined
      if(!archiveCursor)break
    }
  }catch{
    unavailable.push('Archived chats')
    archiveCursor=undefined
  }
  return {rows,cursor:cursor||archiveCursor,archivedIds,partial,unavailable}
 },listScope,[search,limit,version],text===search)
 // Keep local matches usable while a Bot is still searching message text.
 // OpenClaw includes snippets in its own sessions request.
 const term=!claw&&text===search?search:''
 // Native All Chats search can surface archived results, with Restore as
 // their only action. Respect an explicit choice to exclude that source.
 const includeArchived=filter==='all'&&sources?.archive!==false
 const fullText=useProfileResults(profiles,
   profile=>window.hq.call('searchMessages',{profile,query:term,scope,includeArchived}),
   [signature,term,scope,includeArchived],[version],!!term)
 const hits=fullText.value
 const results=list.value?.results
 const warnings=new Map<string,string[]>()
 for(const [profile,result] of results??[]){
   for(const source of result.unavailable){
     if(!warnings.has(source))warnings.set(source,[])
     warnings.get(source)!.push('@'+profile)
   }
 }
 const p=prefs.sessionPrefs
 const show=details(p)
 const compare=sessionOrder(p)
 const sourceRows=bots.flatMap(bot=>{
   const profile=bot.id,marks=sessionListMarks(profile)
   const rows=new Map<string,SessionRow>()
   for(const row of results?.get(profile)?.rows??[]){
     const sid=storedId(row)
     if(sid&&!pending.some(p=>p.sid===sid&&p.profile===profile))rows.set(sid,mergeSession(rows.get(sid),row))
   }
   const archivedIds=new Set(results?.get(profile)?.archivedIds)
   const excerpts=new Map<string,{excerpt:string; rank:number}>()
   hits?.results.get(profile)?.matches.forEach(({row,excerpt,archived},index)=>{
     const sid=storedId(row)
     if(!sid||pending.some(p=>p.sid===sid&&p.profile===profile))return
     if(archived&&filter!=='archived'){
       if(rows.has(sid)&&!archivedIds.has(sid))return
       archivedIds.add(sid)
     }
     if(!rows.has(sid))rows.set(sid,row)
     if(excerpt)excerpts.set(sid,{excerpt,rank:searchRank(term,excerpt,index)})
   })
   if(filter!=='archived'){
    for(const [key,t] of Object.entries(threads)){
     if(t.profile!==profile||t.branch||t.archived||t.readonly||t.error)continue
     const sid=t.sid??(key===keyFor(profile)?bot.session:key.endsWith('::draft-new')?'draft-new':undefined)
     if(!sid||rows.has(sid)||pending.some(p=>p.sid===sid&&p.profile===profile))continue
     if(!t.running&&!t.prompts.length&&!draftInList(key,t)&&!needs.has(key))continue
     rows.set(sid,{id:sid,session_id:sid,title:(sid==='draft-new'&&listDraftTitle(key))||t.title||'New chat',started_at:t.rows.at(-1)?.time??0,source:t.source||marks[sid]?.source||'gui',message_count:t.rows.length,running:t.running})
    }
    const key=keyFor(profile,'draft-new')
    if(draftInList(key,threads[key])&&!rows.has('draft-new'))rows.set('draft-new',{id:'draft-new',session_id:'draft-new',title:listDraftTitle(key)||'New chat',started_at:null,source:'gui',message_count:0,running:false})
   }
   return [...rows].flatMap(([sid,row])=>{
    const localSource=threads[keyFor(profile,sid)]?.source||marks[sid]?.source
    const origin=ordinaryChat({id:sid,source:localSource})?row:{id:sid,source:localSource}
    if(filter==='all'?!visibleSource(origin,sources):!ordinaryChat(origin))return []
    const archived=filter==='archived'||archivedIds.has(sid)
    const main=primaryChat(row,bot.session,threads[keyFor(profile)]?.sid)
    const key=keyFor(profile,main?undefined:sid),t=threads[key]
    const name=main?'Main chat':row.title||'Untitled chat'
    const unread=main?hasUnread(bot,prefs):row.unread??marks[sid]?.unread
    const pinned=row.pinned??marks[sid]?.pinned
    const waiting=!!t?.prompts.length||needs.has(key)
    const busy=row.running||!!t?.running
    const draft=draftInList(key,t)
    if(!search&&!main&&!waiting&&!draft&&!busy&&['all','week','older'].includes(filter)&&
       !projectInRecent(row,record(p.projectKeep),prefs.projectsInRecent!==false,prefs.projectMembership?.[JSON.stringify([profile,sid])]))return []
    const time=millis(row.last_active_at||row.started_at)
    const age=Date.now()-time
    const hit=excerpts.get(sid)
    const local=!text||sessionMatchesText(row,text,bot.name)||searchText(name).includes(searchText(text))
    if(!local&&!hit)return []
    if(filter==='attention'&&!waiting||filter==='running'&&!busy||filter==='unread'&&!unread||filter==='pinned'&&!pinned||
      filter==='drafts'&&!draft||filter==='week'&&age>7*86400000||filter==='older'&&age<=7*86400000)return []
    return [{name,bot,sid,row,key,main,time,pinned,unread,waiting,busy,draft,archived,
      excerpt:hit?.excerpt,rank:local?-1:hit!.rank}]
   })
 }).sort((a,b)=>a.rank-b.rank||(p.sortBy?compare(a,b):Number(b.waiting)-Number(a.waiting)||Number(b.busy)-Number(a.busy)||Number(!!b.pinned)-Number(!!a.pinned)||b.time-a.time))
 const {filtered:entries,control}=useSessionFilters(sourceRows,list.loading)
 const dates = useSessionDates()
 const today = dates.day.format(Date.now())
 // Subtract a calendar day from the display-zone date, including on DST boundaries.
 const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
 const dateGroup = (time: number) => {
   if (!time || !Number.isFinite(new Date(time).getTime())) return 'Earlier'
   const day = dates.day.format(time)
   return day === today ? 'Today' : day === yesterday ? 'Yesterday' : 'Earlier'
 }
 const groups = new Map<string, typeof entries>()
 for (const chat of entries) {
   const group = prefs.flatSessions || (p.sortBy && (!p.groupBy || p.groupBy === 'date')) ? ''
     : p.groupBy === 'bot' ? chat.bot.id
     : p.groupBy === 'project' ? sessionFolder(chat.row)
     : p.groupBy === 'status' ? statusOf(chat)
     : !workspace ? ''
     : filter === 'archived' ? 'Archived'
     : chat.waiting ? 'Needs you'
     : chat.busy ? 'Working'
     : chat.pinned ? 'Pinned'
     : dateGroup(chat.time)
   if (!groups.has(group)) groups.set(group, [])
   groups.get(group)!.push(chat)
 }
 return <div className="library other-sessions">
  <div className={workspace ? 'sessions-tools' : undefined}>
   {menu.view}
   <Query q={q} change={write} submit={submit} refresh={()=>{list.reload();fullText.reload()}} hint="Search all chats"/>
   <div className="session-filters">
    {!workspace && <span>{entries.length} chats</span>}
    {control}
    <Select label="Filter all chats" value={filter} change={v=>{choose(v);more(1)}} options={[
     ['all','All chats'],['attention','Needs you'],['drafts','Drafts'],['running','Running'],['pinned','Pinned'],['unread','Unread'],
     ['week','Last 7 days'],['older','Earlier'],['archived','Archived']
    ]}/>
   </div>
  </div>
  <div className="directory-list">
   <Feedback {...list}/>
   {!!term&&fullText.pending&&<p role="status" className="session-index-note">Searching messages…</p>}
   {hits&&(hits.failures.length>0||[...hits.results.values()].some(r=>r.partial))&&<p role="status" className="session-index-note">Some Bots couldn’t search message text. You can still search chat titles.</p>}
   {results&&[...results.values()].some(v=>v.partial)&&<p role="status" className="session-index-note">Some Bots only show changes saved on this Mac for this filter.</p>}
   {[...warnings].map(([source,names])=><p key={source} className="session-index-note" role="status">{source} unavailable for {names.join(', ')}. Refresh to try again.</p>)}
   {!!list.value?.failures.length&&<p className="session-index-note">Couldn’t load {list.value.failures.map(id=>'@'+id).join(', ')}. Refresh to try again.</p>}
   {orderedGroups(groups,p).map(({id:group,entries:chats,action}) => <Section key={group} action={action} title={group&&p.groupBy==='bot'?chats[0].bot.name:group}>{chats.map(c=>{
     const visit=async()=>{
       if(c.archived){
         await changeSession(c.bot.id,c.row,'restore');return
       }
       if(c.sid==='draft-new'){startDraft(c.bot.id,'',undefined,workspace);return}
       if(c.unread&&!c.main&&!readOnly&&!c.busy)await changeSession(c.bot.id,c.row,'read').catch(toast)
       await selectBot(c.bot.id, c.main ? undefined : c.sid, false, c.row, workspace)
     }
     const context=c.main||c.sid==='draft-new'?undefined:(e:React.MouseEvent<HTMLButtonElement>)=>menu.open(e,c.bot,{...c.row,pinned:c.pinned,unread:c.unread,running:c.busy},shortcutAction(c.bot,c.sid),c.archived,chats.map(item=>sessionOrderKey(item.bot.id,item.row.id)))
     const word=c.excerpt&&text.split(/\s+/).find(part=>searchText(c.excerpt!).includes(searchText(part)))
     const working=c.busy&&!c.waiting&&!c.archived
     if (workspace) {
       const title = c.main ? c.bot.name : c.name
       const preview = c.excerpt || short(sessionPreview(c.row) ||
         (c.main ? cleanPreviewText(c.bot.preview) : ''))
       const subtitle = [!c.main && c.bot.name, c.draft && 'Draft', c.pinned && group !== 'Pinned' && 'Pinned',
         c.unread && 'Unread', metrics(c.row,p)].filter(Boolean).join(' · ')
       const stamp = c.time && Number.isFinite(new Date(c.time).getTime())
         ? (dates.day.format(c.time) === today ? dates.clock : dates.date).format(c.time) : ''
       const active=!!selected && (selected===c.key || (threads[selected]?.profile===c.bot.id && threads[selected]?.sid===c.sid))
       return <button aria-current={active||undefined} data-archived={c.archived||undefined} onKeyDown={context?keyboardContext:undefined} onContextMenu={context} key={c.key} className="session-conversation" data-unread={c.unread || undefined} disabled={c.archived && readOnly}
         onClick={() => void visit().catch(toast)}>
         {prefs.sessionFaces !== false && <Face bot={c.bot} size={faceSize.inline} still />}
         <span className="session-copy">
           <span className="session-subject ellipsis"><MutedBot profile={c.bot.id}/><ChatColor id={c.row.id}/>{working&&<><SessionWorking/> · </>}{c.archived ? 'Restore ' + title : title}</span>
           {show.includes('updated')&&stamp && <time dateTime={new Date(c.time).toISOString()}>{stamp}</time>}
           <SessionSubtitle chatKey={show.includes('preview') && !c.excerpt && c.draft ? c.key : undefined}
             title={title} detail={subtitle} fallback={show.includes('preview') ? preview : ''} word={word || ''}/>
         </span>
       </button>
     }
     const metadata=[c.bot.name,c.waiting&&'Needs you',c.draft&&'Draft',c.unread&&'Unread',c.pinned&&'Pinned',metrics(c.row,p),show.includes('updated')&&c.time?dates.date.format(c.time):''].filter(Boolean).join(' · ')
     const detail=working?<><SessionWorking/> · {metadata}</>:metadata
     return <Row onContextMenu={context} key={c.key} action={c.archived&&readOnly?undefined:()=>void visit().catch(toast)} detail={show.includes('preview')?c.excerpt?<><span className="session-preview ellipsis">{highlightMatch(c.excerpt,word||'')}</span>{detail}</>:sessionDetail(c.row,c.name,detail):detail}
       right={prefs.sessionFaces===false?<></>:<Face bot={c.bot} size={faceSize.inline}/>}><MutedBot profile={c.bot.id}/><ChatColor id={c.row.id}/>{c.archived?'Restore '+c.name:c.name}</Row>
   })}</Section>)}
   {results&&!list.pending&&!warnings.size&&!list.value?.failures.length&&!entries.length&&text===search&&!fullText.pending&&<p className="session-index-note">No matching chats.</p>}
   {results&&[...results.values()].some(p=>p.cursor)&&<button className="secondary" disabled={list.pending||text!==search} onClick={()=>more(n=>n+1)}>Load older chats</button>}
  </div>
 </div>
}

// Only the draft's own subtitle needs the live text as the user types.
function SessionSubtitle({ chatKey, title, detail, fallback, word }: {
  chatKey?: string; title: string; detail: string; fallback: string; word: string
}) {
  const draft = useHQ(s => chatKey ? s.threads[chatKey]?.draft : undefined)
  const preview = draft ? short(cleanPreviewText(draft)) || fallback : fallback
  const subtitle = [detail, preview !== title && preview].filter(Boolean).join(' · ')
  return subtitle ? <span className="session-summary ellipsis">{highlightMatch(subtitle, word)}</span> : null
}

type Holder={profile:string;item:ProjectInfo}
export function ChatProjects({bot, workspace = false}:{bot:Bot; workspace?:boolean}){
 const active=useHQ(s=>workspace&&!s.noChat?threadList(s)[s.key]:undefined)
 const faces = useHQ(s => workspace && s.prefs.sessionFaces !== false)
 const threads = useHQ(threadList)
 const needs = useAttention()
 const {version} = useSessionChanges()
 const {bots,profiles,signature}=useDirectory()
 const [q,write]=useState('')
 const [key,pick]=useState('')
 const directory=useRef<HTMLDivElement>(null)
 const previous=useRef<{id:string;top:number}|null>(null)
 useLayoutEffect(()=>{
   if(key||!directory.current||!previous.current)return
   const {id,top}=previous.current
   previous.current=null
   directory.current.scrollTop=top
   const row=directory.current.querySelector<HTMLButtonElement>('[data-project="'+CSS.escape(id)+'"] > .row')
   row?.focus({preventScroll:true})
   row?.scrollIntoView({block:'nearest'})
 },[key])
 const [choosing,ask]=useState(false)
 const [failure,fail]=useState('')
 const dates=useSessionDates()
 const recording=useHQ(s=>!!s.recording)
 const readOnly=useHQ(s=>s.host?.readOnly)
 const p=useHQ(s=>s.prefs.sessionPrefs)
 const favorites=stringList(p.favoriteProjects)
 const list=useResource(()=>collect(profiles,profile=>window.hq.rpc(profile,'projects.list',{})),[signature])
 useEffect(()=>{
   if(!list.value)return
   const projectRoots={...get().prefs.projectRoots}
   for(const [profile,data] of list.value.results){
     for(const id of Object.keys(projectRoots))if(id.startsWith('id:'+profile+'/'))delete projectRoots[id]
     for(const item of data.projects)if(!item.archived)projectRoots['id:'+profile+'/'+item.id]=projectKey(item,profile)
   }
   if(JSON.stringify(projectRoots)!==JSON.stringify(get().prefs.projectRoots??{}))pref({projectRoots})
 },[list.value])
 const projects=new Map<string,Holder[]>()
 for(const profile of profiles){
   for(const item of list.value?.results.get(profile)?.projects??[]){
    if(item.archived)continue
    const k=projectKey(item,profile)
    projects.set(k,[...projects.get(k)??[],{profile,item}])
   }
 }
 const group=projects.get(key)
 const selected=group?.find(r=>r.profile===bot.id)??group?.[0]
 const defaultBot=string(record(p.projectBots)[key])
 const term = q.trim().toLowerCase()
 const filtered = [...projects].filter(([k, holders]) =>
   [k, ...holders.flatMap(h => [h.item.name, h.item.description, h.profile])].some(t => t?.toLowerCase().includes(term)),
 )
 const starred = filtered.filter(([k]) => favorites.includes(k))
 const others = filtered.filter(([k]) => !favorites.includes(k))
 const [limit,more]=useState(32)
 const chats=useDirectoryPage(async()=>{
   if(!selected||!group)return
   const roots=[...projects.keys()]
   return collect(key.startsWith('/') ? profiles : [...new Set(group.map(h=>h.profile))],async profile=>{
    const listed: SessionRow[] = []
    const tree: ReturnType<typeof treeChats> = []
    let hasMore = false, partial = false
    for (const {item} of group.filter(h=>h.profile===profile)) {
      try {
        const {project}=await window.hq.rpc(profile,'projects.project_sessions',{project_id:item.id,session_limit:limit})
        tree.push(...treeChats(project))
        hasMore ||= !!project?.hasMore
      } catch { partial = true }
    }
    if(key.startsWith('/')) {
      try {
        let cursor: string | undefined
        const seen = new Set<string>()
        do {
          const page = await sessionPage({profile, scope:'stored', cursor})
          listed.push(...page.sessions)
          cursor = page.next_cursor || undefined
          if (cursor && seen.has(cursor)) throw Error('Repeated session page')
          if (cursor) seen.add(cursor)
        } while (cursor && seen.size < Math.ceil(limit / 50))
        hasMore ||= !!cursor
        listed.push(...(await window.hq.call('sessions',{profile,scope:'live'})).sessions)
      } catch { partial = true }
    }
    const marks=sessionListMarks(profile)
    const rows=projectConversations(profile,key,roots,listed,tree,marks)
    return {rows,more:hasMore,partial,owner:key,limit,marks}
   })
 },[key,signature],[list.value,limit,version])
 const holders=new Set(group?.map(r=>r.profile))
 const choice=projectBotChoice(defaultBot,holders,selected?.profile??'ask')
 useEffect(()=>{
   if(!chats.value)return
   const mapping={...get().prefs.projectMembership}
   for(const [profile,result] of chats.value.results){
     if(!result.more&&!result.partial)for(const id of Object.keys(mapping)){
       if(mapping[id]===result.owner&&id.startsWith('['+JSON.stringify(profile)+','))delete mapping[id]
     }
     for(const row of result.rows)mapping[JSON.stringify([profile,row.id])]=result.owner
   }
   const projectMembership=Object.fromEntries(Object.entries(mapping).slice(-3000))
   if(JSON.stringify(projectMembership)!==JSON.stringify(get().prefs.projectMembership??{}))pref({projectMembership})
 },[chats.value])
 const start=(profile:string)=>{
  const next=group?.find(h=>h.profile===profile)
  if(!next){
    if(defaultBot!=='ask'&&profiles.includes(defaultBot)&&!holders.has(defaultBot))
      fail('@'+defaultBot+' has no project here. Choose a Bot with this project to start a chat.')
    ask(true)
    return
  }
  startDraft(profile,'',{id:next.item.id,name:next.item.name,key},workspace)
 }
 const save=(change:typeof p)=>pref({sessionPrefs:{...get().prefs.sessionPrefs,...change}})
 const done=useHQ(s=>s.prefs.projectDone)
 const days=Number(string(record(p.projectAutoDone)[key]).split('+')[0])
 const onMerge=string(record(p.projectAutoDone)[key]).split('+').includes('merged')
 const merged=useResource(async()=>{
   const data=chats.value
   if(!onMerge||!data)return
   return collect([...data.results.keys()],async profile=>{
     const group=data.results.get(profile)!
     const ids=group.owner===key?group.rows.filter(ordinaryChat).map(r=>r.id):[]
     const result=new Set<string>()
     for(let i=0;i<ids.length;i+=32){
       for(const id of await window.hq.call('mergedChats',{profile,ids:ids.slice(i,i+32)}))result.add(id)
     }
     return result
   })
 },[onMerge,key,chats.value])
 const branch=record(p.projectBranchRows)[key]===true
 const localPins=record(p.projectPinsLocal)[key]===true
 const pins=stringList(record(p.projectPins)[key])
 const entries=Array.from(chats.value?.results??[]).flatMap(([profile,result])=>result.owner!==key?[]:result.rows.map(row=>{
   const id=JSON.stringify([key,profile,row.id])
   const pinKey=sessionOrderKey(profile,row.id)
   const mark=sessionListMarks(profile)[row.id]
   const pinned=localPins?pins.includes(pinKey):row.pinned??mark?.pinned
   const main=bots.find(b=>b.id===profile)?.session===row.id
   const chat=keyFor(profile,main?undefined:row.id)
   const thread=threads[chat]
   const automatic=projectAutoDone(row,{
     days, pinned:!!(pinned||mark?.pinned),
     merged:!!(onMerge&&merged.value?.results.get(profile)?.has(row.id)),
     attention:!!(needs.has(chat)||thread?.prompts.length||thread?.unread||thread?.running||mark?.unread),
   })
   const waiting=needs.has(chat)||!!thread?.prompts.length||row.status==='needs_input'
   const busy=thread?.running||row.is_active||row.running||row.status==='working'
   return {profile,row,id,pinKey,pinned,waiting,busy,unread:thread?.unread||row.unread||mark?.unread,completed:done?.[id]??automatic}
 })).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned) || millis(b.row.last_active??b.row.started_at)-millis(a.row.last_active??a.row.started_at))
 const show=details(p)
 const singleBot=new Set(entries.map(entry=>entry.profile)).size===1
 const today=dates.day.format(Date.now())
 const render=({profile,row:r,id,completed,pinKey,pinned,waiting,busy,unread}:typeof entries[number])=>{
   const owner=faces&&bots.find(b=>b.id===profile)
   const title=r.title||'Untitled chat'
   const snippet=show.includes('preview')&&sessionPreview(r)
   const preview=snippet!==title&&snippet
   const working=busy&&!waiting
   const summary=[waiting?'Needs you':!working&&unread?'Unread':'',pinned&&'Pinned',!singleBot&&'@'+profile,branch&&r.git_branch].filter(Boolean).join(' · ')
   const time=millis(r.last_active??r.started_at)
   const stamp=show.includes('updated')&&time&&Number.isFinite(new Date(time).getTime())
     ? (dates.day.format(time)===today?dates.clock:dates.date).format(time):''
   return <div className="session-pair project-chat" key={id}>
     <button className="session-conversation project-conversation" aria-current={active?.profile===profile&&active.sid===r.id||undefined}
       aria-description={singleBot?'@'+profile:undefined} data-unread={unread||undefined} onClick={()=>void selectBot(profile,r.id,false,undefined,workspace)}>
       {owner?<Face bot={owner} size={faceSize.inline} still />:!workspace&&<MessageSquare size={17} className="muted"/>}
       <span className="session-copy">
         <span className="session-subject ellipsis"><MutedBot profile={profile}/><ChatColor id={r.id}/>{title}</span>
         {stamp&&<time dateTime={new Date(time).toISOString()}>{stamp}</time>}
         {(working||summary||preview)&&<span className="session-summary ellipsis">
           {working&&<><SessionWorking/>{(summary||preview)&&' · '}</>}
           {summary}{preview&&<>{summary&&' · '}<span className="session-preview">{preview}</span></>}
         </span>}
       </span>
     </button>
     <div className="project-actions">
       {(branch||r.git_branch||key.startsWith('/'))&&<ProjectReview project={key} profile={profile} chat={r}/>}
       {localPins&&<Button plain icon={pinned?PinOff:Pin} size={15} label={(pinned?'Unpin from project: ':'Pin in project: ')+title}
         onClick={()=>save({projectPins:{...record(p.projectPins),[key]:toggle(pins,pinKey)}})}/>}
       <Button plain icon={completed?Undo2:Check} size={15} label={(completed?'Mark not done: ':'Mark done: ')+title}
         onClick={()=>pref({projectDone:{...get().prefs.projectDone,[id]:!completed}})}/>
     </div>
   </div>
 }
 const pages=Array.from(chats.value?.results.values()??[])
 const partial=!!chats.value?.failures.length||pages.some(r=>r.partial)
 const canLoad=limit<500&&pages.some(r=>r.more)
 const older=useRef<HTMLButtonElement>(null)
 const loadingMore=pages.some(r=>r.limit!==limit)
 const nextPage=()=>more(Math.min(limit+50,500))
 useEffect(()=>{
   const button=older.current
   if(!button||partial||loadingMore||!canLoad)return
   // A folder can have more history but no more matching chats. Only auto-load
   // on entry from below the viewport, never repeatedly on a short list.
   let below=false
   const observer=new IntersectionObserver(([entry])=>{
     if(entry.isIntersecting&&below){
       observer.disconnect()
       nextPage()
     }
     below=!entry.isIntersecting&&entry.boundingClientRect.height>0
   })
   observer.observe(button)
   return ()=>observer.disconnect()
 },[key,canLoad,limit,partial,loadingMore])
 const star = (id: string) => save({favoriteProjects: toggle(favorites, id)})
 const projectRow = ([id, holders]: [string, Holder[]]) => {
   const name = holders[0].item.name
   const favorite = favorites.includes(id)
   return <div className="session-pair" data-project={id} key={id}>
     <Row
       leading={<ProjectLook id={id}/>}
       action={() => {
         previous.current={id,top:directory.current?.scrollTop??0}
         pick(id); more(32); fail(''); ask(false)
       }}
       detail={holders.map(h => '@' + h.profile).join(', ')}
       right={record(p.projectNotify)[id] === 'mute' ? <BellOff size={15} role="img" aria-label="Project muted"/> : undefined}
     >{name}</Row>
     <Button plain icon={Star} size={15} className="command-star" aria-pressed={favorite}
       label={(favorite ? 'Unfavorite ' : 'Favorite ') + name}
       onClick={() => star(id)}/>
   </div>
 }
 const createProject = <Button icon={Plus} plain label="New project" disabled={readOnly}
   onClick={() => openAgent('projects', 'new', bot.id)}/>
 return <div className="library other-sessions project-chats">
  <Feedback {...list}/>
  {!!list.value?.failures.length&&<p className="session-index-note">Couldn’t load projects for {list.value.failures.map(v=>'@'+v).join(', ')}.</p>}
  {!selected?<><Query q={q} change={write} hint="Search projects" refresh={list.reload}/>
   <div className="directory-list" ref={directory}>
    {starred.length > 0 && <Section className="project-directory" title="Favorites" action={createProject}>
      {starred.map(projectRow)}
    </Section>}
    {(!starred.length || others.length > 0) && <Section className="project-directory" title="Projects" action={!starred.length && createProject}>
      {others.map(projectRow)}
      {list.value && !filtered.length && <Row>No matching projects.</Row>}
    </Section>}
   </div>
  </>:<>
   <div className="project-heading">
     <Button autoFocus plain label="Back to projects" icon={ChevronLeft} onClick={()=>pick('')}/>
     <ProjectIconButton key={key} id={key} name={selected.item.name}/>
     <span role="heading" aria-level={3} className="ellipsis" title={selected.item.name}>{selected.item.name}</span>
     {onMerge&&<Button label="Refresh merge status" plain icon={RefreshCw} size={15} disabled={merged.loading} onClick={merged.reload}/>}
     {!readOnly&&<button className="project-new" aria-label={'New chat in '+selected.item.name} title={'New chat in '+selected.item.name}
       disabled={recording} onClick={()=>start(choice)}><Plus size={15}/>New chat</button>}
   </div>
   {failure&&<p role="alert">{failure}</p>}
   {choosing&&<Section title="Choose a Bot">{[...holders].map(profile=><Row key={profile} action={()=>start(profile)}>Start with @{profile}</Row>)}</Section>}
   <Section className="project-threads">{entries.filter(r=>!r.completed).map(render)}</Section>
   {entries.some(r=>r.completed)&&<Section title="Done">{entries.filter(r=>r.completed).map(render)}</Section>}
   <Feedback {...chats} error={chats.error||(partial?'Some project chats could not be loaded.':undefined)}/>
   {chats.value&&!partial&&!entries.length&&!canLoad&&<p className="session-index-note" role="status">No chats in this project yet.</p>}
   {!!merged.value?.failures.length&&<p className="session-index-note">Merge status unavailable for {merged.value.failures.map(v=>'@'+v).join(', ')}.</p>}
   {canLoad&&<button ref={older} className="project-older" disabled={loadingMore} onClick={nextPage}>
     {loadingMore?'Loading older chats…':'Older chats'}<ChevronDown size={14}/>
   </button>}
  </>}
 </div>
}
