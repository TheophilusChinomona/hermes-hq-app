import { millis, record, storedId } from './identity'
import type { DesktopEvent, Ops, Thread } from './types'

export function wakesTree(event: DesktopEvent, profiles: string[]) {
  return event.kind === 'chat' && event.type.startsWith('subagent.') && profiles.includes(event.profile)
}

export function ownerTitle(profile: string, owner: string, threads: Thread[], sessions: Ops['sessions'][1]['sessions']) {
  if (!owner) return 'Unassigned'
  const thread = threads.find(t => t.profile === profile && (t.sid === owner || t.storedId === owner))
  const row = sessions.find(r => {
    const data = record(r)
    return (!data.profile || data.profile === profile) && (!data.profile_name || data.profile_name === profile) &&
      !data.hidden && !data.archived && (storedId(r) === owner || r.session_id === owner || r.id === owner)
  })
  return [thread?.title, row?.title].map(title => title?.trim()).find(title => title && title !== owner) || 'Chat'
}

export function runtime(start: unknown, now: number) {
  const time = millis(start)
  if (time <= 0) return ''
  const seconds = Math.floor(Math.max(0, now - time) / 1000)
  const minutes = Math.floor(seconds / 60)
  return [minutes >= 60 && Math.floor(minutes / 60) + 'h', minutes > 0 && minutes % 60 + 'm',
    seconds % 60 + 's'].filter(Boolean).join(' ')
}
