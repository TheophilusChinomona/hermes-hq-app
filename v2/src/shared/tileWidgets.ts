import { tileName, tileOwner, tilePage, type TileBoard } from './tiles'
import type { Bot } from './types'
import type { ReportItem } from './tileWindow'
import type { PageTheme } from './pageTheme'

export const widgetSizes = {
  small: [170, 170],
  medium: [364, 170],
  large: [364, 382],
  extraLarge: [748, 382],
} as const
export type WidgetFamily = keyof typeof widgetSizes
/** A tile as the widget's settings list it. The pin's id stays in the app. */
export type WidgetTile = {
  pin: string
  name: string
  bot: string
  page: string
  pageName: string
  /** Its preview is on in this app, so its page may be read and drawn. */
  shown: boolean
}
/** A tile as it is drawn: HQ's own cards, or a Bot's page. A page that needs its scripts runs sealed and offline, as in Tiles. */
export type WidgetItem = Pick<ReportItem, 'data' | 'html'> & {
  run?: boolean
  /** The app's theme on a light desktop and on a dark one. */
  themes?: [PageTheme, PageTheme]
}
export type TileWidgetInput =
  /** The tiles as they are now. The answer names those to draw. */
  | { action: 'tiles'; tiles: WidgetTile[] }
  | { action: 'draw'; pin: string; item: WidgetItem }
  /** Add to Desktop: every size of this tile, ready before it is chosen. */
  | { action: 'add'; pin: string }
export type TileWidgetOps = { tileWidget: [TileWidgetInput, { draw?: string[] }] }

/** The iPhone's short key for a tile or an account: 16 digits of an FNV-1a hash, never the text itself. */
export function widgetKey(text: string) {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(text))
    hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn
  return hash.toString(16).padStart(16, '0')
}

/** The pages a widget can show, in the order of Tiles: Main first, then each page. */
export function widgetTiles(board: TileBoard, bots: Bot[], shown: string[], hidden: string[]): WidgetTile[] {
  const rows = board.pins.flatMap((pin): WidgetTile[] => {
    const owner = tileOwner(bots, pin.profile, board)
    if (
      pin.kind !== 'file' ||
      !owner ||
      !/(?:\.html?|\.tile\.json)$/i.test(pin.value) ||
      hidden.includes(JSON.stringify([pin.profile, pin.value]))
    )
      return []
    const page = tilePage(board.pages, pin)
    return [
      {
        pin: pin.id,
        name: tileName(pin),
        bot: owner.name,
        page,
        pageName: board.pages.find((row) => row.id === page)?.name ?? 'Main',
        shown: !!board.previewKeys[pin.id] && shown.includes(board.previewKeys[pin.id]),
      },
    ]
  })
  const place = (page: string) => (page === 'main' ? -1 : board.pages.findIndex((row) => row.id === page))
  return rows.sort((a, b) => place(a.page) - place(b.page))
}
