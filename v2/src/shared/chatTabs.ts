import { millis, storedId } from './identity'
import { ordinaryChat } from './sessionVisibility'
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

type Listed = Parameters<typeof storedId>[0] & Parameters<typeof ordinaryChat>[0]
const MAX_CARRIED = 12
const rowTime = (row: Listed) => millis(row.last_active_at ?? row.started_at)
// Scheduled runs share the stored page with chats, so a chat can slip off the
// first page while nothing about it changed. Keep those rows. A chat missing
// from inside the page's own range was archived or deleted.
export function carryRows<T extends Listed>(before: T[], next: { rows: T[]; more: boolean }): T[] {
  if (!next.more || !next.rows.length) return next.rows
  const ids = new Set(next.rows.map(storedId))
  const times = next.rows.filter(row => !row.pinned).map(rowTime).filter(Boolean)
  if (!times.length) return next.rows
  const oldest = Math.min(...times)
  const carried = before.filter(row => !ids.has(storedId(row)) && ordinaryChat(row) && rowTime(row) > 0 && rowTime(row) < oldest)
    .sort((a, b) => rowTime(b) - rowTime(a)).slice(0, MAX_CARRIED)
  return carried.length ? [...next.rows, ...carried] : next.rows
}
