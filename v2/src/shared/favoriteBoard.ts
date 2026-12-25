// Changes to the Favorites board that the iPhone makes the same way.
import {
  liveKinds,
  quickPageOf,
  resizeAction,
  shortenAction,
  sizeOf,
  tag,
  type QuickAction,
  type QuickBoard,
  type QuickSize,
} from './quickActions'

/** Puts one page where another is. Home always stays first. */
export function reorderPage(board: QuickBoard, id: string, target: string): QuickBoard {
  const from = board.pages.findIndex((p) => p.id === id)
  const to = board.pages.findIndex((p) => p.id === target)
  if (id === 'main' || target === 'main' || from < 0 || to < 0 || from === to) return board
  const pages = [...board.pages]
  pages.splice(to, 0, ...pages.splice(from, 1))
  return { ...board, pages }
}
/** One place to the left or right, or nothing when the page cannot move there. */
export function pageBeside(board: QuickBoard, id: string, by: -1 | 1) {
  const at = board.pages.findIndex((p) => p.id === id)
  return id !== 'main' && at > 0 && at + by > 0 ? board.pages[at + by]?.id : undefined
}

const wideSizes = new Set<QuickSize>(['wide', 'large', 'banner', 'extra-large'])
const tallSizes = new Set<QuickSize>(['tall-card', 'large', 'extra-large'])
/** A card after its corner moved by x and y from a box of width and height. */
export function dragSize(
  a: QuickAction,
  box: { width: number; height: number },
  x: number,
  y: number,
): QuickAction {
  if (a.kind === 'section') return a
  const size = sizeOf(a)
  const wide = wideSizes.has(size) ? x > -box.width * 0.25 : x > box.width * 0.3
  if (liveKinds.has(a.kind)) {
    const tall = tallSizes.has(size) ? y > -box.height * 0.25 : y > box.height * 0.35
    // A full-width card keeps its size until the corner asks for another one.
    if (wide === wideSizes.has(size) && tall === tallSizes.has(size)) return a
    return resizeAction(a, tall ? (wide ? 'large' : 'tall-card') : wide ? 'wide' : 'small')
  }
  const short = a.short ? y < box.height * 0.3 : y < -box.height * 0.3
  const resized = wide === wideSizes.has(size) ? a : resizeAction(a, wide ? 'wide' : 'small')
  return short === !!a.short ? resized : shortenAction(resized, short)
}

/** Cards on every page and in folded sections that match, in board order. */
export function searchFavorites(
  board: QuickBoard,
  query: string,
  words: (a: QuickAction) => string = () => '',
) {
  const term = query.trim().toLocaleLowerCase()
  if (!term) return []
  return board.tiles.filter(
    (a) =>
      a.kind !== 'section' &&
      [a.name, tag(a), a.kind, a.bot, a.botName, words(a)]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
        .includes(term),
  )
}
export const pageNameOf = (board: QuickBoard, a: QuickAction) => {
  const id = quickPageOf(board, a)
  return board.pages.find((p) => p.id === id)?.name ?? ''
}

const faceKinds = new Set([
  'new-chat',
  'memo',
  'talk',
  'send',
  'open-chat',
  'prompt',
  'slash-command',
  'quick-ask',
])
/** Whether a card can show its Bot's face in place of the icon. */
export const canShowFace = (a: QuickAction) => faceKinds.has(a.kind) && !!a.bot

const everywhere = new Set([
  'section',
  'link',
  'search',
  'needs-you',
  'gateway-status',
  'usage',
  'limits',
  'approvals',
  'active-runs',
  'live-peek',
])
/** Whether “This Gateway Only” hides a card. `missing` says that its target is not on this gateway. */
export function fromOtherGateway(
  a: QuickAction,
  gateway: string | undefined,
  native: string | undefined,
  missing: (a: QuickAction) => boolean,
) {
  if (a.gatewayId && gateway && a.gatewayId !== gateway && a.gatewayId !== native) return true
  if (everywhere.has(a.kind) || (a.kind === 'proactivity' && !a.bot)) return false
  return missing(a)
}

export type FavoriteKey = 'add' | 'search' | number
/** ⌘D, ⌥⌘F and ⌥⌘1–9, or the same with Control where there is no Command key. ⇧⌘N, which iPad uses, starts a chat here. */
export function favoriteKey(
  e: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>,
  mac: boolean,
): FavoriteKey | undefined {
  if (e.shiftKey || e.metaKey !== mac || e.ctrlKey === mac) return
  // Option changes the character, so go by the key itself.
  if (!e.altKey) return e.key.toLowerCase() === 'd' ? 'add' : undefined
  if (e.code === 'KeyF') return 'search'
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1]
  return digit ? Number(digit) - 1 : undefined
}
