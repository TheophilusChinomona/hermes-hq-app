import { uiText } from '../../shared/localization'
import { CompressionReview } from './CompressionReview'
import { windowHidden } from '../../windowVisibility'
import { useEffect, useState } from 'react'
import {
  Activity as Pulse,
  ArrowLeft,
  Brain,
  FileText,
  FolderOpen,
  GitFork,
  History,
  Layers,
  MessageSquare,
  RefreshCw,
  Square,
  Terminal,
} from 'lucide-react'
import type { Ops, Thread } from '../../shared/types'
import type { FeatureProps } from './AgentHub'
import { get, loadChat, modal, selectBot, set, useHQ } from '../../store'
import { pretty } from '../../shared/agent'
import { isRemote } from '../../shared/availability'
import { Button, Feedback, Row, Section, Select, useResource } from '../ui'
import { Refresh, useAction } from './Workspace'
import { Ongoing } from './Ongoing'
import { effortLabel, effortOptions, ModelTarget } from '../ModelControls'

const count = (v?: number | null) =>
  v == null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
type ActiveProps = FeatureProps & { t: Thread; sid: string }

export function Conversation({ activity, ...props }: FeatureProps & { activity?: boolean }) {
  const { t, bot, leave } = props
  if (!t?.sid || t.readonly || t.error)
    return (
      <div className="agent-empty">
        <MessageSquare size={24} />
        <p>
          {t
            ? 'Choose an available, saved conversation first.'
            : 'Open a conversation with ' + bot.name + ' to see its details.'}
        </p>
        <button className="secondary" onClick={() => leave(() => void selectBot(bot.id))}>
          {uiText("Open main chat")}
        </button>
        <button onClick={() => leave(() => set({ modal: 'sessions', target: bot.id }))}>{uiText("Chat history")}</button>
      </div>
    )
  return activity ? (
    <Activity key={t.sid} {...props} t={t} sid={t.sid} />
  ) : (
    <Session {...props} t={t} sid={t.sid} />
  )
}
function Session({ bot, t, sid, go, leave }: ActiveProps) {
  const profile = bot.id
  const remote = useHQ((s) => isRemote(s.host))
  const key = get().key
  const stats = useResource(
    () => window.hq.rpc(profile, 'session.stats', { session_id: sid }),
    [sid, profile, t.running],
  )
  const detail = useResource(
    () => window.hq.rpc(profile, 'session.context_breakdown', { session_id: sid }),
    [sid, profile, t.running],
  )
  const [checkpoints, show] = useState(false)
  const [compress, toggle] = useState(false)
  const action = useAction()
  const ctx = detail.value,
    s = stats.value
  const used = ctx?.context_used ?? s?.context_tokens
  const max = ctx?.context_max || s?.context_length
  const refresh = () => {
    stats.reload()
    detail.reload()
  }
  const locked = action.busy || t.running || t.submitting || t.loading
  const change = async (q: Ops['sessionChange'][0]) => {
    await window.hq.call('sessionChange', q)
    await loadChat(key, true)
    refresh()
  }
  return (
    <>
      <div className="agent-actions">
        <small>
          {t.title || uiText("Bot Chat")} · {bot.name}
        </small>
        <button className="secondary" onClick={() => go('activity')}>
          <Pulse size={14} />
          {uiText("View activity")}
        </button>
        <Refresh label={uiText("conversation")} refresh={refresh} />
      </div>
      {action.feedback}
      <ModelTarget bot={bot} t={t} action={() => leave(() => modal('model'))} />
      <Section title={uiText("This conversation")}>
        <Row
          icon={Brain}
          right={
            locked ? (
              <small tabIndex={-1} data-setting-focus="Conversation reasoning">{effortLabel(t.reasoning)}</small>
            ) : (
              <Select
                label={uiText("Conversation reasoning")}
                value={t.reasoning || ''}
                options={effortOptions(t.reasoning === 'persistent' ? { persistent_reasoning: true } : undefined).map(([v, , label]) => [v, label])}
                change={(effort) =>
                  void action.run(
                    () => change({ profile, sid, action: 'reasoning', effort }),
                    'Reasoning preference updated for this chat.',
                  )
                }
              />
            )
          }
        >
          {uiText("Reasoning effort")}
        </Row>
        {t.tier && <Row right={<small>{pretty(t.tier)}</small>}>{uiText("Service tier")}</Row>}
        {t.approvalMode && <Row right={<small tabIndex={-1} data-setting-focus="Approvals">{pretty(t.approvalMode)}</small>}>{uiText("Approvals")}</Row>}
        <Row
          icon={FolderOpen}
          detail={t.cwd || uiText("Hermes default")}
          right={
            !remote && (
              <button
                className="secondary"
                disabled={locked}
                onClick={() =>
                  void action.run(async () => {
                    const folders = await window.hq.call('pick', { folder: true })
                    if (!folders.length) return
                    if (folders.length !== 1 || !folders[0].path)
                      throw new Error('Choose exactly one working folder.')
                    await change({ profile, sid, action: 'workspace', directory: folders[0].path })
                  })
                }
              >
                {uiText("Change folder")}
              </button>
            )
          }
        >
          {uiText("Working folder")}
        </Row>
      </Section>
      {t.running && (
        <p className="agent-copy">{uiText("Wait until the reply finishes to change conversation settings.")}</p>
      )}
      <Section
        title={<span tabIndex={-1} data-setting-focus="Context window">{uiText("Context window")}</span>}
        action={
          !remote && <button onClick={() => go('settings', 'model_context_length')}>{uiText("Profile limit")}</button>
        }
      >
        <Feedback {...detail} />
        <Row
          detail={ctx?.context_estimated ? uiText("Estimated by Hermes") : undefined}
          right={
            <small>
              {count(used)} / {count(max)}
            </small>
          }
        >
          {uiText("Tokens in use")}
        </Row>
        {max != null && max > 0 && (
          <div className="context-track">
            <progress value={used || 0} max={max} aria-label={uiText("Context usage")} />
          </div>
        )}
        {ctx?.categories?.map((c) => (
          <Row key={c.id} right={<small>{count(c.tokens)}</small>}>
            {c.label}
          </Row>
        ))}
        {ctx?.context_files?.map((f, i) => (
          <Row
            key={i}
            icon={FileText}
            detail={f.path}
            right={<small>{f.loaded ? count(f.est_tokens) + ' tokens' : f.status}</small>}
          >
            {f.label}
          </Row>
        ))}
        <Row
          icon={Layers}
          detail={uiText("Review a summary plan before compacting earlier turns.")}
          right={
            <button
              className="secondary"
              disabled={locked}
              onClick={() => {
                toggle(!compress)
              }}
            >
              {compress ? uiText("Cancel") : uiText("Compress")}
            </button>
          }
        >
          {uiText("Compress context")}
        </Row>
      </Section>
      {compress && <CompressionReview key={sid} t={t} action={action} done={()=>{toggle(false);refresh()}}/>}
      <Section title={uiText("Token and performance details")}>
        <Feedback {...stats} />
        {s &&
          (
            [
              ['Input', s.input_tokens],
              ['Output', s.output_tokens],
              ['Reasoning', s.reasoning_tokens],
              ['Cache reads', s.cache_read_tokens],
              ['Cache writes', s.cache_write_tokens],
              ['API calls', s.api_calls],
              ['Tokens per second', s.tokens_per_s],
              ['Average latency in seconds', s.avg_latency_s],
              ['Compressions', s.compression_count],
            ] as const
          ).map(([label, n]) => (
            <Row key={label} right={<small>{count(n)}</small>}>
              {label}
            </Row>
          ))}
      </Section>
      <Section>
        <Row icon={History} action={() => show(!checkpoints)}>
          {checkpoints ? uiText("Hide checkpoints") : uiText("View checkpoints")}
        </Row>
      </Section>
      {checkpoints && <Checkpoints sid={sid} profile={profile} />}
    </>
  )
}
function Checkpoints({ profile, sid }: { profile: string; sid: string }) {
  const [hash, choose] = useState('')
  const list = useResource(() => window.hq.rpc(profile, 'rollback.list', { session_id: sid }), [profile, sid])
  const diff = useResource(
    async () => (hash ? window.hq.rpc(profile, 'rollback.diff', { session_id: sid, hash }) : undefined),
    [hash, sid, profile],
  )
  return (
    <>
      <Feedback {...list} />
      {hash ? (
        <div className="agent-form">
          <div className="agent-actions left">
            <button className="secondary" data-page-back onClick={() => choose('')}>
              <ArrowLeft size={14} />
              {uiText("Checkpoints")}
            </button>
          </div>
          <Feedback {...diff} />
          {diff.value && (
            <pre className="agent-pre">
              {diff.value.diff || diff.value.stat || diff.value.rendered || 'No changes reported.'}
            </pre>
          )}
        </div>
      ) : (
        list.value && (
          <Section title={uiText("File checkpoints")}>
            {list.value.checkpoints?.map((c, i) => (
              <Row key={i} action={c.hash ? () => choose(c.hash!) : undefined} detail={c.timestamp}>
                {c.message || c.hash}
              </Row>
            ))}
            {!list.value.checkpoints?.length && (
              <Row>
                {list.value.enabled
                  ? 'No checkpoints in this conversation.'
                  : 'Checkpoints are disabled in this profile.'}
              </Row>
            )}
          </Section>
        )
      )}
    </>
  )
}

function Activity({ bot, sid, t, go }: ActiveProps) {
  const profile = bot.id
  const remote = useHQ((s) => isRemote(s.host))
  const [version, refresh] = useState(0)
  const [target, choose] = useState('')
  const [text, type] = useState('')
  const [stop, confirm] = useState<{ type: 'process' | 'child'; id: string }>()
  const task = useAction()
  const children = useResource(
    () => window.hq.rpc(profile, 'subagent.list', { session_id: sid }),
    [profile, sid, version, t.running],
  )
  const processes = useResource(
    () => window.hq.rpc(profile, 'process.list', { session_id: sid }),
    [profile, sid, version, t.running],
  )
  const control = useResource(
    () => window.hq.rpc(profile, 'session.control.read', { session_id: sid }),
    [profile, sid, version, t.running],
    true,
  )
  const tail = useResource(
    async () =>
      target ? window.hq.rpc(profile, 'subagent.tail', { session_id: sid, subagent_id: target }) : undefined,
    [profile, sid, target, version],
  )
  const c = control.value?.control
  const subs = children.value?.subagents || []
  const failures = children.value?.delegations || []
  const workers = processes.value?.processes || []
  const update = () => refresh((v) => v + 1)
  useEffect(() => {
    if (
      !t.running &&
      !c?.goal &&
      !c?.loop &&
      !c?.heartbeat &&
      !workers.some((x) => x.status === 'running') &&
      !subs.some((x) => x.status === 'running')
    )
      return
    let timer = setTimeout(tick, 10000)
    function tick() {
      if (windowHidden()) timer = setTimeout(tick, 10000)
      else update()
    }
    return () => clearTimeout(timer)
  }, [version, t.running, workers.length, subs.length, c?.revision])
  return (
    <>
      <div className="agent-actions">
        <small>{t.running ? 'Turn in progress' : uiText("Latest activity in this chat")}</small>
        {!remote && (
          <button className="secondary" onClick={() => go('settings', '#delegation')}>
            {uiText("Delegation settings")}
          </button>
        )}
        <Button plain icon={RefreshCw} label={uiText("Refresh activity")} onClick={update} />
      </div>
      {task.feedback}
      {stop && (
        <div className="agent-form">
          <h3>Stop this {stop.type === 'child' ? 'subagent' : 'process'}?</h3>
          <p>Work in progress may be lost. This targets {stop.id}.</p>
          <div className="agent-actions">
            <button className="secondary" disabled={task.busy} onClick={() => confirm(undefined)}>
              {uiText("Cancel")}
            </button>
            <button
              className="primary"
              disabled={task.busy}
              onClick={() =>
                void task.run(async () => {
                  if (stop.type === 'process') {
                    const result = await window.hq.rpc(profile, 'process.kill', {
                      session_id: sid,
                      process_id: stop.id,
                    })
                    if (!['killed', 'already_exited'].includes(result.status))
                      throw new Error('The process could not be stopped.')
                  } else {
                    const result = await window.hq.rpc(profile, 'subagent.interrupt', {
                      session_id: sid,
                      subagent_id: stop.id,
                    })
                    if (!result.found) throw new Error('The subagent is no longer active.')
                  }
                  confirm(undefined)
                  update()
                }, 'Stop requested.')
              }
            >
              {uiText("Confirm stop")}
            </button>
          </div>
        </div>
      )}
      {!c && <Feedback {...control} />}
      {c && <Ongoing profile={profile} sid={sid} current={c} refresh={update} go={go} />}
      <Section title={uiText("Subagents")}>
        <Feedback {...children} />
        {children.value && !subs.length && !failures.length && <Row>{uiText("No subagents in this conversation.")}</Row>}
        {subs.map((x) => (
          <div key={x.subagent_id}>
            <Row
              icon={GitFork}
              action={() => {
                choose(target === x.subagent_id ? '' : x.subagent_id)
                type('')
              }}
              detail={[x.model, x.last_tool, x.tool_count != null ? x.tool_count + ' tool calls' : '']
                .filter(Boolean)
                .join(' · ')}
              right={<small>{x.status}</small>}
            >
              {x.goal || x.subagent_id}
            </Row>
            {target === x.subagent_id && (
              <div className="agent-form">
                <Feedback {...tail} />
                {tail.value && <pre className="agent-pre">{tail.value.text || uiText("No live output yet.")}</pre>}
                {x.accepting_steer && (
                  <textarea
                    aria-label={uiText("Subagent guidance")}
                    className="field"
                    placeholder={uiText("Send guidance")}
                    value={text}
                    onChange={(e) => type(e.target.value)}
                  />
                )}
                <div className="agent-actions">
                  {x.status === 'running' && (
                    <button
                      className="secondary"
                      onClick={() => confirm({ type: 'child', id: x.subagent_id })}
                    >
                      <Square size={13} />
                      {uiText("Stop subagent")}
                    </button>
                  )}
                  {x.accepting_steer && (
                    <button
                      className="primary"
                      disabled={!text.trim() || task.busy}
                      onClick={() =>
                        void task.run(async () => {
                          const r = await window.hq.rpc(profile, 'subagent.steer', {
                            session_id: sid,
                            subagent_id: x.subagent_id,
                            text: text.trim(),
                          })
                          if (r.status !== 'queued')
                            throw new Error('The subagent is no longer accepting guidance.')
                          type('')
                        }, 'Guidance queued.')
                      }
                    >
                      Queue guidance
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
        {failures.map((x, i) => (
          <Row key={i} detail={x.error} right={<small>{x.status}</small>}>
            {x.goal || x.delegation_id}
          </Row>
        ))}
      </Section>
      <Section title={uiText("Processes")}>
        <Feedback {...processes} />
        {processes.value && !workers.length && <Row>{uiText("No processes in this conversation.")}</Row>}
        {workers.map((p) => (
          <Row
            icon={Terminal}
            key={p.session_id}
            detail={[p.status, p.cwd].filter(Boolean).join(' · ')}
            right={
              p.status === 'running' && (
                <button className="secondary" onClick={() => confirm({ type: 'process', id: p.session_id })}>
                  {uiText("Stop process")}
                </button>
              )
            }
          >
            {p.command || p.session_id}
          </Row>
        ))}
      </Section>
    </>
  )
}
