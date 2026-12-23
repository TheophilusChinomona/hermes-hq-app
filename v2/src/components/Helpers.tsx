import { uiText } from '../shared/localization'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Clock3,
  FileText,
  GitFork,
  ListTree,
  Search,
  Square,
  Terminal,
  Wrench,
} from 'lucide-react'
import { get, update, useHQ } from '../store'
import { activeDelay, tailDelay, unsupported, watchActivity } from './activityReads'
import { useChatVisibility } from './useChatVisibility'
import { errorText } from '../shared/identity'
import { liveHelper, reconcileHelpers, type Helper } from '../shared/helpers'
import { failedHelper } from '../shared/activityPill'
import type { Thread } from '../shared/types'
import { Button } from './ui'
import './helpers.css'

const words = {
  running: 'Running',
  queued: 'Queued',
  completed: 'Done',
  interrupted: 'Stopped',
  failed: 'Failed',
  timeout: 'Timed out',
  error: 'Failed',
  inactive: 'No longer active',
}
function elapsed(h: Helper, at: number) {
  const seconds = Math.max(0, Math.floor(((h.end ?? at) - h.start) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return (
    (seconds >= 3600
      ? Math.floor(seconds / 3600) + ':' + two(Math.floor(seconds / 60) % 60)
      : Math.floor(seconds / 60)) +
    ':' +
    two(seconds % 60)
  )
}
function Assignment({ goal }: { goal: string }) {
  const [expanded, setExpanded] = useState(false)
  const long = goal.length > 140 || goal.split('\n').length > 3
  return (
    <>
      <h3 className={long && !expanded ? 'helper-folded' : ''}>{goal}</h3>
      {long && (
        <button className="helper-assignment" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : 'Full assignment'}
        </button>
      )}
    </>
  )
}
function Mark({ h }: { h: Helper }) {
  const Icon =
    h.status === 'completed'
      ? Check
      : h.status === 'queued'
        ? Clock3
        : liveHelper(h)
          ? GitFork
          : h.status === 'failed' || h.status === 'error' || h.status === 'timeout'
            ? CircleAlert
            : Square
  return (
    <span className={'helper-mark ' + h.status}>
      <Icon size={16} />
    </span>
  )
}
function Report({ h }: { h: Helper }) {
  const [all, expand] = useState(false)
  return (
    <>
      {h.summary && <p className="helper-result">{h.summary}</p>}
      {h.steps.length > 0 && (
        <>
          <div className="helper-steps-title">
            <strong>{uiText("Steps")}</strong>
            {h.steps.length > 12 && (
              <button onClick={() => expand(!all)}>{all ? 'Latest 12' : 'Show all ' + h.steps.length}</button>
            )}
          </div>
          <ol>
            {(all ? h.steps : h.steps.slice(-12)).map((s, i) => {
              const Icon = /read|write|edit/.test(s.tool)
                ? FileText
                : /search|find/.test(s.tool)
                  ? Search
                  : /terminal|shell/.test(s.tool)
                    ? Terminal
                    : Wrench
              return (
                <li key={i}>
                  <Icon size={14} />
                  <span>
                    {s.tool.replaceAll('_', ' ')}
                    {s.text && s.tool ? ' · ' : ''}
                    {s.text}
                  </span>
                  <time>{elapsed({ ...h, end: undefined }, s.at)}</time>
                </li>
              )
            })}
          </ol>
        </>
      )}
      {h.files.length > 0 && (
        <details>
          <summary>Files · {h.files.length}</summary>
          {h.files.map((file) => (
            <p key={file}>{file}</p>
          ))}
        </details>
      )}
      {h.output && (
        <details open>
          <summary>{uiText("Output")}</summary>
          <pre>{h.output}</pre>
        </details>
      )}
      {!h.summary && !h.steps.length && !h.output && !h.files.length && <small>{uiText("No steps reported yet.")}</small>}
    </>
  )
}

/** Keep the open chat's helper list current. The shelf reads while it is folded too. */
export function useHelperList(t: Thread, sid: string, threadKey: string, readList: boolean, canRead: () => boolean) {
  const { profile, running } = t
  const live = !!t.helpers?.some(liveHelper)
  const [unavailable, warn] = useState(false)
  useEffect(() => {
    if (!readList) return
    return watchActivity(
      canRead,
      async () => {
        const before = get().threads[threadKey]?.helpers
        const result = await window.hq.rpc(profile, 'subagent.list', { session_id: sid })
        return { before, rows: result.subagents }
      },
      ({ before, rows }) => {
        warn(false)
        update(threadKey, (old) => {
          if (!Array.isArray(rows) || old.profile !== profile || old.sid !== sid ||
              old.helpers !== before || (!old.helpers?.length && !rows.length)) return old
          return { ...old, helpers: reconcileHelpers(old.helpers ?? [], rows, Date.now()) }
        })
        return running || live ? activeDelay : undefined
      },
      (error) => {
        warn(true)
        return (running || live) && !unsupported(error)
      },
      running || live ? 0 : 320,
    ).stop
  }, [threadKey, sid, profile, running, live, readList, canRead])
  return unavailable
}

/** `shelf`: the body of the Activity card, which has its own heading and way back. Otherwise the Inspector's panel. */
export function Helpers({ t, sid, threadKey, shelf=false, initial='', unavailable: listFailed=false }: {
  t: Thread; sid: string; threadKey: string; shelf?: boolean; initial?: string; unavailable?: boolean
}) {
  const panel = !shelf
  const { profile, readonly } = t
  const rows = t.helpers ?? []
  const active = rows.filter(liveHelper)
  const [open, show] = useState(true)
  const [target, choose] = useState(initial)
  const [reports, viewReports] = useState(false)
  const [confirm, ask] = useState(false)
  const [now, tick] = useState(Date.now)
  const toggle = useRef<HTMLButtonElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLElement>(null)
  const current = rows.find((h) => h.id === target)
  const watching = open && current && liveHelper(current) ? current.id : ''
  const live = active.length > 0
  const { visible, covered, canRead } = useChatVisibility(threadKey, panel)
  const online = useHQ(s => s.status === 'online') && !t.cachedAt && !t.error
  // A narrow Inspector covers the chat shelf and takes over its list read.
  const readList = visible && online && panel && covered
  const unavailable = useHelperList(t, sid, threadKey, readList, canRead) || listFailed
  const clock = visible && live && !reports && (!current || liveHelper(current))
  useEffect(() => {
    if (!visible || !open) return
    const unread = (h: Helper) => (reports || h === current) && failedHelper(h) && !h.failureRead
    if (!rows.some(unread)) return
    update(threadKey, (old) => old.sid !== sid || old.profile !== profile || old.helpers !== rows
      ? old
      : { ...old, helpers: rows.map(h => unread(h) ? { ...h, failureRead: true } : h) })
  }, [visible, open, reports, current, rows, threadKey, sid, profile])
  function change(id: string, fn: (h: Helper) => Partial<Helper>) {
    update(threadKey, (old) =>
      old.sid !== sid || old.profile !== profile
        ? old
        : { ...old, helpers: old.helpers?.map((h) => (h.id === id ? { ...h, ...fn(h) } : h)) },
    )
  }
  useEffect(() => {
    if (!clock) return
    tick(Date.now())
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [clock])
  useEffect(() => {
    if (!visible || !online || !watching) return
    return watchActivity(
      canRead,
      () => window.hq.rpc(profile, 'subagent.tail', { session_id: sid, subagent_id: watching }),
      (res) => {
        const output = res.text?.slice(-16384)
        const helper = get().threads[threadKey]?.helpers?.find(h => h.id === watching)
        if (output && helper && liveHelper(helper) && helper.output !== output) change(watching, () => ({ output }))
        return tailDelay
      },
      (error) => !unsupported(error), // Some gateways stream steps without offering an output tail.
    ).stop
  }, [threadKey, sid, profile, watching, visible, online, canRead])
  useEffect(() => {
    if (!rows.length) {
      show(shelf)
      viewReports(false)
    }
    if (!current) {
      choose('')
      ask(false)
    }
  }, [rows.length, current?.id])
  function navigate(id = '', reports = false) {
    const from = target
    ask(false)
    choose(id)
    viewReports(reports)
    const origin = document.activeElement
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement === origin)
        (id || reports ? back.current : shelf
          ? root.current?.querySelector<HTMLElement>('[data-helper="' + CSS.escape(from) + '"]') ?? root.current?.querySelector<HTMLElement>('.helper-row')
          : toggle.current)?.focus()
    })
  }
  function collapse() {
    show(false)
    navigate()
  }
  async function act(h: Helper, stop: boolean) {
    if (h.busy || !liveHelper(h) || readonly) return
    const args = { session_id: sid, subagent_id: h.id }
    const text = h.draft?.trim()
    if (!stop && (!text || h.steer === false)) return
    ask(false)
    change(h.id, () => ({ busy: true, feedback: undefined }))
    try {
      if (stop) {
        const result = await window.hq.rpc(profile, 'subagent.interrupt', args)
        if (!result.found) throw Error('Helper is no longer active.')
      } else {
        const result = await window.hq.rpc(profile, 'subagent.steer', { ...args, text: text! })
        if (result.status !== 'queued') throw Error('Guidance was not accepted.')
      }
      change(h.id, (row) => ({
        busy: false,
        feedback: liveHelper(row) ? (stop ? 'Stop requested.' : 'Guidance queued.') : undefined,
        draft: !stop && row.draft === h.draft ? '' : row.draft,
      }))
    } catch (e) {
      change(h.id, () => ({ busy: false, feedback: errorText(e) }))
    }
  }
  if (!rows.length) return null
  const count = rows.length + ' helper' + (rows.length === 1 ? '' : 's')
  const states = [...new Set(rows.map((h) => words[h.status]))]
    .map((word) => rows.filter((h) => words[h.status] === word).length + ' ' + word.toLowerCase())
    .join(' · ')
  const h = current
  return (
    <section
      ref={root}
      aria-label={panel?'Chat helpers':uiText("Helpers")}
      className={'helpers' + (shelf ? '' : open ? ' panel expanded' : ' panel')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open || e.nativeEvent.isComposing) return
        if (shelf && !confirm && !h && !reports) return
        e.preventDefault()
        if (confirm) {
          ask(false)
          requestAnimationFrame(() => back.current?.focus())
        } else if (h || reports) navigate()
        else collapse()
      }}
    >
      <div className="helper-bar">
        {open && (h || reports) ? (
          <button ref={back} onClick={() => navigate()}>
            <ChevronLeft size={15} />
            All helpers
          </button>
        ) : null}
        {!shelf && (!open || (!h && !reports)) && (
          <button
            ref={toggle}
            aria-expanded={open}
            aria-label={(open ? 'Collapse' : 'Expand') + ' helper activity, ' + count + ', ' + states}
            className="helper-toggle"
            onClick={() => (open ? collapse() : show(true))}
          >
            <GitFork size={16} />
            <strong>{open ? uiText("Activity") : count}</strong>
            <span className="ellipsis">{states}</span>
            {!open && (
              <>
                <span className="helper-preview ellipsis">{(active[0] ?? rows[0]).goal}</span>
                <time>{elapsed(active[0] ?? rows[0], now)}</time>
                <ChevronDown size={15} />
              </>
            )}
          </button>
        )}
        {open && !reports && (
          <button className="helper-reports" onClick={() => navigate('', true)}>
            <ListTree size={15} />
            Reports &amp; Steps
          </button>
        )}
        {!shelf && open && <Button plain icon={ChevronUp} label={uiText("Collapse activity")} size={15} onClick={collapse} />}
      </div>
      {open && (
        <div className="helper-scroll" key={reports ? 'reports' : target}>
          {unavailable && <small role="status">{uiText("Can’t refresh helpers. Showing recent activity.")}</small>}
          {reports ? (
            <>
              <h3>Reports &amp; Steps</h3>
              {rows.map((item) => (
                <article key={item.id}>
                  <button onClick={() => navigate(item.id)}>
                    <Mark h={item} />
                    <strong>{item.goal}</strong>
                    <ChevronRight size={14} />
                  </button>
                  <Report h={item} />
                </article>
              ))}
            </>
          ) : !h ? (
            rows.map((item) => (
              <button className="helper-row" data-helper={item.id} key={item.id} onClick={() => navigate(item.id)}>
                <Mark h={item} />
                <span>
                  <strong>{item.goal}</strong>
                  <small className="ellipsis">
                    {words[item.status]}
                    {item.lastTool ? ' · ' + item.lastTool.replaceAll('_', ' ') : ''}
                    {item.model ? ' · ' + item.model : ''}
                  </small>
                </span>
                <time>{elapsed(item, now)}</time>
                <ChevronRight size={14} />
              </button>
            ))
          ) : (
            <article>
              <div className="helper-status">
                <Mark h={h} />
                <strong>{words[h.status]}</strong>
                <time>{elapsed(h, now)}</time>
                {!readonly && liveHelper(h) && !confirm && (
                  <button className="helper-stop" disabled={h.busy} onClick={() => ask(true)}>
                    <Square size={10} fill="currentColor" />
                    {uiText("Stop")}
                  </button>
                )}
              </div>
              <Assignment goal={h.goal} />
              <small>
                {[h.model, h.tools + ' tool' + (h.tools === 1 ? '' : 's')].filter(Boolean).join(' · ')}
              </small>
              {confirm && liveHelper(h) && (
                <div className="helper-confirm">
                  <strong>{uiText("Stop this helper?")}</strong>
                  <button className="secondary" onClick={() => ask(false)}>
                    {uiText("Cancel")}
                  </button>
                  <button className="helper-stop" onClick={() => void act(h, true)}>
                    {uiText("Confirm stop")}
                  </button>
                </div>
              )}
              {!readonly && ((liveHelper(h) && h.steer !== false) || h.draft) && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void act(h, false)
                  }}
                >
                  <input
                    aria-label={uiText("Steer this helper")}
                    placeholder={uiText("Steer this helper…")}
                    value={h.draft ?? ''}
                    readOnly={!liveHelper(h) || h.steer === false}
                    onChange={(e) => change(h.id, () => ({ draft: e.target.value, feedback: undefined }))}
                  />
                  <button
                    type="submit"
                    aria-label={uiText("Send guidance")}
                    disabled={!liveHelper(h) || h.steer === false || !h.draft?.trim() || h.busy}
                  >
                    <ArrowUp size={17} />
                  </button>
                </form>
              )}
              {h.feedback && <small role="status">{h.feedback}</small>}
              <Report h={h} />
            </article>
          )}
        </div>
      )}
    </section>
  )
}
