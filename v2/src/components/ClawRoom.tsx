import { useRef, useState } from 'react'
import { Gauge } from 'lucide-react'
import { changeClawSession } from '../sessionActions'
import { useSessionChanges } from '../sessionChanges'
import type { ClawRoom } from '../shared/clawSession'
import { errorWords } from '../shared/errorWords'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import type { Bot, Thread } from '../shared/types'
import { toast, useHQ } from '../store'
import { useClawSessionInfo } from './ClawSessionMenu'
import { Row, useResource } from './ui'
import './clawRoom.css'

/** How full an OpenClaw chat is. Read when it opens and again after each reply. */
export function useClawRoom(profile: string, t: Thread, claw: boolean) {
  const online = useHQ((s) => s.status === 'online')
  const version = useSessionChanges((s) => s.version)
  const sid = claw && online && t.sid?.startsWith('agent:' + profile + ':') ? t.sid : undefined
  // The last count stays while a reply is on its way.
  const last = useRef<{ sid: string; room?: ClawRoom }>(undefined)
  const { value, reload } = useResource(
    async () => {
      if (!sid || t.running) return last.current
      const { room } = await window.hq.call('clawSession', { action: 'room', profile, sid })
      return (last.current = { sid, room })
    },
    [profile, sid, t.running, version],
    true,
  )
  return { value: sid && value?.sid === sid ? value.room : undefined, reload }
}

export function ClawRoomRow({ room, bot, t, reload }: { room: ClawRoom; bot: Bot; t: Thread; reload: () => void }) {
  const [busy, wait] = useState(false)
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const can = useClawSessionInfo()?.can.compact && !readOnly && !t.readonly && !t.archived
  const full = Math.min(100, Math.round((room.used / room.limit) * 100))
  const compact = async () => {
    wait(true)
    try {
      const done = await changeClawSession(bot.id, room.row, { action: 'compact' }, !t.requested)
      if (done?.notice) toast(done.notice)
      reload()
    } catch (error) {
      toast(uiText('Couldn’t compact the session.') + ' ' + errorWords(errorText(error)))
    } finally {
      wait(false)
    }
  }
  return (
    <Row
      icon={Gauge}
      detail={
        <>
          {uiText(room.about ? 'About %@ full' : '%@ full').replace('%@', () => full + '%')}
          <progress className="claw-room" data-tone={full >= 90 ? 'bad' : undefined} value={full} max={100} aria-hidden="true" />
        </>
      }
      right={can ? (
        <button className="secondary" disabled={busy || t.running} title={uiText('Summarize older messages to make room')} onClick={() => void compact()}>
          {uiText('Make room')}
        </button>
      ) : undefined}
    >
      {uiText('Context')}
    </Row>
  )
}
