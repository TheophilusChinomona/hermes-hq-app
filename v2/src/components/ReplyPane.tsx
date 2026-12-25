import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { conversationFrame } from '../threadViews'
import { threadBody } from '../shared/threads'
import { visibleQuestions } from '../shared/questions'
import { useMemo } from 'react'
import { ArrowUpRight, MessageSquareReply, X } from 'lucide-react'
import { closeReply, earlier, loadChat, selectBot, toast, useHQ, type State } from '../store'
import { short } from '../shared/messages'
import { messageWords } from '../shared/voiceMemo'
import { cleanPreviewText } from '../hq/bot-preview'
import type { Bot } from '../shared/types'
import { Spinner, Button } from './ui'
import { Composer } from './Composer'
import { Face } from './Face'
import { ActivityGroup } from './ChatNotices'
import { Bubble, ToolGroup } from './Message'
import { chunks } from '../shared/chat-steps'
import { ResultCards } from './ResultCards'
import { SavedJobs } from './SavedJobs'
import { TypingRow } from './TypingRow'
import { ChatAnnouncements } from './ChatAnnouncements'
import { HistoryWindow, useTranscriptScroll } from './HistoryWindow'

export function ReplyPane({ bot, reply }: { bot: Bot; reply: NonNullable<State['reply']> }) {
  const { key, origin } = reply
  const t = useHQ((s) => conversationFrame(s.threads[key]))
  const cut = useHQ((s) => s.prefs.replyLinks[reply.ref]?.cut)
  const { showSteps, toolLayout, richCards, fileChanges } = useHQ((s) => s.prefs)
  const { scroll } = useTranscriptScroll(key, t.sid, true)
  const activeRun = t.running ? t.turn?.id : undefined
  const { groups, live, hasMore } = useMemo(() => {
    const index = t.rows.findIndex((row) => row.id === cut)
    const rows = threadBody(t.rows, cut)
    return {
      ...chunks(visibleQuestions(rows, t.prompts), showSteps, activeRun, {
        layout: toolLayout,
        busy: t.running,
        showCards: richCards,
        changes: fileChanges,
      }),
      hasMore: t.next && index < 0,
    }
  }, [showSteps, toolLayout, richCards, fileChanges, t.running, cut, t.rows, t.prompts, t.next, activeRun])
  const original = short(cleanPreviewText(messageWords(origin)), 200) || origin.files?.[0]?.name || 'Attachment'
  return (
    <aside className="inspector reply-pane" aria-label={uiText("Reply thread")}>
      <ChatAnnouncements thread={t} />
      <header className="info-header window-drag">
        <MessageSquareReply size={17} />
        <h2>{uiText("Thread")}</h2>
        {t.sid && (
          <Button label={uiText("Open as chat")} icon={ArrowUpRight} onClick={() => void selectBot(bot.id, t.sid)} />
        )}
        <Button label={uiText("Close thread")} icon={X} onClick={closeReply} />
      </header>
      <div className="thread-source">
        <Face bot={bot} size={28} />
        <div>
          <strong>{origin.role === 'user' ? uiText("You") : bot.name}</strong>
          <span>{original}</span>
        </div>
      </div>
      <div
        className="thread-log"
        role="log"
        aria-label={uiText("Thread messages")}
        aria-live="off"
        style={{ overflowAnchor: 'none' }}
        onFocusCapture={(e) => {
          if (e.target.closest('.result-choice form')) scroll.pause(e.currentTarget)
        }}
      >
        <div>
          {t.loading && (
            <div className="progress">
              <Spinner />
            </div>
          )}
          {t.error && (
            <div className="feedback">
              {errorWords(t.error)}
              <button onClick={() => void loadChat(key)}>{uiText("Try again")}</button>
            </div>
          )}
          {hasMore && (
            <button className="earlier" onClick={() => void earlier(key).catch(toast)}>
              {uiText("Earlier replies")}
            </button>
          )}
          <HistoryWindow groups={groups} scroll={scroll} thread>
            {(index) => {
              const g = groups[index]
              const saved = g.saved && <SavedJobs jobs={g.saved} chatKey={key} />
              if (g.activity) return <ActivityGroup group={g} chatKey={key} inThread />
              if (g.cards && g.source) return <><ResultCards chatKey={key} source={g.source} cards={g.cards} />{saved}</>
              if (g.tools) return <><ToolGroup rows={g.tools} notes={g.notes} />{saved}</>
              return <><Bubble m={g.message!} chatKey={key} join={g.join} focus={false} />{saved}</>
            }}
          </HistoryWindow>
          {t.branchProblem && (
            <div className="feedback" role="alert">
              {t.branchProblem}
            </div>
          )}
          {t.branch && (
            <p className="thread-note">
              {uiText("Your first reply starts a separate Hermes chat with the conversation up to this message.")}
            </p>
          )}
          <TypingRow bot={bot} t={t} calls={live} />
        </div>
      </div>
      <div className="composer-dock">
        <Composer bot={bot} t={t} chatKey={key} />
      </div>
    </aside>
  )
}
