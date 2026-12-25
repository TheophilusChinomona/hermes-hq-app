import { uiText } from '../../shared/localization'
import { FieldDictation } from '../FieldDictation'
import { useEffect, useState, useRef } from 'react'
import {
  Archive,
  ArrowLeft,
  Check,
  Clipboard,
  Copy,
  Undo2,
  MessageCirclePlus,
  PenLine,
  Play,
  Square,
  Trash2,
  UserPlus,
} from 'lucide-react'
import { pretty, type TaskChange, type TaskDetail } from '../../shared/agent'
import { useHQ, toast } from '../../store'
import { modelBadgeName } from '../../shared/header-model'
import { Button, Feedback, Row, Section, Select, Spinner, copy, useResource } from '../ui'
import type { FeatureProps } from './AgentHub'
import { CardCare } from './KanbanCare'
import { CardEvidence, Effort, evidenceData, type Estimates } from './KanbanEvidence'
import { useBoardUpdates } from './KanbanTools'
import { Refresh, useAction } from './Workspace'
import { menuLanes, requestedChange, type CardRequest } from '../../shared/workCapture'

type Props = Pick<FeatureProps, 'protect'> & {
  board: string
  id: string
  profile: string
  back: () => void
  onArchive: (task: TaskDetail) => void
  follow: (id: string) => void
  drop?: CardRequest
  estimates: Estimates
}
const labels: Record<TaskChange['action'], string> = {
  attach: 'Upload evidence',
  delete: 'Delete permanently',
  reclaim: 'Reclaim task',
  requeue: 'Comment and requeue',
  move: 'Move task',
  edit: 'Save task',
  comment: 'Post comment',
  block: 'Block task',
  unblock: 'Unblock task',
  archive: 'Archive task',
  restore: 'Restore task',
  complete: 'Complete task',
  assign: 'Assign task',
}
const date = (n: number) => (n ? new Date(n * 1000).toLocaleString() : undefined)

/** When, who, how it went, which model and where it works. */
function CardFacts({ task, name }: { task: TaskDetail; name: (id: string) => string }) {
  const { createdAt, createdBy, completedAt, failures, model, effort, workspace } = task
  const facts: [string, string | undefined][] = [
    [uiText("Created"), createdAt && date(createdAt)],
    [uiText("Created By"), createdBy && (['user', 'desktop', 'you'].includes(createdBy) ? uiText("You") : name(createdBy))],
    [uiText("Finished"), task.status === 'done' && completedAt ? date(completedAt) : undefined],
    [uiText("Failed Runs in a Row"), failures ? String(failures) : undefined],
    [uiText("Model"), model ? [modelBadgeName(model), effort].filter(Boolean).join(' · ') : uiText("The bot’s own")],
  ].map(([label, value]) => [label as string, value || undefined])
  return (
    <Section title={uiText("Details")}>
      {facts.map(([label, value]) => value && <Row key={label} right={<span className="kanban-fact">{value}</span>}>{label}</Row>)}
      {workspace && (
        <Row detail={<code>{workspace}</code>} right={<Button plain icon={Copy} size={15} label={uiText("Copy Workspace Path")} onClick={() => void copy(workspace)} />}>
          {uiText("Workspace")}
        </Row>
      )}
    </Section>
  )
}

export function RestoreDetails({ lane }: { lane: string }) {
  return (
    <p>
      Return the task to {pretty(lane)} with its result, comments and evidence.
      {lane !== 'done' && ' Dependent tasks may return to To do. Eligible work can start immediately and may incur model or tool charges.'}
    </p>
  )
}

export function Task({ profile, board, id, back, onArchive, protect, follow, estimates, drop }: Props) {
  const scope = { profile, board, id }
  const data = useResource(() => window.hq.call('agentTask', scope), [profile, board, id])
  const bots = useHQ((s) => (s.bots.length ? s.bots : s.localBots))
  const [updated, set] = useState<TaskDetail>()
  const [change, edit] = useState<TaskChange>()
  const action = useAction()
  const task = useBoardUpdates(updated || data.value, !!(change || action.busy || data.loading), () =>
    window.hq.call('agentTask', scope), board,
  )
  useEffect(() => {
    if (change) protect('task')
    return () => protect()
  }, [change, protect])
  const pendingDrop = useRef(drop)
  useEffect(() => {
    if (!task || !pendingDrop.current) return
    const draft = requestedChange(task, pendingDrop.current)
    pendingDrop.current = undefined
    if (draft) edit(draft)
    else toast('This move is unavailable. Check the current stage and dependencies.')
  }, [task])
  if (!task)
    return (
      <>
        <button className="secondary" data-page-back onClick={back}>
          <ArrowLeft size={14} />
          {uiText("Board")}
        </button>
        <Feedback {...data} />
      </>
    )
  const { status, revision, assignee } = task
  const botsList: [string, string][] = [
    ['', 'Unassigned'],
    ...bots.filter((b) => !b.members).map((b) => [b.id, b.name + ' · @' + b.id] as [string, string]),
  ]
  if (assignee && !botsList.some((o) => o[0] === assignee)) botsList.push([assignee, assignee])
  const active = status === 'running'
  const ready = status === 'ready'
  const done = status === 'done'
  const archived = status === 'archived'
  const lanes = (['ready', 'triage', 'todo', 'review'] as const).filter(
    (s) =>
      s !== status &&
      (status !== 'review' || s !== 'todo') &&
      (!active || s !== 'review') &&
      (s !== 'ready' || !task.parents.some((p) => !['done', 'archived'].includes(p.status))),
  )
  function open(draft?: TaskChange) {
    action.reset()
    edit(draft)
  }
  const targets = menuLanes(status)
  const disabled =
    !task.writable ||
    !change ||
    (change.action === 'attach' && !change.data) ||
    ('text' in change && !change.text.trim()) ||
    (change.action === 'assign' && (assignee || '') === change.assignee) ||
    (change.action === 'edit' && (!change.title.trim() || !Number.isSafeInteger(change.priority)))
  function save() {
    if (disabled || !change) return
    void action.run(
      async () => {
        const result = await window.hq.call('agentTask', { ...scope, change })
        edit(undefined)
        if (result.filesLeft) toast('Card deleted. Some evidence could not be removed from the board folder.')
        if (change.action === 'archive') {
          onArchive(result)
          back()
        } else if (change.action === 'delete') back()
        else set(result)
      },
      change.action === 'comment' ? 'Comment added.' : 'Task updated in Hermes.',
    )
  }
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" data-page-back disabled={action.busy} onClick={() => (change ? open() : back())}>
          <ArrowLeft size={14} />
          {change ? uiText("Cancel edit") : uiText("Board")}
        </button>
        <span className="spacer" />
        <code>{id}</code>
        <Button icon={Copy} size={14} plain label={uiText("Copy task title")} onClick={() => void copy(task.title)} />
        <Button icon={Clipboard} size={14} plain label={uiText("Copy task ID")} onClick={() => void copy(id)} />
        {!change && (
          <Refresh
            label={uiText("task")}
            refresh={() => {
              set(undefined)
              data.reload()
              action.reset()
            }}
          />
        )}
      </div>
      {action.feedback}
      <h3 className="agent-heading">{task.title}</h3>
      <p className="agent-note">
        {pretty(status)} · {assignee ? '@' + assignee : uiText("Unassigned")} {uiText("· Priority")} {task.priority}
      </p>
      {(task.skills.length > 0 || task.goalMode) && (
        <p className="agent-note">
          {[task.goalMode && 'Goal mode', ...task.skills].filter(Boolean).join(' · ')}
        </p>
      )}
      {change ? (
        <div className="agent-form">
          <h3>{labels[change.action]}</h3>
          {change.action === 'attach' ? (
            <>
              <label>
                {uiText("File or image")}
                <input
                  type="file"
                  className="field"
                  disabled={action.busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    edit({ ...change, name: '', data: '' })
                    if (file)
                      void action.run(async () =>
                        edit({ ...change, name: file.name, data: await evidenceData(file) }),
                      )
                  }}
                />
              </label>
              <p>{uiText("Up to 25 MB. Anyone with access to this board can read the file.")}</p>
            </>
          ) : change.action === 'restore' ? (
            <RestoreDetails lane={change.lane} />
          ) : change.action === 'delete' ? (
            <p>{archived ? uiText("This permanently removes the archived card, its evidence, comments, links and run history.") : <>
              {uiText("“%@” is deleted for every bot and device. This can’t be undone.").replace('%@', () => task.title)}
              {!done && ' ' + uiText("Tasks that wait for it may start. Model and tool charges may apply.")}
            </>}</p>
          ) : change.action === 'move' ? (
            <>
              <Select
                label={uiText("Move to stage")}
                value={change.lane}
                change={(v) => edit({ ...change, lane: v as typeof change.lane })}
                options={lanes.map((l) => [l, pretty(l)])}
              />
              {active && <p>{uiText("This stops the running worker.")}</p>}
              {['ready', 'review'].includes(change.lane) && (
                <p>{uiText("Hermes can dispatch this card immediately. Model and tool charges may apply.")}</p>
              )}
            </>
          ) : change.action === 'edit' ? (
            <>
              <label>
                {uiText("Title")}
                <input
                  className="field"
                  value={change.title}
                  maxLength={240}
                  onChange={(e) => edit({ ...change, title: e.target.value })}
                  autoFocus
                />
              </label>
              <label>
                {uiText("Description")}
                <textarea
                  className="field"
                  value={change.body}
                  rows={5}
                  maxLength={32000}
                  onChange={(e) => edit({ ...change, body: e.target.value })}
                />
              </label>
              <label>
                {uiText("Priority")}
                <input
                  type="number"
                  step="1"
                  className="field"
                  value={Number.isNaN(change.priority) ? '' : change.priority}
                  onChange={(e) => edit({ ...change, priority: e.target.valueAsNumber })}
                />
              </label>
            </>
          ) : change.action === 'assign' ? (
            <>
              <Select
                value={change.assignee}
                label={uiText("Task assignee")}
                options={botsList}
                change={(assignee) => edit({ ...change, assignee })}
              />
              <p>
                {active
                  ? uiText("This stops the running worker. The Bot you choose starts the task again. Model and tool charges may apply.")
                  : ready
                  ? 'A ready task can be picked up as soon as you assign it.'
                  : 'Changing the assignee keeps the task’s current status.'}
              </p>
            </>
          ) : 'text' in change ? (
            <label>
              {change.action === 'comment' ? uiText("Comment") : change.action === 'complete' ? uiText("Result") : uiText("Reason")}
              <textarea
                className="field"
                value={change.text}
                rows={5}
                autoFocus
                maxLength={16000}
                onChange={(e) => edit({ ...change, text: e.target.value })}
              />
            </label>
          ) : (
            <p>
              {change.action === 'archive'
                ? done
                  ? 'This hides the completed task from the active board.'
                  : 'This removes the task from the active board. Hermes may release its workspace and start dependent tasks. Model and tool charges may apply.'
                : 'Hermes can immediately dispatch this task to a worker. Model and tool charges may apply.'}
            </p>
          )}
          {change.action === 'comment' && <FieldDictation key={JSON.stringify(scope)} profile={profile}
            disabled={!!action.busy} append={text => edit(old => old?.action === 'comment'
              ? { ...old, text: [old.text, text].filter(Boolean).join(' ').slice(0, 16000) } : old)} />}
          {change.action === 'reclaim' && (
            <p>
              This stops the running worker, releases its claim and makes the task eligible for another run.
            </p>
          )}
          {change.action === 'requeue' && (
            <p>
              Hermes will post the comment and return this card for another run. Model and tool charges may
              apply.
            </p>
          )}
          {active && ['block', 'complete', 'delete'].includes(change.action) && <p>{uiText("A Bot is working on this now. Hermes takes the task away from it.")}</p>}
          {change.action === 'complete' && <p>{uiText("Completing this task can make dependent work ready to run.")}</p>}
          <div className="agent-actions">
            <button className="secondary" disabled={action.busy} onClick={() => open()}>
              {uiText("Cancel")}
            </button>
            <button className="primary" disabled={action.busy || disabled} onClick={save}>
              {action.busy ? <Spinner /> : labels[change.action]}
            </button>
          </div>
        </div>
      ) : (
        <>
          <CardCare task={task} bot={bots.find((b) => b.id === assignee)}
            unblock={task.writable ? () => open({ action: 'unblock', revision }) : undefined}
            reclaim={task.writable && active ? () => open({ action: 'reclaim', revision, text: '' }) : undefined}
            assign={task.writable ? () => open({ action: 'assign', revision, assignee: '' }) : undefined} />
          {task.body && <p className="task-text">{task.body}</p>}
          {task.result && (
            <div className="agent-form">
              <h3>{uiText("Result")}</h3>
              <p>{task.result}</p>
            </div>
          )}
          {!task.writable && <p className="agent-note">{uiText("This board is read only.")}</p>}
          {task.writable && archived && (
            <div className="agent-actions left">
              {task.restoreLane && (
                <button
                  className="secondary"
                  onClick={() => open({ action: 'restore', revision, lane: task.restoreLane! })}
                >
                  <Undo2 size={14} />
                  Restore to {pretty(task.restoreLane)}
                </button>
              )}
              <button className="secondary danger" onClick={() => open({ action: 'delete', revision })}>
                {uiText("Delete task")}
              </button>
            </div>
          )}
          {task.writable && !archived && (
            <div className="agent-actions left">
              <button className="secondary" onClick={() => open({ action: 'comment', revision, text: '' })}>
                <MessageCirclePlus size={14} />
                {uiText("Comment")}
              </button>
              {!active && task.editable && (
                <button
                  className="secondary"
                  onClick={() =>
                    open({
                      action: 'edit',
                      revision,
                      title: task.title,
                      body: task.body || '',
                      priority: task.priority,
                    })
                  }
                >
                  <PenLine size={14} />
                  {uiText("Edit task")}
                </button>
              )}
              {!done && (
                <button
                  className="secondary"
                  onClick={() => open({ action: 'assign', revision, assignee: assignee || '' })}
                >
                  <UserPlus size={14} />
                  {uiText("Assign")}
                </button>
              )}
              {status === 'scheduled' && (
                <button className="secondary" onClick={() => open({ action: 'unblock', revision })}>
                  <Play size={14} />
                  {uiText("Unblock")}
                </button>
              )}
              {targets.includes('blocked') && (
                <button className="secondary" onClick={() => open({ action: 'block', revision, text: '' })}>
                  <Square size={14} />
                  {uiText("Block")}
                </button>
              )}
              {targets.includes('done') && (
                <button
                  className="secondary"
                  onClick={() => open({ action: 'complete', revision, text: '' })}
                >
                  <Check size={14} />
                  {uiText("Complete")}
                </button>
              )}
              {['done', 'blocked', 'scheduled', 'review', 'ready', 'triage', 'todo'].includes(status) && (
                <button className="secondary" onClick={() => open({ action: 'archive', revision, from: status })}>
                  <Archive size={14} />
                  {uiText("Archive")}
                </button>
              )}
              <button
                className="secondary"
                onClick={() => open({ action: 'attach', revision, name: '', data: '' })}
              >
                {uiText("Attach evidence")}
              </button>
              {active && (
                <button className="secondary" onClick={() => open({ action: 'reclaim', revision, text: '' })}>
                  {uiText("Reclaim")}
                </button>
              )}
              {lanes.length > 0 && (
                <button
                  className="secondary"
                  onClick={() => open({ action: 'move', revision, lane: lanes[0] })}
                >
                  {uiText("Move")}
                </button>
              )}
              {!active && !ready && lanes.includes('ready') && (
                <button
                  className="secondary"
                  onClick={() => open({ action: 'requeue', revision, text: '' })}
                >
                  {uiText("Requeue with comment")}
                </button>
              )}
              <button className="secondary danger" onClick={() => open({ action: 'delete', revision, from: status })}>
                <Trash2 size={14} />
                {uiText("Delete task")}
              </button>
            </div>
          )}
          {!archived && (
            <Effort
              key={JSON.stringify([task.title, task.body])}
              scope={scope}
              task={task}
              estimates={estimates}
            />
          )}
          <CardEvidence scope={scope} task={task} follow={follow} />
          <CardFacts task={task} name={(id) => bots.find((b) => b.id === id)?.name || id} />
          <Section title={uiText("Comments")}>
            {!task.comments.length && <Row>{uiText("No comments yet.")}</Row>}
            {task.comments
              .slice()
              .reverse()
              .map((c) => (
                <Row key={c.id} detail={c.body}>
                  {['desktop', 'user', 'dashboard'].includes(c.author) ? uiText("You") : c.author} · {date(c.at)}
                </Row>
              ))}
          </Section>
          <Section title={uiText("Run history")}>
            {!task.runs.length && <Row>{uiText("No runs yet.")}</Row>}
            {task.runs
              .slice()
              .reverse()
              .map((r) => (
                <Row key={r.id} detail={r.summary}>
                  {[r.profile, pretty(r.status), date(r.at)].filter(Boolean).join(' · ')}
                </Row>
              ))}
          </Section>
        </>
      )}
    </>
  )
}
