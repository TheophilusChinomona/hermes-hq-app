import { record } from './identity'
import { uiText } from './localization'

/** What a live Mac screen needs to know about control, from the screen plugin's health answer. */
export type MacScreen = { control: boolean; inputReady: boolean; locked: boolean; secureInput: boolean }

export function macScreen(value: unknown): MacScreen | undefined {
  const health = record(value)
  if (health.installed !== true) return
  const helper = record(health.helper)
  const control = health.control === true
  return {
    control,
    inputReady: control && record(helper.tcc).events === true,
    locked: helper.locked === true,
    secureInput: helper.secure_input === true,
  }
}

/** Why clicks or typing do nothing, in the iPhone app's words. */
export function macScreenNotes(mac?: MacScreen | null) {
  if (!mac) return []
  return [
    ...(mac.control ? [] : [uiText('Control needs setup on this Mac before clicks and typing can work.')]),
    ...(mac.locked
      ? [uiText('The Mac is locked: clicks and typing are ignored until it is unlocked at the Mac.')]
      : []),
    ...(mac.secureInput
      ? [uiText('A password field has focus on the Mac, so macOS blocks typed text.')]
      : []),
  ]
}
