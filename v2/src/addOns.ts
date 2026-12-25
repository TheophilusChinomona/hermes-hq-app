import { macOrWindows } from './shared/computer'
import { useEffect, useSyncExternalStore } from 'react'
import { addOnHeadline, addOnNeeded, type AddOnRequest, type AddOnState } from './shared/addOns'
import { isOpenClaw } from './shared/availability'
import { errorText } from './shared/identity'
import { uiText } from './shared/localization'
import { get, selectBot, send, startDraft, toast, useHQ, type State } from './store'

// One mirror of the main process's add-on run for this window's gateway, and whether its sheet is open.
type View = { state?: AddOnState; shown: boolean; offered: boolean }
let view: View = { shown: false, offered: false }
let started = false
const listeners = new Set<() => void>()
function put(change: Partial<View>) {
  view = { ...view, ...change }
  for (const listener of listeners) listener()
}
export async function callAddOns(q: AddOnRequest) {
  put({ state: await window.hq.call('addOns', q) })
}
const free = (s: State) =>
  !s.modal && !s.gatewayOpen && !s.recording && !s.workEdit && !s.discardWork && !s.manage && !s.shareRequest

/** Sends a request to a Bot from its own chat. The composer's draft is left alone. Says whether it was sent. */
export async function askBot(profile: string, text: string): Promise<boolean> {
  // A detached Settings window has no chat. The main window opens the request as a draft to send.
  if (window.hq.utility) {
    startDraft(profile, text)
    return false
  }
  if (get().recording) throw Error('Finish recording, then try again.')
  await selectBot(profile)
  const loaded = () => {
    const { key, active, threads } = get()
    const thread = threads[key]
    return active === profile && thread && !thread.loading && !thread.submitting ? key : undefined
  }
  const until = Date.now() + 30_000
  while (loaded() === undefined && Date.now() < until) await new Promise((done) => setTimeout(done, 200))
  const key = loaded()
  if (key === undefined || get().threads[key].error)
    throw Error('The Bot’s chat didn’t open in time. Try again.')
  const background: { id: string; receipt?: import('./shared/types').Receipt } = { id: crypto.randomUUID() }
  await send(text, false, undefined, key, false, background)
  if (!background.receipt || background.receipt.status === 'unknown')
    throw Error('Couldn’t confirm the request reached the Bot. Check its chat, then try again.')
  return true
}
/** The main Bot does the part HQ can't. */
async function askMainBot({ id, profile, text }: { id: string; profile: string; text: string }) {
  try {
    await askBot(profile, text)
    await callAddOns({ action: 'asked', id, ok: true })
  } catch (error) {
    await callAddOns({ action: 'asked', id, ok: false, reason: errorText(error) }).catch(toast)
  }
}
function connect() {
  if (started || !window.hq) return
  started = true
  window.hq.listen((event) => {
    if (event.kind !== 'addOns') return
    const run = event.state.run
    const was = view.state?.run
    if (
      run &&
      (run.end?.kind === 'on' || run.end?.kind === 'failed') &&
      was &&
      was.end?.kind !== run.end.kind &&
      !view.shown &&
      !window.hq.utility
    )
      toast(addOnHeadline(run, uiText))
    put({ state: event.state, ...(event.offer ? { offered: true } : {}) })
    // A detached Settings window shows the same run. Only the chat window sends the request.
    if (event.ask && !window.hq.utility) void askMainBot(event.ask)
  })
  if (!isOpenClaw(get().host)) void callAddOns({ action: 'state' }).catch(() => {})
}
function subscribe(listener: () => void) {
  connect()
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useAddOns = () => useSyncExternalStore(subscribe, () => view)

/** The sheet opens at once and says what it finds. One under way comes back. */
export async function openAddOns(again = false) {
  connect()
  put({ shown: true, offered: false })
  // A run that ended while the sheet was closed says how it went first.
  if (!again && view.state?.run?.phase === 'ended') return
  try {
    await callAddOns({ action: 'check' })
  } catch (error) {
    put({ shown: false })
    toast(errorText(error))
  }
}
export function hideAddOns() {
  put({ shown: false, offered: false })
  void callAddOns({ action: 'dismiss' }).catch(() => {})
}
/** The quiet reminder: something this gateway's Hermes still needs from HQ. */
export function useAddOnReminder() {
  const { state } = useAddOns()
  const usable = useHQ((s) => !!s.host && !s.host.readOnly && !isOpenClaw(s.host))
  return usable && (addOnNeeded(state) || state?.need || state?.run)
    ? { state: state!, badge: addOnNeeded(state) }
    : undefined
}
/** Looks once after connecting. The sheet waits until nothing else is open. */
export function useAddOnOffer() {
  const { offered } = useAddOns()
  const scope = useHQ((s) =>
    s.host &&
    !isOpenClaw(s.host) &&
    !s.host.readOnly &&
    macOrWindows(s.host.platform) &&
    s.status === 'online' &&
    s.bots.some((bot) => !bot.members)
      ? (s.host.pluginAccountScope ?? 'local')
      : undefined,
  )
  const clear = useHQ(free)
  useEffect(() => {
    if (!scope || window.hq.utility) return
    const timer = setTimeout(() => void callAddOns({ action: 'launch' }).catch(() => {}), 3000)
    return () => clearTimeout(timer)
  }, [scope])
  useEffect(() => {
    if (!offered || !clear || window.hq.utility) return
    // A question must not land in the middle of typing, or over another open dialog or menu.
    const field = document.activeElement
    let typed =
      (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.value
        ? Date.now()
        : 0
    const show = () => {
      if (Date.now() - typed < 5000 || document.querySelector('dialog[open],:popover-open')) return
      put({ shown: true, offered: false })
    }
    const typing = () => {
      typed = Date.now()
    }
    const timer = setInterval(show, 1000)
    window.addEventListener('input', typing, true)
    show()
    return () => {
      clearInterval(timer)
      window.removeEventListener('input', typing, true)
    }
  }, [offered, clear])
}
