import { create } from 'zustand'
import type { State } from './store'
import { rowBrowser, type BrowserActivity } from './shared/browserActivity'
import {
  attentionText,
  browserLine,
  computerQuiet,
  screenTool,
  turnOutcome,
  type Attention,
} from './shared/botPresence'
import { keyFor, string } from './shared/identity'
import { toolPhrase } from './shared/tool-phrase'
import type { Bot, DesktopEvent, Thread } from './shared/types'

/** What a bot is doing outside its messages. Display only: nothing here is saved or sent. */
type Presence = {
  attention: Record<string, Attention>
  /** When each bot last started a screen tool. */
  computer: Record<string, number>
  browsers: BrowserActivity[]
  waking: string[]
}
export const usePresence = create<Presence>(() => ({ attention: {}, computer: {}, browsers: [], waking: [] }))

const without = <T>(map: Record<string, T>, id: string) =>
  Object.fromEntries(Object.entries(map).filter(([key]) => key !== id)) as Record<string, T>

/** A chat is opening until its first messages, or the saved copy's replacement, arrive. */
export const opening = (t?: Thread) => !!t?.loading && !t.error && (!t.rows.length || !!t.cachedAt)

export function followPresence(
  event: DesktopEvent,
  state: Pick<State, 'threads' | 'bots'>,
  now = Date.now(),
) {
  if (event.kind === 'browserActivity') return usePresence.setState({ browsers: event.rows })
  if (event.kind !== 'chat' || event.profile.startsWith('room:')) return
  const { attention, computer } = usePresence.getState()
  const { profile, sid, type } = event
  if (type === 'tool.start') {
    if (screenTool(string(event.payload.name) || string(event.payload.tool_name)))
      usePresence.setState({ computer: { ...computer, [profile]: now } })
    return
  }
  if (type === 'message.complete' && computer[profile])
    usePresence.setState({ computer: without(computer, profile) })
  // Only the bot's own chat speaks for the bot. A side chat or job shows its own error.
  if (
    state.threads[keyFor(profile)]?.sid !== sid &&
    state.bots.find((b) => b.id === profile)?.session !== sid
  )
    return
  const outcome = turnOutcome(type, event.payload)
  if (outcome === 'clear') {
    if (attention[profile]) usePresence.setState({ attention: without(attention, profile) })
  } else if (outcome && attention[profile] !== outcome)
    usePresence.setState({ attention: { ...attention, [profile]: outcome } })
}

export function startPresence(
  get: () => State,
  listen: (change: (state: State, old: State) => void) => () => void,
) {
  const wakes = new Map<string, ReturnType<typeof setTimeout>>()
  let expiry: ReturnType<typeof setTimeout> | undefined
  const awake = (id: string) => {
    clearTimeout(wakes.get(id))
    wakes.delete(id)
    const { waking } = usePresence.getState()
    if (waking.includes(id)) usePresence.setState({ waking: waking.filter((x) => x !== id) })
  }
  const stopEvents = window.hq.listen((event) => followPresence(event, get()))
  const stopStore = listen((state, old) => {
    if (state.host?.gatewayId !== old.host?.gatewayId || state.host?.engine !== old.host?.engine) {
      for (const id of wakes.keys()) awake(id)
      usePresence.setState({ attention: {}, computer: {}, browsers: [], waking: [] })
    }
    if (state.threads === old.threads && state.status === old.status) return
    for (const bot of state.bots) {
      if (bot.members) continue
      const now = state.status === 'online' && opening(state.threads[keyFor(bot.id)])
      if (!now) {
        if (wakes.has(bot.id)) awake(bot.id)
      } else if (!wakes.has(bot.id))
        wakes.set(
          bot.id,
          setTimeout(() => {
            const { waking } = usePresence.getState()
            if (!waking.includes(bot.id)) usePresence.setState({ waking: [...waking, bot.id] })
          }, 1000),
        )
    }
  })
  const stopComputer = usePresence.subscribe((state, old) => {
    if (state.computer === old.computer) return
    clearTimeout(expiry)
    const times = Object.values(state.computer)
    if (times.length)
      expiry = setTimeout(
        () => {
          const now = Date.now()
          usePresence.setState((s) => ({
            computer: Object.fromEntries(
              Object.entries(s.computer).filter(([, at]) => now - at < computerQuiet),
            ),
          }))
        },
        Math.max(0, Math.min(...times) + computerQuiet - Date.now()) + 10,
      )
  })
  return () => {
    stopEvents()
    stopStore()
    stopComputer()
    clearTimeout(expiry)
    for (const id of [...wakes.keys()]) awake(id)
  }
}

/** The outside-the-chat part of a bot's status, shared by its row and Bot Info. */
export function presenceOf(s: Presence, bot: Bot, thread?: Pick<Thread, 'sid'>) {
  if (bot.members)
    return { waking: false, attention: undefined, usingComputer: false, browserLine: undefined }
  const own = [bot.session, thread?.sid].filter((id): id is string => !!id)
  const attention = s.attention[bot.id]
  return {
    waking: s.waking.includes(bot.id),
    attention: attention && attentionText(attention),
    usingComputer: !!s.computer[bot.id],
    browserLine: browserLine(rowBrowser(s.browsers, bot.id, own)),
  }
}

/** "Reading notes.txt…": the tool a running turn is on. */
export function liveStep(thread?: Thread) {
  if (!thread?.running) return ''
  const call = thread.rows.findLast((row) => row.role === 'tool' && row.pending)
  const phrase = call && toolPhrase(call)
  return phrase ? phrase[0].toUpperCase() + phrase.slice(1) + '…' : ''
}
