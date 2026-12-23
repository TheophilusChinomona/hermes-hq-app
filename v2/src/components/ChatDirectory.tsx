import { uiText } from '../shared/localization'
import type {SessionOffer,SessionCommand} from '../shared/gatewaySessions'
import {LinkedFace} from './LinkedBots'
import {Menu,useResource,type MenuPoint} from './ui'
import { isTaskRow } from '../shared/taskChatIndex'
import { PageActionField } from './PageActionField'
import { chatWorking } from '../shared/kanbanCards'
import { threadMeta } from '../threadViews'
import { MutedBot } from './BotMute'
import { draftInList, listDraftTitle } from '../sessionMetadata'
import {ProjectReview} from './ProjectReview'
import { ProjectIconButton } from './ProjectIconPicker'
import {orderedGroups,useSessionFilters,sessionFolder,sessionOrder,statusOf,details,metrics} from './SessionView'
import {useChatMenu,isLegacyColorUnambiguous,resolveSessionColorKey} from './SessionMenu'
import { ChatColor, ProjectLook } from './SessionMarks'
import {archivedPage,sessionIndex,sessionPage} from '../sessionPage'
import {searchRank,sessionMatchesText} from '../shared/sessionSearch'
import {primaryChat,visibleSource,mergeSession,ordinaryChat,sessionOrderKey} from '../shared/sessionVisibility'
import {protectedChat} from '../shared/sessionReview'
import {memo,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {LoaderCircle,BellOff,Pin,PinOff,Check,Undo2,ChevronLeft,ChevronDown,MessageSquare,Plus,RefreshCw,Search,Star} from 'lucide-react'
import type {ProjectInfo} from '../../vendor/hermes/gateway-contract.generated'
import {record,string,keyFor,storedId,millis} from '../shared/identity'
import {cleanPreviewText} from '../hq/bot-preview'
import {short} from '../shared/messages'
import {projectAutoDone,projectConversations,projectInRecent,projectKey,treeChats} from '../shared/projectChats'
import {searchText} from '../shared/searchText'
import {stringList, type AdvancedPreferences} from '../shared/sync'
import type {Bot, HostInfo} from '../shared/types'
import {get,hasUnread,openAgent,pref,selectBot,set,startDraft,toast,toggle,useHQ} from '../store'
import {sessionListMarks,changeSession,currentNavigationGeneration,nextNavigationGeneration,type SessionRow} from '../sessionActions'
import {useSessionChanges} from '../sessionChanges'
import {gatewayScope,pairKey,shallowEqualRecords} from '../sessionReads'
import {keyboardContext,Button,Feedback,highlightMatch,Row,Section,Select} from './ui'
import {Face,faceSize} from './Face'
import {shortcutAction,useAttention} from './BotChats'
import {
  PROJECTS_TTL_MS,
  SESSIONS_TTL_MS,
  fetchProjectsList,
  fetchSessionsPage,
  projectBotChoice,
  useDirectory,
  useProfileActivity,
  useProfileResults,
  useProjectStatus,
} from './sessionDirectory'
function Query({q,change,refresh,hint,submit}:{q:string;change:(s:string)=>void;refresh:()=>void;hint:string;submit?:()=>void}){
 return <div className="library-search"><label className="search-field">
  <Search size={16}/><input type="search" placeholder={hint} aria-label={hint} value={q} maxLength={200} onChange={e=>change(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&submit){e.preventDefault();submit()}}}/>
 </label><Button plain icon={RefreshCw} data-page-refresh label={uiText("Refresh list")} size={16} onClick={refresh}/></div>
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
  return <span className="session-working"><LoaderCircle className="spin" size={12} aria-hidden="true"/>{uiText(label)}</span>
}

export function sessionDetail(row: Pick<SessionRow, 'preview' | 'last_reply'>, title: string, metadata: React.ReactNode) {
  const preview = sessionPreview(row)
  if (!preview || preview === title) return metadata
  return <><span className="session-preview ellipsis">{preview}</span>{metadata}</>
}

export function useDayKey(format: Intl.DateTimeFormat) {
  const [day, setDay] = useState(() => format.format(Date.now()))
  useEffect(() => {
    const update = () => setDay(format.format(Date.now()))
    update()
    const timer = setInterval(update, 60_000)
    window.addEventListener('focus', update)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', update)
    }
  }, [format])
  return day
}

const queryScope = (host?: HostInfo, tab?: string) =>
  host
    ? JSON.stringify([
        tab,
        host.gatewayId,
        host.engine,
        host.favoriteAccountDigest,
        host.account?.provider,
        host.account?.user,
      ])
    : undefined

const ownerKey = (item:SessionOffer) => JSON.stringify([item.gateway,item.bot.profile])

export function WorkspaceChats({visible}:{visible:boolean}) {
  const shared = useHQ(s=>s.gatewayTabs?.enabled)
  return shared ? <MergedSessions visible={visible}/> : <AllChats workspace visible={visible}/>
}

function MergedSessions({visible}:{visible:boolean}) {
  const tabs = useHQ(s=>s.gatewayTabs)!
  const readOnly = useHQ(s=>s.host?.readOnly)
  const faces = useHQ(s=>s.prefs.sessionFaces!==false)
  const searchScope = useHQ(s=>queryScope(s.host,s.gatewayTabs?.id))
  const q = useHQ(s=>searchScope && s.directoryQuery?.gateway===searchScope ? s.directoryQuery.text : '')
  const write = (text:string)=>set({directoryQuery:{gateway:searchScope,text}})
  const [gateway,scope] = useState('*')
  const [bot,filter] = useState('*')
  const [pages,more] = useState(1)
  const [menu,show] = useState<{item:SessionOffer;at:MenuPoint}>()
  const dates = useSessionDates()
  const labels = new Map(tabs.gateways.map(g=>[g.id,g.name]))
  const result = useResource(async()=>visible ? window.hq.call('gatewaySessions',{action:'list',pages}) : undefined,
    [visible,pages,JSON.stringify(tabs.gateways),readOnly,searchScope])
  useEffect(()=>{
    if (!visible) return
    const off = window.hq.listen(event=>{
      if (event.kind==='gatewayRosterChanged') { show(undefined); result.reload() }
    })
    return ()=>{
      off()
      void window.hq.call('gatewaySessions',{action:'close'}).catch(()=>{})
    }
  },[visible,result.reload])
  const names = new Map<string,string>()
  const groups = new Map<string,SessionOffer[]>()
  const query = q.trim().toLocaleLowerCase()
  const selected = labels.has(gateway) ? gateway : '*'
  for (const item of result.value?.rows ?? []) {
    if (selected!=='*' && item.gateway!==selected) continue
    const name = item.bot.name+' · '+labels.get(item.gateway)
    names.set(ownerKey(item),name)
    if (bot!=='*' && bot!==ownerKey(item)) continue
    if (query && ![item.title,name,item.bot.profile].some(text=>text.toLocaleLowerCase().includes(query))) continue
    const group = item.running ? 'Active' : item.pinned ? 'Pinned' : 'Recent'
    const rows = groups.get(group) ?? []
    rows.push(item)
    groups.set(group,rows)
  }
  useEffect(()=>{
    if (result.value && !names.has(bot)) filter('*')
  },[result.value,bot])
  function run(item:SessionOffer, action:'open'|SessionCommand) {
    void window.hq.call('gatewaySessions',{action,ticket:item.ticket}).catch(error=>{toast(error);result.reload()})
  }
  return <div className="library other-sessions">
    <div className="sessions-tools">
      <Query q={q} change={write} refresh={result.reload} hint={uiText("Search all chats")}/>
      <div className="session-filters">
        <Select label={uiText("Filter chats by gateway")} value={selected} change={id=>{scope(id);filter('*')}}
          options={['*',...labels.keys()].map(id=>[id,labels.get(id) ?? 'All Gateways'])}/>
        <Select label={uiText("Filter chats by Bot")} value={bot} change={filter}
          options={[['*',uiText("All Bots")],...names.entries()]}/>
      </div>
    </div>
    <div className="directory-list">
      <Feedback {...result}/>
      {!!result.value?.unavailable.length && <p className="session-index-note" role="status">
        Open and connect {result.value.unavailable.map(id=>labels.get(id)).join(', ')} to include their chats.
      </p>}
      {['Active','Pinned','Recent'].map(group=>{
        const rows = groups.get(group)
        return rows && <Section key={group} title={group} action={<small>{rows.length}</small>}>
          {rows.map(item=><button key={JSON.stringify([ownerKey(item),item.sid])} className="session-conversation"
            onKeyDown={keyboardContext} onClick={()=>run(item,'open')} onContextMenu={e=>{
              e.preventDefault()
              show({item,at:{x:e.clientX,y:e.clientY,trigger:e.currentTarget}})
            }}>
            {faces && <LinkedFace bot={item.bot} size={faceSize.inline}/>}
            <span className="session-copy">
              <span className="session-subject ellipsis">{item.running && <SessionWorking/>}{highlightMatch(item.title,q)}</span>
              {!!item.time && <time>{dates.date.format(item.time)}</time>}
              <SessionSubtitle title={item.title} detail={names.get(ownerKey(item))!} fallback="" word={q}/>
            </span>
          </button>)}
        </Section>
      })}
      {result.value && !groups.size && <p className="session-index-note">{uiText("No matching chats.")}</p>}
      {result.value?.partial && pages<50 && <button className="secondary" onClick={()=>more(p=>p+1)}>{uiText("Load older chats")}</button>}
    </div>
    {menu && <Menu at={menu.at} close={()=>show(undefined)} items={[
      {label:uiText("Open chat"),action:()=>run(menu.item,'open')},
      ...(menu.item.writable && !readOnly ? [
        {label:menu.item.pinned?uiText("Unpin chat"):uiText("Pin chat"),action:()=>run(menu.item,menu.item.pinned?'unpin':'pin')},
        {label:uiText("Rename chat"),action:()=>run(menu.item,'rename')},
        {label:uiText("Archive chat"),action:()=>run(menu.item,'archive')},
        ...(menu.item.deletable?[{label:uiText("Delete chat"),danger:true,action:()=>run(menu.item,'delete')}]:[]),
      ]:[]),
    ]}/>}
    <PageActionField page="sessions" query={q} search={write} submit={()=>{}}/>
  </div>
}

export function AllChats({workspace = false, visible = true}: {workspace?: boolean; visible?: boolean} = {}){
 const selected=useHQ(s=>workspace&&!s.noChat?s.key:undefined)
 const menu=useChatMenu()
 const {bots,profiles,signature,owner}=useDirectory()
 const totalBots=useHQ(s=>s.bots.length)
 const [localQuery,writeLocal]=useState('')
 const host=useHQ(s=>s.host)
 const online=useHQ(s=>s.status==='online')
 const mac=host?.platform==='darwin'
 const saved=useHQ(s=>{
   if(!workspace||!s.directoryQuery?.gateway)return undefined
   const current=queryScope(s.host,s.gatewayTabs?.id)
   return current!==undefined&&s.directoryQuery.gateway===current?s.directoryQuery.text:undefined
 })
 const q=workspace?saved??'':localQuery
 const text=q.trim()
 const claw=host?.engine==='openclaw'
 const write=(next:string)=>workspace?set({directoryQuery:{gateway:queryScope(get().host,get().gatewayTabs?.id),text:next}}):writeLocal(next)
 const [search,find]=useState(q.trim())
 const [filter,choose]=useState('all')
 const [limit,more]=useState(1)
 const {version,pending,localRevision}=useSessionChanges()
 const needs=useAttention(undefined,visible)
 const tasks=useHQ(s=>s.taskChats)
 const sideUnread=useHQ(s=>s.sideUnread)
 const threads=useHQ(threadMeta)
 const cards=useHQ(s=>s.chatCards)
 const p=useHQ(s=>s.prefs.sessionPrefs)
 const sources=useHQ(s=>s.prefs.sessionSources)
 const flatSessions=useHQ(s=>s.prefs.flatSessions)
 const sessionFaces=useHQ(s=>s.prefs.sessionFaces!==false)
 const projectsInRecent=useHQ(s=>s.prefs.projectsInRecent!==false)
 const projectMembership=useHQ(s=>s.prefs.projectMembership)
 const unreadList=useHQ(s=>s.prefs.unread)
 const seen=useHQ(s=>s.prefs.seen)
 const readOnly=useHQ(s=>s.host?.readOnly)
 const submit=()=>{if(text!==search){find(text);more(1)}}
 useEffect(()=>{
   if(text===search)return
   const timer=setTimeout(submit,180)
   return ()=>clearTimeout(timer)
 },[text,search])
 // Local filters share a page. Refetching it would replace the available folder
 // choices with draft-only rows while a keyboard user opens the next submenu.
 const scope=filter==='pinned'||filter==='unread'||filter==='archived'?filter:'stored'
 const includeRuns=filter==='all'&&!!sources?.runs
 const includeArchive=filter==='all'&&!!sources?.archive
 // The directory filters local titles as the user types. Keep a focused
 // match mounted when the debounced request catches up. OpenClaw returns
 // query-specific snippets in the list itself.
 const queryKey=search
 const listScope=useMemo(
   ()=>[signature,scope,includeArchive,includeRuns,...(!workspace||claw?[queryKey]:[])],
   [signature,scope,includeArchive,includeRuns,workspace,claw,queryKey],
 )
 const activity=useProfileActivity(profiles,signature,visible)
 const loadChats=useCallback(async (profile:string,signal:AbortSignal,force:boolean)=>{
  const rows:SessionRow[]=[]
  let cursor:string|undefined
  let partial=false
  // Keep successful pages even if another session source fails.
  const unavailable:string[]=[]
  const archivedIds=new Set<string>()
  let archiveCursor:string|undefined

  const readStored=async()=>{
    try{
      if(scope==='stored'&&!search){
        const first=await fetchSessionsPage(owner,profile,'stored',{includeRuns,force,signal})
        rows.push(...first.sessions)
        cursor=first.next_cursor||undefined
        let pages=1
        while(cursor&&pages<limit){
          const reply=await sessionIndex({profile,scope,cursor},includeRuns,signal)
          if(reply.partial)partial=true
          rows.push(...reply.sessions)
          if(cursor===reply.next_cursor)throw Error('The session list changed.')
          cursor=reply.next_cursor||undefined
          pages++
        }
      }else{
        let pages=0
        do{
          const reply=await sessionIndex({profile,scope,query:search||undefined,cursor},includeRuns,signal)
          if(reply.partial)partial=true
          rows.push(...reply.sessions)
          if(cursor&&cursor===reply.next_cursor)throw Error('The session list changed.')
          cursor=reply.next_cursor||undefined
        }while(cursor&&++pages<limit)
      }
    }catch{
      unavailable.push(cursor?'Older chats':'Saved chats')
      cursor=undefined
    }
  }
  const readLive=scope==='stored'
    ? fetchSessionsPage(owner,profile,'live',{force,signal}).then(
        live=>live.sessions,
        ()=>{unavailable.push('Live chats');return [] as SessionRow[]},
      )
    : Promise.resolve([] as SessionRow[])
  const readArchived=includeArchive
    ? (async()=>{
        const collected:SessionRow[]=[]
        try{
          for(let i=0;i<limit;i++){
            const page=await archivedPage(profile,search,archiveCursor,includeRuns,signal)
            if(page.partial)partial=true
            collected.push(...page.sessions)
            archiveCursor=page.next_cursor||undefined
            if(!archiveCursor)break
          }
        }catch{
          unavailable.push('Archived chats')
          archiveCursor=undefined
        }
        return collected
      })()
    : Promise.resolve([] as SessionRow[])

  const [,liveRows,archivedRows]=await Promise.all([readStored(),readLive,readArchived])
  signal.throwIfAborted()
  rows.push(...liveRows)
  if(includeArchive&&archivedRows.length){
    const present=new Set(rows.map(storedId))
    for(const row of archivedRows){
      const id=storedId(row)
      if(id&&!present.has(id)){archivedIds.add(id);rows.push(row)}
    }
  }
  return {rows,cursor:cursor||archiveCursor,archivedIds,partial,unavailable}
 },[owner,scope,search,includeRuns,includeArchive,limit])
 const retainKey=JSON.stringify([signature,scope,includeArchive,includeRuns])
 const list=useProfileResults(
   profiles,
   loadChats,
   listScope,
   [search,limit,version],
   visible&&text===search,
   {
     id:'allchats:'+scope+':'+Number(includeArchive)+':'+Number(includeRuns)+':'+queryKey,
     domain:'sessions',
     ttlMs:SESSIONS_TTL_MS,
     dirty:activity,
     retainKey,
   },
 )
 const allowLegacyColor=isLegacyColorUnambiguous(host,totalBots)
 const mountedRef=useRef(true)
 useEffect(()=>{
   mountedRef.current=true
   return ()=>{mountedRef.current=false}
 },[])
 // Keep local matches usable while a Bot is still searching message text.
 // OpenClaw includes snippets in its own sessions request.
 const term=!claw&&text===search?search:''
 // Native All Chats search can surface archived results, with Restore as
 // their only action. Respect an explicit choice to exclude that source.
 const includeArchived=filter==='all'&&sources?.archive!==false
 const fullText=useProfileResults(profiles,
   profile=>window.hq.call('searchMessages',{profile,query:term,scope,includeArchived}),
   [signature,term,scope,includeArchived],[version,activity.revision],visible&&!!term)
 const hits=fullText.value
 const results=list.value?.results
 const warnings=useMemo(()=>{
   const map=new Map<string,string[]>()
   for(const [profile,result] of results??[]){
     for(const source of result.unavailable){
       if(!map.has(source))map.set(source,[])
       map.get(source)!.push('@'+profile)
     }
   }
   return map
 },[results])
 const show=useMemo(()=>details(p,flatSessions),[p,flatSessions])
 const pendingSet=useMemo(()=>new Set(pending.map(item=>pairKey(item.profile,item.sid))),[pending])
 const dates = useSessionDates()
 const dayStamp = useDayKey(dates.day)
 const colorMap = useMemo(() => record(p.colors), [p.colors])
 const sourceRows=useMemo(()=>{
  const compare=sessionOrder(p)
  const keepMap=record(p.projectKeep)
  const now=Date.now()
  const threadsByProfile=new Map<string,[string,typeof threads[string]][]>()
  if(filter!=='archived'){
    for(const entry of Object.entries(threads)){
      const prof=entry[1].profile
      let arr=threadsByProfile.get(prof)
      if(!arr){arr=[];threadsByProfile.set(prof,arr)}
      arr.push(entry)
    }
  }
  const hasPrefUnread={unread:unreadList,seen}
  return bots.flatMap(bot=>{
   const profile=bot.id,marks=sessionListMarks(profile)
   const rows=new Map<string,SessionRow>()
   const profileResult=results?.get(profile)
   for(const row of profileResult?.rows??[]){
     const sid=storedId(row)
     if(sid&&!pendingSet.has(pairKey(profile,sid)))rows.set(sid,mergeSession(rows.get(sid),row))
   }
   const archivedIds=new Set(profileResult?.archivedIds)
   const profileRetained=list.retainedProfiles.has(profile)
   const suppressProfileSnippet=!!(claw&&(text!==search||profileRetained))
   const excerpts=new Map<string,{excerpt:string; rank:number}>()
   if(!profileRetained && term===text)
     hits?.results.get(profile)?.matches.forEach(({row,excerpt,archived},index)=>{
       const sid=storedId(row)
       if(!sid||pendingSet.has(pairKey(profile,sid)))return
       if(archived&&filter!=='archived'){
         if(rows.has(sid)&&!archivedIds.has(sid))return
         archivedIds.add(sid)
       }
       if(!rows.has(sid))rows.set(sid,row)
       if(excerpt)excerpts.set(sid,{excerpt,rank:searchRank(term,excerpt,index)})
     })
   const mainThreadSid=threads[keyFor(profile)]?.sid
   if(filter!=='archived'){
    for(const task of tasks.get(profile)??[]){
     if(task.id!==bot.session&&task.id!==mainThreadSid&&!pendingSet.has(pairKey(profile,task.id)))rows.set(task.id,task)
    }
    for(const [key,t] of threadsByProfile.get(profile)??[]){
     if(t.branch||t.archived||t.readonly||t.error)continue
     const sid=t.sid??(key===keyFor(profile)?bot.session:key.endsWith('::draft-new')?'draft-new':undefined)
     if(!sid||rows.has(sid)||pendingSet.has(pairKey(profile,sid)))continue
     if(!t.running&&!chatWorking(cards,t)&&!t.prompts.length&&!draftInList(key,t)&&!needs.has(key))continue
     rows.set(sid,{id:sid,session_id:sid,title:(sid==='draft-new'&&listDraftTitle(key))||t.title||'New chat',started_at:t.rows.at(-1)?.time??0,source:t.source||marks[sid]?.source||'gui',message_count:t.rows.length,running:t.running})
    }
    const key=keyFor(profile,'draft-new')
    if(draftInList(key,threads[key])&&!rows.has('draft-new'))rows.set('draft-new',{id:'draft-new',session_id:'draft-new',title:listDraftTitle(key)||'New chat',started_at:null,source:'gui',message_count:0,running:false})
   }
   const botUnread=hasUnread(bot,hasPrefUnread as never)
   return [...rows].flatMap(([sid,row])=>{
    const localSource=threads[keyFor(profile,sid)]?.source||marks[sid]?.source
    const origin=ordinaryChat({id:sid,source:localSource})?row:{id:sid,source:localSource}
    if(filter==='all'?!visibleSource(origin,sources):!ordinaryChat(origin))return []
    const archived=filter==='archived'||archivedIds.has(sid)
    const main=primaryChat(row,bot.session,mainThreadSid)
    // Native Sessions excludes Hermes Bot Chats. The Bot row and chat drawer
    // remain their home; OpenClaw's primary sessions are ordinary listed chats.
    if(workspace&&!claw&&main)return []
    const key=keyFor(profile,main?undefined:sid),t=threads[key]
    const snippetTitle=suppressProfileSnippet && ((row as {snippetTitle?:boolean}).snippetTitle || (!!row.title && !!row.preview && row.title===row.preview))
    const cleanTitle=snippetTitle?undefined:row.title
    const name=main?'Main chat':cleanTitle||'Untitled chat'
    const unread=main?botUnread:!!(sideUnread.get(profile)?.has(sid)||t?.unread||(row.unread??marks[sid]?.unread))
    const pinned=row.pinned??marks[sid]?.pinned
    const waiting=needs.has(key)
    const busy=row.running||!!t?.running||chatWorking(cards,t,sid,row.id,row.session_id)
    const draft=draftInList(key,t)
    if(!search&&!main&&!waiting&&!draft&&!busy&&['all','week','older'].includes(filter)&&
       !projectInRecent(row,keepMap,projectsInRecent,projectMembership?.[JSON.stringify([profile,sid])]))return []
    const time=millis(row.last_active_at||row.started_at)
    const age=now-time
    const hit=suppressProfileSnippet?undefined:excerpts.get(sid)
    const matchRow:SessionRow=suppressProfileSnippet?{...row,title:cleanTitle??'',preview:null,last_reply:null}:row
    const local=!text||sessionMatchesText(matchRow,text,bot.name)||searchText(name).includes(searchText(text))
    if(!local&&!hit)return []
    if(filter==='attention'&&!waiting||filter==='running'&&!busy||filter==='unread'&&!unread||filter==='pinned'&&!pinned||
      filter==='drafts'&&!draft||filter==='week'&&age>7*86400000||filter==='older'&&age<=7*86400000)return []
    return [{name,bot,sid,row,key,main,time,pinned,unread,waiting,busy,draft,archived,
      excerpt:hit?.excerpt,rank:local?-1:hit!.rank,suppressSnippet:suppressProfileSnippet}]
   })
  }).sort((a,b)=>a.rank-b.rank||(p.sortBy?compare(a,b):Number(b.waiting)-Number(a.waiting)||Number(b.busy)-Number(a.busy)||Number(!!b.pinned)-Number(!!a.pinned)||b.time-a.time))
 },[bots,results,pendingSet,hits,term,list.retainedProfiles,claw,filter,threads,tasks,sideUnread,cards,needs,sources,search,text,p,projectsInRecent,projectMembership,unreadList,seen,localRevision,dayStamp,workspace])
 const {filtered:entries,control}=useSessionFilters(sourceRows,list.loading)
 const {today,yesterday}=useMemo(()=>{
   return {today:dayStamp,yesterday:new Date(Date.parse(dayStamp)-86400000).toISOString().slice(0,10)}
 },[dayStamp])
 const ordered=useMemo(()=>{
   const dateGroup = (time: number) => {
     if (!time || !Number.isFinite(new Date(time).getTime())) return 'Earlier'
     const day = dates.day.format(time)
     return day === today ? 'Today' : day === yesterday ? 'Yesterday' : 'Earlier'
   }
   const groups = new Map<string, typeof entries>()
   for (const chat of entries) {
     const group = flatSessions || (p.sortBy && (!p.groupBy || p.groupBy === 'date')) ? ''
       : p.groupBy === 'bot' ? chat.bot.id
       : p.groupBy === 'project' ? sessionFolder(chat.row)
       : p.groupBy === 'status' ? statusOf(chat)
       : !workspace ? ''
       : filter === 'archived' ? 'Archived'
       : chat.waiting ? 'Needs you'
       : chat.busy ? 'Working'
       : chat.pinned ? 'Pinned'
       : dateGroup(chat.time)
     let bucket=groups.get(group)
     if(!bucket){bucket=[];groups.set(group,bucket)}
     bucket.push(chat)
   }
   return orderedGroups(groups,p)
 },[entries,flatSessions,p,workspace,filter,dates,today,yesterday])
 const showUpdated=show.includes('updated')
 const showPreview=show.includes('preview')
 const selectedThread=selected?threads[selected]:undefined
 const openMenu=menu.open
 return <div className="library other-sessions">
  <div className={workspace ? 'sessions-tools' : undefined}>
   {menu.view}
   <Query q={q} change={write} submit={submit} refresh={()=>{list.reload();fullText.reload()}} hint={uiText("Search all chats")}/>
   <div className="session-filters">
    {!workspace && <span>{entries.length} {uiText("chats")}</span>}
    {control}
    <Select label={uiText("Filter all chats")} value={filter} change={v=>{choose(v);more(1)}} options={[
     ['all',uiText("All chats")],['attention',uiText("Needs you")],['drafts',uiText("Drafts")],['running',uiText("Running")],['pinned',uiText("Pinned")],['unread',uiText("Unread")],
     ['week',uiText("Last 7 days")],['older',uiText("Earlier")],['archived',uiText("Archived")]
    ]}/>
   </div>
  </div>
  <div className="directory-list">
   <Feedback {...list}/>
   {!!term&&fullText.pending&&<p role="status" className="session-index-note">{uiText("Searching messages…")}</p>}
   {hits&&(hits.failures.length>0||[...hits.results.values()].some(r=>r.partial))&&<p role="status" className="session-index-note">{uiText("Some Bots couldn’t search message text. You can still search chat titles.")}</p>}
   {results&&[...results.values()].some(v=>v.partial)&&<p role="status" className="session-index-note">Some Bots only show changes saved on this {mac ? 'Mac' : 'computer'} for this filter.</p>}
   {[...warnings].map(([source,names])=><p key={source} className="session-index-note" role="status">{source} unavailable for {names.join(', ')}. Refresh to try again.</p>)}
   {!!list.value?.failures.length&&<p className="session-index-note">{uiText("Couldn’t load")} {list.value.failures.map(id=>'@'+id).join(', ')}. Refresh to try again.</p>}
   {ordered.map(({id:group,entries:chats,action}) => <Section key={group} action={action} title={group&&p.groupBy==='bot'?chats[0].bot.name:group}>{chats.map(c=>{
     const active=!!selected && (selected===c.key || (selectedThread?.profile===c.bot.id && selectedThread?.sid===c.sid))
     return <AllChatRow key={c.key} c={c} group={group} workspace={workspace} active={active}
       readOnly={readOnly} online={online} host={host} colorMap={colorMap} allowLegacyColor={allowLegacyColor} sessionFaces={sessionFaces} showUpdated={showUpdated} showPreview={showPreview&&!c.suppressSnippet}
       p={p} text={text} dates={dates} today={today} openMenu={openMenu} chats={chats} mountedRef={mountedRef}/>
   })}</Section>)}
   {results&&!list.pending&&!warnings.size&&!list.value?.failures.length&&!entries.length&&text===search&&!fullText.pending&&<p className="session-index-note">{uiText("No matching chats.")}</p>}
   {results&&[...results.values()].some(p=>p.cursor)&&<button className="secondary" disabled={list.pending||text!==search} onClick={()=>more(n=>n+1)}>{uiText("Load older chats")}</button>}
  </div>
  {workspace && <PageActionField page="sessions" query={q} search={write} submit={submit} />}
 </div>
}

type AllChatEntry = {
  name: string; bot: Bot; sid: string; row: SessionRow; key: string; main: boolean;
  time: number; pinned?: boolean; unread?: boolean; waiting: boolean; busy: boolean;
  draft: boolean; archived: boolean; excerpt?: string; rank: number; suppressSnippet: boolean;
}
const AllChatRow = memo(function AllChatRow({c, group, workspace, active, readOnly, online, host, colorMap, allowLegacyColor, sessionFaces, showUpdated, showPreview, p, text, dates, today, openMenu, chats, mountedRef}:{
  c: AllChatEntry; group: string; workspace: boolean; active: boolean; readOnly?: boolean; online: boolean; host?: HostInfo; colorMap: Record<string, unknown>; allowLegacyColor: boolean;
  sessionFaces: boolean; showUpdated: boolean; showPreview: boolean; p: AdvancedPreferences;
  text: string; dates: ReturnType<typeof useSessionDates>; today: string;
  openMenu: ReturnType<typeof useChatMenu>['open']; chats: AllChatEntry[]; mountedRef: React.RefObject<boolean>;
}){
  const archiveDisabled = !!(c.archived && (readOnly || !online || protectedChat(c.row)))
  const colorId = resolveSessionColorKey(colorMap, c.bot.id, c.row.id, host, allowLegacyColor)
  const visit=async()=>{
    if(c.archived){
      if(archiveDisabled)return
      await changeSession(c.bot.id,c.row,'restore');return
    }
    if(c.sid==='draft-new'){startDraft(c.bot.id,'',undefined,workspace);return}
    const nav=nextNavigationGeneration()
    const startKey=get().key
    const scope=gatewayScope(get().host,get().gatewayTabs?.id)
    if(c.unread&&!c.main&&!readOnly&&!c.busy&&!isTaskRow(c.row))
      await changeSession(c.bot.id,c.row,'read',{scope,navigation:nav}).catch(toast)
    if(!mountedRef.current||currentNavigationGeneration()!==nav||get().key!==startKey||gatewayScope(get().host,get().gatewayTabs?.id)!==scope)return
    await selectBot(c.bot.id, c.main ? undefined : c.sid, false, c.row, workspace)
  }
  const context=c.main||isTaskRow(c.row)||c.sid==='draft-new'?undefined:(e:React.MouseEvent<HTMLButtonElement>)=>openMenu(e,c.bot,{...c.row,pinned:c.pinned,unread:c.unread,running:c.busy},shortcutAction(c.bot,c.sid),c.archived,chats.map(item=>sessionOrderKey(item.bot.id,item.row.id)))
  const word=c.excerpt&&text.split(/\s+/).find(part=>searchText(c.excerpt!).includes(searchText(part)))
  const working=c.busy&&!c.waiting&&!c.archived
  if (workspace) {
    const title = c.main ? c.bot.name : c.name
    const preview = c.excerpt || short(sessionPreview(c.row) ||
      (c.main ? cleanPreviewText(c.bot.preview) : ''))
    const subtitle = [!c.main && c.bot.name, c.draft && 'Draft', c.pinned && group !== 'Pinned' && 'Pinned',
      c.unread && 'Unread', metrics(c.row,p)].filter(Boolean).join(' · ')
    const stamp = showUpdated && c.time && Number.isFinite(new Date(c.time).getTime())
      ? (dates.day.format(c.time) === today ? dates.clock : dates.date).format(c.time) : ''
    return <button aria-current={active||undefined} data-archived={c.archived||undefined} onKeyDown={context?keyboardContext:undefined} onContextMenu={context} className="session-conversation" data-unread={c.unread || undefined} disabled={archiveDisabled}
      onClick={() => void visit().catch(toast)}>
      {sessionFaces && <Face bot={c.bot} size={faceSize.inline} still />}
      <span className="session-copy">
        <span className="session-subject ellipsis"><MutedBot profile={c.bot.id}/><ChatColor id={colorId}/>{working&&<><SessionWorking/> · </>}{c.archived ? 'Restore ' + title : title}</span>
        {stamp && <time dateTime={new Date(c.time).toISOString()}>{stamp}</time>}
        <SessionSubtitle chatKey={showPreview && !c.excerpt && c.draft ? c.key : undefined}
          title={title} detail={subtitle} fallback={showPreview ? preview : ''} word={word || ''}/>
      </span>
    </button>
  }
  const metadata=[c.bot.name,c.waiting&&'Needs you',c.draft&&'Draft',c.unread&&'Unread',c.pinned&&'Pinned',metrics(c.row,p),showUpdated&&c.time?dates.date.format(c.time):''].filter(Boolean).join(' · ')
  const detail=working?<><SessionWorking/> · {metadata}</>:metadata
  return <Row onContextMenu={context} action={archiveDisabled?undefined:()=>void visit().catch(toast)} detail={showPreview?c.excerpt?<><span className="session-preview ellipsis">{highlightMatch(c.excerpt,word||'')}</span>{detail}</>:sessionDetail(c.row,c.name,detail):detail}
    right={sessionFaces?<Face bot={c.bot} size={faceSize.inline}/>:<></>}><MutedBot profile={c.bot.id}/><ChatColor id={colorId}/>{c.archived?'Restore '+c.name:c.name}</Row>
})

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
const ProjectRow = memo(function ProjectRow({id, holders, favorite, working, unread, muted, onOpen, onStar}:{
  id: string; holders: Holder[]; favorite: boolean; working: boolean; unread: number; muted: boolean;
  onOpen: (id: string) => void; onStar: (id: string) => void;
}){
  const name = holders[0].item.name
  return <div className="session-pair" data-project={id}>
    <Row
      leading={<ProjectLook id={id}/>}
      action={() => onOpen(id)}
      detail={<>
        {unread > 0 && <><span className="project-unread">{unread} {uiText("Unread")}</span> · </>}
        {working&&<><SessionWorking/> · </>}{holders.map(h => '@' + h.profile).join(', ')}</>}
      right={muted ? <BellOff size={15} role="img" aria-label={uiText("Project muted")}/> : undefined}
    >{name}</Row>
    <Button plain icon={Star} size={15} className="command-star" aria-pressed={favorite}
      label={(favorite ? 'Unfavorite ' : 'Favorite ') + name}
      onClick={() => onStar(id)}/>
  </div>
})

export function useProjectSelection(enabled: boolean) {
 const [project, setProject] = useState('')
 useEffect(() => { if (!enabled) setProject('') }, [enabled])
 return { project, setProject }
}

export function ChatProjects({bot, project: key, setProject: pick, workspace = false, visible = true}:{
 bot: Bot; workspace?: boolean; visible?: boolean
} & ReturnType<typeof useProjectSelection>){
 const active=useHQ(s=>workspace&&!s.noChat?threadMeta(s)[s.key]:undefined)
 const faces = useHQ(s => workspace && s.prefs.sessionFaces !== false)
 const threads = useHQ(threadMeta)
 const cards=useHQ(s=>s.chatCards)
 const claw = useHQ(s=>s.host?.engine==='openclaw')
 const needs = useAttention(undefined, visible)
 const {version,pending,localRevision} = useSessionChanges()
 const {bots,profiles,signature,owner}=useDirectory()
 const totalBots=useHQ(s=>s.bots.length)
 const botMap=useMemo(()=>new Map(bots.map(b=>[b.id,b])),[bots])
 const pendingSet=useMemo(()=>new Set(pending.map(item=>pairKey(item.profile,item.sid))),[pending])
 const [q,write]=useState('')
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
 const host=useHQ(s=>s.host)
 const readOnly=host?.readOnly
 const p=useHQ(s=>s.prefs.sessionPrefs)
 const colorMap=useMemo(()=>record(p.colors),[p.colors])
 const favorites=useMemo(()=>stringList(p.favoriteProjects),[p.favoriteProjects])
 const favoriteSet=useMemo(()=>new Set(favorites),[favorites])
 const loadProjects=useCallback(
   (profile:string,_signal:AbortSignal,force:boolean)=>fetchProjectsList(owner,profile,force),
   [owner],
 )
 const list=useProfileResults(
   profiles,
   loadProjects,
   [signature],
   [],
   visible,
   {id:'projects.list',domain:'projects',ttlMs:PROJECTS_TTL_MS},
 )
 useEffect(()=>{
   if(!list.value)return
   const existing=get().prefs.projectRoots
   const projectRoots={...existing}
   for(const [profile,data] of list.value.results){
     for(const id of Object.keys(projectRoots))if(id.startsWith('id:'+profile+'/'))delete projectRoots[id]
     for(const item of data.projects)if(!item.archived)projectRoots['id:'+profile+'/'+item.id]=projectKey(item,profile)
   }
   if(!shallowEqualRecords(projectRoots,existing))pref({projectRoots})
 },[list.value])
 const projects=useMemo(()=>{
   const map=new Map<string,Holder[]>()
   if(!list.value)return map
   for(const profile of profiles){
     for(const item of list.value.results.get(profile)?.projects??[]){
       if(item.archived)continue
       const k=projectKey(item,profile)
       let listForKey=map.get(k)
       if(!listForKey){listForKey=[];map.set(k,listForKey)}
       listForKey.push({profile,item})
     }
   }
   return map
 },[list.value,profiles])
 const group=projects.get(key)
 const selected=group?.find(r=>r.profile===bot.id)??group?.[0]
 const holderKey=useMemo(
   ()=>group?group.map(h=>pairKey(h.profile,h.item.id)).join('|'):'',
   [group],
 )
 const {working:workingProjects,unread:unreadProjects,reload:reloadOwners}=useProjectStatus(bots,signature,projects,threads,needs,visible&&!selected&&!!projects.size)
 const defaultBot=string(record(p.projectBots)[key])
 const term = q.trim().toLowerCase()
 const {starred,others,filtered}=useMemo(()=>{
   const all=[...projects].filter(([k, holders]) =>
     !term || [k, ...holders.flatMap(h => [h.item.name, h.item.description, h.profile])].some(t => t?.toLowerCase().includes(term)),
   )
   return {
     filtered:all,
     starred:all.filter(([k])=>favoriteSet.has(k)),
     others:all.filter(([k])=>!favoriteSet.has(k)),
   }
 },[projects,term,favoriteSet])
 const [limit,more]=useState(32)
 const activity=useProfileActivity(profiles,signature,visible&&!!selected)
 const chatProfiles=useMemo(
   ()=>!selected||!group?[]:key.startsWith('/')?profiles:[...new Set(group.map(h=>h.profile))],
   [selected,group,key,profiles],
 )
 const projectRootsList=useMemo(()=>[...projects.keys()],[projects])
 const loadProjectChats=useCallback(async (profile:string,signal:AbortSignal,force:boolean)=>{
   const listed: SessionRow[] = []
   const tree: ReturnType<typeof treeChats> = []
   let hasMore = false, partial = false
   const profileHolders=(group??[]).filter(h=>h.profile===profile)
   const treeTask=Promise.all(profileHolders.map(async({item})=>{
     try {
       const {project}=await window.hq.rpc(profile,'projects.project_sessions',{project_id:item.id,session_limit:limit})
       return {chats:treeChats(project),more:!!project?.hasMore,failed:false}
     } catch {
       return {chats:[] as ReturnType<typeof treeChats>,more:false,failed:true}
     }
   }))
   const storedTask=key.startsWith('/')
     ? (async()=>{
         const rows:SessionRow[]=[]
         let moreRows=false,failed=false
         try {
           const first=await fetchSessionsPage(owner,profile,'stored',{force,signal})
           rows.push(...first.sessions)
           let cursor=first.next_cursor||undefined
           const seen=new Set<string>()
           const maxPages=Math.ceil(limit/50)
           while(cursor&&seen.size+1<maxPages){
             signal.throwIfAborted()
             if(seen.has(cursor))throw Error('Repeated session page')
             seen.add(cursor)
             const page=await sessionPage({profile,scope:'stored',cursor},false,signal)
             rows.push(...page.sessions)
             cursor=page.next_cursor||undefined
           }
           moreRows=!!cursor
         } catch { failed=true }
         return {rows,moreRows,failed}
       })()
     : Promise.resolve(undefined)
   const liveTask=key.startsWith('/')
     ? fetchSessionsPage(owner,profile,'live',{force}).then(
         res=>({rows:res.sessions,failed:false}),
         ()=>({rows:[] as SessionRow[],failed:true}),
       )
     : Promise.resolve(undefined)
   const [treeResults,storedRes,liveRes]=await Promise.all([treeTask,storedTask,liveTask])
   signal.throwIfAborted()
   for(const res of treeResults){
     tree.push(...res.chats)
     hasMore||=res.more
     partial||=res.failed
   }
   if(storedRes){
     listed.push(...storedRes.rows)
     hasMore||=storedRes.moreRows
     partial||=storedRes.failed
   }
   if(liveRes){
     listed.push(...liveRes.rows)
     partial||=liveRes.failed
   }
   const marks=sessionListMarks(profile)
   const rows=projectConversations(profile,key,projectRootsList,listed,tree,marks)
   return {rows,more:hasMore,partial,owner:key,limit,marks}
 },[group,key,limit,owner,projectRootsList])
 const chats=useProfileResults(
   chatProfiles,
   loadProjectChats,
   [signature,key],
   [holderKey,limit,version],
   visible&&!!selected&&!!group,
   {id:'project.chats:'+key+':'+limit,domain:'sessions',ttlMs:SESSIONS_TTL_MS,dirty:activity},
 )
 const holders=useMemo(()=>new Set(group?.map(r=>r.profile)),[group])
 const choice=projectBotChoice(defaultBot,holders,selected?.profile??'ask')
 useEffect(()=>{
   if(!chats.value)return
   const existing=get().prefs.projectMembership
   const mapping={...existing}
   for(const [profile,result] of chats.value.results){
     if(result.owner!==key)continue
     if(!result.more&&!result.partial)for(const id of Object.keys(mapping)){
       if(mapping[id]===result.owner&&id.startsWith('['+JSON.stringify(profile)+','))delete mapping[id]
     }
     for(const row of result.rows)mapping[JSON.stringify([profile,row.id])]=result.owner
   }
   const projectMembership=Object.fromEntries(Object.entries(mapping).slice(-3000))
   if(!shallowEqualRecords(projectMembership,existing))pref({projectMembership})
 },[chats.value,key])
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
 const rowsByProfile=useMemo(()=>new Map(Array.from(chats.value?.results??[],([profile,page])=>
   [profile,page.owner===key?page.rows.filter(r=>!pendingSet.has(pairKey(profile,r.id))):[]])),[chats.value,key,pendingSet])
 const mergedProfiles=useMemo(()=>[...rowsByProfile.keys()],[rowsByProfile])
 const mergedRowsKey=useMemo(
   ()=>JSON.stringify([...rowsByProfile].map(([id,rows])=>[id,rows.filter(ordinaryChat).map(r=>r.id)])),
   [rowsByProfile],
 )
 const merged=useProfileResults(mergedProfiles,async (profile,signal)=>{
   const ids=(rowsByProfile.get(profile)??[]).filter(ordinaryChat).map(r=>r.id)
   const result=new Set<string>()
   for(let i=0;i<ids.length&&!signal.aborted;i+=32){
     for(const id of await window.hq.call('mergedChats',{profile,ids:ids.slice(i,i+32)}))result.add(id)
   }
   return result
 },[signature,key,onMerge],[mergedRowsKey,version],visible&&onMerge&&!!chats.value)
 const branch=record(p.projectBranchRows)[key]===true
 const localPins=record(p.projectPinsLocal)[key]===true
 const pins=useMemo(()=>stringList(record(p.projectPins)[key]),[p.projectPins,key])
 const pinSet=useMemo(()=>new Set(pins),[pins])
 const entries=useMemo(()=>{
   return Array.from(rowsByProfile).flatMap(([profile,rows])=>{
     const markMap=sessionListMarks(profile)
     const botRow=botMap.get(profile)
     const mainSid=threads[keyFor(profile)]?.sid
     const profileMerged=merged.value?.results.get(profile)
     return rows.filter(row=>!workspace||claw||!primaryChat(row,botRow?.session,mainSid)).map(row=>{
       const id=JSON.stringify([key,profile,row.id])
       const pinKey=sessionOrderKey(profile,row.id)
       const mark=markMap[row.id]
       const pinned=localPins?pinSet.has(pinKey):row.pinned??mark?.pinned
       const main=primaryChat(row,botRow?.session,mainSid)
       const chat=keyFor(profile,main?undefined:row.id)
       const thread=threads[chat]
       const cardActive=chatWorking(cards,thread,row.id)
       const automatic=projectAutoDone(row,{
         days, pinned:!!(pinned||mark?.pinned),
         merged:!!(onMerge&&profileMerged?.has(row.id)),
         attention:!!(needs.has(chat)||thread?.unread||thread?.running||cardActive||mark?.unread),
       })
       const waiting=needs.has(chat)
       const busy=thread?.running||row.is_active||row.running||row.status==='working'||cardActive
       return {profile,row,id,pinKey,pinned,waiting,busy,unread:thread?.unread||row.unread||mark?.unread,completed:done?.[id]??automatic}
     })
   }).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned) || millis(b.row.last_active??b.row.started_at)-millis(a.row.last_active??a.row.started_at))
 },[rowsByProfile,key,botMap,threads,merged.value,localPins,pinSet,cards,days,onMerge,needs,done,localRevision,workspace,claw])
 const flat=useHQ(s=>s.prefs.flatSessions)
 const show=useMemo(()=>details(p,flat),[p,flat])
 const singleBot=useMemo(()=>new Set(entries.map(entry=>entry.profile)).size===1,[entries])
 const today=useDayKey(dates.day)
 const render=({profile,row:r,id,completed,pinKey,pinned,waiting,busy,unread}:typeof entries[number])=>{
   const ownerBot=faces&&botMap.get(profile)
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
       {ownerBot?<Face bot={ownerBot} size={faceSize.inline} still />:!workspace&&<MessageSquare size={17} className="muted"/>}
       <span className="session-copy">
         <span className="session-subject ellipsis"><MutedBot profile={profile}/><ChatColor id={resolveSessionColorKey(colorMap, profile, r.id, host, isLegacyColorUnambiguous(host, totalBots))}/>{title}</span>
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
 const star = useCallback((id: string) => {
   const current = stringList(get().prefs.sessionPrefs.favoriteProjects)
   pref({sessionPrefs:{...get().prefs.sessionPrefs,favoriteProjects:toggle(current,id)}})
 }, [])
 const openProject = useCallback((id: string) => {
   previous.current={id,top:directory.current?.scrollTop??0}
   pick(id); more(32); fail(''); ask(false)
 }, [pick])
 const mutedProjects = record(p.projectNotify)
 const projectRow = ([id, holders]: [string, Holder[]]) => (
   <ProjectRow
     key={id}
     id={id}
     holders={holders}
     favorite={favoriteSet.has(id)}
     working={workingProjects.has(id)}
     unread={unreadProjects.get(id) ?? 0}
     muted={mutedProjects[id] === 'mute'}
     onOpen={openProject}
     onStar={star}
   />
 )
 const createProject = <Button icon={Plus} plain label={uiText("New project")} disabled={readOnly}
   onClick={() => openAgent('projects', 'new', bot.id)}/>
 return <div className="library other-sessions project-chats">
  <Feedback {...list}/>
  {key&&list.value&&!selected&&!list.pending&&<p className="session-index-note" role="status">{uiText("Project unavailable. Choose another project or refresh the list.")}</p>}
  {!!list.value?.failures.length&&<p className="session-index-note">Couldn’t load projects for {list.value.failures.map(v=>'@'+v).join(', ')}.</p>}
  {!selected?<><Query q={q} change={write} hint={uiText("Search projects")} refresh={()=>{list.reload();reloadOwners()}}/>
   <div className="directory-list" ref={directory}>
    {starred.length > 0 && <Section className="project-directory" title={uiText("Favorites")} action={createProject}>
      {starred.map(projectRow)}
    </Section>}
    {(!starred.length || others.length > 0) && <Section className="project-directory" title={uiText("Projects")} action={!starred.length && createProject}>
      {others.map(projectRow)}
      {list.value && !list.pending && !filtered.length && <Row>{uiText("No matching projects.")}</Row>}
    </Section>}
   </div>
  </>:<>
   <div className="project-heading">
     <Button autoFocus plain label={uiText("Back to projects")} icon={ChevronLeft} onClick={()=>pick('')}/>
     <ProjectIconButton key={key} id={key} name={selected.item.name}/>
     <span role="heading" aria-level={3} className="ellipsis" title={selected.item.name}>{selected.item.name}</span>
     {onMerge&&<Button label={uiText("Refresh merge status")} plain icon={RefreshCw} size={15} disabled={merged.pending} onClick={merged.reload}/>}
     {!readOnly&&<button className="project-new" aria-label={'New chat in '+selected.item.name} title={'New chat in '+selected.item.name}
       disabled={recording} onClick={()=>start(choice)}><Plus size={15}/>{uiText("New chat")}</button>}
   </div>
   {failure&&<p role="alert">{failure}</p>}
   {choosing&&<Section title={uiText("Choose a Bot")}>{[...holders].map(profile=><Row key={profile} action={()=>start(profile)}>Start with @{profile}</Row>)}</Section>}
   <Section className="project-threads">{entries.filter(r=>!r.completed).map(render)}</Section>
   {entries.some(r=>r.completed)&&<Section title={uiText("Done")}>{entries.filter(r=>r.completed).map(render)}</Section>}
   <Feedback {...chats} error={partial?'Some project chats could not be loaded.':undefined}/>
   {chats.value&&!chats.pending&&!partial&&!entries.length&&!canLoad&&<p className="session-index-note" role="status">{uiText("No chats in this project yet.")}</p>}
   {!!merged.value?.failures.length&&<p className="session-index-note">Merge status unavailable for {merged.value.failures.map(v=>'@'+v).join(', ')}.</p>}
   {canLoad&&<button ref={older} className="project-older" disabled={loadingMore} onClick={nextPage}>
     {loadingMore?'Loading older chats…':'Older chats'}<ChevronDown size={14}/>
   </button>}
  </>}
 </div>
}
