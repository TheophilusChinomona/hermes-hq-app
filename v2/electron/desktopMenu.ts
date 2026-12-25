import type {MenuItemConstructorOptions as Item,Rectangle} from 'electron'
import {placeNumber,type DesktopMenu} from '../src/shared/desktop'
import {record} from '../src/shared/identity'
import {chatMenu,chatMenuItems} from '../src/shared/chatMenu'

export function menuState(value:DesktopMenu):DesktopMenu{
 const v=record(value)
 const places:DesktopMenu['places']=[]
 if(Array.isArray(v.places))for(const item of v.places.slice(0,100)){
   const {id,label}=record(item)
   if(typeof id==='string'&&/^[a-z][\w:.-]{0,80}$/.test(id)&&typeof label==='string'&&
    label.length<=96&&!/[\x00-\x1f]/.test(label)&&!places.some(p=>p.id===id))places.push({id,label})
 }
 const recent:NonNullable<DesktopMenu['recent']>=[]
 if(Array.isArray(v.recent))for(const item of v.recent.slice(0,3)){
   const {id,label,room}=record(item)
   if(typeof id!=='string'||!id||id.length>140||/[\x00-\x1f]/.test(id)||typeof label!=='string'||!label.trim()||/[\x00-\x1f]/.test(label))continue
   if(!recent.some(b=>b.id===id))recent.push({id,label:label.slice(0,70),room:room===true})
 }
 return {canUseTasks:v.canUseTasks===true,canUseFavorites:v.canUseFavorites===true,canMemo:v.canMemo===true,
  recent,editing:v.editing===true,ready:v.ready===true,places,terminal:v.terminal===true,tasks:v.tasks===true,botChat:v.botChat===true,
  recordingShortcut:v.recordingShortcut===true,
  chat:chatMenu(v.chat),
  talk:v.talk==='muted'||v.talk==='live'?v.talk:undefined}
}
type Dispatch=(action:string)=>void
export function goCommands(s:DesktopMenu,dispatch:Dispatch):Item[]{
 const key=(label:string,action:string,accelerator?:string):Item=>({id:'hq-command:'+action,label,accelerator,click:()=>dispatch(action)})
 return [
   key('Back','desk.back','CmdOrCtrl+['),
   ...(process.platform==='darwin'?[key('Forward','desk.forward','CmdOrCtrl+]')]:[]),
   key('Previous Chat','desk.previousChat',s.editing?undefined:'CmdOrCtrl+Up'),
   key('Next Chat','desk.nextChat',s.editing?undefined:'CmdOrCtrl+Down'),
   ...(s.canUseFavorites?[key('Favorites','desk.go.quick-actions','CmdOrCtrl+Shift+K')]:[]),
   {type:'separator'},
   ...s.places.map(({id,label},index)=>{
     const number=placeNumber(index,s.places.length)
     return key(label,'desk.go.'+id,number?'CmdOrCtrl+'+number:undefined)
   }),
   key('Edit Pins…','desk.pins'),
   {type:'separator'},
   key('Previous Tab','desk.previousTab','CmdOrCtrl+Shift+['),
   key('Next Tab','desk.nextTab','CmdOrCtrl+Shift+]'),
   ...(s.terminal?[key('New Terminal Tab','desk.newTab','CmdOrCtrl+T')]:[]),
 ]
}
export function chatCommands(s:DesktopMenu,dispatch:Dispatch,text?:(key:string)=>string,mac=process.platform==='darwin'):Item[]{
 return chatMenuItems(s.chat,s.talk,text).flatMap(group=>[{type:'separator' as const},...group.map(({label,action,accelerator,enabled,checked}):Item=>({
   id:'hq-command:'+action,label,enabled,accelerator:mac?accelerator:accelerator?.replace('Control+Command','Ctrl+Alt'),
   ...(checked===undefined?{}:{type:'checkbox' as const,checked}),click:()=>dispatch(action),
 }))])
}
export function dockCommands(s:DesktopMenu,dispatch:Dispatch,text:(key:string)=>string=key=>key):Item[]{
 const memo=s.recent?.find(x=>!x.room)
 const button=(label:string,action:string):Item=>({label:text(label),click:()=>dispatch(action)})
 return [
   ...s.talk?[button(s.talk==='muted'?'Unmute Talk':'Mute Talk','desk.talkMute'),button('End Talk','desk.talkEnd'),{type:'separator' as const}]:[],
   button(s.botChat?'Open Bot Chat':'New Chat','desk.new'),
   ...(s.canUseFavorites?[button('Favorites','desk.go.quick-actions')]:[]),
   ...(memo&&s.canMemo?[{label:text('Record Voice Memo for %@').replace('%@',()=>memo.label),click:()=>dispatch('desk.memo.'+memo.id)}]:[]),
   ...(s.recent??[]).slice(0,2).map(x=>({label:text('Open %@').replace('%@',()=>x.label),click:()=>dispatch('desk.recent.'+x.id)})),
   button('Search Sessions','desk.searchChats'),
   ...(s.canUseTasks?[button('Tasks','desk.go.tasks')]:[]),
   button('Gateways','gateways')
 ]
}
export function titleAction(preference:string,legacyMinimize=false) {
  if (preference === 'None') return 'none'
  if (preference === 'Minimize' || (!preference && legacyMinimize)) return 'minimize'
  return 'zoom'
}

export function restoreWindow(raw:unknown,areas:Rectangle[],primary:Rectangle){
 const saved=record(raw)
 const width=Number(saved.width),height=Number(saved.height),x=Number(saved.x),y=Number(saved.y)
 const valid=[width,height].every(n=>Number.isSafeInteger(n)&&n>0)
 const display=valid&&Number.isSafeInteger(x)&&Number.isSafeInteger(y)?
    areas.find(a=>x+width/2>=a.x&&x+width/2<a.x+a.width&&y+height/2>=a.y&&y+height/2<a.y+a.height):undefined
 const area=display||primary
 const size={width:Math.max(520,Math.min(area.width,valid?width:1440)),height:Math.max(500,Math.min(area.height,valid?height:910))}
 return display?{...size,x:Math.max(area.x,Math.min(x,area.x+area.width-size.width)),
    y:Math.max(area.y,Math.min(y,area.y+area.height-size.height))}:size
}
