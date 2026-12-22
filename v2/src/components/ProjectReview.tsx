import { uiText } from '../shared/localization'
import { useId, useState } from 'react'
import { GitPullRequest } from 'lucide-react'
import { projectRequest, diffLines } from '../shared/projectRequests'
import { get, selectBot, setDraft, toast, useHQ } from '../store'
import { errorText } from '../shared/identity'
import type { Ops } from '../shared/types'
import { Button, Dialog, Feedback, Row, Section, copy, useResource } from './ui'

export function ProjectReview({
  profile,
  project,
  chat,
  folders = [],
}: {
  folders?: string[]
  profile: string
  project: string
  chat?: { id: string; title?: string | null; git_branch?: string | null }
}) {
  const ids = useId()
  const [folder, choose] = useState<string>()
  const [request, review] = useState('')
  const bot = useHQ((s) => s.bots.find((b) => b.id === profile))
  const [open, show] = useState(false)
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
  )
  const current = data.value?.repository
  const target = folder ?? current?.path ?? project
  const mirror = name ?? (current?.mirror ? current.publicRepo : '') ?? ''
  async function stage() {
    if (!chat || !request || !bot || busy || readonly) return
    save(true)
    try {
      await selectBot(profile, chat.id)
      const { key, threads, recording, host } = get()
      const t = threads[key]
      if (
        !t ||
        t.profile !== profile ||
        t.sid !== chat.id ||
        t.readonly ||
        t.archived ||
        t.error ||
        t.loading ||
        recording ||
        host?.readOnly ||
        t.submitting
      ) {
        toast('Reopen the project chat to check its status before adding a request.')
        return
      }
      if (t.draft || t.files.length || t.links?.length || t.quoted) {
        toast('Your draft is unchanged. Finish it before adding a review request.')
        return
      }
      setDraft(request, key)
      show(false)
      review('')
    } finally {
      save(false)
    }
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
    } catch (e) {
      fail(errorText(e))
    } finally {
      save(false)
    }
  }
  const label = chat?.title || 'Untitled chat'
  return (
    <>
      {chat ? (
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
              if (request) {
                review('')
                return
              }
              show(false)
              choose(undefined)
              edit(undefined)
              fail('')
            }
          }}
        >
          <div className="dialog-body project-review">
            {request ? (
              <Section title={'Review request for ' + (bot?.name || profile)}>
                <p>{request}</p>
                <p>
                  {uiText("Open")} {label} and place this request in the empty composer. Review it there before sending.
                </p>
                <div className="agent-actions">
                  <button className="secondary" disabled={busy} onClick={() => review('')}>
                    {uiText("Cancel")}
                  </button>
                  <button className="primary" disabled={busy || readonly} onClick={() => void stage()}>
                    Add to chat draft
                  </button>
                </div>
              </Section>
            ) : (
              <>
                <Section title={chat ? label : project}>
                  {chat?.git_branch && (
                    <Row action={() => void copy(chat.git_branch!)} detail={chat.git_branch}>
                      {uiText("Copy branch name")}
                    </Row>
                  )}
                  <Feedback {...data} />
                  {failure && <p role="alert">{failure}</p>}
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
                        request={review}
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
                      <Row action={() => void window.hq.call('external', { url: item.url! }).catch(toast)}>
                        Review comments on GitHub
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
                                request={!readonly && chat ? review : undefined}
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
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}

type Item = NonNullable<Ops['projectReview'][1]['items']>[number]
function ReviewRequests({
  item,
  bot,
  manual,
  request,
}: {
  item: Item
  bot: string
  manual: boolean
  request: (text: string) => void
}) {
  const { merge, fix } = projectRequest(item, manual)
  return (
    <>
      {fix && <Row action={() => request(fix)}>{uiText("Ask")} {bot} to fix checks…</Row>}
      {merge && (
        <Row
          detail={
            item.failed
              ? 'Checks are failing.'
              : item.state === 'draft'
                ? 'This is still a draft.'
                : undefined
          }
          action={() => request(merge)}
        >
          {uiText("Ask")} {bot} to merge…
        </Row>
      )}
    </>
  )
}
function ReviewPatch({
  change,
  request,
}: {
  change: Item['patches'][number]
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
          <textarea className="field" value={note} onChange={(e) => write(e.target.value)} />
          <button
            className="secondary"
            disabled={!note.trim()}
            onClick={() => request('Review ' + where + '\n' + note.trim())}
          >
            Review comment
          </button>
        </label>
      )}
    </details>
  )
}
