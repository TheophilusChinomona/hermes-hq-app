import type {
  CanonicalProfileRow,
  GroupsListResult,
  GroupsLogResult,
  GroupsStateResult,
  Room,
  RoomEvent,
} from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { cleanPreviewText } from '../src/hq/bot-preview'
import { quietPreview } from '../src/shared/chatPreview'
import { assistantText, displayText, hiddenMessage } from '../src/shared/displayContent'
import type { GatewayMarker } from '../src/shared/gateways'
import { millis, record, roomBot, string } from '../src/shared/identity'
import { short } from '../src/shared/messages'
import type { Bot } from '../src/shared/types'
import { groupMemoText } from '../src/shared/voiceMemo'
import { parseMirror, roomDescriptor } from './groupMirror'
import { liveChats } from './liveChats'

/** What the shared Bots list adds to a closed gateway's `profiles.list`: its group chats, its
 * hand-made order and who is working. It costs at most two more reads for the whole gateway, one
 * short log read for a group with something new and a few reads of who works in a recent group.
 * Nothing is asked for each Bot, and message text stays in memory. */
type Request = <T>(method: string, params: Record<string, unknown>) => Promise<T>
export type RoomPlace = { profile: string; hidden?: true; pinned?: true }
export type RoomLine = { stamp: string; preview: string; at: number; member?: boolean }
type Activity = { working?: true; attention?: string }
/** What was last read of a gateway's groups, so one slow or failed read does not empty the list. */
export type RoomCache = {
  rooms: Room[]
  lines: Map<string, RoomLine>
  busy: Map<string, Activity>
  asked: number
  answered: number
}
export const roomCache = (): RoomCache => ({
  rooms: [],
  lines: new Map(),
  busy: new Map(),
  asked: 0,
  answered: 0,
})

const logLength = 24
const newGroups = 20
const busyGroups = 5
const recently = 30 * 60_000
/** The longest that groups, photos and activity may hold up a closed gateway's list. */
export const extraTime = 3500

/** An older gateway can lack a read. The roster must not wait for one that hangs. */
async function optional<T>(read: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      read.catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), Math.max(0, ms))
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** The last thing somebody said in a group, as its row shows it. */
export function roomLine(bot: Bot, events: RoomEvent[], names: ReadonlyMap<string, string>) {
  for (const event of [...events].reverse()) {
    if (!['message', 'message.member', 'message.user'].includes(event.kind)) continue
    const payload = record(event.payload)
    if (hiddenMessage(payload)) continue
    const member = event.kind === 'message.member' || event.actor.kind === 'member'
    const body = displayText(payload)
    const text = member ? assistantText(payload, body) : (groupMemoText(body) ?? body)
    const files = Array.isArray(payload.attachments) ? payload.attachments.map(record) : []
    const words = cleanPreviewText(text) || string(files[0]?.name) || (files.length ? 'Attachment' : '')
    if (!words) continue
    const id = event.actor.profile || event.actor.id
    const author = member
      ? names.get(id) || bot.linkedMembers?.['linked:' + event.actor.id] || id
      : event.actor.id.startsWith('cron')
        ? 'Scheduled'
        : 'You'
    return { preview: author + ': ' + short(words), at: millis(event.created_at), member }
  }
}

/** Every group of a closed gateway. `held` keeps what was read, so an unchanged group is not read
 * again and a group stays listed while the gateway is slow to answer. `left` is the time that remains. */
export async function closedRooms(
  request: Request,
  profiles: CanonicalProfileRow[],
  names: ReadonlyMap<string, string>,
  held: RoomCache,
  left: () => number = () => extraTime,
): Promise<Bot[]> {
  const mirror = parseMirror(profiles)
  const shared = [...mirror.rooms.values()].map((room) => {
    const descriptor = roomDescriptor(room)
    const bot = roomBot(descriptor)
    const said = room.log.at(-1)
    const member = said?.from.kind === 'member'
    const author = said && member ? names.get(said.from.name) || said.from.name : 'You'
    const words = said ? cleanPreviewText(said.text) : ''
    return {
      ...bot,
      preview: words ? author + ': ' + short(words) : '',
      unreadAt: member ? bot.lastActive : 0,
    }
  })
  const turn = ++held.asked
  const { lines, busy } = held
  // An answer that misses the deadline still counts for the next read.
  const keep = (rooms: Room[]) => {
    if (turn < held.answered) return
    held.answered = turn
    held.rooms = rooms.filter((room) => room?.room_id && Array.isArray(room.members) && !room.disbanded_at)
    const ids = new Set(held.rooms.map((room) => 'room:' + room.room_id))
    for (const known of [lines, busy]) for (const id of known.keys()) if (!ids.has(id)) known.delete(id)
  }
  await optional(
    request<GroupsListResult>('groups.list', {}).then(
      (list) => {
        if (Array.isArray(list?.rooms)) keep(list.rooms)
      },
      (error) => {
        if ((error as { code?: number })?.code === -32601) keep([])
      },
    ),
    left(),
  )
  const hosted = held.rooms.map((room) => ({
    room,
    bot: roomBot(room),
    stamp: JSON.stringify([room.authority_gateway_id, room.authority_epoch, room.revision, room.latest_seq]),
  }))
  const changed = hosted
    .filter(({ bot, room, stamp }) => room.latest_seq && lines.get(bot.id)?.stamp !== stamp)
    .sort((a, b) => b.bot.lastActive - a.bot.lastActive)
  const queue = changed.slice(0, newGroups)
  const watched = hosted
    .filter(
      (row) =>
        busy.has(row.bot.id) ||
        changed.includes(row) ||
        (row.room.latest_seq && Date.now() - row.bot.lastActive < recently),
    )
    .sort(
      (a, b) =>
        Number(busy.has(b.bot.id)) - Number(busy.has(a.bot.id)) || b.bot.lastActive - a.bot.lastActive,
    )
    .slice(0, busyGroups)
  for (const id of busy.keys()) if (!watched.some(({ bot }) => bot.id === id)) busy.delete(id)
  const read = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { room, bot, stamp } = next
      const since_seq = Math.max(0, room.latest_seq! - logLength)
      const log = await request<GroupsLogResult>('groups.log', {
        room_id: room.room_id,
        since_seq,
        limit: logLength,
      }).catch(() => undefined)
      if (!log) continue
      const events = (Array.isArray(log.events) ? log.events : []).filter(
        (event) => event?.actor && (!event.room_id || event.room_id === room.room_id),
      )
      lines.set(bot.id, { stamp, preview: '', at: 0, ...roomLine(bot, events, names) })
    }
  }
  const status = async ({ room, bot }: (typeof watched)[number]) => {
    const state = await request<GroupsStateResult>('groups.state', { room_id: room.room_id }).catch(
      () => undefined,
    )
    if (!state) return
    const driver = state.driver_status
    if (driver?.pending_actions?.length) busy.set(bot.id, { attention: room.room_id })
    else if (driver?.working || driver?.member_activity?.length) busy.set(bot.id, { working: true })
    else busy.delete(bot.id)
  }
  // Groups that miss the deadline keep their old line. The next read picks them up.
  if (left() > 0) await optional(Promise.all([read(), read(), read(), ...watched.map(status)]), left())
  queue.length = 0
  return [
    ...shared,
    ...hosted.map(({ bot }) => {
      const line = lines.get(bot.id)
      return {
        ...bot,
        preview: line?.preview ?? '',
        lastActive: line?.at || bot.lastActive,
        // A rename or a new member is no message, and neither is one's own.
        unreadAt: line?.member ? line.at : 0,
      }
    }),
  ]
}

/** The order someone arranged by hand on that gateway. Nothing when nobody did. */
export function savedOrder(rows: ReadonlyMap<string, CanonicalProfileRow>): string[] | undefined {
  const { rowOrder } = record(record(rows.get('default')?.ui_meta?.['hermes-hq-sync.bots']).data)
  return Array.isArray(rowOrder) && rowOrder.length
    ? rowOrder.slice(0, 2000).map((id) => String(id).replace(/^bot:/, ''))
    : undefined
}

/** Who is working or waits for a person in a main chat, from one read for the whole gateway. */
export async function mainActivity(
  request: Request,
  rows: ReadonlyMap<string, CanonicalProfileRow>,
  time = extraTime,
) {
  const out = new Map<string, Activity>()
  const live = await optional(liveChats(() => ({ request }) as Pick<GatewayClient, 'request'>).read(), time)
  if (!live?.size) return out
  for (const [profile, { canonical_session: main }] of rows)
    for (const id of [main?.id, main?.resolved_id]) {
      const status = id ? live.get(id)?.status : undefined
      if (status === 'waiting') out.set(profile, { attention: id! })
      else if ((status === 'working' || status === 'streaming') && !out.get(profile)?.attention)
        out.set(profile, { working: true })
    }
  return out
}

/** A closed Bot's last message. Reports and notes nobody reads stay out, as they do for unread. */
export const closedPreview = (row: CanonicalProfileRow | undefined) => {
  const preview = string(row?.canonical_session?.preview)
  return preview && !quietPreview(preview) ? preview : ''
}

/** Where this device put another gateway's groups. The gateway does not know it, so a closed
 * window would otherwise show a hidden group again. Ids and flags only, never a message. */
export function readRoomPlaces(value: unknown): Map<string, RoomPlace> {
  const places = new Map<string, RoomPlace>()
  for (const entry of (Array.isArray(value) ? value : []).slice(0, 2000)) {
    const { profile, hidden, pinned } = record(entry)
    if (typeof profile !== 'string' || !profile.startsWith('room:') || profile.length > 512) continue
    if (hidden === true) places.set(profile, { profile, hidden })
    else if (pinned === true) places.set(profile, { profile, pinned })
  }
  return places
}

/** What this device has read, for when the window that knows it is closed. Times and flags only. */
export function readMarkers(value: unknown): Map<string, GatewayMarker> {
  const marks = new Map<string, GatewayMarker>()
  for (const entry of (Array.isArray(value) ? value : []).slice(0, 1000)) {
    const { profile, through, mutedUntil, unread } = record(entry)
    if (
      typeof profile === 'string' &&
      profile &&
      profile.length <= 512 &&
      typeof through === 'number' &&
      Number.isFinite(through) &&
      typeof mutedUntil === 'number' &&
      Number.isFinite(mutedUntil) &&
      typeof unread === 'boolean'
    )
      marks.set(profile, { profile, through, mutedUntil, unread })
  }
  return marks
}
