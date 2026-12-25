import { useEffect, useMemo } from 'react'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { readPull, usePullMarks, usePullReads } from '../pullRequests'
import { gatewayScope, pairKey } from '../sessionReads'
import { uiText } from '../shared/localization'
import { pullRequestRows, pullRequestSummary, showsMark, type PullRequestStatus } from '../shared/pullRequest'
import type { Thread } from '../shared/types'
import { useHQ } from '../store'
import { ProjectReview } from './ProjectReview'
import { Button, Row } from './ui'
import './pullRequest.css'

const icons = { draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed } as const
const iconOf = (state: string) =>
  Object.hasOwn(icons, state) ? icons[state as keyof typeof icons] : GitPullRequest

/** Where a coding chat's work stands on GitHub, from the same marks as the project page.
 * Read when it opens and after each turn, never without a branch. */
export function usePullRequest(thread: Thread, follow = false): PullRequestStatus | undefined {
  const scope = useHQ((s) => gatewayScope(s.host, s.gatewayTabs?.id))
  const can = useHQ((s) => s.host?.engine !== 'openclaw' && s.status === 'online')
  const { profile, sid } = thread
  const id = thread.storedId || sid
  const on =
    can && !!id && !!thread.repoBranch && !thread.cachedAt && !thread.loading && !profile.startsWith('room:')
  const chat = useMemo(() => ({ profile, id: id ?? '', busy: false }), [profile, id])
  const rows = useMemo(() => [chat], [chat])
  const marks = usePullMarks(scope, on)
  usePullReads(scope, rows, on, chat)
  useEffect(() => {
    if (!on || !follow) return
    // A finished turn may have opened or merged one.
    return window.hq.listen((event) => {
      if (
        event.kind === 'awake' ||
        (event.kind === 'chat' &&
          event.profile === profile &&
          event.sid === sid &&
          event.type === 'message.complete')
      )
        void readPull(scope, chat)
    })
  }, [on, follow, scope, chat, profile, sid])
  const pull = on ? marks[pairKey(chat.profile, chat.id)] : undefined
  // Without the HQ add-on, or away from the gateway, the chat simply says nothing about its code.
  if (!pull || pull.reason === 'unavailable' || pull.reason === 'unsupported') return undefined
  return { lead: { state: pull.state, number: pull.number }, manual: pull.manual, items: pull.items }
}

const chatOf = (thread: Thread) => ({
  id: thread.storedId || thread.sid!,
  title: thread.title,
  git_branch: thread.repoBranch,
})

export function PullRequestMark({ thread }: { thread: Thread }) {
  const status = usePullRequest(thread, true)
  if (!status || !showsMark(status)) return null
  return (
    <ProjectReview
      profile={thread.profile}
      project={thread.cwd ?? ''}
      chat={chatOf(thread)}
      trigger={(open) => (
        <Button
          plain
          className="pull-request-mark"
          data-state={status.lead.state}
          icon={iconOf(status.lead.state)}
          label={uiText('Pull request: %@').replace('%@', () => pullRequestSummary(status))}
          onClick={open}
        />
      )}
    />
  )
}

export function PullRequestFacts({ thread }: { thread: Thread }) {
  const status = usePullRequest(thread)
  if (!status) return null
  return (
    <ProjectReview
      profile={thread.profile}
      project={thread.cwd ?? ''}
      chat={chatOf(thread)}
      trigger={(open) =>
        pullRequestRows(status).map((row, i) => (
          <Row key={i} icon={iconOf(row.state)} detail={row.label} action={open}>
            {uiText(row.title)}
          </Row>
        ))
      }
    />
  )
}
