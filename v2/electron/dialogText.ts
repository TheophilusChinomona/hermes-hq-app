import { uiText, type InterfaceLanguage } from '../src/shared/localization'

let locale: InterfaceLanguage = 'en'
/** The app sets this once at launch. The main process has no page language of its own. */
export function dialogLanguage(next: InterfaceLanguage) {
  locale = next
}

/** Words of a native window or message box. Each value takes the next %@ exactly as given. */
export function say(key: string, ...values: string[]) {
  let i = 0
  return uiText(key, locale).replace(/%@/g, (mark) => values[i++] ?? mark)
}
