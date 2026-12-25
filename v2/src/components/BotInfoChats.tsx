import { useMemo } from 'react'
import { CheckCheck, CircleDashed, MessageCircle, SquarePen, Users } from 'lucide-react'
import { recentChats } from '../shared/botInfoChats'
import { chatOrigin } from '../shared/sessionVisibility'
import { isOpenClaw } from '../shared/availability'
import { uiText } from '../shared/localization'
import type { Bot } from '../shared/types'
import { hasUnread, markSeen, markUnread, modal, newChatFor, selectBot, useHQ } from '../store'
import { keyFor } from '../shared/identity'
import { sessionListMarks } from '../sessionActions'
import { useSessionChanges } from '../sessionChanges'
import { useBotDirectory } from './botDirectory'
import { BotTime } from './BotTime'
import { navigationIcons } from './NavigationIcon'
import { GroupFace } from './Sidebar'
import { Row, Section } from './ui'

/** Bot Info: the last few chats, a new one, and whether the main chat has been read. */
export function BotInfoChats({ bot }: { bot: Bot }) {
  const online = useHQ((s) => s.status === 'online')
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const threads = useHQ((s) => s.threads)
  const unread = useHQ((s) => hasUnread(bot, s.prefs) || s.sideUnread.has(bot.id))
  const pending = useSessionChanges((s) => s.pending)
  const listed = useBotDirectory(bot.id, online, bot.lastActive)
  const recent = useMemo(() => {
    const marks = sessionListMarks(bot.id)
    return recentChats(listed?.rows ?? [], [bot.session, threads[keyFor(bot.id)]?.sid], (sid) => {
      const thread = threads[keyFor(bot.id, sid)]
      return {
        gone:
          !!(thread?.archived ?? marks[sid]?.archived) ||
          pending.some((p) => p.profile === bot.id && p.sid === sid),
        source: (thread && chatOrigin(thread).source) || marks[sid]?.source,
      }
    })
  }, [listed, threads, pending, bot.id, bot.session])
  return (
    <Section title={uiText('Conversations')}>
      {recent.map((chat) => (
        <Row
          key={chat.sid}
          icon={MessageCircle}
          action={() => void selectBot(bot.id, chat.sid)}
          right={<BotTime at={chat.time} />}
        >
          {chat.name}
        </Row>
      ))}
      <Row icon={navigationIcons.history} action={() => modal('sessions', bot.id)}>
        {uiText('Chat history')}
      </Row>
      <Row
        icon={SquarePen}
        action={online && !readOnly ? () => newChatFor(bot.id) : undefined}
        className={online && !readOnly ? undefined : 'muted'}
      >
        {uiText('New chat')}
      </Row>
      {(!!bot.session || unread) && (
        <Row
          icon={unread ? CheckCheck : CircleDashed}
          right={<span />}
          action={() => (unread ? markSeen(bot.id, Date.now(), true) : markUnread(bot.id))}
        >
          {unread ? uiText('Mark Bot Chat as Read') : uiText('Mark Bot Chat as Unread')}
        </Row>
      )}
    </Section>
  )
}

/** Bot Info: the group chats this Bot is in. */
export function BotInfoGroups({ bot }: { bot: Bot }) {
  const claw = useHQ((s) => isOpenClaw(s.host))
  const writable = useHQ((s) => s.status === 'online' && !s.host?.readOnly)
  const bots = useHQ((s) => s.bots)
  if (claw) return null
  return (
    <Section title={uiText('Group chats')}>
      {bots
        .filter((room) => room.members?.includes(bot.id) && !room.hidden)
        .map((room) => (
          <Row
            key={room.id}
            leading={<GroupFace bot={room} size={28} />}
            right={<span />}
            action={() => void selectBot(room.id)}
          >
            {room.name}
          </Row>
        ))}
      <Row
        icon={Users}
        action={writable ? () => modal('addToGroup', bot.id) : undefined}
        className={writable ? undefined : 'muted'}
      >
        {uiText('Add to Group Chat…')}
      </Row>
    </Section>
  )
}
