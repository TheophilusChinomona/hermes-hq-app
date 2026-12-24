import { forgetMetadata, cacheKey, sessionMarks, type Mark } from './sessionMetadata'
export { sessionMarks, sessionListMarks } from './sessionMetadata'
import { gatewayScope, invalidateSessionCache } from './sessionReads'
import {isTaskRow} from './shared/taskChatIndex'
import {ordinaryChat} from './shared/sessionVisibility'
import { readDraftTitle } from './draftTitle'
import {threadLinks} from './shared/threads'
import {allowedWhileWorking,reviewStamp} from './shared/sessionReview'
import type { CanonicalSessionListRow } from '../vendor/hermes/gateway-contract.generated'
import { keyFor, storedId } from './shared/identity'
import type { Thread } from './shared/types'
import {
  bumpNavigation,
  get,
  loadChat,
  navigationGeneration as storeNavigationGeneration,
  pref,
  selectBot,
  set,
  setDraft,
  setSideUnread,
  toast,
} from './store'
import { removeTabDestination } from './windowTabSync'
import { lockedSession, useSessionChanges } from './sessionChanges'

export type SessionRow = CanonicalSessionListRow & { unread?: boolean }
export type SideAction = 'archive' | 'restore' | 'pin' | 'unpin' | 'read' | 'unread' | 'delete'
const changes = useSessionChanges.setState
let deadline: ReturnType<typeof setTimeout> | undefined
let archiveTimer: ReturnType<typeof setTimeout> | undefined

export function currentNavigationGeneration() {
  return storeNavigationGeneration()
}
export function nextNavigationGeneration() {
  return bumpNavigation()
}

export function recentSessions(
  profile: string,
  scope: 'archived' | 'unread' | 'pinned',
  query: string,
): SessionRow[] {
  return Object.entries(sessionMarks(profile)).flatMap(([sid, r]) => {
    if (
      !r?.[scope] ||
      (scope !== 'archived' && r.archived) ||
      !(r.title + ' ' + sid).toLowerCase().includes(query.toLowerCase())
    )
      return []
    return [
      {
        session_id: sid,
        id: sid,
        title: r.title,
        source: r.source ?? null,
        started_at: r.time,
        message_count: r.count,
        running: false,
        pinned: r.pinned,
        unread: r.unread,
      },
    ]
  })
}
export function rememberChatTitle(profile: string, sid: string, title: string) {
  const map = sessionMarks(profile)
  if (!Object.hasOwn(map, sid) || !map[sid]) return
  map[sid] = { ...map[sid], title }
  saveMarks(profile, map)
}

function remember(profile: string, sid: string, action: SideAction, row?: SessionRow, originScope?: string) {
  if (originScope !== undefined && gatewayScope(get().host, get().gatewayTabs?.id) !== originScope) return
  const map = sessionMarks(profile)
  const old = map[sid]
  if (action === 'delete') delete map[sid]
  else {
    const next: Mark = {
      source: row?.source ?? old?.source,
      title: row?.title || old?.title || '',
      count: row?.message_count ?? old?.count ?? 0,
      time: row?.last_active_at ?? row?.started_at ?? old?.time ?? null,
      pinned: row?.pinned ?? old?.pinned,
      unread: row?.unread ?? old?.unread,
      archived: old?.archived,
    }
    if (action === 'archive' || action === 'restore') next.archived = action === 'archive'
    if (action === 'pin' || action === 'unpin') next.pinned = action === 'pin'
    if (action === 'read' || action === 'unread') next.unread = action === 'unread'
    if (next.archived || next.pinned || next.unread) map[sid] = next
    else delete map[sid]
  }
  saveMarks(profile, map)
  if (action === 'read' || action === 'delete' || action === 'archive') setSideUnread(profile, sid)
  if (action === 'unread' && ordinaryChat(row ?? {id:sid})) setSideUnread(profile, sid, true)
  // Tabs and the sidebar follow the open copy of this chat.
  if (action === 'read' || action === 'unread')
    for (const [key, t] of Object.entries(get().threads))
      if (t.profile === profile && (t.sid || t.requested) === sid && !!t.unread !== (action === 'unread'))
        set((s) => ({ threads: { ...s.threads, [key]: { ...s.threads[key], unread: action === 'unread' } } }))
}
function saveMarks(profile: string, map: Record<string, Mark>) {
  try {
    localStorage.setItem(cacheKey(profile), JSON.stringify(map))
    forgetMetadata(cacheKey(profile))
  } catch {
    toast('Could not save the local session index.')
  }
}

export function hasSessionDraft(key: string, t?: Thread) {
  if (t?.draftTitle || t?.draft || t?.files.length || t?.links?.length || t?.quoted || t?.rows.some((m) => m.delivery)) return true
  try {
    return !!JSON.parse(localStorage.getItem('hq.draft:' + key) || '""') || !!readDraftTitle(key)
  } catch {
    return true
  }
}

function assertIdle(profile: string, sid: string, action: SideAction) {
  const { threads, active, key, reply, bots, status } = get()
  if (status !== 'online' || !bots.some((b) => b.id === profile && !b.members))
    throw Error('Reconnect this Bot before changing a chat.')
  const matching = Object.values(threads).filter(
    (t) => t.profile === profile && (t.sid === sid || t.requested === sid),
  )
  if (!allowedWhileWorking(action) && matching.some(t=>t.running ||
      t.submitting ||
      t.loading ||
      t.queued.length ||
      t.prompts.length ||
      t.held ||
      t.readonly ||
      t.error)
  )
    throw Error('Finish any pending work and refresh the chat before changing it.')
  if (action !== 'archive' && action !== 'delete') return
  if (active === profile && (threads[key]?.sid === sid || (reply && threads[reply.key]?.sid === sid)))
    throw Error('Leave this chat before removing it from the list.')
  if (hasSessionDraft(keyFor(profile, sid)) || matching.some(t=>hasSessionDraft(keyFor(profile,sid),t)))
    throw Error('This chat has unsent work. Review it before archiving or deleting it.')
}
function removeThread(profile: string, sid: string, deleted: boolean) {
  set((s) => {
    const threads = { ...s.threads }
    for (const [key, t] of Object.entries(threads)) {
      if (t.profile === profile && (t.sid === sid || t.requested === sid) && s.key !== key)
        delete threads[key]
    }
    return { threads }
  })
  removeTabDestination(profile, sid)
  if (!deleted) return
  const target = keyFor(profile, sid)
  const { favorites, replyLinks } = get().prefs
  const saved = { ...favorites }
  delete saved[target]
  const retained = Object.fromEntries(
    Object.entries(replyLinks).filter(([ref, link]) => {
      try {
        const [owner, parent] = JSON.parse(ref)
        return owner !== profile || (parent !== sid && link.sid !== sid)
      } catch {
        return true
      }
    }),
  )
  const sessionPrefs=get().prefs.sessionPrefs
  const botThreads=threadLinks(sessionPrefs.botThreads).filter(l=>l.profile!==profile||l.parentId!==sid&&l.storedId!==sid)
  pref({ favorites: saved, replyLinks: retained, sessionPrefs:{...sessionPrefs,botThreads} })
}
function release(key: string, profile?: string, originScope?: string) {
  if (profile) {
    invalidateSessionCache({ scope: originScope, profile, domain: 'sessions' })
    invalidateSessionCache({ scope: originScope, domain: 'search' })
  }
  changes((s) => ({ busy: s.busy.filter((k) => k !== key), version: s.version + 1 }))
}
async function commit() {
  const { pending } = useSessionChanges.getState()
  const originScope = gatewayScope(get().host, get().gatewayTabs?.id)
  changes((s) => ({ pending: [], busy: [...s.busy, ...pending.map((x) => keyFor(x.profile, x.sid))] }))
  for (const { name, ...q } of pending) {
    try {
      if (gatewayScope(get().host, get().gatewayTabs?.id) !== originScope) continue
      assertIdle(q.profile, q.sid, 'delete')
      await window.hq.call('sessionAction', { action: 'delete', ...q })
      if (gatewayScope(get().host, get().gatewayTabs?.id) !== originScope) continue
      remember(q.profile, q.sid, 'delete', undefined, originScope)
      removeThread(q.profile, q.sid, true)
    } catch (e) {
      toast(e)
    } finally {
      release(keyFor(q.profile, q.sid), q.profile, originScope)
    }
  }
}
export function undoDeletes() {
  clearTimeout(deadline)
  changes({ pending: [] })
}
export async function changeSession(
  profile: string,
  row: SessionRow,
  action: SideAction,
  expected?: { scope?: string; navigation?: number },
): Promise<boolean> {
  const sid = storedId(row)
  if (!sid || lockedSession(profile, sid)) return false
  const originScope = expected?.scope ?? gatewayScope(get().host, get().gatewayTabs?.id)
  const nav = expected?.navigation ?? currentNavigationGeneration()
  const sameScope = () => gatewayScope(get().host, get().gatewayTabs?.id) === originScope
  const sameNav = () => currentNavigationGeneration() === nav
  if (!sameScope() || !sameNav()) return false
  const key = keyFor(profile, sid)
  assertIdle(profile, sid, action)
  changes((s) => ({ busy: [...s.busy, key] }))
  try {
    const receipt = await window.hq.call('sessionAction', {
      profile,
      sid,
      action: action === 'delete' ? 'prepareDelete' : action,
      listed:reviewStamp(row),
    })
    if (!sameScope() || !sameNav()) return false
    if (action === 'delete') {
      const name = get().bots.find((b) => b.id === profile)?.name || profile
      changes((s) => ({ pending: [...s.pending, { profile, sid, name, ...receipt }] }))
      clearTimeout(deadline)
      deadline = setTimeout(() => void commit(), 8000)
      return true
    }
    remember(profile, sid, action, row, originScope)
    if (action === 'archive') {
      removeThread(profile, sid, false)
      changes({ restore: { profile, sid, row } })
      clearTimeout(archiveTimer)
      archiveTimer = setTimeout(() => changes({ restore: undefined }), 8000)
    }
    if (action === 'restore') {
      const last = useSessionChanges.getState().restore
      if (last?.profile === profile && last.sid === sid) changes({ restore: undefined })
    }
    return sameScope() && sameNav()
  } finally {
    release(key, profile, originScope)
  }
}

// Read a stable set before writing. Loading another page after clearing its
// predecessors would skip rows because the unread index is offset-based.
export async function markAllRead(profile: string, rows: SessionRow[], cursor?: string | null) {
  const originScope = gatewayScope(get().host, get().gatewayTabs?.id)
  const nav = currentNavigationGeneration()
  const stillCurrent = () =>
    gatewayScope(get().host, get().gatewayTabs?.id) === originScope &&
    currentNavigationGeneration() === nav
  if (!stillCurrent()) return
  let next = cursor
  const all = [...rows]
  const cursors=new Set<string>()
  while (next) {
    if (!stillCurrent()) return
    if(cursors.has(next)||cursors.size>=1000)throw Error('Refresh Unread before trying again.')
    cursors.add(next)
    const result = await window.hq.call('sessions', { profile, scope: 'unread', cursor: next })
    if (!stillCurrent()) return
    all.push(...result.sessions)
    if (next === result.next_cursor) throw Error('Refresh Unread before trying again.')
    next = result.next_cursor
  }
  if (!stillCurrent()) return
  const bot = get().bots.find((b) => b.id === profile)
  const skip = new Set([bot?.session, get().threads[get().key]?.sid])
  const selected = all.filter((row) => {
    const sid = storedId(row)
    if (
      !sid ||
      !ordinaryChat(row) ||
      skip.has(sid) ||
      row.title === 'Bot Chat' ||
      row.root_title === 'Bot Chat' ||
      row.running ||
      lockedSession(profile, sid)
    )
      return false
    skip.add(sid)
    return true
  })
  const keys = selected.map((row) => keyFor(profile, storedId(row)))
  changes((s) => ({ busy: [...s.busy, ...keys] }))
  let failed = 0
  try {
    for (const row of selected) {
      if (!stillCurrent()) return
      const sid = storedId(row)!
      try {
        assertIdle(profile, sid, 'read')
        if (isTaskRow(row)) {
          // Tasks owns the hidden session. Only acknowledge its device-local badge.
          setSideUnread(profile, sid)
          const key = keyFor(profile, sid)
          set(s => s.threads[key]?.unread
            ? { threads: { ...s.threads, [key]: { ...s.threads[key], unread: false } } } : {})
          continue
        }
        await window.hq.call('sessionAction', { profile, sid, action: 'read', listed:reviewStamp(row) })
        if (!stillCurrent()) return
        remember(profile, sid, 'read', row, originScope)
      } catch {
        if (!stillCurrent()) return
        failed++
      }
    }
  } finally {
    invalidateSessionCache({ scope: originScope, profile, domain: 'sessions' })
    invalidateSessionCache({ scope: originScope, domain: 'search' })
    changes((s) => ({ busy: s.busy.filter((k) => !keys.includes(k)), version: s.version + 1 }))
  }
  if (failed) throw Error('Some chats could not be marked as read. Refresh and try again.')
}

// A standalone branch opens immediately. Reply threads retain their separate
// deferred creation path and their link to the original bubble.
export async function branchChat(key: string, mid?: string, command?:{title:string;draft?:string}) {
  const state = get()
  const t = state.threads[key]
  const row = mid ? t?.rows.find((m) => m.id === mid) : undefined
  if (
    key !== state.key ||
    state.status !== 'online' ||
    !t?.sid ||
    t.profile.startsWith('room:') ||
    t.revision === undefined ||
    t.error ||
    t.readonly ||
    t.archived ||
    t.loading ||
    t.branch
  )
    return toast('Open a saved conversation and check access before branching.')
  const { profile, sid, revision, generation } = t
  if (
    t.running ||
    t.submitting ||
    t.prompts.length ||
    t.held ||
    t.queued.length ||
    state.recording ||
    lockedSession(profile, sid)
  )
    return toast('Wait for this chat to finish its current work.')
  if (mid && (!row || !/^row:[1-9]\d*$/.test(mid) || row.pending || row.protectedTurn))
    return toast('Choose a saved message to branch from.')
  const lock = keyFor(profile, sid)
  changes((s) => ({ busy: [...s.busy, lock] }))
  try {
    const title =
      command?.title || row?.text || (t.requested ? t.title : state.bots.find((b) => b.id === profile)?.name) || 'Chat'
    const result = await window.hq.call('branch', {
      kind: 'chat',
      profile,
      parent: sid,
      id: crypto.randomUUID(),
      revision,
      generation,
      title,
      row: mid ? Number(mid.slice(4)) : undefined,
    })
    const latest = get()
    if (command?.draft && latest.threads[key]?.draft===command.draft && latest.threads[key]?.sid===sid)
      setDraft('',key)
    if (latest.key === key && latest.threads[key]?.sid === sid && !latest.workspace && !latest.modal)
      await selectBot(profile, result.sid)
    else toast('Branch created. Find it in Sessions.')
  } catch (e) {
    toast(e)
  } finally {
    release(lock, profile)
  }
}

// Resolve a list action against the row the user clicked, even if a different
// chat is open. Never make the subject of a background read the active chat.
export async function inspectListedChat(profile:string,row:SessionRow){
  const sid=storedId(row)
  if(!sid||lockedSession(profile,sid))throw Error('Refresh the list before continuing.')
  assertIdle(profile,sid,'read')
  const chat=await window.hq.call('open',{profile,sid})
  if(chat.sid!==sid||chat.running||chat.archived||chat.held||chat.queued.length||chat.prompts.length||
    chat.revision===undefined||chat.readonly||chat.title&&row.title&&chat.title!==row.title&&chat.title!==row.root_title)
    throw Error('The chat changed or is busy. Refresh the list before continuing.')
  return {...chat,sid,revision:chat.revision}
}

export async function branchListedChat(profile:string,row:SessionRow){
  const chat=await inspectListedChat(profile,row)
  const lock=keyFor(profile,chat.sid)
  if(lockedSession(profile,chat.sid)||get().host?.readOnly||get().recording)return
  changes(s=>({busy:[...s.busy,lock]}))
  try{
    await window.hq.call('branch',{kind:'chat',profile,parent:chat.sid,id:crypto.randomUUID(),
      revision:chat.revision,generation:chat.generation,title:chat.title||row.title||'Chat'})
    toast('Branch created. Find it in Sessions.')
  }finally{release(lock, profile)}
}

export async function moveListedChat(profile:string,row:SessionRow,project?:{id:string;name:string;path:string}){
  let directory=project?.path
  if(!project){
    const folders=await window.hq.call('pick',{folder:true})
    if(!folders.length)return
    if(folders.length!==1)throw Error('Choose exactly one working folder.')
    directory=folders[0].path
  }
  if(!directory)throw Error('Choose a project with a working folder.')
  const {sid,generation,revision}=await inspectListedChat(profile,row)
  const lock=keyFor(profile,sid)
  if(lockedSession(profile,sid)||get().host?.readOnly)return
  changes(s=>({busy:[...s.busy,lock]}))
  try{
    if(project)await window.hq.call('moveProjectChat',{profile,sid,project:project.id,name:project.name,directory,generation,revision})
    else await window.hq.call('sessionChange',{profile,sid,action:'workspace',directory,generation,revision})
    pref({projectMembership:{...get().prefs.projectMembership,[JSON.stringify([profile,sid])]:directory}})
    for(const [key,t] of Object.entries(get().threads)){
      if(t.profile===profile&&t.sid===sid)await loadChat(key,true)
    }
    toast('Working folder changed')
  }finally{release(lock, profile)}
}
