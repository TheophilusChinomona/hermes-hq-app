import {record,string} from './identity'
export type SidebarChat={sid:string;task?:boolean;name:string;time:number;attention:boolean;running:boolean;unread:boolean;pinned:boolean}
export const placements:[string,string][]=[
 ['off','Off'],['active','Active chats'],['pinned','Pinned only'],...[1,2,3,5].map(n=>['recent:'+n,'Pinned + '+n+' recent'] as [string,string])
]
export function placement(mode:unknown){
 return placements.find(([key])=>key===mode)?.[0]??'off'
}
export function shortcuts(raw:unknown){
 const seen=new Set<string>()
 return Array.isArray(raw)?raw.flatMap(value=>{
   const {profile,id}=record(value),key=JSON.stringify([profile,id])
   if(!string(profile)||!string(id)||string(id).length>200||seen.has(key))return []
   seen.add(key);return [{profile:string(profile),id:string(id)}]
 }):[]
}
export function underBot(rows:SidebarChat[],mode:string,manual:string[]){
 const all=new Map(rows.map(r=>[r.sid,r]))
 const chosen:SidebarChat[]=[]
 for(const sid of manual){
   const row=all.get(sid)
   if(row){chosen.push(row);all.delete(sid)}
 }
 const rest=[...all.values()].sort((a,b)=>b.time-a.time)
 if(mode==='active'){
   const rank=(r:SidebarChat)=>r.attention?0:r.running?1:2
   chosen.push(...rest.filter(s=>s.attention||s.running||s.unread).sort((a,b)=>rank(a)-rank(b)).slice(0,5))
 }else if(mode!=='off'){
   chosen.push(...rest.filter(s=>s.pinned).slice(0,5))
   if(placement(mode).startsWith('recent:'))chosen.push(...rest.filter(s=>!s.pinned).slice(0,Number(mode.slice(7))))
 }
 return {shown:chosen,more:mode==='off'?0:rows.length-chosen.length}
}
