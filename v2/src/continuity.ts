import type { State } from './store'
import type { Attachment, Thread } from './shared/types'
import { recentChat, rosterCopy, type Shelf } from './shared/continuity'
import { emptyThread } from './shared/messages'
import { keyFor } from './shared/identity'
import { readDraftTitle } from './draftTitle'

type ReadState = ()=>State
type WriteState = (change:Partial<State>)=>void
type Subscribe = (f:(s:State,before:State)=>void)=>()=>void
type ReadDraft = (key:string)=>string

export function warmStart(data: Shelf, readDraft:ReadDraft):Partial<State>|undefined {
  const threads: Record<string,Thread>={}
  for (const c of data.chats) {
    const fresh = c.key===keyFor(c.profile,'draft-new')
    const draftTitle = fresh ? readDraftTitle(c.key) : undefined
    const t={...emptyThread(c.profile,c.requested), sid:c.sid,title:fresh ? draftTitle || 'New chat' : c.title,draftTitle,rows:c.rows,cachedAt:fresh ? undefined:c.savedAt,draft:readDraft(c.key)}
    threads[c.key]=t
  }
  const active=threads[data.selected]?.profile
  if(!active || !data.bots.some(b=>b.id===active))return
  return {bots:data.bots,active,key:data.selected,threads}
}
export function snapshot(state:State):Shelf {
  const chats=Object.entries(state.threads)
    .filter(([key,t])=>!t.branch && !t.submitting && !t.error && (t.sid|| key===keyFor(t.profile,'draft-new')))
    .sort(([a,l],[b,r])=>a===state.key?-1:b===state.key?1:(r.rows.at(-1)?.time??0)-(l.rows.at(-1)?.time??0))
    .slice(0,24).map(([key,t])=>recentChat(key,t,t.cachedAt))
  return {selected:state.key, bots:rosterCopy(state.bots),chats}
}

export async function readRecent(get:ReadState,set:WriteState,readDraft:ReadDraft) {
  if (!get().prefs.offlineChats || get().bots.length) return
  const data=await window.hq.call('recentChats',undefined)
  if(!data || get().bots.length || !get().prefs.offlineChats)return
  const view=warmStart(data,readDraft)
  if(view) set(view)
}
let warned=false
export function persistFiles(key:string,profile:string,files:Attachment[],warn:(message:unknown)=>void,links?:string[]) {
  return window.hq.call('draftFiles',{key,profile,ids:files.map(f=>f.id),links}).then(()=>true,()=>{
    if(!warned) warn('Couldn’t save attachments. Keep this chat open or choose them again after restart.')
    warned=true
    return false
  })
}
export async function restoreAttachments(get:ReadState,set:WriteState,readDraft:ReadDraft,valid:()=>boolean) {
  const stored=await window.hq.call('draftIndex',undefined)
  if (!stored?.length || !valid())return
  await Promise.all(stored.map(async ({key,profile,links})=>{
    const initial=get().threads[key]
    if(initial?.files.length || initial?.links?.length || initial?.submitting || !get().bots.some(b=>b.id===profile))return
    const files=await window.hq.call('restoreFiles',{key,profile})
    const now=get().threads[key]
    if(!valid() || (!files.length && !links?.length) || now?.submitting || now?.files.length || now?.links?.length || (initial && (now?.files!==initial.files || now?.links!==initial.links)))return
    const sid=key.slice(keyFor(profile).length)
    if(sid.startsWith('reply-') && !now)return
    const t=now??{...emptyThread(profile,sid && !sid.startsWith('draft-')?sid:undefined),draft:readDraft(key)}
    set({threads:{...get().threads,[key]:{...t,files,links}}})
  }))
}

export function watchContinuity(get:ReadState, subscribe:Subscribe,warn:(msg:unknown)=>void) {
  let pending: ReturnType<typeof setTimeout>|undefined
  let unavailable=false
  const flush=()=>{
    clearTimeout(pending)
    pending=undefined
    const s=get()
    if (!s.prefs.offlineChats || !s.bots.length || s.status!=='online' || !s.threads[s.key] || s.threads[s.key].cachedAt || s.threads[s.key].submitting)return
    const data=snapshot(s)
    if (!data.chats.length)return
    void window.hq.call('keepChats',data).catch(()=>{
      if(!unavailable) warn('Couldn’t save recent chats for offline use. Check secure storage in Settings.')
      unavailable=true
    })
  }
  const stop=subscribe((state,old)=>{
    const t=state.threads[state.key]
    const before=old.threads[old.key]
    if(old.prefs.offlineChats && !state.prefs.offlineChats) {
      clearTimeout(pending)
      pending=undefined
      void window.hq.call('clearChats',undefined).catch(warn)
      return
    }
    if(!state.prefs.offlineChats || !t || state.status!=='online')return
    if (t.rows!==before?.rows || state.key!==old.key || state.status!==old.status ||
        t.cachedAt!==before?.cachedAt || t.submitting!==before?.submitting || state.bots!==old.bots ||
        !old.prefs.offlineChats) {
      // A sustained token stream must not trigger encryption on every frame.
      if(!pending) pending=setTimeout(flush,t.running?2600:480)
    }
  })
  const leaving=()=>{if(pending) flush()}
  window.addEventListener('pagehide',leaving)
  return ()=>{stop();leaving(); window.removeEventListener('pagehide',leaving)}
}
