import {openSide} from '../store'
import { visibleQuestions } from '../shared/questions'
import { ChatAnnouncements } from './ChatAnnouncements'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  VolumeX,
  ArrowDown,
  ArrowLeft,
  FolderOpen,
  FilePlus2,
  GitBranch,
  Globe,
  History,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Pencil,
  SquarePen,
} from 'lucide-react'
import {
  addFiles,
  chooseFiles,
  earlier,
  findInChat,
  loadChat,
  modal,
  newChat,
  openInspectorTab,
  selectBot,
  set,
  toast,
  toggleBrowser,
  toggleInfo,
  useHQ,
} from '../store'
import type { Bot, Thread } from '../shared/types'
import { isRemote } from '../shared/availability'
import { branchChat } from '../sessionActions'
import { headerModel } from '../shared/header-model'
import {alias} from '../shared/providerMenus'
import { ActivityGroup, ChatNotices } from './ChatNotices'
import { Composer } from './Composer'
import { CommandResults } from './CommandResults'
import {threadActions,threadIndex,ThreadMarkers} from './Threads'
import {ChatTabs} from './ChatTabs'
import { ChatFind } from './ChatFind'
import { Bubble, ToolGroup } from './Message'
import { chunks } from '../shared/chat-steps'
import { foldVoiceTurns } from '../shared/voiceRecord'
import { viewingActions } from './chatViewing'
import {folderActions} from './ChangedFiles'
import { ResultCards } from './ResultCards'
import { Helpers } from './Helpers'
import {WorkShelf} from './WorkShelf'
import { TypingRow } from './TypingRow'
import { GroupFace, botInfoActions, botStatusActions } from './Sidebar'
import { Button, Menu, menuGroups, anchor, Spinner, type MenuPoint } from './ui'
import { Face, faceSize } from './Face'
import { navigationIcons } from './NavigationIcon'

import {reflectReactions} from '../messageReactions'
import { keyFor } from '../shared/identity'
import { ChatStarters, FirstChat } from './ModelReadiness'
import { SessionHeading, SessionOptions } from './SessionStart'
import { ProviderMark } from './ProviderMark'

const stampFormats = new Map<string, Intl.DateTimeFormat>()
const dayFormats = new Map<string, Intl.DateTimeFormat>()
function stampFormatter(language: string, timeZone: string) {
  const id = `${language}|${timeZone}`
  let fmt = stampFormats.get(id)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(language || undefined, {
      timeZone: timeZone || undefined,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
    stampFormats.set(id, fmt)
  }
  return fmt
}
function dayFormatter(timeZone: string) {
  let fmt = dayFormats.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || undefined })
    dayFormats.set(timeZone, fmt)
  }
  return fmt
}

export function ChatPane({ bot, t, showInfo, covered }: { bot: Bot; t: Thread; showInfo: boolean; covered: boolean }) {
  const prefs = useHQ((s) => s.prefs),
    key = useHQ((s) => s.key)
  const find = useHQ((s) => s.find),
    focusMessage = useHQ((s) => s.focusMessage)
  const claw=useHQ(s=>s.host?.engine==='openclaw')
  const readOnly=useHQ(s=>s.host?.readOnly)
  const canConnect=useHQ(s=>s.host?.engine!=='openclaw'&&s.status==='online'&&!s.host?.readOnly)
  const reactionTouched=prefs.appearance['hqn.reactions.touched']===true
  const reactionEnabled=prefs.appearance['hqn.reactions']===true
  useEffect(()=>{
    if(reactionTouched&&canConnect&&t.sid&&!t.profile.startsWith('room:')&&!t.cachedAt&&!t.loading&&!t.error&&!t.readonly)
      reflectReactions(t.profile,t.sid,reactionEnabled)
  },[reactionTouched,reactionEnabled,canConnect,t.sid,t.profile,t.cachedAt,t.loading,t.error,t.readonly])
  const [at, menu] = useState<MenuPoint>()
  const reading=useHQ(s=>!!s.readingReply)
  const hasFolder=!!(t.cwd||t.draftProject||t.projectId)
  const filesButton=hasFolder&&prefs.appearance['hqn.fileBrowser']===true
  const botActions = at && botInfoActions(bot)
  const folders = (at||filesButton) && !claw && !bot.members ? folderActions(key) : []
  const scroller = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null)
  const previousBounds = useRef<{height:number;viewport:number}|undefined>(undefined)
  const follows = useRef(true),
    jumping = useRef(false),
    attached = useRef(false),
    older = useRef(false)
  const [jump, jumpTo] = useState(false),
    [paging, loading] = useState(false)
  const [over, dropOver] = useState(false)
  const dragTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const clear = () => {
      clearTimeout(dragTimeout.current)
      dropOver(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (document.querySelector('.chat .drop-overlay')) {
        event.preventDefault()
        event.stopPropagation()
      }
      clear()
    }
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear)
    window.addEventListener('blur', clear)
    window.addEventListener('keydown', escape, true)
    return () => {
      clear()
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear)
      window.removeEventListener('blur', clear)
      window.removeEventListener('keydown', escape, true)
    }
  }, [key])
  const target = find ? undefined : focusMessage
  const browserOpen = useHQ((s) => s.browserOpen)
  const remote = useHQ((s) => isRemote(s.host))
  const replyOpen = useHQ((s) => !!s.reply)
  const markers=useMemo(()=>threadIndex(prefs,t),[prefs.replyLinks,prefs.sessionPrefs,t.sid,t.rows,t.profile])
  const activeRun = t.running ? t.turn?.id : undefined
  const [expandedVoice, expandVoice] = useState(() => new Set<string>())
  const { grouped, live, voiceCounts } = useMemo(() => {
    const format = stampFormatter(prefs.language || '', prefs.timezone || '')
    const day = dayFormatter(prefs.timezone || '')
    let prior = 0
    const excluded = new Set(markers.keys())
    if (target) excluded.add(target)
    const { rows, counts } = foldVoiceTurns(t.rows, excluded, expandedVoice)
    const { groups, live } = chunks(visibleQuestions(rows,t.prompts), prefs.showSteps, activeRun, {
      layout: prefs.toolLayout,
      showCards: prefs.richCards,
      changes: prefs.fileChanges,
      busy: t.running,
      reveal: !!target,
      day: (time) => day.format(time),
    })
    const grouped = groups.map((g) => {
      const at = g.message?.time
      const stamp =
        at && prior && (at - prior >= 15 * 60 * 1000 || day.format(prior) !== day.format(at))
          ? format.format(at)
          : undefined
      if (at) prior = at
      return { ...g, stamp }
    })
    return { grouped, live, voiceCounts: counts }
  }, [
    markers,
    expandedVoice,
    t.rows,
    t.prompts,
    t.running,
    activeRun,
    prefs.showSteps,
    prefs.toolLayout,
    prefs.richCards,
    prefs.fileChanges,
    prefs.language,
    prefs.timezone,
    target,
  ])
  const bottom = (smooth = false) => {
    const el = scroller.current
    if (!el) return
    previousBounds.current = { height: el.scrollHeight, viewport: el.clientHeight }
    jumping.current =
      smooth &&
      el.scrollHeight - el.clientHeight - el.scrollTop > 1 &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: el.scrollHeight, behavior: jumping.current ? 'smooth' : 'instant' })
    follows.current = true
    jumpTo(false)
  }
  function trackScroll(el: HTMLDivElement) {
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    // Chromium can dispatch a scroll from reflow before ResizeObserver.
    // A taller log or shorter viewport is not a request to scroll up.
    const before = previousBounds.current
    if (
      follows.current &&
      before &&
      (before.height !== el.scrollHeight || before.viewport !== el.clientHeight) &&
      !older.current &&
      !find &&
      !target
    ) {
      bottom()
      return
    }
    previousBounds.current = { height: el.scrollHeight, viewport: el.clientHeight }
    follows.current = gap < 70
    jumpTo(gap > 120)
    if (!find && el.scrollTop < 96 && gap > 140 && !older.current && attached.current) void more()
  }
  async function more(searching = false) {
    const el = scroller.current
    if (older.current || !el || !t.next || t.loading || t.submitting) return
    older.current = true
    loading(true)
    const top = el.scrollTop
    const anchor = [...el.querySelectorAll<HTMLElement>('[data-mid]')].find(
      (n) => n.getBoundingClientRect().bottom > 0,
    )
    const y = anchor?.getBoundingClientRect().top
    try {
      await earlier(key)
      requestAnimationFrame(() => {
        if (!searching && anchor?.isConnected && y != null)
          el.scrollTop = top + anchor.getBoundingClientRect().top - y
        older.current = false
      })
    } catch (e) {
      toast(e)
      older.current = false
    } finally {
      loading(false)
    }
  }
  useLayoutEffect(() => {
    const el = content.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (follows.current && !older.current) bottom()
    })
    ro.observe(el)
    if (scroller.current) ro.observe(scroller.current)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!attached.current && (!t.loading || t.rows.length)) {
      attached.current = true
      bottom()
    } else if (t.rows.at(-1)?.delivery === 'sending') bottom()
    else if (follows.current && !older.current) bottom()
  }, [t.rows.length, t.loading, t.submitting, prefs.toolLayout, prefs.showSteps, prefs.richCards, prefs.fileChanges])
  useEffect(() => {
    if (!target) return
    const node = Array.from(content.current?.querySelectorAll<HTMLElement>('[data-mid]') ?? []).find(
      (el) => el.dataset.mid === target,
    )
    if (node) {
      follows.current = false
      const transcript = node.querySelector<HTMLDetailsElement>('.memo-playback details')
      if (transcript) transcript.open = true
      node.scrollIntoView({ block: 'center', behavior: 'instant' })
      if (!find) {
        const timeout = setTimeout(() => set({ focusMessage: undefined }), 2000)
        return () => clearTimeout(timeout)
      }
    }
  }, [target, find, t.loading])
  async function dropFiles(e: DragEvent) {
    e.preventDefault()
    dropOver(false)
    if (!e.dataTransfer.files.length) return
    if (bot.members && !t.roomFiles) return toast('This group does not support attachments.')
    try {
      const files = await Promise.all([...e.dataTransfer.files].map((f) => window.hq.dropped(f)))
      await addFiles(files, key)
    } catch (e) {
      toast(e)
    }
  }
  const draft = key.includes('::draft-')
  const inSessions = useHQ(s => !!s.sessionPanel)
  const starting = inSessions && draft && !bot.members && !t.sid && !t.requested && !t.rows.length &&
    !t.loading && !t.error && !t.readonly && !readOnly && !find
  const canNameDraft = draft && !claw && !bot.members && !t.sid && !t.requested && !t.submitting
  const side = !!t.requested || draft
  const title = side ? t.title || 'Chat with ' + bot.name : bot.name
  const owner = side && t.title && t.title !== bot.name ? bot.name : undefined
  const model = useMemo(
    () => headerModel(bot, t),
    [bot.members, bot.model, bot.provider, t.modelOverride, t.model, t.provider],
  )
  const working = !bot.members && t.running && !model
  const pinned = live.length > 0 && !replyOpen && t.running && !t.streamId && !t.prompts.length
  const inHeader = pinned && prefs.toolLayout === 'header'
  const atBottom = pinned && prefs.toolLayout === 'bottom'
  const indicator = (
    <TypingRow
      bot={bot}
      t={t}
      calls={live}
      onOpen={replyOpen ? undefined : () => openInspectorTab('tools')}
    />
  )
  const detail = model && 'Model · ' + model.id
  return (
    <ThreadMarkers.Provider value={markers}><main
      className={starting ? 'chat session-start' : 'chat'}
      data-draft={draft || undefined}
      inert={covered}
      aria-label={'Chat with ' + bot.name}
      onDrop={dropFiles}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          dropOver(true)
          // Finder can consume Escape without a dragleave or key event in
          // Chromium. An active desktop drag keeps dispatching dragover.
          clearTimeout(dragTimeout.current)
          dragTimeout.current = setTimeout(() => dropOver(false), 1200)
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) dropOver(false)
      }}
    >
      <ChatAnnouncements thread={t} />
      <header className="chat-header window-drag">
        {side && !starting && (
          <Button
            className="head-left"
            icon={ArrowLeft}
            label={'Back to ' + bot.name}
            onClick={() => void selectBot(bot.id)}
          />
        )}
        {(!starting || t.draftTitle) && <button
          className="chat-title"
          aria-description={detail}
          title={detail}
          aria-expanded={showInfo}
          onContextMenu={(e) => {
            e.preventDefault()
            menu(anchor(e))
          }}
          onClick={toggleInfo}
        >
          {bot.members ? <GroupFace bot={bot} size={faceSize.header} /> : <Face bot={bot} size={faceSize.header} working={t.running} thread={t} />}
          <span className="chat-labels">
            <span className="chat-name ellipsis">{title}</span>
            {(owner || working || model) && (
              <small className="chat-subtitle">
                {owner && <span className="chat-owner ellipsis">{owner}</span>}
                {owner && (working || model) && <span>·</span>}
                {working ? (
                  <span className="ellipsis">Working…</span>
                ) : (
                  model && (
                    <>
                      <ProviderMark brand={model.brand} />
                      <span className="chat-model ellipsis">{alias(prefs.providerPrefs,t.modelOverride?.provider||t.provider||bot.provider,model.id)||model.name}</span>
                    </>
                  )
                )}
              </small>
            )}
          </span>
          <span className="sr-only">View conversation details</span>
        </button>}
        {model && !bot.members && !starting && (
          <button className="header-model-action" aria-label={'Model and controls for '+bot.name}
            title={'Model and controls · '+model.id} aria-haspopup="dialog"
            onClick={()=>modal('model')}/>
        )}
        <div className="head-right" role="group" aria-label="Chat controls">
          {reading&&<Button plain icon={VolumeX} label="Stop reading reply" onClick={()=>set({readingReply:undefined})}/>}
          {filesButton&&folders[0]&&<Button plain icon={FolderOpen} label="Chat files"
            title="Browse working folder" onClick={()=>folders[0].action?.()}/>}
          {starting ? <SessionOptions bot={bot} thread={t} /> : <Button
            plain
            icon={MoreHorizontal}
            label="Chat actions"
            aria-haspopup="menu"
            aria-expanded={!!at}
            onClick={(e) => menu(at ? undefined : anchor(e, false, true))}
          />}
          {!starting && <Button
            plain
            icon={Globe}
            label="Browser"
            id="browser-toggle"
            title={browserOpen ? 'Hide browser' : 'Show browser'}
            aria-expanded={browserOpen}
            onClick={toggleBrowser}
          />}
          {!starting && <Button
            plain
            icon={PanelRight}
            label="Inspector"
            title={showInfo ? 'Hide inspector' : 'Show inspector'}
            aria-expanded={showInfo}
            onClick={toggleInfo}
          />}
        </div>
        {inHeader && <div className="header-activity">{indicator}</div>}
      </header>
      {!starting&&!bot.members&&prefs.appearance['hqn.sessionStrip']!==false&&!find&&<ChatTabs bot={bot} t={t}/>}
      {at && botActions && (
        <Menu
          at={at}
          quickActions={[
            { label: 'Share', icon: navigationIcons.share, action: () => modal('share') },
            { label: 'Find in chat', icon: navigationIcons.search, hint: '⌘ F', action: () => findInChat() },
            botActions[0],
          ]}
          items={menuGroups([
            ...botActions.slice(1),
            ...(claw && t.sid ? [{ label: 'Side Chat', hint: '/btw', action: () => openSide(key) }] : []),
            ...(!bot.members ? [{ label: 'New chat', icon: SquarePen, hint: '⌥ ⌘ N', action: newChat }] : []),
            ...(!claw && !bot.members && t.sid && !t.readonly && !t.archived
              ? [{ label: 'Branch chat', icon: GitBranch, action: () => void branchChat(key) }]
              : []),
            ...(((t.requested && t.sid) || canNameDraft) && !readOnly && !t.readonly
              ? [{ label: canNameDraft && !t.draftTitle ? 'Name chat' : 'Rename chat', icon: Pencil, action: () => modal('renameChat') }]
              : []),
            ...(!claw ? threadActions(t, prefs) : []),
            ...(folders.length ? [{ label: 'Files', icon: FolderOpen, sub: folders }] : []),
          ], viewingActions(bot), botStatusActions(bot, true))}
          close={() => menu(undefined)}
        />
      )}
      {find && (
        <ChatFind
          request={find}
          rows={t.rows}
          content={content}
          scroller={scroller}
          earlier={t.next ? () => more(true) : undefined}
          paging={paging}
        />
      )}
      <div
        className="transcript"
        tabIndex={0}
        ref={scroller}
        role="log"
        aria-label="Messages"
        aria-live="off"
        onFocusCapture={(e) => {
          // Opening a review expands the selected card. Don't let the next
          // ResizeObserver update pull its controls back below the viewport.
          if (e.target.closest('.result-choice form')) {
            jumping.current = false
            follows.current = false
          }
        }}
        onScroll={(e) => {
          // Intermediate frames of a jump must not restore the button or fetch older messages.
          if (!jumping.current) trackScroll(e.currentTarget)
        }}
        onScrollEnd={(e) => {
          if (!jumping.current) return
          jumping.current = false
          // An interrupted jump can finish above the latest message.
          trackScroll(e.currentTarget)
        }}
      >
        <div className="transcript-inner" ref={content}>
          {t.next && (
            <button className="earlier" disabled={paging} onClick={() => void more()}>
              {paging ? <Spinner /> : 'Load earlier messages'}
            </button>
          )}
          {!!t.cachedAt && <div className="cached-chat" role="status">
            Last saved {new Date(t.cachedAt).toLocaleString()} · {t.loading?'Updating…':'Reconnect to send'}
          </div>}
          {!t.rows.length && t.loading && (
            <div className="empty-state">
              <Spinner size={22} />
            </div>
          )}
          {t.error && (
            <div className="empty-state">
              <Face bot={bot} size={72} />
              <h2>Couldn’t open this chat</h2>
              <p>{t.error}</p>
              <div className="intro-actions">
                <button
                  className="secondary"
                  onClick={() => void loadChat(key, false, bot.members ? undefined : 'retry')}
                >
                  Try again
                </button>
                {!remote &&
                  !bot.members &&
                  /gateway|connection|Hermes Agent|socket|offline/i.test(t.error) && (
                    <button className="primary" onClick={() => void loadChat(key, false, 'start')}>
                      Start Hermes
                    </button>
                  )}
              </div>
            </div>
          )}
          {!starting && !t.rows.length && !t.loading && !t.error && !prefs.hideChatIntro && (
            <div className="empty-state intro">
              <GroupFace bot={bot} size={84} />
              <h1>{bot.name}</h1>
              <p>{bot.description || 'What can I help you with?'}</p>
              {canConnect && !bot.members && !t.readonly && !t.cachedAt &&
                (!t.sid && !t.requested && !t.modelOverride && key === keyFor(bot.id)
                  ? <FirstChat key={key} bot={bot} thread={t} />
                  : <ChatStarters bot={bot} thread={t} />)}
              {!bot.members && !prefs.hideChatTips && (
                <div className="intro-actions">
                  <button className="pill small" onClick={() => void chooseFiles()}>
                    <Paperclip size={14} />
                    Add files
                  </button>
                  <button className="pill small" onClick={() => modal('sessions')}>
                    <History size={14} />
                    Chat history
                  </button>
                </div>
              )}
            </div>
          )}
          {grouped.map((g) =>
            g.activity ? (
              <ActivityGroup group={g} chatKey={key} key={g.id} />
            ) : g.cards && g.source ? (
              <ResultCards key={g.id} chatKey={key} source={g.source} cards={g.cards} />
            ) : g.tools ? (
              <ToolGroup key={g.id} rows={g.tools} notes={g.notes} />
            ) : (
              <Fragment key={g.id}>
                {g.stamp && <time className="time-break">{g.stamp}</time>}
                <Bubble m={g.message!} join={!g.stamp && g.join} focus={g.id === target}
                  fold={voiceCounts.has(g.id) ? {
                    count: voiceCounts.get(g.id)!,
                    expanded: expandedVoice.has(g.id),
                    toggle: () => expandVoice((previous) => {
                      const next = new Set(previous)
                      if (next.has(g.id)) next.delete(g.id)
                      else next.add(g.id)
                      return next
                    }),
                  } : undefined}
                />
              </Fragment>
            ),
          )}
          {!bot.members && t.sid && !t.error && !t.cachedAt && !t.loading && !claw &&
            <CommandResults key={JSON.stringify([key,t.sid])} profile={bot.id} sid={t.sid} />}
          {!inHeader && !atBottom && indicator}
        </div>
      </div>
      <ChatNotices thread={t} chatKey={key}/>
      {atBottom && <div className="bottom-activity">{indicator}</div>}
      <div className="composer-dock">
        {jump && (
          <Button
            className="jump"
            icon={ArrowDown}
            label="Scroll to bottom"
            size={16}
            onClick={() => bottom(true)}
          />
        )}
        {!bot.members && t.sid && !t.profile.startsWith('room:') && !t.loading && (
          <>
             <WorkShelf key={'work:'+JSON.stringify([key,t.profile,t.sid])} t={t} sid={t.sid} chatKey={key}/>
             <Helpers key={JSON.stringify([key, t.profile, t.sid])} threadKey={key} t={t} sid={t.sid} />
          </>
        )}
        <div id="paused-voice" />
        {starting && <SessionHeading bot={bot} />}
        <Composer t={t} bot={bot} starting={starting} />
        {starting && canConnect && !prefs.hideChatIntro && !prefs.hideChatTips && (
          <div className="session-starters">
            <ChatStarters bot={bot} thread={t} session />
          </div>
        )}
      </div>
      {over && (
        <div className="drop-overlay">
          <FilePlus2 size={38} />
          <h2>Add files to {bot.name}</h2>
        </div>
      )}
    </main></ThreadMarkers.Provider>
  )
}
