import type { Room } from '../vendor/hermes/gateway-contract.generated'
import type { GroupCapabilities } from './shared/appGroups'
import type { Bot } from './shared/types'
import { roomHandles, roomMemberIds } from './shared/rooms'
import { uiText } from './shared/localization'
import { cleanGroupName, sameRoster } from './shared/groupJoin'
import { get, placedRoom, set, syncGroups } from './store'

/** The seats a group should have. A member who is no longer listed keeps the name the group knows them by. */
export function groupRoster(picked: string[], profiles: Bot[], opened?: Bot, room?: Room) {
  const handles = roomHandles(picked, opened?.handles)
  const ids = roomMemberIds(
    picked,
    Object.fromEntries(
      (opened?.members ?? []).map((profile) => [profile, opened?.memberIds?.[profile] || profile]),
    ),
  )
  const names = new Map(room?.members.map((m) => [m.profile, m.display_name]))
  for (const bot of profiles) if (!bot.members) names.set(bot.id, bot.name)
  return picked.map((profile) => ({
    member_id: ids[profile],
    profile,
    handle: handles[profile],
    display_name: names.get(profile) || profile,
    target: { kind: 'local', profile },
  }))
}
/** Saves a group's members, only while it is still the one that was on screen and is not mid-reply.
 *  It is read again first, so a roster someone else changed is never replaced. */
export async function saveGroupMembers(
  opened: Bot,
  picked: string[],
  event_id: string,
  current = () => true,
) {
  const room_id = opened.id.slice(5)
  const { room, driver_status: driver } = await window.hq.rpc('default', 'groups.state', { room_id })
  if (!room || opened.roomRevision == null || !current() || !sameRoster(opened, room))
    throw new Error('This group changed. Reopen Edit group members.')
  if (driver?.working || driver?.blocked || driver?.pending_actions?.length)
    throw new Error('Finish pending replies and requests before changing members.')
  const result = await window.hq.rpc('default', 'groups.members.update', {
    room_id,
    event_id,
    expected_revision: opened.roomRevision,
    members: groupRoster(picked, get().bots, opened, room),
  })
  if (!result.room || result.room.disbanded_at || result.room.room_id !== room_id)
    throw new Error('Refresh the group to check its members.')
}

/** One Bot joins or leaves one group. */
export async function setMembership(
  profile: string,
  roomId: string,
  member: boolean,
  data?: GroupCapabilities,
  current?: () => boolean,
) {
  const room = get().bots.find((b) => b.id === roomId && b.members)
  const bot = get().bots.find((b) => b.id === profile && !b.members)
  if (!room || !bot) throw Error('This group is no longer available.')
  if (room.members!.includes(profile) === member) return
  if (room.appRoom)
    await window.hq.call('appGroup', { action: 'membership', id: roomId.slice(5), profile, member })
  else {
    if (
      !room.localRoom ||
      !data?.methods?.includes('groups.members.update') ||
      (member && data.seatable_profiles && !data.seatable_profiles.includes(profile))
    )
      throw Error(
        uiText(
          'This group chat runs in Hermes, which keeps the bots it was made with. Make a new group chat for other bots.',
        ),
      )
    const picked = member ? [...room.members!, profile] : room.members!.filter((id) => id !== profile)
    await saveGroupMembers(room, picked, crypto.randomUUID(), current)
  }
  await syncGroups()
}

/** A group of its own for one Bot, which other Bots can join later. */
export async function createSolo(raw: string, profile: string) {
  const name = cleanGroupName(raw)
  if (!name || get().bots.some((b) => b.members && b.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
    throw Object.assign(Error(uiText('A group named “%@” already exists.').replace('%@', () => name)), {
      taken: true,
    })
  const { room } = await window.hq.call('appGroup', {
    action: 'create',
    id: crypto.randomUUID(),
    name,
    members: [profile],
    solo: true,
  })
  const made = placedRoom(room)
  set((s) => ({ bots: [...s.bots.filter((b) => b.id !== made.id), made] }))
  await syncGroups()
}
