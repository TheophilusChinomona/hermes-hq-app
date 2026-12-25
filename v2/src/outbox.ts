import { create } from 'zustand'
import { persistFiles } from './continuity'
import { keyFor } from './shared/identity'
import { emptyThread } from './shared/messages'
import { isOpenClaw } from './shared/availability'
import { typedSend } from './shared/busyMode'
import { chatQueue, type OutboxItem, type OutboxRequest } from './shared/outbox'
import { quoteMarkdown } from './shared/replyTo'
import { uiText } from './shared/localization'
import type { Outgoing, Thread } from './shared/types'
import { returnNote, setLink } from './sideThreads'
import { get, loadChat, read, sendQueued, set, setDraft, toast, update, useHQ } from './store'

export const useOutbox = create<{ items: OutboxItem[]; editing?: string }>(() => ({ items: [] }))
const queueFor = (key: string) => chatQueue(useOutbox.getState().items, key)

/** What a chat must be before a message can leave it. A Bot Chat and a side chat wait; a group or a new thread cannot. */
export function canQueue(thread: Thread) {
  return (
    !get().host?.readOnly &&
    !thread.readonly &&
    !thread.archived &&
    !thread.branch &&
    !thread.profile.startsWith('room:')
  )
}
const away = (thread: Thread) => !!thread.cachedAt || get().status !== 'online'
const busy = (thread: Thread) => thread.loading || thread.submitting || (!!thread.requested && !thread.sid)
/** OpenClaw takes plain words during a reply. Anything else waits here until the reply ends, as on iPhone. */
const afterReply = (thread: Thread) => thread.running && isOpenClaw(get().host) && !typedSend(thread, 'queue')
/** True when the composer's message should wait here instead of going to the gateway now. */
export function mustQueue(thread: Thread, key: string, items = useOutbox.getState().items) {
  if (!canQueue(thread) || thread.draft.trimStart().startsWith('/')) return false
  if (thread.error && !away(thread)) return false
  return away(thread) || busy(thread) || afterReply(thread) || chatQueue(items, key).length > 0
}

// A new chat's draft key becomes a session key after its first message. Later
// messages in the queue follow it, including one still being saved.
const moved = new Map<string, { to: string; at: number }>()
let version = 0
async function call(request: OutboxRequest) {
  const mine = ++version
  const items = await window.hq.call('outbox', request)
  if (mine === version) accept(items)
  else void refresh()
}
let refreshing: Promise<void> | undefined
function refresh() {
  return (refreshing ??= Promise.resolve()
    .then(() => {
      refreshing = undefined
      const { status, bots } = get()
      return call({
        action: 'list',
        ...(status === 'online' && { profiles: bots.filter((b) => !b.members).map((b) => b.id) }),
      })
    })
    .catch(toast))
}
function accept(items: OutboxItem[]) {
  const next = items.map((item) => {
    const target = moved.get(item.key)
    if (!target || item.time > target.at) return item
    void call({ action: 'move', profile: item.profile, key: item.key, to: target.to }).catch(toast)
    return { ...item, key: target.to, requested: target.to.slice(item.profile.length + 2) }
  })
  useOutbox.setState({ items: next })
  schedule()
}
export function moveQueue(profile: string, key: string, to: string) {
  moved.set(key, { to, at: Date.now() })
  const { items } = useOutbox.getState()
  if (items.some((item) => item.key === key && item.profile === profile)) accept(items)
}

const adding = new Set<string>()
export async function queueMessage(key: string, thread: Thread, payload: Outgoing) {
  // A second Return while the first is being saved must not queue the same words twice.
  if (adding.has(key)) return
  adding.add(key)
  try {
    const { profile, id, text, roomThread, fresh, draftTitle, project, model, seedThread, replyTo } = payload
    await call({
      action: 'add',
      profile,
      key,
      id,
      text,
      roomThread,
      fresh,
      draftTitle,
      project,
      model,
      seedThread,
      replyTo,
      requested: thread.requested,
      files: payload.files.map((file) => file.id),
    })
    // Sending again also restarts a queue that was paused.
    if (queueFor(key).some((item) => item.paused)) await call({ action: 'resume', profile, key })
    const now = get().threads[key]
    if (now?.draft === thread.draft) setDraft('', key)
    if (now && now.files === thread.files && now.links === thread.links) {
      update(key, { files: [], links: undefined })
      if (thread.files.length || thread.links?.length) void persistFiles(key, profile, [], toast)
    }
    if (now?.quoted === thread.quoted) update(key, { quoted: undefined })
    toast(uiText('Queued'))
  } catch (e) {
    toast(e)
  } finally {
    adding.delete(key)
    schedule()
  }
}
export const cancelQueued = (item: OutboxItem) =>
  call({ action: 'remove', profile: item.profile, id: item.id })
export const editQueued = (item: OutboxItem, text: string) =>
  call({ action: 'edit', profile: item.profile, id: item.id, text })
export const resumeQueue = (item: OutboxItem) =>
  call({ action: 'resume', profile: item.profile, key: item.key })
/** Only OpenClaw's queue waits here during a reply. Hermes keeps its own, with its own Stop and Send. */
export const canStopFor = (thread?: Thread) =>
  !!thread?.running &&
  !!thread.sid &&
  isOpenClaw(get().host) &&
  get().status === 'online' &&
  canQueue(thread) &&
  !away(thread) &&
  !busy(thread)
/** Stops the reply, then sends this message ahead of the rest of the queue. */
export async function stopAndSendQueued(item: OutboxItem) {
  const { profile, key, id } = item
  await call({ action: 'first', profile, id })
  await call({ action: 'resume', profile, key })
  const thread = get().threads[key]
  // The reply ended meanwhile, so the queue is already going on with this message.
  if (!thread || !canStopFor(thread)) return
  urgent.add(key)
  try {
    await window.hq.rpc(profile, 'session.interrupt', {
      session_id: thread.sid!,
      execution_generation: thread.generation,
    })
  } catch (e) {
    if (get().threads[key]?.running) {
      urgent.delete(key)
      throw e
    }
    return
  }
  if (get().threads[key]?.running) update(key, { activity: 'Stopping…' })
  window.setTimeout(() => {
    if (get().threads[key]?.running) void loadChat(key, true)
  }, 1500)
}
export function holdQueued(id?: string) {
  useOutbox.setState({ editing: id })
  if (!id) schedule()
}

/** True when a side chat still has messages waiting here. */
export const hasQueued = (profile: string, sid: string) =>
  useOutbox
    .getState()
    .items.some(
      (item) => item.profile === profile && (item.requested === sid || item.key === keyFor(profile, sid)),
    )
/** Stop holds what waits behind the reply until the person resumes or sends again, as on iPhone. */
export function pauseQueue(key: string) {
  const item = queueFor(key)[0]
  if (item && !item.paused) void call({ action: 'pause', profile: item.profile, key }).catch(toast)
}

const draining = new Set<string>()
/** Chats that changed while their queue was being read. */
const again = new Set<string>()
const reopened = new Set<string>()
let scheduled = false
/** Look again after anything that could free a chat. Cheap when nothing waits. */
function schedule() {
  if (scheduled || !useOutbox.getState().items.length) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    if (get().status !== 'online') return reopened.clear()
    for (const key of new Set(useOutbox.getState().items.map((item) => item.key))) void drain(key)
  })
}
const head = (key: string) => {
  const first = queueFor(key)[0]
  return first && !first.paused && useOutbox.getState().editing !== first.id ? first : undefined
}
function open(key: string, item: OutboxItem) {
  if (get().threads[key]) return get().threads[key]
  if (!get().bots.some((bot) => bot.id === item.profile && !bot.members)) return
  const thread: Thread = {
    ...emptyThread(item.profile, item.requested),
    draft: read('draft:' + key, ''),
    ...(item.project && { draftProject: item.project, title: item.project.name }),
  }
  set((s) => ({ threads: { ...s.threads, [key]: thread } }))
  return thread
}
const free = (thread?: Thread) =>
  !!thread &&
  get().status === 'online' &&
  canQueue(thread) &&
  !away(thread) &&
  !busy(thread) &&
  !thread.error &&
  !thread.held &&
  !(thread.running && isOpenClaw(get().host))
// Words OpenClaw already holds for the next reply start it a moment after this one ends. They were written first,
// so what waits here goes after them.
const settleTime = 1500
const replying = new Set<string>()
/** Chats whose next message was chosen with Stop and Send. It does not wait behind words OpenClaw holds. */
const urgent = new Set<string>()
const settling = new Map<string, ReturnType<typeof setTimeout>>()
function settled(key: string, thread?: Thread) {
  if (thread?.running && isOpenClaw(get().host)) {
    clearTimeout(settling.get(key))
    settling.delete(key)
    replying.add(key)
    return false
  }
  if (urgent.delete(key)) {
    clearTimeout(settling.get(key))
    settling.delete(key)
    replying.delete(key)
    return true
  }
  if (!replying.has(key)) return true
  if (!settling.has(key))
    settling.set(
      key,
      setTimeout(() => {
        settling.delete(key)
        replying.delete(key)
        schedule()
      }, settleTime),
    )
  return false
}
async function drain(key: string) {
  const item = head(key)
  if (!item || get().status !== 'online') return
  if (draining.has(key)) return void again.add(key)
  draining.add(key)
  let started = false
  try {
    let thread = open(key, item)
    if (!settled(key, thread) || !thread || thread.loading || thread.submitting) return
    // A chat in the background keeps its offline copy until something opens it.
    if (!reopened.has(key) && (thread.cachedAt || thread.error || !thread.sid) && !key.includes('::draft-')) {
      reopened.add(key)
      await loadChat(key, true)
      thread = get().threads[key]
    }
    if (!free(thread)) return
    const payload = await window.hq.call('outboxDraft', { profile: item.profile, id: item.id })
    thread = get().threads[key]
    if (!free(thread) || head(key)?.id !== item.id || payload.text !== item.text) return
    if (payload.files.some((file) => file.missing)) {
      await call({ action: 'pause', profile: item.profile, key })
      return toast(
        uiText('An attachment in a queued message is missing. Cancel the message and attach the file again.'),
      )
    }
    const note = payload.text && !payload.seedThread ? returnNote(thread) : undefined
    started = true
    // OpenClaw has no reply field. The engine is not always known while the message is written.
    const quoted = isOpenClaw(get().host) ? payload.replyTo : undefined
    await sendQueued(key, {
      ...payload,
      ...(quoted && { text: quoteMarkdown(quoted) + payload.text, replyTo: undefined }),
      fresh: payload.fresh && !thread.sid,
      ...(note && { threadNote: note.text }),
    })
    const row = Object.values(get().threads)
      .find((t) => t.profile === item.profile && t.rows.some((m) => m.id === item.id))
      ?.rows.find((m) => m.id === item.id)
    // A refusal, or a send that never started, stops the messages behind it. The person decides what goes next.
    const stopped = row?.delivery === 'failed' || row?.delivery === 'unknown'
    if (note && !stopped) for (const ref of note.refs) setLink(ref, { pendingNote: false })
    await refreshAfterSend(item, stopped)
  } catch (e) {
    toast(e)
    await call({ action: 'pause', profile: item.profile, key }).catch(toast)
  } finally {
    draining.delete(key)
    // A chat that is still busy wakes this up when it changes. Looking again at once would never end.
    if (again.delete(key) || started) schedule()
  }
}
async function refreshAfterSend(item: OutboxItem, stopped: boolean) {
  await call({ action: 'list' })
  const { items } = useOutbox.getState()
  const kept = items.find((row) => row.id === item.id)
  const key = kept?.key ?? moved.get(item.key)?.to ?? item.key
  if (kept || stopped) await call({ action: 'pause', profile: item.profile, key })
}

/** Load what an earlier session left behind and follow the connection. */
export function watchOutbox() {
  if (window.hq.utility) return () => {}
  void refresh()
  return useHQ.subscribe((s, old) => {
    if (
      s.status === 'online' &&
      (old.status !== 'online' ||
        (s.bots !== old.bots && !useOutbox.getState().items.length && !old.bots.length))
    )
      void refresh()
    if (s.threads !== old.threads || s.status !== old.status) schedule()
  })
}
