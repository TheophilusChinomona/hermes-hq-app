import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { uiText } from '../../shared/localization'
import type { ClawAction, ClawFeed, ClawToolEvent } from '../../shared/clawTools'
import { joinEvents, shownEvents, toolNames, type FeedFilter } from '../../shared/clawFeed'
import { Section, Select, Toggle, Row } from '../ui'
import './clawToolFeed.css'

const everything: FeedFilter = { query: '', status: 'all', tool: 'all' }
let left: { id: string; cleared: number; filter: FeedFilter; follow: boolean; open: boolean } | undefined
const words = { running: 'Running', done: 'Done', error: 'Error' }
const tones = { running: 'wait', done: 'good', error: 'bad' }
const clock = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
/** Tool calls from every session as they happen, newest first. */
export function ClawToolFeed({
  feed,
  hidden,
  inspect,
}: {
  feed: ClawFeed
  hidden: boolean
  inspect: (action: ClawAction, runId: string) => void
}) {
  // Opening a run leaves this page. Coming back finds the feed as it was.
  const [last] = useState(() => (left?.id === feed.id ? left : undefined))
  const [arrived, add] = useState<ClawToolEvent[]>([])
  const [cleared, clear] = useState(last?.cleared ?? 0)
  const [filter, choose] = useState(last?.filter ?? everything)
  const [follow, keep] = useState(last?.follow ?? true)
  const [open, expand] = useState(last?.open ?? false)
  useEffect(() => {
    left = { id: feed.id, cleared, filter, follow, open }
  }, [feed.id, cleared, filter, follow, open])
  const list = useRef<HTMLDivElement>(null)
  useEffect(
    () =>
      window.hq.clawLiveListen(({ data }) => {
        if (data.kind === 'tools' && data.feed === feed.id) add((old) => joinEvents(data.events, old))
      }),
    [feed.id],
  )
  const events = useMemo(
    () => joinEvents(feed.events, arrived).filter((e) => e.seq > cleared),
    [feed.events, arrived, cleared],
  )
  const shown = shownEvents(events, filter)
  const newest = shown[0]?.seq
  useLayoutEffect(() => {
    if (follow && list.current) list.current.scrollTop = 0
  }, [newest, follow])
  const tools = toolNames(events)
  return (
    <div className="claw-feed" hidden={hidden}>
      <Section title={uiText('Activity entries') + ' · ' + shown.length}>
        <Row right={<Toggle label={uiText('Auto-follow')} on={follow} change={keep} />}>
          {uiText('Auto-follow')}
        </Row>
        <div className="claw-feed-filters">
          <label className="search-field">
            <Search size={15} />
            <input
              type="search"
              aria-label={uiText('Filter by activity, summary, run, session')}
              placeholder={uiText('Filter by activity, summary, run, session')}
              value={filter.query}
              onChange={(e) => choose({ ...filter, query: e.target.value })}
            />
          </label>
          <Select
            label={uiText('Filter by tool')}
            value={filter.tool}
            options={[
              ['all', uiText('All tools')],
              ...tools.map((name): [string, string] => [name, name]),
              ...(filter.tool === 'all' || tools.includes(filter.tool)
                ? []
                : [[filter.tool, filter.tool] as [string, string]]),
            ]}
            change={(tool) => choose({ ...filter, tool })}
          />
          <Select
            label={uiText('Filter by status')}
            value={filter.status}
            options={[
              ['all', uiText('All statuses')],
              ['running', uiText('Running')],
              ['done', uiText('Done')],
              ['error', uiText('Error')],
            ]}
            change={(status) => choose({ ...filter, status })}
          />
          <button type="button" className="secondary" onClick={() => expand(!open)}>
            {uiText(open ? 'Collapse all' : 'Expand all')}
          </button>
          <button
            type="button"
            className="secondary"
            aria-label={uiText('Clear activity entries')}
            disabled={!events.length}
            onClick={() => {
              clear(events[0]?.seq ?? cleared)
              choose({ ...filter, tool: 'all' })
            }}
          >
            {uiText('Clear log')}
          </button>
        </div>
        {shown.length ? (
          <div className="claw-feed-list" ref={list} role="log" aria-live="off" tabIndex={0}>
            {shown.map((e) => {
              const { inspect: action } = feed
              const content = (
                <>
                  <time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
                  <span className="claw-feed-body">
                    <span>
                      <strong>{e.tool === 'Answer candidate' ? uiText(e.tool) : e.tool}</strong>
                      <small className="muted">{e.who}</small>
                    </span>
                    <code data-open={open || undefined}>{e.detail || uiText('No output preview.')}</code>
                  </span>
                  <span className="claw-chip" data-tone={tones[e.status]}>
                    {uiText(words[e.status])}
                  </span>
                </>
              )
              return action && e.runId ? (
                <button
                  type="button"
                  className="claw-feed-row"
                  key={e.id}
                  title={uiText('Inspect run')}
                  onClick={() => inspect(action, e.runId)}
                >
                  {content}
                </button>
              ) : (
                <div className="claw-feed-row" key={e.id}>
                  {content}
                </div>
              )
            })}
          </div>
        ) : (
          <Row
            right={
              events.length > 0 && (
                <button type="button" className="secondary" onClick={() => choose(everything)}>
                  {uiText('Clear filters')}
                </button>
              )
            }
          >
            {events.length
              ? uiText('No matching activity')
              : uiText('New activity appears here while this view is open.')}
          </Row>
        )}
      </Section>
    </div>
  )
}
