import { filedAsPinned, shownSection } from './pinnedSection'
import type {
  CanonicalProfileRow,
  CanonicalSessionListRow,
  Room,
  RoomActor,
  RoomMember,
} from '../../vendor/hermes/gateway-contract.generated'
import { botIdentity, type BotMetaLike } from '../hq/bot-identity'
import { defaultHead, HEAD_KEY, parseHead } from '../hq/heads/head'
import { shapes, swatches, type Bot } from './types'

export const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
export const string = (v: unknown) => (typeof v === 'string' ? v : '')
export const millis = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : 0
export const storedId = (s?: CanonicalSessionListRow) => s?.resolved_id || s?.session_id || s?.id
// Hermes keeps local chat receipts on the lineage root, even when HTTP
// summaries carry the title and activity on a newer physical segment.
export function hermesSessionId(tip: string, root: string) {
  return root.startsWith('local-') && root.length <= 200 ? root : tip
}
// Compact OpenClaw listings may omit the count even for nonempty chats.
export function sessionCount(row: CanonicalSessionListRow, openClaw: boolean) {
  if (openClaw && !row.message_count) return ''
  return row.message_count === 1 ? '1 message' : row.message_count + ' messages'
}
export function hash(text: string) {
  return [...text].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 0)
}
export function slug(title: string) {
  return title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '')
}
export function normalizedColor(value: unknown, id: string) {
  const color = string(value)
  if (/^#[0-9a-f]{6}$/i.test(color) || /^hsl\(\d{1,3} \d{1,3}% \d{1,3}%\)$/.test(color)) return color
  const entries = Object.values(swatches)
  return entries[1 + (hash(id) % (entries.length - 1))]
}
// Match native BotPicture. HQ's 288px PNG and Hermes' 160px PNG are generated
// copies, even if a previous photo left imageKind set. Inspect just the IHDR.
export function isHeadMirror(data: string) {
  const start = data.indexOf(',') + 1
  const header = data.slice(start, start + 32)
  if (!header.startsWith('iVBORw0KGgo') || header.length !== 32) return false
  try {
    const bytes = Uint8Array.from(atob(header), (c) => c.charCodeAt(0))
    const png = new DataView(bytes.buffer)
    const width = png.getUint32(16)
    return (width === 288 || width === 160) && png.getUint32(20) === width
  } catch {
    return false
  }
}
export function mainBotProfile(bots: Bot[], selected?: string) {
  const id = selected ?? bots.find((bot) => bot.primary)?.id ?? 'default'
  return id && bots.some((bot) => bot.id === id && !bot.members && !bot.hidden) ? id : ''
}

export function botSortTime(bot: Bot) {
  return bot.lastActive || bot.createdAt || 0
}

export function toBot(row: CanonicalProfileRow): Bot {
  const id = row.name,
    main = id === 'default'
  const meta = record(row.ui_meta?.['hermes-bots'])
  const identity = botIdentity(
    { name: id, display_name: row.display_name, description: row.description },
    meta as BotMetaLike,
  )
  const session = row.canonical_session
  const own = record(row.ui_meta?.['hq-bot'])
  const ownShape = string(own.shape)
  const shape = ownShape || string(meta.shape)
  const basic = shape === 'circle' ? 'blob' : shape === 'squircle' ? 'square' : shapes.find((s) => s === shape)
  const headRevision = row.ui_meta_revisions?.[HEAD_KEY] ?? 0
  const saved = parseHead(row.ui_meta?.[HEAD_KEY])
  // A native reset increments the revision even when it deletes the record.
  // Never bring an older Mac shape back after that reset.
  const classic = basic && (ownShape || meta.custom === true) && (!headRevision || own.shapeHeadRevision === headRevision)
  const usesDefaultFace = saved ? saved.theme === 'persona' : !classic
  const head = usesDefaultFace ? defaultHead(id, row.is_default ?? undefined) : saved ?? undefined
  return {
    id,
    primary:main||row.is_default===true,
    name: identity.name,
    description: identity.role ?? '',
    section: shownSection(meta)?.name || 'Unassigned',
    // The default Bot starts pinned. Unpinning, moving or hiding it is a choice like any other Bot's.
    pinned: (main ? meta.pinned !== false : meta.pinned === true) || filedAsPinned(meta),
    hidden: meta.hidden === true,
    ...(meta.screenAutoOpen === false ? { computerAlert: false } : {}),
    color: normalizedColor(meta.color || (main ? swatches.White : ''), id),
    shape: basic || (main ? 'blob' : shapes[hash(id) % shapes.length]),
    head,
    usesDefaultFace,
    headRevision,
    model: row.model || '',
    provider: row.provider || '',
    // A roster snippet has no speaker or visibility flags. Wait for the
    // transcript preview so a folded exchange cannot flash during startup.
    preview: '',
    lastActive: millis(session?.last_active),
    createdAt: typeof meta.created === 'number' && Number.isFinite(meta.created) && meta.created > 0
      ? meta.created : undefined,
    session: session?.resolved_id || session?.id,
    sessionStamp: session?.id && session.resolved_id && Number.isFinite(session.last_active) &&
      Number.isSafeInteger(session.message_count)
      ? JSON.stringify([session.id, session.resolved_id, session.last_active, session.message_count, session.live_message_count])
      : undefined,
    photo: row.has_avatar && meta.imageKind === 'photo',
    hasAvatar: row.has_avatar,
    avatarRevision: row.has_avatar ? `${row.ui_meta_revisions?.['hermes-bots'] ?? 0}:${headRevision}` : undefined,
  }
}
// A peer can have the same profile name as a Bot on this gateway.
// Keep room seats separate from registry keys even when their names match.
export function localMemberProfile(member: RoomMember) {
  const { target, profile } = member
  if (!profile || member.connection_id || (target && (target.kind !== 'local' ||
      (target.profile != null && target.profile !== profile)))) return
  return profile
}

export function linkedMemberName(room: Bot | undefined, key: string) {
  return key.startsWith('linked:') ? room?.linkedMembers?.[key] : undefined
}

export function roomAuthor(room: Bot | undefined, actor: RoomActor) {
  const key = Object.entries(room?.memberIds ?? {}).find(([, seat]) => seat === actor.id)?.[0]
  const linked = key && linkedMemberName(room, key)
  if (linked || actor.connection_id || !key || (actor.profile && actor.profile !== key)) {
    return {
      id: JSON.stringify(['member', actor.connection_id, actor.id, actor.profile]),
      name: actor.display_name || linked || actor.profile || actor.id,
    }
  }
  return { id: key, profile: key, name: actor.display_name }
}

/** iPhone names a group the app runs by its own key, and one a gateway hosts by its owner and id. */
function roomKey(room: Room) {
  if (room.authority_gateway_id !== 'this-app') return 'gw:default/' + room.room_id
  return string(record(room).appKey) || undefined
}
export const isRoomKey = (bot: Pick<Bot, 'id' | 'roomKey'>, key: string) =>
  bot.id === key || bot.id === 'room:' + key || bot.roomKey === key

export function roomBot(room: Room): Bot {
  const seats = room.members.map((member, index) => {
    const profile = localMemberProfile(member)
    const seat = member.member_id || member.profile || String(index)
    const key = profile ?? 'linked:' + seat
    return { key, seat, member, profile }
  })
  const linked = seats.filter(({ profile }) => !profile)
  return {
    id: 'room:' + room.room_id,
    name: room.name,
    appRoom:room.authority_gateway_id==='this-app'&&room.room_id.startsWith('hq-app-'),
    roomKey: roomKey(room),
    image:typeof record(room).appPhoto==='string'&&/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]{1,24000}$/.test(string(record(room).appPhoto))?string(record(room).appPhoto):undefined,
    members: seats.map(({ key }) => key),
    roomRevision: room.revision,
    roomSeq: room.latest_seq ?? 0,
    memberIds: Object.fromEntries(seats.map(({ key, seat }) => [key, seat])),
    localRoom: !linked.length,
    linkedMembers: linked.length ? Object.fromEntries(linked.map(({ key, member }) =>
      [key, member.display_name || member.handle || member.profile || 'Group member'])) : undefined,
    handles: Object.fromEntries(seats.map(({ key, member }) => [key, member.handle || member.profile || ''])),
    section: 'Group chats',
    description: room.members
      .map((m) => m.display_name || m.handle || m.profile)
      .filter(Boolean)
      .join(', '),
    hidden: false,
    pinned: false,
    color: normalizedColor(null, room.name),
    shape: 'clover',
    model: '',
    provider: '',
    preview: '',
    lastActive: millis(room.updated_at),
  }
}
export const keyFor = (profile: string, sid?: string) => profile + '::' + (sid ?? '')
export const errorText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e))
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^(?:JsonRpcGatewayError|OpenClawError): (?:Error: )?(?=\S)/, '')
    .slice(0, 480)
export const safeName = (value: string) => value.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '-').slice(0, 120)
