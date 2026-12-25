import { create } from 'zustand'
import type { AdvancedPreferences } from './shared/sync'

type Prefs = { appearance: AdvancedPreferences; hideChatTips?: boolean }
export const busyKey = 'hqn.sendWhileBusy'
const seenKey = 'hq.autoTipSeen'

export const useAutoTip = create<{ stage?: 'offer' | 'on' }>(() => ({}))
let timer: ReturnType<typeof setTimeout> | undefined
function show(stage?: 'offer' | 'on') {
  clearTimeout(timer)
  useAutoTip.setState({ stage })
  if (stage) timer = setTimeout(() => useAutoTip.setState({ stage: undefined }), 8000)
}
export const dismissAutoTip = () => show()

/** Only an older installation still on its original Steer default. A saved or synced Steer is a choice. */
export const canTurnOnAuto = (p: Prefs, mode: string) =>
  p.appearance[busyKey] === undefined && mode === 'steer' && !p.hideChatTips

/** The invitation, once on this Mac, after a follow-up reached the reply in progress. */
export function offerAuto(p: Prefs, mode: string) {
  if (!canTurnOnAuto(p, mode)) return false
  try {
    if (localStorage.getItem(seenKey)) return false
    localStorage.setItem(seenKey, 'true')
  } catch {
    return false
  }
  show('offer')
  return true
}
export function turnOnAuto(p: Prefs, mode: string, save: (appearance: AdvancedPreferences) => void) {
  // A choice may have arrived from Settings or another device while the invitation was visible.
  if (!canTurnOnAuto(p, mode)) return show()
  save({ ...p.appearance, [busyKey]: 'auto' })
  show('on')
}
export function undoAuto(p: Prefs, save: (appearance: AdvancedPreferences) => void) {
  show()
  if (p.appearance[busyKey] !== 'auto') return
  const { [busyKey]: _auto, ...rest } = p.appearance
  save(rest)
}
