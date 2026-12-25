import { favoriteScope } from './components/favoriteAction'
import { findFavorite, toggleFavorite } from './shared/favoriteToggle'
import { uiText } from './shared/localization'
import type { QuickSize } from './shared/quickActions'
import { tileName, type Tile, type TileSize } from './shared/tiles'
import { get, pref, toast } from './store'

const sizes: Record<TileSize, QuickSize> = {
  small: 'small',
  medium: 'wide',
  tall: 'tall-card',
  banner: 'banner',
  large: 'large',
  extraLarge: 'extra-large',
}
/** Puts pinned tiles on a Favorites page. One that is already a Favorite is left where it is. */
export function addTileFavorites(pins: Tile[], page: string) {
  let board = get().prefs.quickBoard
  const added: string[] = []
  for (const pin of pins) {
    const target = {
      kind: 'tile' as const,
      pin: pin.id,
      name: tileName(pin),
      size: sizes[pin.size ?? 'small'],
    }
    if (findFavorite(board, target, favoriteScope())) continue
    board = toggleFavorite(board, target, favoriteScope(), page).board
    added.push(target.name)
  }
  if (!added.length) return
  pref({ quickBoard: board })
  toast(uiText('Added “%@” to Favorites').replace('%@', () => added.join(', ')))
}

// A tile asked for from Favorites goes back to that page once it is made. Only this Mac knows where:
// the shared request has no field for it.
const storage = 'hq.tileFavorites'
function read(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(storage) || '{}')
    if (saved && typeof saved === 'object' && !Array.isArray(saved))
      return Object.fromEntries(
        Object.entries(saved).filter((row): row is [string, string] => typeof row[1] === 'string'),
      )
  } catch {
    /* The tile can still be added from its own menu. */
  }
  return {}
}
function write(rows: Record<string, string>) {
  try {
    localStorage.setItem(storage, JSON.stringify(Object.fromEntries(Object.entries(rows).slice(-24))))
  } catch {
    toast(uiText('Add the finished tile to Favorites from its menu in Tiles.'))
  }
}
export const favoritePageFor = (request: string): string | undefined => {
  const rows = read()
  return Object.hasOwn(rows, request) ? rows[request] : undefined
}
export const rememberFavorite = (request: string, page: string) => write({ ...read(), [request]: page })
export function forgetFavorite(request: string) {
  const { [request]: old, ...rest } = read()
  if (old !== undefined) write(rest)
}
/** Adds what a request delivered to the Favorites page it was asked from. */
export async function finishFavorite(request: string, profile: string, values: string[]) {
  const page = favoritePageFor(request)
  if (page === undefined) return
  // A failed read keeps the page, so the request can offer it again.
  const { pins } = await window.hq.call('tiles', { action: 'list' })
  addTileFavorites(
    pins.filter((pin) => pin.profile === profile && values.includes(pin.value)),
    page,
  )
  forgetFavorite(request)
}
