import { absoluteFolder, wholeDisk } from '../shared/folderPath'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useId, useState, type ReactNode } from 'react'
import type { PullStatus } from '../shared/pullStatus'
import { PullMark, pullSummary } from './PullMark'
import { recheckPulls } from '../pullRequests'
import { GitPullRequest, RefreshCw } from 'lucide-react'
import { commentWords, diffLines, mergeTitle, projectRequest } from '../shared/projectRequests'
import { set, useHQ, openOutside } from '../store'
import { confirmRequest, sendRequest } from '../chatRequest'
import { errorText } from '../shared/identity'
import type { Ops } from '../shared/types'
import { Button, Dialog, Feedback, Row, Section, copy, useResource } from './ui'

export function ProjectReview({
  profile,
  project,
  chat,
  folders = [],
  pull,
  failing = false,
  ready = false,
  working = false,
  close,
  trigger,
}: {
  /** Another control that opens this review. */
  trigger?: (open: () => void) => ReactNode
  folders?: string[]
  // The chat's Bot is in the middle of a reply.
  working?: boolean
  // The row's own mark opens this review. Without one, a plain branch button does.
  pull?: PullStatus
  failing?: boolean
  ready?: boolean
  // Opened from a menu: there is no row to click, and closing it ends the review.
  close?: () => void
  profile: string
  project: string
  chat?: { id: string; title?: string | null; git_branch?: string | null }
}) {
  const ids = useId()
  const [folder, choose] = useState<string>()
  const bot = useHQ((s) => s.bots.find((b) => b.id === profile))
  const [open, setOpen] = useState(!!close)
  const [linking, link] = useState(false)
  const show = (on: boolean) => { setOpen(on); if (!on) close?.() }
  const [name, edit] = useState<string>()
  const [busy, save] = useState(false)
  const [failure, fail] = useState('')
  const readonly = useHQ((s) => s.host?.readOnly)
  const data = useResource(
    async () =>
      open
        ? window.hq.call(
            'projectReview',
            chat ? { kind: 'status', profile, id: chat.id } : { kind: 'repo', profile, project },
          )
        : undefined,
    [open, profile, project, chat?.id],
    !!chat,
  )
  // An older answer stays on screen while a new one is read, or when it could not be.
  const stale = !!chat && !!data.value && !!data.error
  const lead = data.value?.items?.[data.value.leadIndex ?? 0]
  const unknown = !!chat && !!data.value && !data.value.manual && (!lead || lead.state === 'unknown')
  const current = data.value?.repository
  const target = folder ?? current?.path ?? project
  const mirror = name ?? (current?.mirror ? current.publicRepo : '') ?? ''
  // Chat info covers the chat these words go to.
  function sending() {
    show(false)
    if (trigger) set({ modal: undefined })
  }
  function ask(words: string, title: string) {
    if (!chat || busy || readonly) return
    confirmRequest({ profile, id: chat.id, title, words, sending })
  }
  function comment(words: string) {
    if (chat && !busy && !readonly) void sendRequest({ profile, id: chat.id, title: '', words, sending })
  }
  async function change(input: Ops['projectReviewChange'][0]) {
    if (busy || readonly) return
    save(true)
    fail('')
    try {
      await window.hq.call('projectReviewChange', input)
      edit(undefined)
      choose(undefined)
      data.reload()
      // The marks and the repository on the project page follow this change.
      recheckPulls(input.kind === 'mark' ? { profile, id: input.id } : undefined)
    } catch (e) {
      fail(errorText(e))
    } finally {
      save(false)
    }
  }
  const label = chat?.title || 'Untitled chat'
  return (
    <>
      {trigger ? (
        trigger(() => show(true))
      ) : close ? null : chat && pull ? (
        <PullMark pull={pull} ready={ready} failing={failing} title={pullSummary(pull)}
          label={'Branch and pull requests: ' + label + ', ' + pullSummary(pull)} open={() => show(true)} />
      ) : chat ? (
        <Button
          plain
          size={15}
          icon={GitPullRequest}
          label={'Branch and pull requests: ' + label}
          onClick={() => show(true)}
        />
      ) : (
        <Row icon={GitPullRequest} action={() => show(true)} detail={uiText("Uses the HQ gateway add-on.")}>
          Linked repository
        </Row>
      )}
      {open && (
        <Dialog
          header
          label={chat ? 'Branch and pull requests' : 'Linked repository'}
          onClose={() => {
            if (!busy) {
              show(false)
              choose(undefined)
              edit(undefined)
              fail('')
            }
          }}
        >
          <div className="dialog-body project-review">
                <Section title={chat ? label : project} action={chat && (
                  <Button plain icon={RefreshCw} size={15} data-page-refresh label={uiText('Refresh pull request')}
                    busy={data.loading && !!data.value} disabled={data.loading || busy} onClick={data.reload} />
                )}>
                  {chat?.git_branch && (
                    <Row action={() => void copy(chat.git_branch!)} detail={chat.git_branch}>
                      {uiText("Copy branch name")}
                    </Row>
                  )}
                  {stale ? <Feedback loading={false} error={uiText('Couldn’t load latest checks and changes.')} reload={data.reload} />
                    : !(chat && data.value) && <Feedback {...data} />}
                  {unknown && <Row>{uiText('No linked repository matched this chat’s branch.')}</Row>}
                  {unknown && !readonly && absoluteFolder(project) && !wholeDisk(project) && (
                    <Row action={() => link(true)}>{uiText('Link repository…')}</Row>
                  )}
                  {failure && <p role="alert">{errorWords(failure)}</p>}
                  {data.value && !chat && (
                    <>
                      <Row
                        detail={
                          current
                            ? [current.path, current.main, current.mirror && 'Published mirror']
                                .filter(Boolean)
                                .join(' · ')
                            : project
                        }
                      >
                        {current ? 'Repository and main branch' : 'Link this project folder'}
                      </Row>
                      {readonly ? (
                        <Row>{current?.publicRepo || 'No publishing target'}</Row>
                      ) : (
                        <>
                          <label>
                            Repository folder
                            <input
                              className="field"
                              list={ids + '-folders'}
                              disabled={busy}
                              value={target}
                              onChange={(e) => choose(e.target.value)}
                            />
                            <datalist id={ids + '-folders'}>
                              {[...new Set([project, ...folders, ...(data.value.folders ?? [])])].map((f) => (
                                <option value={f} key={f} />
                              ))}
                            </datalist>
                          </label>
                          <label>
                            Public repository (optional)
                            <datalist id={ids + '-repos'}>
                              {data.value.destinations?.map((n) => (
                                <option value={n} key={n} />
                              ))}
                            </datalist>
                            <input
                              className="field"
                              disabled={busy}
                              list={ids + '-repos'}
                              value={mirror}
                              placeholder="owner/project"
                              onChange={(e) => edit(e.target.value)}
                            />
                          </label>
                          <p>
                            Hermes detects the main branch in this folder. Leave the public repository blank
                            to use the folder’s origin. Saving a link does not publish code.
                          </p>
                          <button
                            className="primary"
                            disabled={
                              busy ||
                              !target.trim() ||
                              (!!current && name === undefined && folder === undefined)
                            }
                            onClick={() =>
                              void change({
                                kind: 'link',
                                profile,
                                project,
                                folder: target,
                                publicRepo: mirror,
                                before: current,
                              })
                            }
                          >
                            {current ? 'Update link' : 'Link repository'}
                          </button>
                          {current && (
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                void change({
                                  kind: 'unlink',
                                  profile,
                                  project,
                                  publicRepo: '',
                                  before: current,
                                })
                              }
                            >
                              Unlink repository
                            </button>
                          )}
                        </>
                      )}
                    </>
                  )}
                  {data.value && chat && !readonly && (
                    <Row
                      detail={uiText("Changes this chat’s label in HQ. The pull request stays as it is on GitHub.")}
                      action={
                        busy
                          ? undefined
                          : () =>
                              void change({ kind: 'mark', profile, id: chat.id, closed: !data.value?.manual })
                      }
                    >
                      {data.value.manual ? 'Reopen in HQ' : 'Mark closed in HQ'}
                    </Row>
                  )}
                </Section>
                {data.value?.items?.map((item, i) => (
                  <Section key={i} title={item.state}>
                    <Row
                      detail={[item.repo, item.branch, item.base && 'into ' + item.base]
                        .filter(Boolean)
                        .join(' · ')}
                    >
                      {item.title || 'Pull request status'}
                    </Row>
                    {chat && !readonly && bot && (
                      <ReviewRequests
                        item={item}
                        bot={bot.name}
                        manual={!!data.value?.manual}
                        working={working}
                        request={ask}
                      />
                    )}
                    {item.summary && <Row>{item.summary}</Row>}
                    {item.branch && item.branch !== chat?.git_branch && (
                      <Row action={() => void copy(item.branch)} detail={item.branch}>
                        {uiText("Copy branch name")}
                      </Row>
                    )}
                    {item.comments.map((comment, index) => (
                      <Row key={index}>{comment}</Row>
                    ))}
                    {item.url && (
                      <Row action={() => openOutside(item.url!)}>
                        Review comments on GitHub
                      </Row>
                    )}
                    {item.url && (
                      <Row action={() => openOutside(item.url + '/commits')}>
                        {uiText('View commits')}
                      </Row>
                    )}
                    {!!item.checks.length && (
                      <Section title={uiText("Checks")}>
                        {item.checks.map((check, j) => (
                          <Row key={j}>{check}</Row>
                        ))}
                      </Section>
                    )}
                    {!!item.files.length && (
                      <Section title={uiText("Files")}>
                        {(() => {
                          const patchByPath = new Map(item.patches.map((p) => [p.path, p]))
                          return item.files.map((file, j) => {
                            const sep = file.indexOf(' · ')
                            const change =
                              patchByPath.get(file) ?? (sep >= 0 ? patchByPath.get(file.slice(0, sep)) : undefined)
                            return change ? (
                              <ReviewPatch
                                key={j}
                                change={change}
                                bot={bot?.name || profile}
                                request={!readonly && chat ? comment : undefined}
                              />
                            ) : (
                              <Row key={j}>{file}</Row>
                            )
                          })
                        })()}
                      </Section>
                    )}
                  </Section>
                ))}
          </div>
        </Dialog>
      )}
      {linking && <ProjectReview profile={profile} project={project} close={() => { link(false); data.reload() }} />}
    </>
  )
}

type Item = NonNullable<Ops['projectReview'][1]['items']>[number]
function ReviewRequests({
  item,
  bot,
  manual,
  working,
  request,
}: {
  item: Item
  bot: string
  manual: boolean
  working: boolean
  request: (words: string, title: string) => void
}) {
  const { merge, fix } = projectRequest(item, manual)
  return (
    <>
      {fix && <Row action={() => request(fix, uiText('Ask %@ to fix checks').replace('%@', () => bot))}>{uiText('Ask %@ to fix checks…').replace('%@', () => bot)}</Row>}
      {merge && (
        <Row
          detail={
            item.failed
              ? 'Checks are failing.'
              : item.state === 'draft'
                ? 'This is still a draft.'
                : undefined
          }
          action={() => request(merge, mergeTitle(item, bot, working, uiText))}
        >
          {uiText('Ask %@ to merge…').replace('%@', () => bot)}
        </Row>
      )}
    </>
  )
}
function ReviewPatch({
  change,
  bot,
  request,
}: {
  change: Item['patches'][number]
  bot: string
  request?: (text: string) => void
}) {
  const [line, pick] = useState<number>()
  const [note, write] = useState('')
  const [expanded, expand] = useState(false)
  const lines = expanded ? diffLines(change.patch) : []
  const selected = line === undefined ? undefined : lines[line]
  const where = change.path + ':' + selected?.line + (selected?.old ? ' (before change)' : '')
  return (
    <details onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>{change.path}</summary>
      {expanded && (
        <div className="review-diff">
          {lines.map((row, index) =>
            row.line && request ? (
              <button type="button" key={index} aria-pressed={line === index} onClick={() => pick(index)}>
                {row.line} {row.text}
              </button>
            ) : (
              <div key={index}>{row.text}</div>
            ),
          )}
        </div>
      )}
      {change.cut && <small>{uiText("Only part of the change is available.")}</small>}
      {selected && request && (
        <label>
          Comment on {where}
          <textarea className="field" value={note} placeholder={uiText('Ask %@ about this line…').replace('%@', () => bot)} onChange={(e) => write(e.target.value)} />
          <button
            className="secondary"
            disabled={!note.trim()}
            onClick={() => request(commentWords(change.path, selected.line!, selected.text, note))}
          >
            {uiText('Send to %@').replace('%@', () => bot)}
          </button>
        </label>
      )}
    </details>
  )
}
