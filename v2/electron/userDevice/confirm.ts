import type { BrowserWindow, MessageBoxSyncOptions } from 'electron'
import { uiText, type InterfaceLanguage } from '../../src/shared/localization'

/** Text from a gateway must not be able to reorder or hide part of a question. */
export const plain = (value: unknown) =>
  typeof value === 'string' ? value.replace(/[\x00-\x08\x0b-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim() : ''

/** The native question before the switch in Tool rules gives a Bot this Mac. The page cannot answer it. */
export function confirmDevice(
  win: BrowserWindow | null | undefined,
  show: (win: BrowserWindow, options: MessageBoxSyncOptions) => number,
  who: { profile: string; name?: string; gateway: string },
  locale: InterfaceLanguage,
) {
  // A question on a window nobody can see would only freeze the app.
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return false
  const line = (value?: string) => plain(value).replace(/\s+/g, ' ').slice(0, 80)
  const handle = '@' + who.profile
  const name = line(who.name)
  const bot = name && name !== who.profile ? name + ' (' + handle + ')' : handle
  const gateway = line(who.gateway)
  const fill = (text: string, ...values: string[]) => values.reduce((all, value) => all.replace('%@', () => value), uiText(text, locale))
  return show(win, {
    type: 'warning',
    message: fill('Allow %@ on %@ to use this Mac?', bot, gateway),
    detail: fill('%@ can run commands, read and change files, and use apps on this Mac as you. The Bot runs on %@.', bot, gateway) +
      '\n\n' + uiText('Allow stays on for this Bot until you turn it off in Tool rules. Hermes still asks when its approvals say so.', locale),
    buttons: [uiText('Cancel', locale), uiText('Allow', locale)],
    defaultId: 0, cancelId: 0, noLink: true,
  }) === 1
}
