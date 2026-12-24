import { uiText } from '../shared/localization'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Square,
  ChevronDown,
  Clipboard,
  Download,
  File,
  Info,
  Maximize2,
  MessageSquareText,
  Mic,
  Minimize2,
  Pencil,
  Plus,
  X,
} from 'lucide-react'
import { bareChoice } from '../shared/questions'
import { sideLimit } from '../shared/clawSide'
import { errorText } from '../shared/identity'
import { maxChatFiles } from '../shared/attachmentLimit'
import { memoFallback } from '../shared/voiceMemo'
import type { MemoClip } from '../voice'
import {
  linkedDraftKey,
  unconfirmedDelivery,
  type LinkedBot,
  type LinkedRequest,
  type LinkedRow,
  type LinkedDestination,
  type LinkedView,
} from '../shared/linkedBots'
import { modal, useHQ } from '../store'
import { useDraftSize } from './DraftTools'
import { Face, faceSize } from './Face'
import { HistoryWindow, useTranscriptScroll } from './HistoryWindow'
import { LinkedFace, openLinkedProfile } from './LinkedBots'
import { ApprovalFacts, ApprovalWhy, JobChoices, useJobChoices } from './ApprovalDetails'
import { scheduleTitle } from '../shared/approvalCard'
import { LinkedDirectory } from './LinkedDirectory'
import { MarkdownBody, StreamingMarkdown } from './Message'
import { TypingContent } from './TypingRow'
import { MemoPlayer, VoiceMemo } from './VoiceMemo'
import { Button, copy, Dialog, Feedback } from './ui'
import './linkedChat.css'

// A draft belongs to this window and the exact source account + profile.
// It never enters either gateway's normal chat or sync queue.
type OmitOps<T> = T extends { action: 'send' | 'close' | 'open' } ? never : Omit<T, 'token' | 'scope'>
type Draft = { text: string; unconfirmed?: boolean }
const drafts = new Map<string, Draft>()

function readDraft(key: string): Draft {
  const cached = drafts.get(key)
  if (cached) return cached
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (typeof saved?.text === 'string') return saved
  } catch {
    /* Session storage may be unavailable. */
  }
  return { text: '' }
}

function saveDraft(key: string, draft: Draft) {
  if (draft.text || draft.unconfirmed) drafts.set(key, draft)
  else drafts.delete(key)
  try {
    if (draft.text || draft.unconfirmed) sessionStorage.setItem(key, JSON.stringify(draft))
    else sessionStorage.removeItem(key)
  } catch {
    /* Keep the in-memory copy when space is limited. */
  }
}

export function LinkedChat() {
  const target = useHQ((s) => s.linkedTarget)
  const source = useHQ((s) => s.linkedBots?.find((g) => g.id === target?.id))
  const bot = source?.bots.find((b) => b.profile === target?.profile)
  if (!target || !source || !bot)
    return (
      <Dialog header label={uiText("Linked Bot")}>
        <div className="dialog-body">{uiText("This link is no longer available.")}</div>
      </Dialog>
    )
  const id = 'hq.linkedDraft:' + JSON.stringify([source.id, bot.profile])
  return <MainChat key={id} draftKey={id} target={target} bot={bot} gateway={source.name} />
}

function MainChat({
  draftKey,
  target,
  bot,
  gateway,
}: {
  draftKey: string
  target: LinkedDestination
  bot: LinkedBot
  gateway: string
}) {
  const { name } = bot
  const { commandSend, spellcheck, hideChatIntro } = useHQ((s) => s.prefs)
  const [draft, edit] = useState<Draft>({ text: '' })
  const latest = useRef(draft.text)
  const activeKey = useRef(draftKey)
  const [choosing, choose] = useState(!!target.directory)
  const [side, openSide] = useState(false)
  const [busy, wait] = useState(false)
  const [reviewed, review] = useState('')
  const operating = useRef<LinkedRequest['action'] | null>(null)
  const [view, show] = useState<LinkedView>()
  const [error, fail] = useState('')
  const [sending, pending] = useState<LinkedRow>()
  const [recorder, record] = useState<{ token: string; scope?: string }>()
  // Preview only the original take for a grant returned by this open link.
  // Neither audio nor attachment IDs belong in the persisted text draft.
  const takes = useRef(new Map<string, MemoClip>())
  const micBusy = useHQ((s) => !!s.recording || !!s.gatewayOpen || !!s.host?.readOnly)
  const [attempt, retry] = useState(0)
  const current = useRef('')
  const inFlight = useRef<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const size = useDraftSize(input, keyFor(view?.session), draft.text, choosing || !!view?.blocked)
  useEffect(() => {
    const token = (current.current = crypto.randomUUID())
    const stop = window.hq.listen((event) => {
      if (event.kind !== 'linkedChat' || event.token !== token) return
      // Hermes can assign a new chat ID before it begins transferring files.
      // Keep any later failure or uncertain receipt with the assigned chat.
      if (
        inFlight.current !== null &&
        activeKey.current === keyFor({ id: '', title: '' }, event.view.owner && {...event.view.owner, session:'new'}) &&
        event.view.session?.id
      ) {
        const key = keyFor(event.view.session, event.view.owner)
        saveDraft(key, readDraft(activeKey.current))
        saveDraft(activeKey.current, { text: '' })
        activeKey.current = key
      }
      show((previous) => {
        if (!previous?.sessions || event.view.disconnected || event.view.scope !== previous.scope)
          return event.view
        return { ...event.view, sessions: previous.sessions, more: previous.more }
      })
    })
    openSide(false)
    operating.current = null
    wait(false)
    show(undefined)
    record(undefined)
    takes.current.clear()
    activeKey.current = draftKey
    const saved: Draft = { text: '' }
    latest.current = saved.text
    edit(saved)
    choose(!!target.directory)
    fail('')
    window.hq
      .call('linkedChat', { action: 'open', ...target, token })
      .then((value) => {
        if (current.current === token) {
          activeKey.current = keyFor(value?.session, value?.owner)
          const saved = readDraft(activeKey.current)
          latest.current = saved.text
          edit(saved)
          show(value)
        }
      })
      .catch((err) => {
        if (current.current === token) fail(errorText(err))
      })
    return () => {
      stop()
      current.current = ''
      void window.hq.call('linkedChat', { action: 'close', token }).catch(() => {})
    }
  }, [target, attempt, draftKey])
  const ticket = view?.approval?.ticket
  const jobs = useJobChoices(view?.approval?.card, ticket ?? '')
  useEffect(() => {
    review('')
    if (!ticket || choosing) return
    const timer = setTimeout(() => review(ticket), 500)
    return () => clearTimeout(timer)
  }, [ticket, choosing])
  const ready = !!view?.writable && !view.blocked && !choosing
  const recordingHere =
    ready && recorder && recorder.token === current.current && recorder.scope === view.scope
  useLayoutEffect(() => {
    if (recorder && !recordingHere) record(undefined)
  }, [recorder, recordingHere])
  useLayoutEffect(() => {
    if (!ready || recorder) return
    const active = document.activeElement
    if (!active || active === document.body || active.matches('dialog, .dialog-close, .chat-title button'))
      input.current?.focus({ preventScroll: true })
  }, [ready, recorder, view?.scope])
  function write(text: string, uncertain = !!text && draft.unconfirmed) {
    latest.current = text
    const next = { text, unconfirmed: uncertain }
    edit(next)
    // Reloading while a receipt is outstanding must recover both messages
    // for review, never silently replay the first one.
    saveDraft(
      activeKey.current,
      inFlight.current !== null
        ? { text: [inFlight.current, text].filter(Boolean).join('\n'), unconfirmed: true }
        : next,
    )
  }
  function keyFor(session?: LinkedView['session'], owner = view?.owner) {
    return owner ? linkedDraftKey(owner)
      : session ? draftKey + ':' + JSON.stringify(session.id) : draftKey
  }
  async function act(request: OmitOps<LinkedRequest>) {
    if (operating.current || inFlight.current !== null) return
    const token = current.current
    operating.current = request.action
    wait(true)
    fail('')
    try {
      const next = await window.hq.call('linkedChat', { ...request, scope: view?.scope, owner: view?.owner, token })
      if (current.current !== token || !next) return
      if (request.action === 'select') {
        openSide(false)
        activeKey.current = keyFor(next.session, next.owner)
        const saved = readDraft(activeKey.current)
        latest.current = saved.text
        edit(saved)
        choose(false)
      }
      if (request.action === 'remove') takes.current.delete(request.file)
      show(next)
      return next
    } catch (err) {
      if (request.action === 'memo') throw err
      if (current.current === token) fail(errorText(err))
    } finally {
      if (current.current === token) {
        operating.current = null
        wait(false)
      }
    }
  }
  const files = view?.attachments ?? []
  const memo = files.find((file) => file.memo)
  const canSend =
    ready &&
    !recorder &&
    !busy &&
    (!view?.running || view.canQueue) &&
    !sending &&
    (!!draft.text.trim() || !!files.length)
  const canSendMemo = ready && !view?.running && !draft.text && !draft.unconfirmed && !files.length
  async function keepMemo(take: MemoClip, sendNow: boolean, stillHere: () => boolean, transcript?: string, transcribe?: boolean) {
    if (!recordingHere || !stillHere()) return
    const next = await act({ action: 'memo', data: take.data, wave: take.wave, typedTranscript: transcript, transcribe })
    const staged = next?.attachments?.find((file) => file.memo)
    if (!next || !staged || current.current !== recorder.token || next.scope !== recorder.scope) throw Error('The linked chat changed. Review the memo again.')
    takes.current.set(staged.id, take)
    if (!stillHere()) return
    record(undefined)
    if (sendNow && canSendMemo && !latest.current && next.attachments?.length === 1) void send(next)
  }
  async function send(source = view) {
    if (
      (source === view && !canSend) ||
      inFlight.current !== null ||
      operating.current ||
      !source?.writable ||
      source.blocked ||
      (source.running && !source.canQueue)
    )
      return
    const text = latest.current
    const attachments = source.attachments ?? []
    if (!text.trim() && !attachments.length) return
    const memoId = attachments.find((file) => file.memo)?.id
    inFlight.current = text
    input.current?.focus()
    write('', false)
    pending({
      role: 'user',
      text: text.trim() || (memoId ? memoFallback : attachments.map((f) => f.name).join(', ')),
      isVoiceMemo: !!memoId,
    })
    fail('')
    const token = current.current
    try {
      const next = await window.hq.call('linkedChat', {
        action: 'send',
        token,
        scope: source.scope,
        owner: source.owner,
        ...(source.running && { queued: true }),
        text,
        memoId,
      })
      if (current.current !== token) return
      if (memoId) takes.current.delete(memoId)
      inFlight.current = null
      const key = keyFor(next?.session, next?.owner)
      if (key !== activeKey.current) {
        saveDraft(activeKey.current, { text: '' })
        activeKey.current = key
      }
      show(next)
      write(latest.current, false)
    } catch (err) {
      if (current.current !== token) return
      inFlight.current = null
      const message = errorText(err)
      const uncertain = message.includes(unconfirmedDelivery)
      write([text, latest.current].filter(Boolean).join('\n'), uncertain || draft.unconfirmed)
      if (!uncertain || !text) fail(message)
    } finally {
      pending(undefined)
    }
  }
  const label = name + ' · ' + (view?.session?.title || 'Main chat')
  const source = gateway + ' · @' + target.profile
  const working = !!view?.running && !view.blocked
  const stopping = working && !(view.canQueue && canSend)
  const face = (size: number) =>
    view?.face ? <Face bot={view.face} size={size} working={working} /> : <LinkedFace bot={bot} size={size} />
  const direct = !!target.directory && !view?.scope
  const browse = () => {
    choose(true)
    void act({ action: 'sessions' })
  }
  function close() {
    if (operating.current === 'select') return
    if (choosing && !direct) {
      choose(false)
      return
    }
    if (side) {
      openSide(false)
      return
    }
    if (inFlight.current === null && (!operating.current || operating.current === 'sessions')) modal()
  }
  const notices = (
    <>
      {view && (error || draft.unconfirmed) && (
        <div role="alert" className="error">
          {error || unconfirmedDelivery}
        </div>
      )}
      {view?.blocked && (
        <div className="linked-status" role="status">
          {view.blocked}{' '}
          {view.disconnected && (
            <button className="link" disabled={!!sending} onClick={() => retry((n) => n + 1)}>
              {uiText("Reconnect")}
            </button>
          )}
        </div>
      )}
    </>
  )
  return (
    <Dialog
      className={choosing ? 'linked-chat session-drawer' : 'linked-chat'}
      label={choosing && direct ? 'Chats with ' + name : label}
      onClose={close}
    >
      <div className="chat">
        {choosing ? (
          <LinkedDirectory
            name={name}
            source={source}
            face={face(faceSize.header)}
            view={view}
            busy={busy}
            error={error}
            back={direct ? undefined : close}
            reload={(more, search) => {
              if (!view || view.disconnected) retry((n) => n + 1)
              else void act({ action: 'sessions', more, search })
            }}
            select={(session) => void act({ action: 'select', session })}
            create={() => void act({ action: 'select', fresh: true })}
          />
        ) : (
          <>
            <header className="chat-header">
              {view?.session && (
                <Button
                  icon={ArrowLeft}
                  className="head-left"
                  label={'Back to ' + name}
                  disabled={busy || !!sending || view.disconnected}
                  onClick={() => void act({ action: 'select' })}
                />
              )}
              <div className="chat-title">
                {face(faceSize.header)}
                <span className="chat-labels" role="heading" aria-level={2}>
                  <span className="chat-name ellipsis">{view?.session?.title || name}</span>
                  <small className="chat-subtitle">
                    {view?.session && <span className="chat-owner ellipsis">{name} ·</span>}
                    <span className="ellipsis">{source}</span>
                    {working && <span>· Working…</span>}
                  </small>
                </span>
                <button
                  aria-label={uiText("Chats")}
                  aria-description={label + ' · ' + source}
                  title={'Chats · ' + label + ' · ' + source}
                  disabled={!view || busy || !!sending || view.disconnected}
                  onClick={browse}
                >
                  <ChevronDown size={14} />
                </button>
              </div>
              <div className="head-right" role="group" aria-label={uiText("Bot controls")}>
                {view?.canSide && (
                  <Button
                    plain
                    icon={MessageSquareText}
                    label={uiText("Side Chat")}
                    disabled={busy || !!sending || !!recorder || !!view.disconnected}
                    onClick={() => {
                      openSide(!side)
                      if (!side) void act({ action: 'side', request: { action: 'history' } })
                    }}
                  />
                )}
                <Button
                  plain
                  icon={Pencil}
                  label={uiText("Edit Bot")}
                  title={'Edit name and face in ' + gateway}
                  aria-description={'Edit name and face in ' + gateway}
                  disabled={!!recorder}
                  onClick={() => openLinkedProfile(target, 'edit')}
                />
                <Button
                  plain
                  icon={Info}
                  label={uiText("Bot Info")}
                  title={'Bot Info · Opens in ' + gateway}
                  aria-description={'Opens in ' + gateway}
                  disabled={!!recorder}
                  onClick={() => openLinkedProfile(target, 'info')}
                />
              </div>
            </header>
            <button
              className="session-edge"
              aria-label={uiText('Other chats with %@').replace('%@', () => name)}
              title={uiText('Other chats with %@').replace('%@', () => name)}
              disabled={!view || busy || !!sending || view.disconnected}
              onClick={browse}
            />
            <Conversation
              draftKey={draftKey}
              name={name}
              view={view}
              sending={sending}
              busy={busy}
              saveFile={(file) => void act({ action: 'saveFile', file })}
              empty={
                !view ? (
                  <Feedback loading={!error} error={error || undefined} reload={() => retry((n) => n + 1)} />
                ) : (
                  !view.blocked &&
                  !working &&
                  !hideChatIntro && (
                    <div className="empty-state intro">
                      {face(84)}
                      <h1>{name}</h1>
                      <p>{uiText("What can I help you with?")}</p>
                    </div>
                  )
                )
              }
            >
              {view && (
                <LinkedControls
                  key={view.scope ?? 'main'}
                  view={view}
                  busy={busy || !!sending}
                  side={side}
                  closeSide={() => openSide(false)}
                  act={act}
                />
              )}
              {view?.approval && (
                <section className="linked-approval" aria-label={uiText("Review approval")}>
                  <strong>{scheduleTitle(view.approval.card) ? uiText(view.approval.title) : view.approval.title}</strong>
                  <ApprovalFacts card={view.approval.card} />
                  {view.approval.detail && <pre>{view.approval.detail}</pre>}
                  <ApprovalWhy card={view.approval.card} />
                  <JobChoices choices={jobs} disabled={busy || !!sending} />
                  <div className="linked-actions">
                    {view.approval.choices.map((value) => (
                      <button
                        className="secondary"
                        key={value}
                        disabled={busy || !!sending || ticket !== reviewed || (jobs.none && value !== 'deny')}
                        onClick={() => void act({ action: 'answer', ticket: view.approval!.ticket, value,
                          ...(jobs.include && value !== 'deny' ? { include: jobs.include } : {}) })}
                      >
                        {value === 'once' ? uiText("Allow once") : uiText("Deny")}
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {notices}
              <div className={'composer' + (size.expanded ? ' expanded' : '')}>
                {size.expanded && size.grip}
                {!!files.length && !sending && (
                  <div className="attachment-tray">
                    {files.map((file) => {
                      const take = file.memo && takes.current.get(file.id)
                      const remove = () => void act({ action: 'remove', file: file.id })
                      return take ? (
                        <MemoPlayer key={file.id} take={take} remove={busy ? undefined : remove} />
                      ) : (
                        <div className="file-chip" key={file.id}>
                          <File size={18} />
                          <strong title={file.name}>{file.name}</strong>
                          <Button
                            plain
                            label={'Remove ' + file.name}
                            icon={X}
                            size={14}
                            disabled={busy}
                            onClick={remove}
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
                <div className="compose-bar">
                  <Button
                    icon={Plus}
                    size={20}
                    label={uiText("Attach files")}
                    disabled={!ready || busy || !!sending}
                    onClick={() => void act({ action: 'pick' })}
                  />
                  <textarea
                    id="linked-composer"
                    ref={input}
                    rows={1}
                    spellCheck={spellcheck}
                    value={draft.text}
                    aria-label={'Message ' + name}
                    placeholder={'Message ' + name}
                    disabled={!ready}
                    onChange={(e) => write(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Escape' && size.expanded) {
                        e.preventDefault()
                        size.toggle()
                      }
                      if (
                        e.key === 'Enter' &&
                        !e.shiftKey &&
                        !e.altKey &&
                        (!commandSend || e.metaKey || e.ctrlKey)
                      ) {
                        e.preventDefault()
                        void send()
                      }
                    }}
                  />
                  {size.offer && ready && (
                    <Button
                      plain
                      label={size.expanded ? uiText("Collapse draft") : uiText("Expand draft")}
                      icon={size.expanded ? Minimize2 : Maximize2}
                      size={15}
                      onMouseDown={(e) => e.preventDefault()}
                      aria-expanded={size.expanded}
                      aria-controls="linked-composer"
                      onClick={size.toggle}
                    />
                  )}
                  <Button
                    icon={Mic}
                    label={uiText("Record voice memo")}
                    className="mic"
                    size={16}
                    disabled={
                      !ready || busy || !!sending || micBusy || !!memo || files.length >= maxChatFiles
                    }
                    onClick={() => record({ token: current.current, scope: view?.scope })}
                  />
                  <Button
                    icon={stopping ? Square : ArrowUp}
                    size={20}
                    className="send"
                    disabled={stopping ? busy || !!sending || !view?.writable : !canSend}
                    label={stopping ? uiText("Stop reply") : working ? uiText("Queue message") : uiText("Send message")}
                    onClick={() => stopping ? void act({action:'stop'}) : void send()}
                  />
                </div>
              </div>
            </Conversation>
          </>
        )}
        {recordingHere && (
          <VoiceMemo
            linked={{
              target,
              label: name + ' · ' + gateway + ' · ' + (view.session?.title || 'Main chat'),
              canSend: canSendMemo,
              draftKey: activeKey.current,
              canTranscribe: !!view?.canTranscribe,
              keep: keepMemo,
              close: () => record(undefined),
            }}
          />
        )}
      </div>
    </Dialog>
  )
}

// Only the presentation is shared with ChatPane. Never mount the ordinary
// Composer, Bubble or FileChip with a linked profile in the active window.
function Conversation({
  draftKey,
  name,
  view,
  sending,
  busy,
  saveFile,
  empty,
  children,
}: {
  draftKey: string
  name: string
  view?: LinkedView
  sending?: LinkedRow
  busy: boolean
  saveFile: (id: string) => void
  empty: ReactNode
  children: ReactNode
}) {
  const log = useRef<HTMLDivElement>(null)
  const { scroll, jump } = useTranscriptScroll(draftKey, view?.session?.id)
  const rows = view?.rows ?? []
  const groups = rows.map((row, index) => ({ id: String(index), join: !!row.joined, row }))
  if (sending) groups.push({ id: 'sending', join: false, row: sending })
  useLayoutEffect(() => {
    if (sending && log.current) scroll.bottom(log.current)
  }, [sending, scroll])
  return (
    <>
      <div
        className="transcript"
        ref={log}
        tabIndex={0}
        role="log"
        aria-label={'Conversation with ' + name}
        aria-live="off"
      >
        <div className="transcript-inner">
          {!groups.length && empty}
          <HistoryWindow groups={groups} scroll={scroll}>
            {(index) => (
              <LinkedBubble
                row={groups[index].row}
                name={name}
                disabled={busy || !!sending}
                saveFile={saveFile}
              />
            )}
          </HistoryWindow>
          {(sending || view?.running) && !view?.blocked && !rows.some((r) => r.streaming) && (
            <div className="working-indicator" role="status">
              <TypingContent name={name} label={sending ? uiText("Sending…") : undefined} />
            </div>
          )}
        </div>
      </div>
      <div className="composer-dock">
        {jump && (
          <Button
            className="jump"
            icon={ArrowDown}
            label={uiText("Scroll to bottom")}
            size={16}
            onClick={() => log.current && scroll.bottom(log.current)}
          />
        )}
        <div className="composer-container">{children}</div>
      </div>
    </>
  )
}

function LinkedBubble({
  row,
  name,
  disabled,
  saveFile,
}: {
  row: LinkedRow
  name: string
  disabled: boolean
  saveFile: (id: string) => void
}) {
  if (row.cards)
    return (
      <div className="result-stack">
        {row.cards.map((card, i) => (
          <div key={i}>
            {card.before && <p>{card.before}</p>}
            <article className="result-card">
              <small>{card.overline}</small>
              <h3>{card.title}</h3>
              {card.amount && <strong>{card.amount}</strong>}
              {card.body && <p>{card.body}</p>}
              {card.details.map((detail, j) => (
                <p key={j}>{detail}</p>
              ))}
              {card.choices?.length ? <p>{card.choices.join(' · ')}</p> : null}
              {card.note && <small>{card.note}</small>}
            </article>
            {card.after && <p>{card.after}</p>}
          </div>
        ))}
      </div>
    )
  const user = row.role === 'user'
  const Body = row.streaming ? StreamingMarkdown : MarkdownBody
  const files = row.files?.map((file) => (
    <div className="file-chip" key={file.id} title={file.name}>
      {file.available ? (
        <button disabled={disabled} aria-label={'Save ' + file.name} onClick={() => saveFile(file.id)}>
          <Download size={18} />
          <strong>{file.name}</strong>
        </button>
      ) : (
        <>
          <File size={18} />
          <strong>{file.name}</strong>
        </>
      )}
    </div>
  ))
  return (
    <div
      className={`message ${user ? 'user' : 'assistant'}${row.joined ? ' joined' : ''}${row.role === 'error' ? ' has-error' : ''}`}
      role="group"
      aria-label={user ? uiText("You") : name}
    >
      <div className="bubble-line">
        <div className="bubble" tabIndex={0}>
          {user && files}
          {row.text &&
            (row.role === 'assistant' ? (
              <div className="markdown">
                <Body text={row.text} inert />
              </div>
            ) : (
              <div className="user-content">
                {row.isVoiceMemo && (
                  <Mic
                    className="memo-indicator"
                    size="1em"
                    role="img"
                    aria-label={uiText("Voice memo")}
                    aria-hidden={row.text === memoFallback}
                    focusable="false"
                  />
                )}
                {row.text}
              </div>
            ))}
          {!user && files}
        </div>
        {row.text && !row.streaming && (
          <span className="message-actions">
            <Button
              plain
              icon={Clipboard}
              label={uiText("Copy message")}
              size={15}
              onClick={() => void copy(row.text)}
            />
          </span>
        )}
      </div>
    </div>
  )
}

type Act = (request: OmitOps<LinkedRequest>) => Promise<LinkedView | undefined>

function LinkedControls({
  view,
  busy,
  side,
  closeSide,
  act,
}: {
  view: LinkedView
  busy: boolean
  side: boolean
  closeSide: () => void
  act: Act
}) {
  const [edit, change] = useState<{ ticket: string; text: string }>()
  const [question, ask] = useState('')
  const [confirm, review] = useState('')
  const prompt = view.prompt
  if (prompt) return <LinkedQuestion key={prompt.ticket} prompt={prompt} busy={busy} act={act} />
  if (view.approval) return null
  const state = view.side
  if (side && view.canSide)
    return (
      <section className="linked-approval" aria-label={uiText("Side Chat")}>
        <div className="linked-actions">
          <strong>{uiText("Side Chat")}</strong>
          <button className="link" onClick={closeSide}>
            {uiText("Close")}
          </button>
          <button
            className="link"
            disabled={busy}
            onClick={() => void act({ action: 'side', request: { action: 'history' } })}
          >
            {uiText("Refresh")}
          </button>
          {state?.canClear && view.writable && (
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                if (confirm === state.revision) {
                  review('')
                  void act({ action: 'side', request: { action: 'clear', revision: state.revision } })
                } else {
                  review(state.revision)
                }
              }}
            >
              {confirm === state.revision ? 'Confirm clear' : uiText("Clear Side Chat")}
            </button>
          )}
        </div>
        {state?.notice && <p>{state.notice}</p>}
        {state?.turns.map((turn) => (
          <div key={turn.id}>
            <strong>{turn.question}</strong>
            <pre>{turn.answer || turn.error}</pre>
            {turn.error && state.canAsk && view.writable && (
              <button
                disabled={busy}
                className="link"
                onClick={() => void act({ action: 'side', request: { action: 'retry', id: turn.id } })}
              >
                {uiText("Retry")}
              </button>
            )}
          </div>
        ))}
        {state?.canAsk && view.writable && (
          <form
            className="linked-actions"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy && question.trim())
                void act({ action: 'side', request: { action: 'ask', question } }).then((next) => {
                  if (next) ask('')
                })
            }}
          >
            <input
              className="field"
              aria-label={uiText("Side question")}
              maxLength={sideLimit}
              disabled={busy}
              value={question}
              onChange={(e) => ask(e.target.value)}
            />
            <button className="secondary" disabled={busy || !question.trim()}>
              {uiText("Ask")}
            </button>
          </form>
        )}
      </section>
    )
  if (!view.queue?.length) return null
  return (
    <div className="queue">
      {view.queue.map((row) => {
        const ticket = row.ticket
        const run = (operation: 'cancel' | 'steer' | 'resume' | 'replace', text?: string) =>
          act({ action: 'queue', ticket, operation, text })
        return (
          <div key={ticket}>
            {edit?.ticket === ticket && row.edit ? (
              <form
                className="queued-edit"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run('replace', edit.text).then((next) => {
                    if (next) change(undefined)
                  })
                }}
              >
                <textarea
                  className="field"
                  aria-label={uiText("Queued message")}
                  disabled={busy}
                  value={edit.text}
                  onChange={(e) => change({ ticket, text: e.target.value })}
                />
                <small>{uiText("Saving moves this message to the end of the queue.")}</small>
                <button type="button" disabled={busy} onClick={() => change(undefined)}>
                  {uiText("Cancel")}
                </button>
                <button disabled={busy || !edit.text.trim() || edit.text.trim() === row.text}>{uiText("Save")}</button>
              </form>
            ) : (
              <>
                <span className="ellipsis">{uiText("Queued ·")} {row.text}</span>
                {row.edit && (
                  <Button
                    plain
                    icon={Pencil}
                    label={uiText("Edit queued message")}
                    disabled={busy}
                    onClick={() => change({ ticket, text: row.text })}
                  />
                )}
                {row.steer && (
                  <button disabled={busy} onClick={() => void run('steer')}>
                    {uiText("Send now")}
                  </button>
                )}
                {view.held && view.canQueue && (
                  <button disabled={busy} onClick={() => void run('resume')}>
                    {uiText("Resume")}
                  </button>
                )}
                {row.cancel && (
                  <Button
                    plain
                    icon={X}
                    label={uiText("Cancel queued message")}
                    disabled={busy}
                    onClick={() => void run('cancel')}
                  />
                )}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

function LinkedQuestion({
  prompt,
  busy,
  act,
}: {
  prompt: NonNullable<LinkedView['prompt']>
  busy: boolean
  act: Act
}) {
  const { ticket, items, type } = prompt
  const [folded, fold] = useState(prompt.minimized)
  const [values, change] = useState(items.map(() => ''))
  const [picked, pick] = useState(items.map((): string[] => []))
  const answers = items.map((item, i) =>
    item.multi
      ? JSON.stringify([...picked[i], ...(values[i].trim() ? [values[i].trim()] : [])])
      : values[i].trim(),
  )
  if (folded)
    return (
      <button className="link" onClick={() => fold(false)}>
        {uiText("Review question")}
      </button>
    )
  return (
    <section className="linked-approval" aria-label={uiText("Review request")}>
      {prompt.detail && <pre>{prompt.detail}</pre>}
      {type === 'clarify' ? (
        <>
          {items.map((item, i) => (
            <fieldset disabled={busy || item.locked} key={i}>
              <legend>{item.question}</legend>
              {item.locked ? (
                <small>{uiText("Answered")}</small>
              ) : (
                <>
                  <div className="linked-actions">
                    {item.choices?.map((choice, j) => {
                      const value = bareChoice(choice)
                      const selected = item.multi ? picked[i].includes(value) : values[i] === value
                      return (
                        <button
                          key={j}
                          className={selected ? 'primary' : 'secondary'}
                          aria-pressed={selected}
                          onClick={() => {
                            if (item.multi)
                              pick(
                                picked.with(
                                  i,
                                  selected ? picked[i].filter((v) => v !== value) : [...picked[i], value],
                                ),
                              )
                            else change(values.with(i, selected ? '' : value))
                          }}
                        >
                          {choice}
                        </button>
                      )
                    })}
                  </div>
                  <input
                    className="field"
                    aria-label={'Answer ' + (i + 1)}
                    value={values[i]}
                    onChange={(e) => change(values.with(i, e.target.value))}
                  />
                </>
              )}
            </fieldset>
          ))}
          <div className="linked-actions">
            <button
              disabled={
                busy || !items.every((item, i) => item.locked || picked[i].length || values[i].trim())
              }
              className="primary"
              onClick={() => void act({ action: 'clarify', ticket, answers })}
            >
              {uiText("Submit")}
            </button>
            {!items.some((item, i) => item.locked || picked[i].length || values[i].trim()) && (
              <button
                disabled={busy}
                className="link"
                onClick={() => void act({ action: 'clarify', ticket, explain: true })}
              >
                {uiText("Ask for context")}
              </button>
            )}
            <button
              disabled={busy}
              className="link"
              onClick={() => void act({ action: 'clarify', ticket, dismiss: true })}
            >
              {uiText("Dismiss")}
            </button>
            <button className="link" onClick={() => fold(true)}>
              Minimize
            </button>
          </div>
        </>
      ) : (
        <>
          <strong>{prompt.title}</strong>
          <div className="linked-actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void act({ action: 'protected', ticket })}
            >
              {type === 'sudo' ? 'Enter administrator password on Mac…' : 'Enter securely on Mac…'}
            </button>
            <button
              className="link"
              disabled={busy}
              onClick={() => void act({ action: 'protected', ticket, decline: true })}
            >
              Don’t send
            </button>
          </div>
        </>
      )}
    </section>
  )
}
