import { uiText } from './shared/localization'
import {modelKeys} from './shared/modelPreferences'
import type {ModelView} from '../electron/uiPreferences'
import { windowHidden, onVisibilityChange, offVisibilityChange } from './windowVisibility'
import {controlKeys, controlSources, publishControls, readControls} from './shared/syncedControls'
import type {State,Preferences} from './store'
import {record,string} from './shared/identity'
import {readQuickBoard} from './shared/quickActions'
import {allowedSetting,hiddenHQ,hiddenLocal,sameValue,stringList,syncNames,type SyncName,type SyncData,type AdvancedPreferences} from './shared/sync'
type Get=()=>State
type Listen=(s:State,previous:State)=>void
const since2001=978307200
const syncEvent='hq.request.sync'
export function syncNow(){window.dispatchEvent(new Event(syncEvent))}
const names=(p:Preferences)=>p.synced.filter(n=>syncNames.includes(n))
const settingsKeys=new Set([...controlKeys,'hqn.appearance','hq.chat.toolCallStyle','hq.chat.toolCallsAfterReply','hq.chat.fileChanges','hq.chat.showFileChanges','hq.voice.sendOnRelease'])
export function outgoing(p:Preferences):SyncData{
 const data:SyncData={}
 for(const n of names(p)){
  if(n==='bots')data.bots={pinOrder:p.pinned,rowOrder:p.rowOrder.length?p.rowOrder:null}
  if(n==='hidden')data.hidden=p.hiddenArtifacts.flatMap(k=>hiddenHQ(k)??[]).slice(-400)
  if(n==='sessions')data.sessions=p.sessionPrefs
  if(n==='favorites')data.favorites=p.quickBoard
  if(n==='providers')data.providers=p.providerPrefs
  if(n==='library')data.library={
    'hq.prompts.library':p.snippets.map(({id,text,title,updated})=>({id:id.toLowerCase(),text,title,updated:updated?updated/1000-since2001:0})),
    'hq.voice.wordFixes':p.wordFixes
  }
  if(n==='settings')data.settings={
    ...Object.fromEntries(Object.entries(p.appearance).filter(([k])=>allowedSetting(k))),
    ...publishControls(p),
    'hq.voice.sendOnRelease':p.memoOnRelease!==false,
    'hqn.appearance':p.theme,'hq.chat.toolCallStyle':p.toolLayout,'hq.chat.toolCallsAfterReply':p.keepSteps?'keep':'hide',
    'hq.chat.showFileChanges':p.fileChanges!=='hidden','hq.chat.fileChanges':({hidden:'off',folded:'folded',expanded:'open'})[p.fileChanges],
  }
 }
 return data
}

export function adopt(p:Preferences,reply:SyncData,sent:SyncData):Partial<Preferences>{
 const changes:Partial<Preferences>={}
 const now=outgoing(p)
 // User edits during a network call win and are retried on the next pass.
 for(const n of names(p)){
  const value=reply[n]
  if(!value || !sameValue(sent[n],now[n]) || sameValue(value,now[n]))continue
  const data=record(value)
  if(n==='bots'){
   changes.pinned=stringList(data.pinOrder,64)
   changes.rowOrder=Array.isArray(data.rowOrder)?stringList(data.rowOrder,1000):[]
  }
  if(n==='hidden'){
   const reserved=p.hiddenArtifacts.filter(k=>!hiddenHQ(k))
   const older=p.hiddenArtifacts.filter(k=>!!hiddenHQ(k)).slice(0,-400)
   changes.hiddenArtifacts=[...new Set([...reserved,...older,...stringList(value).flatMap(k=>hiddenLocal(k)??[])])].slice(-5000)
  }
  if(n==='sessions')changes.sessionPrefs=data as AdvancedPreferences
  if(n==='providers')changes.providerPrefs=data as AdvancedPreferences
  if(n==='favorites')changes.quickBoard=readQuickBoard(data)
  if(n==='library'){
   const old=new Map(p.snippets.map(s=>[s.id.toLowerCase(),s]))
   const library=data['hq.prompts.library']
   changes.snippets=Array.isArray(library)?library.map(s=>({
     id:string(s.id),text:string(s.text),title:string(s.title),updated:(Number(s.updated)+since2001)*1000,favorite:old.get(string(s.id).toLowerCase())?.favorite
   })):[]
   const fixes=data['hq.voice.wordFixes']
   changes.wordFixes=Array.isArray(fixes)?fixes.filter(w=>w&&typeof w.heard==='string'&&typeof w.meant==='string').slice(0,200).map(w=>({heard:w.heard,meant:w.meant})):[]
  }
  if(n==='settings'){
   const appearance:AdvancedPreferences=Object.fromEntries(Object.entries(p.appearance).filter(([k])=>!allowedSetting(k)))
   const controls=readControls(data)
   for(const key of controlSources)if(p[key]!==undefined&&!Object.hasOwn(controls,key)){
      Object.assign(controls,{[key]:key==='askNewProject'?true:undefined})
   }
   Object.assign(changes,controls)
   for(const [k,v] of Object.entries(data)){
    if(!allowedSetting(k)||settingsKeys.has(k))continue
    if(typeof v==='string'||typeof v==='boolean'||typeof v==='number'||Array.isArray(v)||v && typeof v==='object')
      appearance[k]=v as AdvancedPreferences[string]
   }
   changes.appearance=appearance
   const theme=data['hqn.appearance'],layout=string(data['hq.chat.toolCallStyle']),keep=data['hq.chat.toolCallsAfterReply']
   // The gateway represents a removed preference with a null value. By the
   // time we adopt the merged document the key is absent. Reset the dedicated
   // fields too, or the old Mac value will be republished on the next pass.
   if(theme==='dark'||theme==='light'||theme==='system')changes.theme=theme
   else if(theme===undefined)changes.theme='system'
   if(['line','bottom','header','bubbles','rows'].includes(layout))changes.toolLayout=layout as Preferences['toolLayout']
   else if(!Object.hasOwn(data,'hq.chat.toolCallStyle'))changes.toolLayout='line'
   if(keep==='keep'||keep==='hide')changes.keepSteps=keep==='keep'
   else if(keep===undefined)changes.keepSteps=true
   if(typeof data['hq.voice.sendOnRelease']==='boolean')changes.memoOnRelease=data['hq.voice.sendOnRelease']
   else if(!Object.hasOwn(data,'hq.voice.sendOnRelease'))changes.memoOnRelease=true
   const mode=data['hq.chat.fileChanges']
   if(['open','off','folded'].includes(string(mode)))changes.fileChanges=mode==='open'?'expanded':mode==='off'?'hidden':'folded'
   else if(data['hq.chat.showFileChanges']===false)changes.fileChanges='hidden'
   else if(mode===undefined)changes.fileChanges='folded'
  }
 }
 return changes
}

const sources:Record<SyncName,(keyof Preferences)[]>={
 bots:['pinned','rowOrder'],hidden:['hiddenArtifacts'],sessions:['sessionPrefs'],favorites:['quickBoard'],
 library:['snippets','wordFixes'],providers:['providerPrefs'],settings:[...controlSources,'appearance','theme','toolLayout','keepSteps','fileChanges','memoOnRelease']
}
export function syncConnectionChanged(s:State,old:State){
 const a=s.host,b=old.host
 return s.status!==old.status || a!==b && (!a||!b||a.gatewayId!==b.gatewayId||a.engine!==b.engine||
   a.readOnly!==b.readOnly||a.account?.user!==b.account?.user||a.account?.provider!==b.account?.provider||
   a.favoriteAccountDigest!==b.favoriteAccountDigest)
}
export function modelView(p:Preferences):ModelView{
 const a=p.appearance
 return {stars:stringList(a[modelKeys.stars],20000),folded:stringList(a[modelKeys.folded],20000),
   presets:record(a[modelKeys.presets]) as ModelView['presets'],hidden:stringList(p.providerPrefs.hidden,20000)}
}
export function adoptModels(p:Preferences,sent:ModelView,result:ModelView):Partial<Preferences>{
 const now=modelView(p)
 const appearance={...p.appearance}
 for(const [field,key] of [['stars',modelKeys.stars],['folded',modelKeys.folded],['presets',modelKeys.presets]] as const){
   if(!sameValue(now[field],sent[field]))continue
   if(Object.keys(result[field]).length)appearance[key]=result[field]
   else delete appearance[key]
 }
 return {
   ...(!sameValue(appearance,p.appearance)?{appearance}:{}),
   ...(sameValue(now.hidden,sent.hidden)&&!sameValue(now.hidden,result.hidden)?{providerPrefs:{...p.providerPrefs,hidden:result.hidden}}:{}),
 }
}
export function startSync(get:Get,set:(s:Partial<State>)=>void,change:(p:Partial<Preferences>)=>void,listen:(f:Listen)=>()=>void){
 let timer:number|undefined,stopped=false,busy=false,retry=false,applying=false
 let failures=0,generation=0,idle=false
 const ready=()=>{
   const s=get()
   return (!!s.prefs.synced.length || s.prefs.desktopModels===true) && s.status==='online' && s.bots.some(b=>b.id==='default') && s.host && s.host.engine!=='openclaw' && !s.host.readOnly
 }
 // Suspend only successful periodic refreshes. Pending local edits, manual
 // requests and failure retries must still reach the other devices.
 const schedule=(delay=600,periodic=false)=>{
   window.clearTimeout(timer)
   idle=periodic
   // A fast reply must not overwrite a still-debouncing local edit with
   // the next idle timer, especially while the window is hidden.
   if(busy){retry=true;return}
   if(!stopped && ready() && !(idle&&windowHidden()))timer=window.setTimeout(run,delay)
 }
 async function run(){
  if(!ready()||stopped||idle&&windowHidden())return
  if(busy){retry=true;return}
  busy=true
  idle=false
  const started=generation
  set({syncStatus:{...get().syncStatus,busy:true,message:undefined}})
  try{
    const sent=outgoing(get().prefs)
    const reply=Object.keys(sent).length ? await window.hq.call('preferenceSync',{data:sent}) : {data:{},at:Date.now()}
    if(stopped||started!==generation)return
    if(ready()){
      const changes=adopt(get().prefs,reply.data,sent)
      applying=true
      try{if(Object.keys(changes).length)change(changes)}
      finally{applying=false}
    }
    if(ready()&&get().prefs.desktopModels===true){
      const local=modelView(get().prefs)
      const shared=await window.hq.call('desktopModels',local)
      if(stopped||started!==generation||!ready())return
      const merged=adoptModels(get().prefs,local,shared)
      applying=true
      try{if(Object.keys(merged).length)change(merged)}
      finally{applying=false}
    }
    failures=0
    set({syncStatus:{at:reply.at}})
  }catch(e){
    if(stopped||started!==generation)return
    failures++
    set({syncStatus:{at:get().syncStatus?.at,message:String(e).includes('60 KB')?'One record exceeds 60 KB. Your changes are saved here.':uiText('Could not sync. Check the connection, secure storage and gateway version. Changes are saved on this Mac.')}})
  }finally{
    busy=false
    if(!stopped && ready()){
      if(retry||started!==generation)schedule(400)
      else schedule(Math.min(600000,60000*2**Math.min(4,failures)),!failures)
    }
    retry=false
  }
 }
 const stop=listen((s,old)=>{
   if(applying)return
   if(syncConnectionChanged(s,old)||s.prefs.desktopModels!==old.prefs.desktopModels||s.prefs.synced!==old.prefs.synced&&!sameValue(s.prefs.synced,old.prefs.synced)){
     generation++
     failures=0
     if(s.syncStatus)set({syncStatus:undefined})
     schedule()
   }
   else if(!old.bots.length && s.bots.length)schedule()
   else if(s.prefs.desktopModels && (s.prefs.appearance!==old.prefs.appearance||s.prefs.providerPrefs!==old.prefs.providerPrefs))schedule()
   else if(s.prefs!==old.prefs && s.prefs.synced.some(n=>sources[n].some(k=>s.prefs[k]!==old.prefs[k])))schedule()
 })
 const manual=()=>schedule(0)
 const onFocus=()=>{if(!windowHidden()&&!busy&&Date.now()-(get().syncStatus?.at??0)>30000)schedule()}
 const visibility=()=>{
   if(!idle)return
   if(windowHidden())window.clearTimeout(timer)
   else schedule(Math.max(0,60000-(Date.now()-(get().syncStatus?.at??0))),true)
 }
 window.addEventListener(syncEvent,manual)
 window.addEventListener('focus',onFocus)
 onVisibilityChange(visibility)
 schedule()
 return ()=>{
  stopped=true
  stop()
  window.clearTimeout(timer)
  window.removeEventListener(syncEvent,manual)
  window.removeEventListener('focus',onFocus)
  offVisibilityChange(visibility)
 }
}
