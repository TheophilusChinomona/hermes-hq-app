import { readTile } from './components/tileData'
import { tileDocument } from './components/TilePreview'
import { canOpenWork } from './shared/availability'
import { widgetTiles } from './shared/tileWidgets'
import { legacyTileFace } from './shared/dashboard'
import { fitsPage } from './shared/inlinePage'
import { tileName, type Tile } from './shared/tiles'
import { widgetThemes } from './pageTheme'
import { get, useHQ } from './store'

const soon = 1500,
  often = 15 * 60_000,
  focusGap = 60_000
let ask: (() => void) | undefined

/** Add to Desktop: this tile's pictures at the usual sizes, drawn now. */
export async function prepareWidget(pin: Tile) {
  // A tile pinned on another device may still need this Mac's own permission. Later reads never ask.
  await readTile(pin, () => true)
  await window.hq.call('tileWidget', { action: 'add', pin: pin.id })
  ask?.()
}

/**
 * Keeps the desktop's Tile widgets current while HQ is open: the list of tiles, and the pages of those a widget
 * shows. Main draws them, and skips a page that looks as it did.
 */
export function startTileWidgets() {
  let timer: number | undefined,
    due = Infinity,
    busy = false,
    again = false,
    stopped = false,
    last = 0
  const later = (wait = soon) => {
    if (stopped) return
    if (busy) {
      again ||= wait <= soon
      return
    }
    const at = Date.now() + wait
    if (at >= due) return
    due = at
    clearTimeout(timer)
    timer = window.setTimeout(() => void pass(), wait)
  }
  async function pass() {
    due = Infinity
    const { host, status, prefs, bots } = get()
    if (!host?.tileWidgets || status !== 'online' || !canOpenWork(host, 'tiles')) return
    const gateway = host.gatewayId
    const current = () => !stopped && get().status === 'online' && get().host?.gatewayId === gateway
    busy = true
    last = Date.now()
    try {
      const board = await window.hq.call('tiles', { action: 'list' })
      if (!current()) return
      const { draw = [] } = await window.hq.call('tileWidget', {
        action: 'tiles',
        tiles: widgetTiles(board, bots, prefs.tilePreviews, prefs.hiddenArtifacts),
      })
      for (const id of draw) {
        const pin = board.pins.find((row) => row.id === id)
        if (!pin || !current()) continue
        try {
          const { file, data: card } = await readTile(pin, current, true)
          const page = !card && file.type === 'text' ? tileDocument(file.data || '') : undefined
          // A page that draws itself runs as it does in the grid, with the same summary when it shows nothing.
          const run = !!page?.needsRun && !!file.data && fitsPage(file.data)
          const face = run ? legacyTileFace(file.data!, tileName(pin)) : undefined
          const data = card ?? (face && { cards: [face], seconds: 0 })
          const html = run ? file.data : page?.needsRun ? undefined : page?.text
          // A preview turned off meanwhile stays off the desktop.
          if ((data || html) && current() && get().prefs.tilePreviews.includes(board.previewKeys[id]))
            await window.hq.call('tileWidget', {
              action: 'draw',
              pin: id,
              item: { data, html, run, themes: widgetThemes() },
            })
        } catch {
          /* The widget keeps this tile's last picture until its page can be read again. */
        }
      }
    } catch {
      /* Offline or a locked folder. The next pass tries again. */
    } finally {
      busy = false
      later(again ? soon : often)
      again = false
    }
  }
  const names = (bots: ReturnType<typeof get>['bots']) =>
    bots.map((bot) => bot.id + '\0' + bot.name + '\0' + !!bot.hidden).join('\n')
  const stops = [
    useHQ.subscribe((state, old) => {
      if (
        state.host !== old.host ||
        state.status !== old.status ||
        state.artifactRevision !== old.artifactRevision ||
        state.prefs.tilePreviews !== old.prefs.tilePreviews ||
        state.prefs.hiddenArtifacts !== old.prefs.hiddenArtifacts ||
        state.prefs.appearance !== old.prefs.appearance ||
        state.prefs.interfaceStyle !== old.prefs.interfaceStyle ||
        state.prefs.chatStyle !== old.prefs.chatStyle ||
        (state.bots !== old.bots && names(state.bots) !== names(old.bots))
      )
        later()
    }),
    // A turn that ended may have rewritten a page.
    window.hq.listen((event) => {
      if (event.kind === 'chat' && event.type === 'message.complete' && get().host?.tileWidgets) later(5000)
    }),
  ]
  const refresh = () => later(),
    focus = () => {
      if (Date.now() - last > focusGap) later()
    }
  document.addEventListener('hq-tile-refresh', refresh)
  window.addEventListener('focus', focus)
  ask = refresh
  later()
  return () => {
    stopped = true
    ask = undefined
    clearTimeout(timer)
    for (const stop of stops) stop()
    document.removeEventListener('hq-tile-refresh', refresh)
    window.removeEventListener('focus', focus)
  }
}
