import { randomUUID } from 'node:crypto'
import { millis, record, storedId } from '../src/shared/identity'
import { ordinaryChat, outsideChat, primaryChat } from '../src/shared/sessionVisibility'
import { protectedChat, sanitizeChatTitle } from '../src/shared/sessionReview'
import type { Ops } from '../src/shared/types'
import type { ShareChat } from '../src/shared/macShare'
import { shareDirectory, shareOwnerKey, type ShareOwner } from '../src/shared/shareDirectory'

/** The latest 20 side chats a share may go to, and every pinned one, however old. */
export function recentChats(rows: Ops['sessions'][1]['sessions'], main?: string, pins: ReadonlySet<string> = new Set()): ShareChat[] {
  const chats: ShareChat[] = []
  let recent = 0
  for (const row of rows) {
    const sid = storedId(row)
    if (!sid || !/^[a-zA-Z0-9_-]{1,160}$/.test(sid) || sid.startsWith('draft-') ||
        !ordinaryChat(row) || outsideChat(row) || primaryChat(row, main) || protectedChat(row) ||
        row.running || record(row).archived || record(row).archived_at ||
        rows.some(other => other !== row && [other.id, other.session_id, other.resolved_id].includes(sid))) continue
    const title = sanitizeChatTitle(row.title || row.root_title || '') || 'Untitled chat'
    const pinned = !!row.pinned || pins.has(sid)
    if (!pinned && ++recent > 20) continue
    const last = millis(row.last_active_at ?? row.started_at)
    chats.push({ sid, title, started: row.started_at, source: row.source, ...(last > 0 && { last }), ...(pinned && { pinned }) })
    if (chats.length === 120) break
  }
  return chats
}

export type ShareRoute = { gateway: string; profile: string; owner: string; chat?: ShareChat; fresh?: boolean }
// Opaque, single-use hints. No account IDs, gateway addresses or chat keys
// are accepted from documents. Only the signed share extension receives one, so
// a hint preselects a local review, or names where that extension may send.
export class ShareChoices {
  private entries = new Map<string, { route: ShareRoute; expires: number }>()
  issue(route: ShareRoute, now = Date.now()) {
    const id = randomUUID()
    this.entries.set(id, { route, expires: now + 5 * 60_000 })
    while (this.entries.size > 1000) this.entries.delete(this.entries.keys().next().value!)
    return id
  }
  take(id: string, now = Date.now()) {
    const entry = this.entries.get(id)
    this.entries.delete(id)
    if (!entry || entry.expires <= now) throw Error('Choose the destination again.')
    return entry.route
  }
  /** The sheet may try the same destination again after a send that never left. */
  restore(id: string, route: ShareRoute, now = Date.now()) {
    this.entries.set(id, { route, expires: now + 5 * 60_000 })
  }
  forget(gateway: string) {
    for (const [id, entry] of this.entries) if (entry.route.gateway === gateway) this.entries.delete(id)
  }
}

/** A window's pinned side chats. Anything else it sends is dropped. */
export function sharePins(value: unknown) {
  if (!Array.isArray(value) || value.length > 2000) throw Error('Choose the pinned chats again.')
  return new Set(value.flatMap((row) => {
    const { profile, sid } = record(row)
    return typeof profile === 'string' && typeof sid === 'string' && profile && sid && profile.length + sid.length < 1024
      ? [JSON.stringify([profile, sid])] : []
  }))
}

export type SheetOwner = ShareOwner & { gateway: string; gatewayName: string; owner: string; pins?: ReadonlySet<string>; face?: () => string | undefined }
export type SheetRow = { id: string; label: string; title: string; owner: string; handle: string; section: 'pinned' | 'recent' | 'new'; last?: number; face?: string }
const rowLimit = 160, faceBytes = 1_200_000

/** The share sheet's list. Only names, times, faces and single-use ids leave the app, and only for the bundled sheet. */
export function sheetRows(owners: SheetOwner[], chats: ReadonlyMap<string, ShareChat[]>, issue: (route: ShareRoute) => string) {
  const known = new Map(owners.map((row) => [shareOwnerKey(row), row]))
  const listed = new Map([...chats].map(([key, rows]) => {
    const pins = known.get(key)?.pins, profile = known.get(key)?.profile
    return [key, rows.map((chat) => ({ ...chat, pinned: !!chat.pinned || !!pins?.has(JSON.stringify([profile, chat.sid])) }))] as const
  }))
  const places = shareDirectory(owners, listed)
  // A long history never pushes out a Bot's own chat, or a new one.
  let side = rowLimit - places.filter((row) => !row.chat).length
  const faces: Record<string, string> = {}
  let room = faceBytes
  const choices = places.filter((row) => !row.chat || side-- > 0).map((place): SheetRow => {
    const key = shareOwnerKey({ gateway: place.gateway, profile: place.profile }), bot = known.get(key)!
    const route = { gateway: bot.gateway, profile: bot.profile, owner: bot.owner }
    const face = 'f' + owners.indexOf(bot)
    if (!Object.hasOwn(faces, face)) {
      const picture = bot.face?.()
      if (picture && picture.length <= Math.min(room, 60_000)) {
        faces[face] = picture
        room -= picture.length
      }
    }
    const { sid = '', title = '', started = null, source = null } = place.chat ?? {}
    return {
      id: issue(place.chat ? { ...route, chat: { sid, title, started, source } } : place.fresh ? { ...route, fresh: true } : route),
      label: bot.gatewayName + ' · ' + bot.name + ' @' + bot.profile + ' · ' + place.title,
      title: place.title, owner: place.owner, handle: bot.profile, section: place.fresh ? 'new' : place.pinned ? 'pinned' : 'recent',
      ...(place.last && { last: place.last }), ...(Object.hasOwn(faces, face) && { face }),
    }
  })
  return { choices, faces }
}
