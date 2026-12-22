import { uiText } from '../shared/localization'
import { windowHidden } from '../windowVisibility'
import { placeTone } from '../icons/catalog'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarClock,
  History,
  Pencil,
  ChevronDown,
  ChevronRight,
  Clock3,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { CronJobRow, CronManageParams } from '../../vendor/hermes/gateway-contract.generated'
import type { Bot } from '../shared/types'
import { errorText } from '../shared/identity'
import { jobDraft } from '../shared/workCapture'
import { inboxPage } from '../shared/inbox'
import { PageActionField } from './PageActionField'
import { navigate, toast, useHQ } from '../store'
import { Button, Dialog, Feedback, Row, useResource, ViewMenu } from './ui'
import { useProfileResults } from './sessionDirectory'
import { JobEditor } from './JobEditor'
import { JobHistory } from './JobHistory'
import { type JobBlueprint, type JobFields, unchangedJob, canUndoJob } from '../shared/jobs'
import {hash} from '../shared/identity'
import { isRemote } from '../shared/availability'
import { jobIssue } from '../shared/jobs'
import './jobs.css'

type Props = {
  bot: Bot
  workspace?: boolean
  protect?: (kind?: 'job') => void
}

const states = ['All', 'Active', 'Paused', 'Completed', 'Error', 'Issues'] as const
type State = (typeof states)[number]

// Only translate unambiguous fixed-time schedules. Hermes retains the original
// expression and computes all run times in the configured scheduling time zone.
function scheduleLabel(value = '') {
  const fields = /^([0-5]?\d) ([01]?\d|2[0-3]) (\*|1) \* (\*|1-5|0,6|[0-7])$/.exec(value)
  if (!fields) return value
  const [, minute, hours, day, weekday] = fields
  if (day === '1' && weekday !== '*') return value
  const weekdays = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
  const cadence =
    day === '1'
      ? 'First of the month'
      : weekday === '*'
        ? 'Daily'
        : weekday === '1-5'
          ? 'Weekdays'
          : weekday === '0,6'
            ? 'Weekends'
            : weekdays[Number(weekday) % 7]
  const hour = Number(hours)
  return cadence + ' at ' + (hour % 12 || 12) + ':' + minute.padStart(2, '0') + (hour < 12 ? ' AM' : ' PM')
}

function status(job: CronJobRow): State {
  // One-shot jobs are disabled after their last run, but can't be resumed.
  if (job.state === 'completed') return 'Completed'
  if (job.state === 'error') return 'Error'
  return job.enabled === false || job.state === 'paused' ? 'Paused' : 'Active'
}

export function Routines(props: Props) {
  return <Jobs key={props.bot.id} {...props} />
}

function BrowseBlueprints({ bot, choose }: { bot: Bot; choose: (blueprint: JobBlueprint) => void }) {
  const catalog = useResource(() => window.hq.call('jobDetails', { profile: bot.id, action: 'catalog' }), [bot.id])
  const blueprints = catalog.value?.blueprints
  if (!blueprints?.length) return null
  return (
    <ViewMenu
      as="span"
      label={bot.name}
      title={uiText("Browse Blueprints")}
      items={blueprints.map((blueprint) => ({ label: blueprint.title, action: () => choose(blueprint) }))}
    />
  )
}

function Jobs({ bot, workspace = false, protect }: Props) {
  const remote = useHQ((s) => isRemote(s.host))
  const [editing, edit] = useState<{ bot: Bot; id?: string; blueprint?: JobBlueprint; preset?: JobFields }>()
  const [busy, wait] = useState(false)
  const [quick, capture] = useState('')
  const [created, remember] = useState<{ job: CronJobRow; revision: string; text: string }>()
  const creation = useRef(0)
  const inbox = useResource(async () => workspace
    ? inboxPage(await window.hq.rpc(bot.id, 'inbox.list', { limit: 200 }), bot.id).unread_count : 0, [workspace, bot.id])
  const reloadInbox = useRef(inbox.reload)
  reloadInbox.current = inbox.reload
  useEffect(() => {
    if (!workspace) return
    const refresh = () => { if (!windowHidden()) reloadInbox.current() }
    const poll = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(poll); window.removeEventListener('focus', refresh) }
  }, [workspace])
  const [history, showHistory] = useState('')
  const [run, confirmRun] = useState('')
  const [combined, combine] = useState(false)
  const [ignored, dismiss] = useState<Record<string, string>>(() => {
    try {
      const data = JSON.parse(localStorage.getItem('hq.jobIssues') || '{}')
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
    } catch {
      return {}
    }
  })
  const bots = useHQ((s) => s.bots)
  const scope = useMemo(
    () => (combined ? bots.filter((b) => !b.members && !b.hidden) : [bot]),
    [combined, bots, bot],
  )
  const scopeProfiles = useMemo(() => scope.map((b) => b.id), [scope])
  const scopeKey = useMemo(() => JSON.stringify(scopeProfiles), [scopeProfiles])
  const botById = useMemo(() => new Map(scope.map((b) => [b.id, b])), [scope])
  const [query, type] = useState('')
  const [filter, select] = useState<State>('All')
  const [error, fail] = useState('')
  const [open, expand] = useState('')
  const [remove, confirm] = useState('')
  const language = useHQ((s) => s.prefs.language)
  const timezone = useHQ((s) => s.prefs.timezone)
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(language || undefined, {
        timeZone: timezone || undefined,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    [language, timezone],
  )
  const time = (value?: string | null) =>
    value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : ''
  const jobErrorsRef = useRef(new Map<string, string>())
  const loadJobs = useCallback(
    async (profile: string) => {
      const owner = botById.get(profile)
      try {
        const res = await window.hq.rpc(profile, 'cron.manage', {
          action: 'list',
          include_disabled: true,
        })
        if (res.success === false || res.error)
          throw new Error(res.error || 'Unable to load scheduled jobs.')
        jobErrorsRef.current.delete(profile)
        const warning =
          res.warning || res.gateway_running === false
            ? (owner?.name || profile) + ' · ' + (res.warning || 'Start the gateway to run jobs.')
            : undefined
        return { jobs: res.jobs ?? [], warning }
      } catch (e) {
        jobErrorsRef.current.set(profile, errorText(e))
        throw e
      }
    },
    [botById],
  )
  const resource = useProfileResults(
    scopeProfiles,
    loadJobs,
    [combined, scopeKey],
    [],
    true,
    { id: 'jobs:' + Number(combined), domain: 'jobs', ttlMs: 15_000 },
  )
  const resourceError = useMemo(() => {
    if (!combined && resource.value?.failures.includes(bot.id))
      return jobErrorsRef.current.get(bot.id) || 'Unable to load scheduled jobs.'
    return undefined
  }, [combined, resource.value, bot.id])
  const warnings = useMemo(() => {
    const out: string[] = []
    const failed: string[] = []
    for (const owner of scope) {
      if (resource.value?.failures.includes(owner.id)) {
        failed.push(owner.name)
        continue
      }
      const entry = resource.value?.results.get(owner.id)
      if (entry?.warning) out.push(entry.warning)
    }
    if (failed.length) out.push('Could not load jobs for ' + failed.join(', ') + '.')
    return out
  }, [scope, resource.value])
  const loadingRef = useRef(resource.pending)
  loadingRef.current = resource.pending
  const reloadRef = useRef(resource.reload)
  reloadRef.current = resource.reload
  useEffect(() => {
    if (editing || busy) return
    let timer: ReturnType<typeof setTimeout>
    const stop = window.hq.listen((ev) => {
      if (ev.kind === 'refresh' && ev.jobs && !loadingRef.current && scope.some((b) => b.id === ev.profile)) {
        clearTimeout(timer)
        timer = setTimeout(() => reloadRef.current(), 400)
      }
    })
    const poll = setInterval(() => {
      if (!windowHidden() && !loadingRef.current) reloadRef.current()
    }, 60000)
    return () => {
      clearInterval(poll)
      clearTimeout(timer)
      stop()
    }
  }, [editing, busy, scopeKey, scope])

  const all = useMemo(
    () =>
      scope.flatMap((owner) =>
        (resource.value?.results.get(owner.id)?.jobs ?? []).map((job) => {
          const key = JSON.stringify([owner.id, job.job_id])
          const rawIssue = jobIssue(job)
          const revision = JSON.stringify([job.last_run_at, job.next_run_at, job.last_status, job.state, hash(rawIssue)])
          const issue = ignored[key] === revision ? '' : rawIssue
          const searchBlob = [
            owner.name,
            owner.id,
            job.name,
            job.job_id,
            job.prompt_preview,
            job.schedule,
            scheduleLabel(job.schedule),
          ]
            .join(' ')
            .toLocaleLowerCase()
          return { owner, job, key, issue, revision, state: status(job), searchBlob }
        }),
      ),
    [scope, resource.value, ignored],
  )
  const search = query.trim().toLocaleLowerCase()
  const jobs = useMemo(
    () =>
      all.filter(
        ({ state, issue, searchBlob }) =>
          (filter === 'All' || (filter === 'Issues' ? issue : state === filter)) &&
          (!search || searchBlob.includes(search)),
      ),
    [all, filter, search],
  )
  const stateCounts = useMemo(() => {
    const counts: Record<State, number> = {
      All: all.length,
      Active: 0,
      Paused: 0,
      Completed: 0,
      Error: 0,
      Issues: 0,
    }
    for (const item of all) {
      counts[item.state]++
      if (item.issue) counts.Issues++
    }
    return counts
  }, [all])
  function resetSelection() {
    expand('')
    confirm('')
    confirmRun('')
    showHistory('')
    fail('')
  }
  async function act(profile: string, params: CronManageParams | { action: 'run'; name: string }) {
    if (busy) return
    wait(true)
    fail('')
    try {
      const current=await window.hq.rpc(profile,'cron.manage',{action:'list',include_disabled:true})
      const before=all.find(r=>r.owner.id===profile&&r.job.job_id===params.name)
      if(!before||current.error||current.success===false)throw Error('Refresh Jobs to check the current schedule.')
      unchangedJob(before.job,current.jobs??[])
      if (params.action === 'run') {
        const result = await window.hq.call('jobDetails', { profile, id: params.name, action: 'run' })
        toast(remote || result.dispatch === 'claimed'
          ? 'Hermes accepted the run. Open history to check the result.'
          : 'Run queued for the next scheduler check.')
      } else {
        const res = await window.hq.rpc(profile, 'cron.manage', params)
        if (res.success === false || res.error)
          throw new Error(res.error || 'Hermes could not save this job.')
        if (res.warning) toast(res.warning)
      }
      resetSelection()
      resource.reload()
    } catch (e) {
      fail(errorText(e))
      confirm('')
      confirmRun('')
    } finally {
      wait(false)
    }
  }
  async function receipt(id: string, fields: JobFields, token: number, text: string) {
    const [detail, list] = await Promise.all([
      window.hq.call('jobDetails', { profile: bot.id, action: 'get', id }),
      window.hq.rpc(bot.id, 'cron.manage', { action: 'list', include_disabled: true }),
    ])
    const rows = list.jobs?.filter(row => row.job_id === id)
    if (token !== creation.current || !detail.revision || !detail.job || detail.job.name !== fields.name ||
        detail.job.prompt !== fields.prompt || list.error || list.success === false || rows?.length !== 1 ||
        !canUndoJob(rows[0])) return
    remember({ job: rows[0], revision: detail.revision, text })
  }
  async function undoCreate() {
    if (!created || busy) return
    wait(true)
    fail('')
    try {
      const id = created.job.job_id
      const [detail, list] = await Promise.all([
        window.hq.call('jobDetails', { profile: bot.id, action: 'get', id }),
        window.hq.rpc(bot.id, 'cron.manage', { action: 'list', include_disabled: true }),
      ])
      const job = unchangedJob(created.job, list.jobs ?? [])
      if (detail.revision !== created.revision || list.error || list.success === false ||
          !canUndoJob(job) || job.next_run_at !== created.job.next_run_at)
        throw Error('The job changed or started running. Check its history before deleting it.')
      const result = await window.hq.rpc(bot.id, 'cron.manage', { action: 'remove', name: id })
      if (result.error || result.success === false) throw Error(result.error || 'Could not undo this job.')
      if (created.text) capture(old => old || created.text)
      toast('Job removed.')
    } catch (error) { fail(errorText(error)) }
    finally { remember(undefined); wait(false); resource.reload() }
  }
  const actions = (
    <button
      className="primary"
      disabled={busy}
      onClick={() => {
        edit({ bot })
        resetSelection()
      }}
    >
      <Plus size={16} />
      {workspace ? uiText("New job") : uiText("Create a routine")}
    </button>
  )
  const form = editing && (
    <JobEditor
      {...editing}
      protect={protect}
      routine={!workspace}
      cancel={() => edit(undefined)}
      onSave={(id, _model, fields) => {
        const token = ++creation.current
        remember(undefined)
        if (workspace && id && fields && editing.bot.id === bot.id)
          void receipt(id, fields, token, editing.preset ? quick : '').catch(() => { /* No undo without a verified receipt. */ })
        if (editing.preset) capture('')
        edit(undefined)
        resetSelection()
        if (!editing.id) {
          type('')
          select('All')
        }
        resource.reload()
      }}
    />
  )

  const searchLabel = workspace ? 'Search jobs' : 'Search routines'
  const searchBox = (
    <label className="search-field">
      <Search size={15} />
      <input
        data-focus
        aria-label={searchLabel}
        type="search"
        placeholder={searchLabel}
        value={query}
        onChange={(e) => {
          type(e.target.value)
          resetSelection()
        }}
      />
      {query && <Button icon={X} label={uiText("Clear search")} plain size={15} onClick={() => type('')} />}
    </label>
  )
  const feedback = (
    <>
      {(!resource.value || resourceError) && (
        <Feedback loading={resource.loading} error={resourceError} reload={resource.reload} />
      )}
      {warnings.map((warning, i) => (
        <p className="hint" key={i}>
          {warning}
        </p>
      ))}
    </>
  )
  const failure = error && (
    <div className="error" role="alert">
      {error}
    </div>
  )
  const rows = jobs.map(({ job, owner, key, issue, revision }) => {
    const id = job.job_id
    const state = status(job)
    const paused = state === 'Paused' || job.enabled===false
    const next = state === 'Active' && time(job.next_run_at)
    const last = time(job.last_run_at)
    const toggle = () => {
      resetSelection()
      expand(open === key ? '' : key)
    }
    return (
      <div key={key} className="job">
        {workspace ? (
          <button className="row job-summary" aria-expanded={open === key} onClick={toggle}>
            <span className="job-title">
              <span className="ellipsis">
                {combined && owner.name + ' · '}
                {job.name || id}
              </span>
              {job.prompt_preview && <small className="ellipsis">{job.prompt_preview}</small>}
            </span>
            <span className="job-schedule" title={job.schedule}>
              {scheduleLabel(job.schedule) || '—'}
            </span>
            <span className="job-next" title={next ? job.next_run_at || undefined : undefined}>
              <span className="sr-only">{uiText("Next run")} </span>
              {next || '—'}
            </span>
            <span className="job-status" data-state={state}>
              {state}
              {issue && state !== 'Error' && (
                <span className="danger" aria-label={uiText("Needs attention")}>
                  !
                </span>
              )}
            </span>
            {open === key ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
        ) : (
          <Row
            icon={Clock3}
            detail={[paused ? state : job.schedule, next && 'Next run ' + next].filter(Boolean).join(' · ')}
            action={toggle}
            right={open === key ? <ChevronDown size={16} /> : undefined}
          >
            {job.name || id}
          </Row>
        )}
        {open === key && (
          <div className="job-details">
            <p>{job.prompt_preview || job.name || id}</p>
            <small>
              {[job.schedule, last && 'Last run ' + last, job.last_status, job.deliver]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {(job.last_error || job.last_fire_error || job.last_delivery_error) && (
              <small className="danger">
                {job.last_error || job.last_fire_error || job.last_delivery_error}
              </small>
            )}
            {issue && (
              <div className="job-template">
                <small className="danger">{issue.startsWith('Overdue') ? issue : uiText("Needs attention")}</small>
                <button
                  className="secondary"
                  onClick={() => {
                    const next = Object.fromEntries([
                      ...Object.entries(ignored)
                        .filter(([k]) => k !== key)
                        .slice(-299),
                      [key, revision],
                    ])
                    dismiss(next)
                    try {
                      localStorage.setItem('hq.jobIssues', JSON.stringify(next))
                    } catch {
                      toast('This dismissal could not be saved on this Mac.')
                    }
                  }}
                >
                  {uiText("Dismiss issue")}
                </button>
              </div>
            )}
            {job.model && (
              <small>
                {uiText("Model ·")} {job.provider && job.provider + ' / '}
                {job.model}
              </small>
            )}
            <div className="job-actions">
              {state !== 'Completed' && (
                <>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      edit({ bot: owner, id })
                      resetSelection()
                    }}
                  >
                    <Pencil size={15} />
                    {uiText("Edit")}
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      confirmRun(key)
                      confirm('')
                    }}
                  >
                    {uiText("Run now")}
                  </button>
                </>
              )}
              {(
                <button
                  className="secondary"
                  disabled={busy}
                  aria-expanded={history === key}
                  onClick={() => showHistory(history === key ? '' : key)}
                >
                  <History size={15} />
                  {uiText("History")}
                </button>
              )}
              {state !== 'Completed' && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void act(owner.id, { action: paused ? 'resume' : 'pause', name: id })}
                >
                  {paused ? <Play size={15} /> : <Pause size={15} />}
                  {paused ? uiText("Resume") : uiText("Pause")}
                </button>
              )}
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  remove === key ? void act(owner.id, { action: 'remove', name: id }) : confirm(key)
                }
              >
                <Trash2 size={15} />
                {remove === key ? uiText("Confirm removal") : uiText("Remove")}
              </button>
            </div>
            {run === key && (
              <div className="job-run" role="group" aria-label={uiText("Run job now")}>
                <p>
                  {uiText("Run")} {job.name || id} once on {owner.name}?{paused ? ' The schedule will stay paused.' : ''}{' '}
                  Results go to {job.deliver || 'the configured destination'}.
                </p>
                <div className="job-actions">
                  <button className="secondary" disabled={busy} onClick={() => confirmRun('')}>
                    {uiText("Cancel")}
                  </button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void act(owner.id, { action: 'run', name: id })}
                  >
                    {uiText("Confirm run")}
                  </button>
                </div>
              </div>
            )}
            {history === key && <JobHistory profile={owner.id} id={id} />}
          </div>
        )}
      </div>
    )
  })
  if (!workspace) {
    return (
      <Dialog
        label={editing ? (editing.id ? uiText("Edit routine") : uiText("Create a routine")) : uiText("Routines")}
        header
        className="routine-dialog"
        footer={!editing && actions}
      >
        <div className="dialog-body">
          {failure}
          {editing ? (
            form
          ) : (
            <>
              {searchBox}
              {feedback}
              {resource.value && (
                <p className="hint">
                  {jobs.length
                    ? bot.name + ' · ' + jobs.length + ' routines'
                    : query
                      ? uiText("No matching routines")
                      : 'No routines for ' + bot.name + ' yet.'}
                </p>
              )}
              {rows}
            </>
          )}
        </div>
      </Dialog>
    )
  }

  return (
    <div className="jobs-workspace">
      {editing ? (
        form
      ) : (
        <>
          <div className="jobs-toolbar">
            <ViewMenu
              label={uiText("Filter jobs")}
              title={filter === 'All' ? uiText("All jobs") : filter}
              items={states.flatMap((state) => {
                const count = stateCounts[state]
                if (!count && state !== 'All' && filter !== state) return []
                return [
                  {
                    label: state === 'All' ? uiText("All jobs") : state,
                    hint: String(count),
                    checked: state === filter,
                    action: () => {
                      select(state)
                      resetSelection()
                    },
                  },
                ]
              })}
            />
            {searchBox}
            <button className="secondary" disabled={busy} onClick={() => navigate('inbox', bot.id)}
              title={'Job deliveries for ' + bot.name}>{uiText("Inbox")}{inbox.value ? ' (' + inbox.value + ')' : ''}</button>
            <button
              className="secondary"
              aria-pressed={combined}
              disabled={busy}
              onClick={() => {
                combine(!combined)
                resetSelection()
                select('All')
              }}
            >
              {uiText("All Bots")}
            </button>
            <Button
              data-page-refresh label={uiText("Refresh jobs")}
              icon={RefreshCw}
              plain
              size={16}
              disabled={busy || resource.loading}
              onClick={() => {
                resetSelection()
                resource.reload()
              }}
            />
            {actions}
          </div>
          {created && <div className="agent-banner" role="status">
            Scheduled “{created.job.name}” for {bot.name}.
            <button className="secondary" disabled={busy} onClick={() => void undoCreate()}>{uiText("Undo")}</button>
            <Button plain icon={X} label={uiText("Dismiss job notice")} onClick={() => remember(undefined)} />
          </div>}
          {feedback}
          {failure}
          {!!jobs.length && (
            <div className="jobs-list box">
              <div className="jobs-heading" aria-hidden="true">
                <span>{uiText("Job")}</span>
                <span>{uiText("Schedule")}</span>
                <span>{uiText("Next run")}</span>
                <span>{uiText("Status")}</span>
              </div>
              {rows}
            </div>
          )}
          {resource.value && !jobs.length && (
            <div className="jobs-empty" role="status">
              <CalendarClock size={28} data-hq-tone={placeTone('jobs')} />
              <h3>
                {all.length
                  ? uiText("No matching jobs")
                  : combined
                    ? uiText("No jobs yet")
                    : 'No jobs for ' + bot.name + ' yet'}
              </h3>
              {all.length ? (
                <button
                  className="secondary"
                  onClick={() => {
                    type('')
                    select('All')
                  }}
                >
                  {uiText("Clear filters")}
                </button>
              ) : (
                <>
                  <p>{uiText("Choose New job to schedule a recurring task.")}</p>
                  {!search && filter === 'All' && !resource.pending && !resource.value.failures.length && (
                    <BrowseBlueprints bot={bot} choose={(blueprint) => edit({ bot, blueprint })} />
                  )}
                </>
              )}
            </div>
          )}
          <PageActionField page="jobs" query={query} search={v => { type(v); resetSelection() }}
            create={busy ? undefined : { label: 'New job, daily at 9 am', limit: 4000, text: quick, write: capture,
              review: () => { resetSelection(); edit({ bot, preset: jobDraft(quick) }) } }} />
        </>
      )}
    </div>
  )
}
