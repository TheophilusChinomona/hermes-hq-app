import { computerWords } from './computerText'
import {
  requestLine,
  workItem,
  workState,
  type TileWorkItem,
  type TileWorkState,
} from './shared/tileRequests'
import { record, string } from './shared/identity'
import { threadList } from './threadViews'
import { forgetFavorite, rememberFavorite } from './favoriteTiles'
import { keepBefore, watchChanges } from './tileVersions'
import { get, startDraft, toast, useHQ } from './store'

/** What HQ needs to finish a tile by itself: the tile being changed, and the words asked while HQ stays open. */
export type TileMaker = {
  pin?: string
  name?: string
  path?: string
  gateway?: string
  what?: string
  /** Asked by the tile itself, or after a roll back: the page is the answer, not a new file. */ acting?: boolean
}
export type Request = TileWorkItem & { maker?: TileMaker }

const storage = 'hq.tileRequests'
const dismissedStorage = storage + '.dismissed'
function localDismissals() {
  try {
    return workState({ closed: JSON.parse(localStorage.getItem(dismissedStorage) || '[]') }).closed
  } catch {
    return []
  }
}
// The words of an ask stay in its chat. Only what finds the tile again is kept here.
function recoverMaker(value: unknown): TileMaker | undefined {
  if (!value || typeof value !== 'object') return
  const { pin, name, path, gateway, acting } = record(value)
  return {
    pin: string(pin) || undefined,
    name: string(name) || undefined,
    path: string(path) || undefined,
    gateway: string(gateway) || undefined,
    ...(acting === true && { acting }),
  }
}
function recover(): Request[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storage) || '[]')
    if (Array.isArray(saved))
      return saved
        .flatMap((raw: unknown): Request[] => {
          const item = workItem(raw, true)
          const maker = recoverMaker(record(raw).maker)
          return item ? [maker ? { ...item, maker } : item] : []
        })
        .slice(0, 24)
  } catch {
    /* A request can still be recovered from the original chat. */
  }
  return []
}
let pending = recover()
const listeners = new Set<() => void>()
export const subscribeTiles = (notify: () => void) => {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}
function store(next: Request[]) {
  pending = next.slice(0, 24)
  try {
    localStorage.setItem(
      storage,
      JSON.stringify(
        pending.map((item) => (item.maker ? { ...item, maker: { ...item.maker, what: undefined } } : item)),
      ),
    )
  } catch {
    toast('Open the chat to recover this tile if you restart HQ.')
  }
  listeners.forEach((fn) => fn())
}
export function mergeTiles(shared: TileWorkState) {
  const dismissed = new Set([...shared.closed, ...localDismissals()].map((r) => r.id))
  const all = new Map(pending.filter((v) => !v.sid || !dismissed.has(v.id)).map((v) => [v.id, v]))
  for (const req of shared.open) {
    if (dismissed.has(req.id)) continue
    const local = all.get(req.id)
    if (!local || (local.profile === req.profile && local.sid === req.sid))
      all.set(req.id, local?.maker ? { ...req, maker: local.maker } : req)
  }
  const next = [...all.values()].sort((a, b) => b.at - a.at)
  if (JSON.stringify(next) !== JSON.stringify(pending)) store(next)
}

export async function shareTile({ maker: _, ...item }: Request) {
  if (get().host?.readOnly || !item.sid) return
  try {
    mergeTiles(await window.hq.call('tileWork', { action: 'add', item }))
  } catch {
    toast(computerWords('Tile request saved on this Mac. Reopen Tiles to check sync.'))
  }
}
export async function forgetTile(item: Request) {
  forgetFavorite(item.id)
  // Keep only the id for the lifetime of the shared request. A failed write
  // or an older in-flight list must not resurrect a dismissal on this Mac.
  if (item.sid) {
    const closed = [{ id: item.id, at: Date.now() }, ...localDismissals().filter((r) => r.id !== item.id)]
    try {
      localStorage.setItem(dismissedStorage, JSON.stringify(closed.slice(0, 96)))
    } catch {
      toast('This dismissal may not be saved after a restart.')
    }
  }
  store(pending.filter((v) => v.id !== item.id))
  try {
    if (item.sid && !get().host?.readOnly) await window.hq.call('tileWork', { action: 'remove', id: item.id })
  } catch {
    toast(computerWords('Dismissed on this Mac. Other devices may still show this request.'))
  }
}

// Sending a fresh chat promotes its draft to a Hermes session. Track that
// promotion even after Tiles unmounts. Persist the reference, never the body.
useHQ.subscribe((s, old) => {
  if (s.threads !== old.threads && pending.length) watchChanges(pending, s.threads, old.threads)
  if (threadList(s) === threadList(old) || !pending.some((v) => !v.sid)) return
  for (const [key, t] of Object.entries(s.threads)) {
    const prior = old.threads[key]
    if (!t.sid || !t.rows.length || (t.sid === prior?.sid && t.rows === prior.rows)) continue
    for (const req of pending) {
      if (
        !req.sid &&
        req.profile === t.profile &&
        t.rows.some((m) => m.role === 'user' && requestLine(m.text, req.id) && !m.delivery && !m.pending)
      ) {
        const sent = { ...req, sid: t.sid, at: Date.now() }
        store(pending.map((v) => (v.id === req.id ? sent : v)))
        void shareTile(sent)
      }
    }
  }
})
/** A tile its Bot makes or changes in a chat of its own, without a draft to review. */
export function trackTile(item: Request) {
  store([item, ...pending.filter((v) => v.id !== item.id)])
}
/** Takes back an ask that never reached the Bot. */
export function dropTile(id: string) {
  forgetFavorite(id)
  store(pending.filter((v) => v.id !== id))
}
export const pendingTiles = () => pending
export function requestTile(req: Omit<Request, 'id' | 'at'>, text: string, favoritePage?: string) {
  const id = crypto.randomUUID()
  startDraft(req.profile, text + '\n\nTile request ' + id)
  // A Bot with an unsent chat keeps it, and this page stays open.
  if (get().workspace) return false
  if (favoritePage) rememberFavorite(id, favoritePage)
  const item = { ...req, id, at: Date.now() }
  void keepBefore(item)
  store([item, ...pending.filter((v) => v.sid || v.maker || v.profile !== req.profile)])
  return true
}
