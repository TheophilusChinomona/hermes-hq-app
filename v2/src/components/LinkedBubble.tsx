import { useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  ChevronDown,
  Clipboard,
  Copy,
  FileText,
  MessageSquareReply,
  Mic,
  MoreHorizontal,
  Reply,
  Search,
  Share,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { Card } from '../shared/chatCards'
import type { LinkedRow } from '../shared/linkedBots'
import { uiText } from '../shared/localization'
import { reactionName, tapbacks } from '../shared/reactions'
import { shareMessage } from '../shared/transcript'
import { memoFallback } from '../shared/voiceMemo'
import { linkTarget } from '../shared/linkTarget'
import { openWebLink, shareText, toast, useHQ } from '../store'
import { UserText } from './DraftTools'
import { LinkedCards } from './LinkedCards'
import { LinkedFileChip } from './LinkedFileViewer'
import { linkedFile, linkedMessage, useLinkedReading } from './linkedReading'
import { lookUp } from './selectionMenu'
import { LongText } from './LongText'
import { reportReply } from './ReportReply'
import { SentHistoryStatus } from './SentHistoryStatus'
import {
  formatClock,
  LinkedReplyContext,
  MarkdownBody,
  StreamingMarkdown,
  ToolGroup,
  type LinkedReply,
} from './Message'
import { savePrompt } from './savePrompt'
import { OutputReader } from './ToolOutput'
import { anchor, Button, copy, Menu, menuGroups, type Action, type MenuPoint } from './ui'

/** One message of a linked chat, with everything a reader can do that stays in that chat. */
export function LinkedBubble({
  row,
  history,
  disabled,
  retry,
}: {
  row: LinkedRow
  history: Card[]
  disabled?: boolean
  retry: () => void
}) {
  const reading = useLinkedReading()
  const { name, look, open, reply: answerTo, side, find, read, react, writable } = reading
  const language = useHQ((s) => s.prefs.language)
  const zone = useHQ((s) => s.prefs.timezone)
  const canShare = useHQ((s) => s.host?.platform === 'darwin' || typeof navigator.share === 'function')
  const bubble = useRef<HTMLDivElement>(null)
  const [at, menu] = useState<MenuPoint & { excerpt?: string; link?: string }>()
  const { files, streaming } = row
  const opener = useRef(open)
  opener.current = open
  const reply = useMemo<LinkedReply>(
    () => ({
      settled: !streaming,
      file: (path) => {
        const file = linkedFile(files, path)
        return file && (() => opener.current(file))
      },
    }),
    [files, streaming],
  )
  const reader = useMemo(
    () => async (input: { token: string; offset?: number; full?: boolean }) => {
      const { output } = await look({
        action: 'output',
        step: input.token,
        offset: input.offset,
        full: input.full,
      })
      if (!output) throw Error('Open this step again.')
      return output
    },
    [look],
  )
  if (row.unverified)
    return (
      <div className="note reply-check" role="status">
        {uiText('Couldn’t check this reply.')}{' '}
        <button className="reveal-steps" disabled={disabled} onClick={retry}>
          {uiText('Try again')}
        </button>
      </div>
    )
  if (row.notice)
    return (
      <details className="chat-update" open={row.notice.question || undefined}>
        <summary>
          <ChevronDown size={14} />
          <span title={row.notice.title}>{row.notice.title}</span>
        </summary>
        <div className="markdown">
          <MarkdownBody text={row.text} inert="linked" />
        </div>
      </details>
    )
  if (row.activity)
    return (
      <details className="chat-update activity-group">
        <summary>
          <ChevronDown size={14} />
          {row.activity.title}
        </summary>
        <div>
          {row.activity.rows.map((member, index) => (
            <div className="activity-member" key={member.key ?? index}>
              <LinkedBubble row={member} history={history} disabled={disabled} retry={retry} />
            </div>
          ))}
        </div>
      </details>
    )
  if (row.steps)
    return (
      <OutputReader.Provider value={reader}>
        <ToolGroup rows={row.steps} live={row.steps.some((step) => step.pending)} />
      </OutputReader.Provider>
    )
  if (row.cards) return <LinkedCards row={row} history={history} />

  const user = row.role === 'user'
  const Body = streaming ? StreamingMarkdown : MarkdownBody
  const playing = !!row.id && reading.playing === row.id
  const time = row.time
  function show(point: MenuPoint, target?: EventTarget | null) {
    const selection = window.getSelection()
    const content = bubble.current?.querySelector('.markdown,.user-content')
    const excerpt =
      selection &&
      content?.contains(selection.anchorNode) &&
      content.contains(selection.focusNode) &&
      selection.toString().trim()
        ? selection.toString()
        : undefined
    const link =
      excerpt || !(target instanceof Element)
        ? undefined
        : linkTarget(target.closest('a[href]')?.getAttribute('href'))
    menu({ ...point, excerpt, link: link?.kind === 'web' ? link.value : undefined })
  }
  const actions = (): Action[] => {
    if (at?.link) {
      const { link } = at
      return [
        { label: uiText('Open Link'), detail: link, action: () => openWebLink(link) },
        { label: uiText('Copy Link'), icon: Copy, action: () => void copy(link) },
      ]
    }
    const text = at?.excerpt ?? row.text
    const answer: Action[] = [
      {
        label: at?.excerpt ? uiText('Reply to selection') : uiText('Reply'),
        icon: Reply,
        disabled: !writable || !!streaming || row.role === 'error',
        action: () => answerTo(row, at?.excerpt),
      },
      ...(side && text
        ? [{ label: uiText('Ask in Side Chat'), icon: MessageSquareReply, action: () => side(text) }]
        : []),
    ]
    if (at?.excerpt)
      return [
        ...answer,
        { label: uiText('Copy selection'), icon: Copy, action: () => void copy(text) },
        ...lookUp(text),
        { label: uiText('Find in chat'), icon: Search, action: () => find(text.trim()) },
      ]
    return menuGroups(answer, [
      { label: uiText('Copy'), icon: Copy, action: () => void copy(text) },
      {
        label: uiText('Select Text'),
        icon: FileText,
        action: () => {
          const body = bubble.current?.querySelector('.user-content,.markdown')
          if (body) window.getSelection()?.selectAllChildren(body)
        },
      },
      ...(row.role === 'error'
        ? []
        : [
            {
              label: canShare ? uiText('Share message…') : uiText('Copy readable text'),
              icon: Share,
              action: () => {
                try {
                  void shareText(shareMessage(linkedMessage(row))).catch(toast)
                } catch (error) {
                  toast(error)
                }
              },
            },
          ]),
      {
        label: playing ? uiText('Stop reading') : uiText('Read aloud'),
        icon: playing ? VolumeX : Volume2,
        action: () => read(row),
      },
      ...(react && row.canReact && row.id
        ? [
            {
              label: uiText('React'),
              sub: tapbacks.map(([emoji, title]) => {
                const checked = !!row.reactions?.some((badge) => badge.mine && badge.emoji === emoji)
                return {
                  label: emoji + '  ' + title,
                  checked,
                  action: () => react(row.id!, checked ? null : emoji),
                }
              }),
            },
          ]
        : []),
      ...(user && row.text.trim() ? [savePrompt(row.text)] : []),
      ...(user || row.role === 'error' ? [] : reportReply(row.text)),
    ])
  }
  const chips = files?.map((file) => <LinkedFileChip file={file} key={file.id} />)
  return (
    <div
      className={`message ${user ? 'user' : 'assistant'}${row.joined ? ' joined' : ''}${row.role === 'error' ? ' has-error' : ''}`}
      role="group"
      aria-label={user ? uiText('You') : name}
      data-keep-history={!!(at || playing) || undefined}
    >
      {!!time && (
        <time dateTime={new Date(time).toISOString()}>{formatClock(time, language || '', zone || '')}</time>
      )}
      <div className="bubble-line">
        <div
          className="bubble"
          ref={bubble}
          tabIndex={0}
          title={time ? formatClock(time, language || '', zone || '', true) : undefined}
          onContextMenu={(e: MouseEvent) => {
            if (streaming || !row.text) return
            e.preventDefault()
            show({ x: e.clientX, y: e.clientY }, e.target)
          }}
          onKeyDown={(e) => {
            if (streaming || !row.text || (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')))
              return
            e.preventDefault()
            const { left, bottom } = (e.target as Element).getBoundingClientRect()
            show({ x: left, y: bottom + 6 }, e.target)
          }}
        >
          {row.thought && (
            <details className="thought-detail">
              <summary>
                {uiText('Thinking')}
                {row.thoughtSeconds ? ' · ' + row.thoughtSeconds + 's' : ''}
              </summary>
              <p>{row.thought}</p>
            </details>
          )}
          {user && chips}
          {row.text &&
            (row.role === 'assistant' ? (
              <div className="markdown">
                <LinkedReplyContext.Provider value={reply}>
                  <Body text={row.text} inert="linked" />
                </LinkedReplyContext.Provider>
              </div>
            ) : (
              <LongText text={row.text}>
                {row.isVoiceMemo && (
                  <Mic
                    className="memo-indicator"
                    size="1em"
                    role="img"
                    aria-label={uiText('Voice memo')}
                    aria-hidden={row.text === memoFallback}
                    focusable="false"
                  />
                )}
                <UserText text={row.text} />
              </LongText>
            ))}
          {!user && chips}
        </div>
        {row.text && !streaming && row.id && (
          <span className="message-actions">
            <Button
              plain
              icon={Reply}
              label={uiText('Reply')}
              size={15}
              disabled={!writable || !!streaming || row.role === 'error'}
              onClick={() => answerTo(row)}
            />
            <Button
              plain
              icon={Clipboard}
              label={uiText('Copy message')}
              size={15}
              onClick={() => void copy(row.text)}
            />
            <Button
              plain
              icon={MoreHorizontal}
              size={16}
              label={uiText('Message actions')}
              data-message-menu
              aria-haspopup="menu"
              aria-expanded={!!at}
              onClick={(e) => (at ? menu(undefined) : show(anchor(e, false, user)))}
            />
          </span>
        )}
      </div>
      {!!row.reactions?.length && (
        <div role="group" aria-label={uiText('Reactions')} className="message-reactions">
          {row.reactions.map(({ emoji, authors, mine }) => {
            const label = reactionName(emoji) + ' from ' + authors.join(', ')
            const badge = emoji + (authors.length > 1 ? ' ' + authors.length : '')
            return mine && react && row.canReact && row.id ? (
              <button
                key={emoji}
                aria-label={'Remove reaction ' + label}
                title={label}
                onClick={() => react(row.id!, null)}
              >
                {badge}
              </button>
            ) : (
              <span key={emoji} role="img" aria-label={label} title={label}>
                {badge}
              </span>
            )
          })}
        </div>
      )}
      {row.historyUntil && <SentHistoryStatus until={row.historyUntil} />}
      {at && <Menu at={at} close={() => menu(undefined)} items={actions()} />}
    </div>
  )
}
