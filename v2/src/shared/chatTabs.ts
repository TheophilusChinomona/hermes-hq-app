export interface ChatTab {
 id:string
 title:string
 working:boolean
 needs:boolean
 unread:boolean
 pinned:boolean
 at:number
 detail?:string
}
export interface TabOrder {
 order:string[]
 kept:Set<string>
 removed:Set<string>
}
export function tabOrder():TabOrder {
 return {order:[],kept:new Set(),removed:new Set()}
}
// Match SessionStrip.macSelect / settled. Priority decides which seven chats
// fit. Keep the position of surviving tabs when a reply lands or a pin changes.
export function selectTabs(chats:ChatTab[],selected:string|undefined,order:TabOrder) {
 const priority=(row:ChatTab)=>row.id===selected?0:row.working||row.needs?1:row.unread?2:row.pinned?3:order.kept.has(row.id)?4:5
 const eligible=chats.filter(r=>priority(r)<5||!order.removed.has(r.id))
 const chosen=eligible.sort((a,b)=>priority(a)-priority(b)||b.at-a.at).slice(0,7)
 const live=new Map(chosen.map(row=>[row.id,row]))
 const previous=order.order.flatMap(id=>live.has(id)?[live.get(id)!]:[])
 const rank=(r:ChatTab)=>r.working?0:r.unread?1:2
 const incoming=chosen.filter(r=>!order.order.includes(r.id)).sort((a,b)=>rank(a)-rank(b)||b.at-a.at)
 return {tabs:[...incoming,...previous],sticky:chosen.filter(r=>priority(r)<=3).map(r=>r.id)}
}
export function rememberTabs(state:TabOrder,selection:ReturnType<typeof selectTabs>){
 state.order=selection.tabs.map(r=>r.id)
 for(const id of selection.sticky) {
   state.kept.add(id)
   state.removed.delete(id)
 }
}
export function dismissTab(state:TabOrder,id:string){
 state.order=state.order.filter(s=>s!==id)
 state.kept.delete(id)
 state.removed.add(id)
}
