import { create } from 'zustand'
import { railItem } from './rail'
import { uiText } from './shared/localization'
import { pinChange, pinState, restorePins, sidebarLayout, type PinState } from './shared/rail'
import { get, pref, toast } from './store'

type Change = { label: string; pinned: boolean; before: PinState; after: string }
export const usePinUndo = create<{ undo?: Change }>(() => ({}))
let timer: ReturnType<typeof setTimeout> | undefined
const clear = (change: Change) => usePinUndo.setState((s) => (s.undo === change ? { undo: undefined } : {}))

/** Pins or unpins a place and offers Undo for eight seconds, with the exact order it had. */
export function togglePin(id: string) {
  const before = pinState(get().prefs)
  pref(pinChange(get().prefs, id))
  const { order, hidden } = sidebarLayout(get().prefs)
  const change: Change = {
    label: uiText(railItem(id).label),
    pinned: order.includes(id) && !hidden.includes(id),
    before,
    after: JSON.stringify(pinState(get().prefs)),
  }
  clearTimeout(timer)
  timer = setTimeout(() => clear(change), 8000)
  usePinUndo.setState({ undo: change })
}

export function undoPin() {
  const change = usePinUndo.getState().undo
  if (!change) return
  clearTimeout(timer)
  clear(change)
  // Pins moved since would be lost. The person sees them, so leave them be.
  if (JSON.stringify(pinState(get().prefs)) !== change.after)
    return toast(uiText('Your pins changed since. Edit pins to put this one back.'))
  pref(restorePins(get().prefs, change.before))
}
