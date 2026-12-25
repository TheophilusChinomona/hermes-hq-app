import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { uiText } from '../shared/localization'
import { errorText } from '../shared/identity'
import { newReply, taskGlimpse } from '../shared/taskChat'
import type { HQTask, ListedGoal } from '../shared/tasks'
import type { Bot } from '../shared/types'
import { messageWords } from '../shared/voiceMemo'
import { cleanPreviewText } from '../hq/bot-preview'
import { selectBot, useHQ } from '../store'
import { openTaskThread, sendGoalWords, sendTaskWords, taskThreadKey, UnconfirmedSend } from '../taskThread'
import { Face } from './Face'
import { TaskBrowserAsk } from './TaskBrowser'
import { Button, Spinner } from './ui'

const draftKey = (id: string) => 'hq.task-draft:' + id
function readDraft(id: string) {
  try {
    return localStorage.getItem(draftKey(id)) || ''
  } catch {
    return ''
  }
}
function saveDraft(id: string, text: string) {
  try {
    if (text) localStorage.setItem(draftKey(id), text)
    else localStorage.removeItem(draftKey(id))
  } catch {
    /* The words stay in the box for this visit. */
  }
}

const speech = (row: Parameters<typeof messageWords>[0]) => cleanPreviewText(messageWords(row))

type Subject = Pick<HQTask, 'id' | 'rev' | 'chat' | 'status' | 'choices'>

// The Bot's part of a task: its question with one click answers, its latest words and a box to write back.
export function TaskChat({
  task,
  ...props
}: Omit<ChatProps<HQTask>, 'subject' | 'send' | 'words' | 'notice'> & { task: HQTask }) {
  return (
    <LinkedChat
      {...props}
      subject={task}
      send={sendTaskWords}
      notice={<TaskBrowserAsk bot={props.bot} sid={task.chat?.session_id} />}
      words={{
        label: uiText('Task chat with %@'),
        open: uiText('Continue task chat'),
        empty: uiText('Ask anything about this task.'),
        question: uiText('%@ has a question in the task chat.'),
        message: uiText('Message %@ about this task'),
        dirty: uiText('Save or reload the task before sending.'),
      }}
    />
  )
}

/** A goal and its lead talk in one chat of their own. */
export function GoalChat({
  goal,
  ...props
}: Omit<ChatProps<Subject & { goal: ListedGoal }>, 'subject' | 'send' | 'words' | 'link'> & {
  goal: ListedGoal
  link: () => Promise<ListedGoal>
}) {
  const subject = (goal: ListedGoal) => ({
    id: 'goal:' + goal.id,
    rev: goal.rev,
    status: 'open' as const,
    goal,
    chat: goal.chat?.profile === goal.lead ? goal.chat : undefined,
  })
  return (
    <LinkedChat
      {...props}
      subject={subject(goal)}
      link={async () => subject(await props.link())}
      send={(chat, words, row) => sendGoalWords(chat, words, row.goal)}
      words={{
        label: uiText('Goal chat with %@'),
        open: uiText('Continue goal chat'),
        empty: uiText('Ask anything about this goal.'),
        question: uiText('%@ has a question in the goal chat.'),
        message: uiText('Message %@ about this goal'),
        dirty: uiText('Save or reload the goal before sending.'),
      }}
    />
  )
}

type ChatProps<T extends Subject> = {
  subject: T
  send: (chat: NonNullable<Subject['chat']>, text: string, subject: T) => Promise<void>
  words: { label: string; open: string; empty: string; question: string; message: string; dirty: string }
  bot: Bot
  /** The form has unsaved changes, or this copy of the task is old. */
  disabled: boolean
  readOnly: boolean
  hold?: string
  /** Makes the chat when there is none yet and returns the saved task or goal. */
  link: () => Promise<T>
  /** Words to send as soon as this opens. */
  ask?: string
  asked?: () => void
  /** One request HQ can write for you, sent on a click. `deliver` says false only when it did not go. */
  offer?: { title: string; label: string; text: string; send: (deliver: () => Promise<boolean>) => void }
  /** The Bot has just finished a turn in this chat. */
  finished?: () => void
  /** Something that needs you before the chat's own words. */
  notice?: React.ReactNode
  children?: React.ReactNode
}

function LinkedChat<T extends Subject>({
  subject: task,
  send,
  words: copy,
  bot,
  disabled,
  readOnly,
  hold,
  link,
  ask,
  asked,
  offer,
  finished,
  notice,
  children,
}: ChatProps<T>) {
  const chat = task.chat
  const key = useHQ((s) => taskThreadKey(s.threads, chat))
  const thread = useHQ((s) => (key ? s.threads[key] : undefined))
  const online = useHQ((s) => s.status === 'online')
  const detached = !!window.hq.utility
  const [words, write] = useState(() => readDraft(task.id))
  const [sent, answer] = useState<{ rev: number; text: string }>()
  const [sending, wait] = useState(false)
  const [error, fail] = useState('')
  const [seen, see] = useState(() => Date.now())
  const started = useRef(false)
  const talk = useMemo(() => taskGlimpse(thread?.rows ?? [], speech), [thread?.rows])

  useEffect(() => {
    if (!chat || detached || !online) return
    let live = true
    fail('')
    openTaskThread(chat).catch((e) => live && fail(errorText(e)))
    return () => {
      live = false
    }
  }, [chat?.profile, chat?.session_id, detached, online])

  const turn = !!thread?.running
  const was = useRef(turn)
  useEffect(() => {
    if (was.current && !turn) finished?.()
    was.current = turn
  }, [turn])

  function edit(text: string) {
    write(text)
    saveDraft(task.id, text)
  }
  // `unsure` is the answer when the gateway may already have the words.
  async function deliver(text: string, choice = false, unsure = false) {
    if (sending || disabled || readOnly || !text.trim()) return false
    wait(true)
    fail('')
    if (choice) answer({ rev: task.rev, text })
    try {
      const current = task.chat ? task : await link()
      if (!current.chat) throw Error(uiText('Refresh Tasks and check the assigned Bot.'))
      if (choice) answer({ rev: current.rev, text })
      if (detached) {
        await window.hq.windowAction({
          action: 'focusOwner',
          intent: {
            type: 'chat',
            profile: current.chat.profile,
            sid: current.chat.session_id,
            note: text,
          },
        })
        answer(undefined)
      } else await send(current.chat, text, current)
      return true
    } catch (e) {
      answer(undefined)
      fail(errorText(e))
      return e instanceof UnconfirmedSend && unsure
    } finally {
      wait(false)
    }
  }
  async function submit() {
    if (await deliver(words)) edit('')
  }
  useEffect(() => {
    if (!ask || disabled || started.current) return
    started.current = true
    asked?.()
    void deliver(ask).then((ok) => {
      if (!ok) edit(words.trim() ? ask + '\n\n' + words : ask)
    })
  }, [ask, disabled])

  const answered = sent?.rev === task.rev ? sent.text : undefined
  const asks = task.status === 'needs_you' && !!task.choices?.length && !answered && !readOnly
  const running = sending || !!thread?.running
  const latest = talk.latest
  const unread = newReply(latest, seen)
  const mine = answered ?? (latest?.mine ? latest.text : undefined)
  const waiting = !!thread?.prompts.length
  const closed = task.status === 'done' || readOnly || detached
  const blocked = sending || disabled || !!hold || !online || waiting
  return (
    <section className="task-panel task-chat" aria-label={copy.label.replace('%@', () => bot.name)}>
      <header>
        <Face bot={bot} size={22} still />
        <strong className="ellipsis">{bot.name}</strong>
        <span className={'task-chat-state' + (unread ? ' unread' : '')} role="status">
          {thread?.loading && !thread.rows.length ? (
            <Spinner size={13} />
          ) : unread ? (
            uiText('New reply')
          ) : talk.count === 1 ? (
            uiText('1 message')
          ) : talk.count ? (
            uiText('%@ messages').replace('%@', String(talk.count))
          ) : (
            ''
          )}
        </span>
        {chat && (
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => {
              see(Date.now())
              void selectBot(chat.profile, chat.session_id)
            }}
          >
            {copy.open}
          </button>
        )}
      </header>
      {notice}
      {asks && (
        <div className="task-answers" role="group" aria-label={uiText('Answers')}>
          {task.choices!.slice(0, 3).map((choice, index) => (
            <button
              type="button"
              key={choice}
              className={index ? 'secondary' : 'primary'}
              disabled={blocked}
              title={uiText('Send “%@” to %@')
                .replace('%@', () => choice)
                .replace('%@', () => bot.name)}
              onClick={() => void deliver(choice, true)}
            >
              {choice}
            </button>
          ))}
        </div>
      )}
      {mine && (answered || !asks) && (
        <p className="muted task-chat-words">{uiText('You: %@').replace('%@', () => mine)}</p>
      )}
      {!mine && !asks && latest && <p className="task-chat-words">{latest.text}</p>}
      {mine && running && (
        <p className="muted" role="status">
          {uiText('%@ is on it…').replace('%@', () => bot.name)}
        </p>
      )}
      {!mine && !latest && !asks && !closed && !thread?.loading && <p className="muted">{copy.empty}</p>}
      {waiting && <p>{copy.question.replace('%@', () => bot.name)}</p>}
      {(error || (thread?.error && !thread.loading)) && (
        <p role="alert" className="danger">
          {error || thread?.error}
        </p>
      )}
      {offer && !readOnly && (
        <div className="task-inline">
          <span className="muted">{offer.title}</span>
          <button
            type="button"
            className="secondary"
            disabled={blocked}
            onClick={() => offer.send(() => deliver(offer.text, false, true))}
          >
            {offer.label}
          </button>
        </div>
      )}
      {!closed && (
        <div className="task-chat-box">
          <textarea
            className="field"
            rows={1}
            maxLength={8000}
            value={words}
            readOnly={sending}
            aria-label={copy.message.replace('%@', () => bot.name)}
            placeholder={uiText('Message %@').replace('%@', () => bot.name)}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (!blocked) void submit()
            }}
          />
          <Button
            icon={ArrowUp}
            busy={sending}
            label={uiText('Send to %@').replace('%@', () => bot.name)}
            disabled={blocked || !words.trim()}
            onClick={() => void submit()}
          />
        </div>
      )}
      {!closed && (words || asks) && (disabled || hold || !online) && (
        <p className="muted">{disabled ? copy.dirty : hold || uiText('Reconnect before sending.')}</p>
      )}
      {children}
    </section>
  )
}
