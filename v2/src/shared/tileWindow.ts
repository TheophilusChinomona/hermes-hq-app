import { tileOwner, tilePage, type TileBoard } from './tiles'
import type { Bot } from './types'
import type { Dashboard } from './dashboard'

// The detached renderer only sees presentation data, never a pin, a file
// path, a session ID, an approval, or a gateway reference.
export type ReportItem = { title: string; owner: string; data?: Dashboard; html?: string; error?: boolean }
export type ReportPage = {
  name: string
  dark: boolean
  contrast: boolean
  /** The design values of the theme chosen in the app, for HQ's own cards. */
  tokens?: Record<string, string>
  items: ReportItem[]
  /** One of HQ's own cards alone, edge to edge, to be drawn for the desktop widget. */
  widget?: boolean
}
export type TileWindowEvent = {
  id: string
  state: 'visible' | 'hidden' | 'closed'
  generation: number
}
export type WindowRequest =
  | { id: string; action: 'open' | 'close' | 'check' }
  | { id: string; action: 'show'; generation: number; page: ReportPage }

// Keep the previous presentation by reference. Serializing an entire report
// to use as a cache key would retain a second copy of every HTML document.
export function sameReport(previous: ReportPage | undefined, page: ReportPage) {
  return (
    previous?.name === page.name &&
    previous.dark === page.dark &&
    previous.contrast === page.contrast &&
    JSON.stringify(previous.tokens) === JSON.stringify(page.tokens) &&
    previous.items.length === page.items.length &&
    page.items.every((item, index) => {
      const before = previous.items[index]
      return (
        before.title === item.title &&
        before.owner === item.owner &&
        before.error === item.error &&
        before.html === item.html &&
        (before.data === item.data || JSON.stringify(before.data) === JSON.stringify(item.data))
      )
    })
  )
}

export function reportPins(
  board: TileBoard | undefined,
  page: string,
  bots: Bot[],
  approvals: string[],
  hidden: string[],
) {
  if (!board) return []
  return board.pins.filter(
    (pin) =>
      pin.kind === 'file' &&
      tileOwner(bots, pin.profile, board) &&
      /(?:\.html?|\.tile\.json)$/i.test(pin.value) &&
      tilePage(board.pages, pin) === page &&
      !!board.previewKeys[pin.id] &&
      approvals.includes(board.previewKeys[pin.id]) &&
      !hidden.includes(JSON.stringify([pin.profile, pin.value])),
  )
}
