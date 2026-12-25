import { threadList } from './threadViews'
import type { State } from './store'
import type { Attachment, Thread } from './shared/types'
import { recentChat, rosterCopy, type DraftRef, type Shelf } from './shared/continuity'
import { emptyThread } from './shared/messages'
import { keyFor } from './shared/identity'
import { readDraftTitle } from './draftTitle'

type ReadState = ()=>State
type WriteState = (change:Partial<State>)=>void
type Subscribe = (f:(s:State,before:State)=>void)=>()=>void
type ReadDraft = (key:string)=>string

export function warmStart(data: Shelf, readDraft:ReadDraft, last?:string):Partial<State>|undefined {
  const threads: Record<string,Thread>={}
  for (const c of data.chats) {
    const fresh = c.key===keyFor(c.profile,'draft-new')
    const draftTitle = fresh ? readDraftTitle(c.key) : undefined
    const t={...emptyThread(c.profile,c.requested), sid:c.sid,title:fresh ? draftTitle || 'New chat' : c.title,draftTitle,rows:c.rows,cachedAt:fresh ? undefined:c.savedAt,draft:readDraft(c.key)}
    threads[c.key]=t
  }
  const active=threads[data.selected]?.profile
  if(!active || !data.bots.some(b=>b.id===active))return
  // The Bot selection and draft are saved synchronously. Closing a gateway
  // immediately after typing can leave the offline copy one selection behind.
  if (last && last !== active && data.bots.some(b => b.id === last && !b.hidden)) {
    const key = keyFor(last)
    if (threads[key]?.draft ?? readDraft(key)) {
      // Leave a missing thread absent so the live roster loads its history on boot.
      return { bots: data.bots, active: last, key, threads }
    }
  }
  return {bots:data.bots,active,key:data.selected,threads}
}
export function shelfEntries(state:Pick<State,'threads'|'key'>) {
  return Object.entries(state.threads)
    .filter(([key,t])=>!t.branch && !t.submitting && !t.error && (t.sid|| key===keyFor(t.profile,'draft-new')))
    .sort(([a,l],[b,r])=>a===state.key?-1:b===state.key?1:(r.rows.at(-1)?.time??0)-(l.rows.at(-1)?.time??0))
    .slice(0,24)
}
export function snapshot(state:State):Shelf {
  const chats=shelfEntries(state).map(([key,t])=>recentChat(key,t,t.cachedAt))
  return {selected:state.key, bots:rosterCopy(state.bots),chats}
}

export async function readRecent(get:ReadState,set:WriteState,readDraft:ReadDraft) {
  void window.hq.call('offlineCopies',{on:get().prefs.offlineChats}).catch(()=>{})
  if (!get().prefs.offlineChats || get().bots.length) return
  const data=await window.hq.call('recentChats',undefined)
  if(!data || get().bots.length || !get().prefs.offlineChats)return
  const view=warmStart(data,readDraft,get().prefs.last)
  if(view) set(view)
}
let warned=false
let restoring: Set<string> | undefined
// A new reply has no server session or shelf entry. Keep its verified
// selection separate until the user opens the matching parent and anchor.
const replySelections = new Map<string, { owner: string; files: Attachment[]; links?: string[] }>()
function replyOwner(state: State, profile: string) {
  const h = state.host
  return JSON.stringify([profile, h?.gatewayId, h?.favoriteAccountDigest, h?.account?.provider, h?.account?.user])
}
export function takeReplySelection(state: State, key: string, profile: string) {
  const saved = replySelections.get(key)
  replySelections.delete(key)
  if (saved && saved.owner === replyOwner(state, profile) && state.bots.some(b => b.id === profile))
    return { files: saved.files, links: saved.links }
}
export const waitingForFiles = (state: State, key: string) =>
  state.restoringFiles === 'index' || !!state.restoringFiles?.has(key)
export function persistFiles(key:string,profile:string,files:Attachment[],warn:(message:unknown)=>void,links?:string[]) {
  restoring?.add(key)
  replySelections.delete(key)
  return window.hq.call('draftFiles',{key,profile,ids:files.map(f=>f.id),links}).then(()=>true,()=>{
    if(!warned) warn('Couldn’t save attachments. Keep this chat open or choose them again after restart.')
    warned=true
    return false
  })
}
export async function restoreAttachments(get: ReadState, set: WriteState, readDraft: ReadDraft, valid: () => boolean) {
  const generation = crypto.randomUUID()
  const touched = new Set<string>()
  restoring = touched
  replySelections.clear()
  set({ restoringFiles: 'index' })
  const threads = get().threads
  let host = get().host
  const current = () => {
    const state = get()
    // The first host read can race the first roster on launch.
    host ??= state.host
    return restoring === touched && valid() && state.status === 'online' && (!host || !!state.host) &&
      state.host?.gatewayId === host?.gatewayId && state.host?.favoriteAccountDigest === host?.favoriteAccountDigest &&
      state.host?.account?.provider === host?.account?.provider && state.host?.account?.user === host?.account?.user
  }
  // Capture selection identity before indexing. Typing changes the thread,
  // but leaves the file and link selections intact.
  const eligible = ({ key, profile }: DraftRef, before = threads[key]) => {
    const now = get().threads[key]
    return current() && !touched.has(key) && get().bots.some(b => b.id === profile) &&
      (!now || now.profile === profile) && !now?.submitting && !now?.files.length && !now?.links?.length &&
      (!before || (now?.files === before.files && now?.links === before.links))
  }
  let opened = false
  try {
    const stored = await window.hq.call('draftIndex', { generation })
    opened = stored.length > 0
    if (!opened || !current()) return
    const waiting = new Map(stored.map(row => [row.key, row]))
    const pending = new Set(stored.filter(row => eligible(row)).map(row => row.key))
    set({ restoringFiles: new Set(pending) })
    let failed = false
    const worker = async () => {
      while (waiting.size && current()) {
        const row = waiting.get(get().key) ?? waiting.values().next().value!
        const { key, profile, links } = row
        waiting.delete(key)
        const before = get().threads[key]
        const sid = key.slice(keyFor(profile).length)
        try {
          if (!eligible(row)) continue
          const checked = await window.hq.call('restoreFiles', { generation, key, profile }).catch(() => undefined)
          if (!eligible(row, before)) continue
          // Never enable sending just the text after a failed file check.
          // Reuse the existing missing-file affordance, with no file grants.
          if (!checked) failed = true
          const files = checked ?? row.labels.map(file => ({...file, missing: true}))
          if (!files.length && !links?.length) continue
          if (sid.startsWith('reply-') && !get().threads[key]) {
            replySelections.set(key, { owner: replyOwner(get(), profile), files, links })
            continue
          }
          const thread = get().threads[key] ?? {
            ...emptyThread(profile, sid && !sid.startsWith('draft-') ? sid : undefined),
            draft: readDraft(key),
          }
          set({ threads: { ...get().threads, [key]: { ...thread, files, links } } })
        } catch {
          failed = true
        } finally {
          if (pending.delete(key) && restoring === touched) set({ restoringFiles: new Set(pending) })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, waiting.size) }, worker))
    if (failed && current()) throw Error('Unable to restore file selections.')
  } finally {
    if (restoring === touched) {
      restoring = undefined
      set({ restoringFiles: undefined })
    }
    if (opened) await window.hq.call('restoreFiles', { generation, finish: true })
  }
}

export function watchContinuity(get:ReadState, subscribe:Subscribe,warn:(msg:unknown)=>void) {
  let pending: ReturnType<typeof setTimeout>|undefined
  let unavailable=false
  // Include selection and sanitized content, excluding only the capture clock.
  // Main handles keep/clear in IPC order and atomically replaces the sealed file.
  let last: { signature: string } | undefined
  const flush=()=>{
    clearTimeout(pending)
    pending=undefined
    const s=get()
    if (!s.prefs.offlineChats || !s.bots.length || s.status!=='online' || !s.threads[s.key] || s.threads[s.key].cachedAt || s.threads[s.key].submitting)return
    const data=snapshot(s)
    if (!data.chats.length)return
    const signature = JSON.stringify(data, (key, value) => key === 'savedAt' ? undefined : value)
    if (last?.signature === signature) return
    const attempt = { signature }
    last = attempt
    void window.hq.call('keepChats',data).catch(()=>{
      if (last === attempt) last = undefined
      if(!unavailable) warn('Couldn’t save recent chats for offline use. Check secure storage in Settings.')
      unavailable=true
    })
  }
  const stop=subscribe((state,old)=>{
    const t=state.threads[state.key]
    const before=old.threads[old.key]
    if (state.host?.gatewayId !== old.host?.gatewayId || state.host?.account !== old.host?.account)
      last = undefined
    if(old.prefs.offlineChats && !state.prefs.offlineChats) {
      last = undefined
      clearTimeout(pending)
      pending=undefined
      void window.hq.call('clearChats',undefined).then(()=>window.hq.call('offlineCopies',{on:false})).catch(warn)
      return
    }
    if(!old.prefs.offlineChats && state.prefs.offlineChats)void window.hq.call('offlineCopies',{on:true}).catch(warn)
    if(!state.prefs.offlineChats || !t || state.status!=='online')return
    const backgroundSettled = threadList(state) !== threadList(old) && Object.keys(state.threads).some(key => {
      if (key === state.key) return false
      const next = state.threads[key], prior = old.threads[key]
      return next !== prior && !next.running && !next.submitting &&
        (prior?.submitting || prior?.running || next.rows !== prior?.rows)
    })
    if (backgroundSettled || t.rows!==before?.rows || state.key!==old.key || state.status!==old.status ||
        t.cachedAt!==before?.cachedAt || t.submitting!==before?.submitting || state.bots!==old.bots ||
        !old.prefs.offlineChats) {
      // A sustained token stream must not trigger encryption on every frame.
      if(!pending) pending=setTimeout(flush,t.running?2600:480)
    }
  })
  const leaving=()=>flush()
  window.addEventListener('pagehide',leaving)
  return ()=>{stop();leaving(); window.removeEventListener('pagehide',leaving)}
}
