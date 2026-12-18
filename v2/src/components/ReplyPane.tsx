import {threadBody} from '../shared/threads'
import { visibleQuestions } from '../shared/questions'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { ArrowUpRight, MessageSquareReply, X } from 'lucide-react'
import { closeReply, earlier, loadChat, selectBot, toast, useHQ, type State } from '../store'
import { short } from '../shared/messages'
import { cleanPreviewText } from '../hq/bot-preview'
import type { Bot } from '../shared/types'
import { Spinner, Button } from './ui'
import { Composer } from './Composer'
import { Face } from './Face'
import { ActivityGroup } from './ChatNotices'
import { Bubble, ToolGroup } from './Message'
import { chunks } from '../shared/chat-steps'
import { ResultCards } from './ResultCards'
import { TypingRow } from './TypingRow'

export function ReplyPane({ bot, reply }: { bot: Bot; reply: NonNullable<State['reply']> }) {
  const { key, origin } = reply
  const t = useHQ((s) => s.threads[key])
  const cut = useHQ((s) => s.prefs.replyLinks[reply.ref]?.cut)
  const { showSteps, toolLayout, richCards, fileChanges } = useHQ((s) => s.prefs)
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const activeRun = t.running ? t.turn?.id : undefined
  const { groups, live, hasMore } = useMemo(() => {
    const index = t.rows.findIndex((row) => row.id === cut)
    const rows = threadBody(t.rows,cut)
    return {
      ...chunks(visibleQuestions(rows,t.prompts), showSteps, activeRun, {
        layout: toolLayout,
        busy: t.running,
        showCards: richCards,
        changes: fileChanges,
      }),
      hasMore: t.next && index < 0,
    }
  }, [showSteps, toolLayout, richCards, fileChanges, t.running, cut, t.rows, t.prompts, t.next, activeRun])
  useLayoutEffect(() => {
    const el = scroll.current
    if (el && (follow.current || t.submitting)) el.scrollTop = el.scrollHeight
  }, [t.rows, t.submitting, t.running, t.streamId, t.prompts.length, showSteps])
  const original = short(cleanPreviewText(origin.text), 200) || origin.files?.[0]?.name || 'Attachment'
  return (
    <aside className="inspector reply-pane" aria-label="Reply thread">
      <header className="info-header window-drag">
        <MessageSquareReply size={17} />
        <h2>Thread</h2>
        {t.sid && (
          <Button label="Open as chat" icon={ArrowUpRight} onClick={() => void selectBot(bot.id, t.sid)} />
        )}
        <Button label="Close thread" icon={X} onClick={closeReply} />
      </header>
      <div className="thread-source">
        <Face bot={bot} size={28} />
        <div>
          <strong>{origin.role === 'user' ? 'You' : bot.name}</strong>
          <span>{original}</span>
        </div>
      </div>
      <div
        className="thread-log"
        ref={scroll}
        role="log"
        aria-label="Thread messages"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 72
        }}
      >
        {t.loading && (
          <div className="progress">
            <Spinner />
          </div>
        )}
        {t.error && (
          <div className="feedback">
            {t.error}
            <button onClick={() => void loadChat(key)}>Try again</button>
          </div>
        )}
        {hasMore && (
          <button className="earlier" onClick={() => void earlier(key).catch(toast)}>
            Earlier replies
          </button>
        )}
        {groups.map((g) =>
          g.activity ? (
            <ActivityGroup group={g} chatKey={key} key={g.id} inThread />
          ) : g.cards && g.source ? (
            <ResultCards key={g.id} chatKey={key} source={g.source} cards={g.cards} />
          ) : g.tools ? (
            <ToolGroup key={g.id} rows={g.tools} notes={g.notes} />
          ) : (
            <Bubble key={g.id} m={g.message!} chatKey={key} join={g.join} focus={false} />
          ),
        )}
        {t.branchProblem&&<div className="feedback" role="alert">{t.branchProblem}</div>}
        {t.branch && (
          <p className="thread-note">
            Your first reply starts a separate Hermes chat with the conversation up to this message.
          </p>
        )}
        <TypingRow bot={bot} t={t} calls={live} />
      </div>
      <div className="composer-dock">
        <Composer bot={bot} t={t} chatKey={key} />
      </div>
    </aside>
  )
}
