import type { Room } from '../../vendor/hermes/gateway-contract.generated'
import { uiText } from './localization'
import type { Bot } from './types'

// The rules of a group's switch for one Bot, as on the iPhone.
export const minMembers = 2
export const maxMembers = 6
export const cleanGroupName = (v: string) => Array.from(v.trim()).slice(0, 64).join('').trim()

export type JoinState = 'open' | 'full' | 'floor'
export function joinState(member: boolean, count: number): JoinState {
  if (!member && count >= maxMembers) return 'full'
  if (member && count <= minMembers) return 'floor'
  return 'open'
}
/** Remove from all shows when the Bot is in a group and leaving drops none below two. */
export const canLeaveAll = (counts: number[]) => counts.length > 0 && counts.every((n) => n > minMembers)

export const joinRows = (bots: Bot[], profile: string) =>
  bots
    .filter((b) => b.members)
    .map((room) => ({
      room,
      member: room.members!.includes(profile),
      count: room.members!.length,
    }))
    .sort((a, b) => a.room.name.localeCompare(b.room.name, undefined, { sensitivity: 'base' }))

/** Whether the room the gateway holds is still the one on screen, member for member. */
export function sameRoster(opened: Bot, room: Room) {
  if (
    room.disbanded_at ||
    room.room_id !== opened.id.slice(5) ||
    room.revision !== opened.roomRevision ||
    room.members.length !== opened.members?.length
  )
    return false
  const remaining = new Set(opened.members)
  return room.members.every(
    ({ profile, member_id, handle, target }) =>
      !!profile &&
      remaining.delete(profile) &&
      (member_id || profile) === (opened.memberIds?.[profile] || profile) &&
      (handle || profile) === opened.handles?.[profile] &&
      (!target || (target.kind === 'local' && (target.profile == null || target.profile === profile))),
  )
}

/** One group chat in a Bot's list of them: is the Bot in it, and can that change here. */
export function groupMembership(
  room: Bot,
  bot: string,
  gateway: { canEdit: boolean; seatable: (room: Bot) => boolean },
) {
  const members = room.members ?? []
  const on = members.includes(bot)
  const count = members.length
  const size = count === 1 ? uiText('1 bot') : uiText('%@ bots').replace('%@', String(count))
  // HQ seats the members of a group it runs itself, linked ones too.
  if (!room.appRoom && (!room.localRoom || room.roomRevision == null || !gateway.canEdit))
    return { on, locked: true, note: uiText('Members can’t be changed on this gateway') }
  const state = joinState(on, count)
  if (state === 'floor') return { on, locked: true, note: uiText('Needs at least 2 bots') }
  if (on) return { on, locked: false, note: size }
  if (state === 'full')
    return { on, locked: true, note: uiText('Full (%@ bots)').replace('%@', String(count)) }
  if (!gateway.seatable(room)) return { on, locked: true, note: uiText('Unavailable on this gateway') }
  return { on, locked: false, note: size }
}
/** Every group chat a Bot is in, when it could leave all of them. */
export function leavableGroups(rooms: Bot[], bot: string) {
  const joined = rooms.filter((room) => room.members?.includes(bot))
  return canLeaveAll(joined.map((room) => room.members!.length)) &&
    joined.every((room) => room.localRoom || room.appRoom)
    ? joined
    : []
}
