import { useMemo, useState } from 'react'
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  FilePen,
  GitCommitHorizontal,
  GitPullRequest,
  MessageSquare,
  type LucideIcon,
} from 'lucide-react'
import { uiText } from '../shared/localization'
import { editedFiles, type CodingEvent } from '../shared/codingHistory'
import { plainDiff } from '../shared/changedFiles'
import { millis } from '../shared/identity'
import type { PullStatus } from '../shared/pullStatus'
import type { Bot, Ops } from '../shared/types'
import { selectBot, toast } from '../store'
import type { SessionRow } from '../sessionActions'
import { ProjectReview } from './ProjectReview'
import { pullSummary } from './PullMark'
import { copy, Dialog, Feedback, Row, Section, useResource } from './ui'
import './changedFiles.css'

export type CodingChat = {
  bot: Bot
  project: string
  row: Pick<SessionRow, 'id' | 'title' | 'started_at'> & { git_branch?: string | null }
  pull?: PullStatus
  working: boolean
}
type Item = NonNullable<Ops['projectReview'][1]['items']>[number]

/** Opens a chat's history or its review, one at a time. */
export function useCodingHistory(workspace: boolean) {
  const [shown, show] = useState<{ chat: CodingChat; review: boolean }>()
  const close = () => show(undefined)
  const chat = shown?.chat
  const view = !chat ? null : shown.review ? (
    <ProjectReview
      profile={chat.bot.id}
      project={chat.project}
      chat={chat.row}
      working={chat.working}
      close={close}
    />
  ) : (
    <SessionHistory
      chat={chat}
      close={close}
      workspace={workspace}
      review={() => show({ chat, review: true })}
    />
  )
  return { open: (next: CodingChat) => show({ chat: next, review: false }), view }
}

function checkWords({ tally }: Item) {
  if (!tally) return ''
  const { state, passed, failed, running } = tally,
    total = passed + failed + running
  if (state === 'passed') return total + ' ' + uiText(total === 1 ? 'check passed' : 'checks passed')
  const count = Math.max(1, state === 'failed' ? failed : running)
  return uiText(
    total === 1
      ? state === 'failed'
        ? '%1 of %2 check failing'
        : '%1 of %2 check running'
      : state === 'failed'
        ? '%1 of %2 checks failing'
        : '%1 of %2 checks running',
  )
    .replace('%1', String(count))
    .replace('%2', String(total))
}

function SessionHistory({
  chat,
  close,
  review,
  workspace,
}: {
  chat: CodingChat
  close: () => void
  review: () => void
  workspace: boolean
}) {
  const { bot, row, pull } = chat
  const profile = bot.id
  const [limit, more] = useState(120)
  const [tab, pick] = useState<'history' | 'commits' | 'files'>('history')
  const history = useResource(
    async () => ({
      read: limit,
      ...(await window.hq.call('codingHistory', {
        profile,
        id: row.id,
        limit,
        ...(row.started_at ? { started: millis(row.started_at) / 1000 } : {}),
      })),
    }),
    [profile, row.id, limit],
    true,
  )
  // Without the add-on there is no pull request to ask about.
  const asks = pull?.reason !== 'unsupported'
  const status = useResource(
    async () => (asks ? window.hq.call('projectReview', { kind: 'status', profile, id: row.id }) : undefined),
    [profile, row.id, asks],
    true,
  )
  const events = useMemo(() => history.value?.events ?? [], [history.value])
  const commits = useMemo(() => events.filter((event) => event.kind === 'commit'), [events])
  const edits = useMemo(() => editedFiles(events), [events])
  const lead = status.value?.items?.[status.value.leadIndex ?? 0]
  const card =
    lead && lead.state !== 'none' && (lead.state !== 'unknown' || status.value?.manual) ? lead : undefined
  const manual = !!status.value?.manual
  const files = card && ['draft', 'open', 'merged'].includes(card.state) ? card.changes : []
  const title = row.title || uiText('Untitled chat')
  const name = card?.title || title
  const branch = card?.branch || row.git_branch
  const place = [bot.name, card?.repo, branch && branch + (card?.base ? ' → ' + card.base : '')]
    .filter(Boolean)
    .join(' · ')
  const open = () => {
    close()
    void selectBot(profile, row.id, false, undefined, workspace).catch(toast)
  }
  const today = new Date().toDateString()
  const stamp = (time: number) =>
    new Intl.DateTimeFormat(
      undefined,
      new Date(time).toDateString() === today
        ? { timeStyle: 'short' }
        : { dateStyle: 'medium', timeStyle: 'short' },
    ).format(time)
  const line = (
    key: string | number,
    icon: LucideIcon,
    words: string,
    detail: string,
    time?: number,
    action?: () => void,
    label?: string,
  ) => (
    <Row
      key={key}
      icon={icon}
      detail={detail}
      action={action}
      label={label && [label, words, detail].filter(Boolean).join(', ')}
      right={<small className="muted">{time ? stamp(time) : uiText('Current')}</small>}
    >
      {words}
    </Row>
  )
  const event = (item: CodingEvent, index: number) => {
    switch (item.kind) {
      case 'commit':
        return line(
          index,
          GitCommitHorizontal,
          item.title,
          item.note,
          item.time,
          () => void copy(item.sha),
          uiText('Copy commit ID'),
        )
      case 'request':
        return line(
          index,
          GitPullRequest,
          uiText('Opened pull request') + ' #' + item.number,
          item.note,
          item.time,
        )
      case 'edit': {
        const count = Object.keys(item.files).length
        return line(
          index,
          FilePen,
          uiText(count === 1 ? 'Edited 1 file' : 'Edited %@ files').replace('%@', String(count)),
          item.note,
          item.time,
          () => pick('files'),
        )
      }
      case 'checks':
        return line(
          index,
          CircleAlert,
          item.failed.length + ' ' + uiText(item.failed.length === 1 ? 'check failed' : 'checks failed'),
          [item.passed + ' ' + uiText('passed'), ...item.failed].join(' · '),
          item.time,
          files.length || edits.length ? () => pick('files') : undefined,
        )
    }
  }
  const settled = !history.loading && !history.error
  const now =
    card &&
    (manual
      ? line('now', CircleCheck, uiText('Closed in HQ'), name, undefined, review)
      : card.state === 'open' && card.tally?.state === 'passed'
        ? line('now', CircleCheck, uiText('Ready for review'), checkWords(card), undefined, review)
        : ['draft', 'open'].includes(card.state) && card.tally?.state === 'failed'
          ? line('now', CircleAlert, uiText('Checks failed'), checkWords(card), undefined, review)
          : line(
              'now',
              GitPullRequest,
              pullSummary({ state: card.state as PullStatus['state'], number: card.number, manual }),
              (['draft', 'open'].includes(card.state) && checkWords(card)) || name,
              undefined,
              review,
            ))
  const tabs = [
    ['history', uiText('History')],
    ['commits', uiText('Commits') + ' ' + commits.length],
    ['files', uiText('Files') + ' ' + (files.length || edits.length)],
  ] as const
  return (
    <Dialog
      header
      className="coding-history"
      label={uiText('Session history')}
      onClose={close}
      footer={
        <button className="secondary" onClick={open}>
          <MessageSquare size={15} aria-hidden="true" />
          {uiText('Open chat')}
        </button>
      }
    >
      <div className="dialog-body">
        <div className="coding-history-chat">
          <span>
            <strong>{title}</strong>
            <small className="muted">{place}</small>
          </span>
          {card?.number && (
            <button
              className="secondary"
              aria-label={uiText('Pull request') + ' ' + card.number}
              onClick={review}
            >
              #{card.number}
            </button>
          )}
        </div>
        <div className="segment-strip" role="group" aria-label={uiText('Session activity')}>
          {tabs.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => pick(id)}>
              {label}
            </button>
          ))}
        </div>
        <Feedback
          loading={history.loading && !history.value}
          error={history.error && uiText('History unavailable.')}
          reload={history.reload}
        />
        <Feedback
          loading={false}
          error={status.error && uiText('Review unavailable.')}
          reload={status.reload}
        />
        {tab === 'history' && (
          <Section>
            {now}
            {events.map(event)}
            {!!row.started_at &&
              line(
                'start',
                MessageSquare,
                uiText('%@ started the session').replace('%@', () => bot.name),
                uiText('Open chat'),
                millis(row.started_at),
                open,
              )}
            {settled && !events.length && (
              <Row>{uiText('No recorded coding activity in these messages.')}</Row>
            )}
          </Section>
        )}
        {tab === 'commits' && (
          <Section>
            {commits.map(event)}
            {settled && !commits.length && <Row>{uiText('No commits recorded in these messages.')}</Row>}
            {card && <Row action={review}>{uiText('Review pull request')}</Row>}
          </Section>
        )}
        {tab === 'files' && (
          <>
            {!!files.length && (
              <Section title={card?.number ? uiText('Pull request') + ' #' + card.number : uiText('Branch')}>
                {files.map((file) => (
                  <HistoryFile
                    key={file.path}
                    path={file.path}
                    patch={card!.patches.find((patch) => patch.path === file.path)?.patch}
                    detail={
                      file.note
                        ? uiText(file.note === 'binary' ? 'Binary file' : 'Too large to show here')
                        : file.counts
                    }
                  />
                ))}
                {card!.more > 0 && (
                  <Row>
                    {uiText(card!.more === 1 ? 'and 1 more file' : 'and %@ more files').replace(
                      '%@',
                      String(card!.more),
                    )}
                  </Row>
                )}
              </Section>
            )}
            {!!edits.length && (
              <Section title={uiText('Latest session edits')}>
                {edits.map(([path, patch]) => (
                  <HistoryFile key={path} path={path} patch={patch} />
                ))}
              </Section>
            )}
            {settled && !status.loading && !files.length && !edits.length && (
              <p className="session-index-note">{uiText('No file changes available.')}</p>
            )}
          </>
        )}
        {history.value?.partial &&
          (history.value.read === 120 ? (
            <button className="secondary" disabled={history.loading} onClick={() => more(500)}>
              {uiText('Load older activity')}
            </button>
          ) : (
            <p className="session-index-note">{uiText('Only recent session activity is available.')}</p>
          ))}
      </div>
    </Dialog>
  )
}

function HistoryFile({ path, detail, patch }: { path: string; detail?: string; patch?: string }) {
  const label = (
    <>
      <span>{path}</span>
      {detail && <small className="muted">{detail}</small>}
    </>
  )
  if (!patch) return <div className="history-file">{label}</div>
  return (
    <details className="history-file">
      <summary>
        {label}
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <pre className="change-sample" tabIndex={0} aria-label={uiText('Full file changes')}>
        {plainDiff(patch)}
      </pre>
    </details>
  )
}
