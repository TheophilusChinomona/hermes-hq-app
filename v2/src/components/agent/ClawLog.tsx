import { useEffect, useMemo, useState } from 'react'
import { Copy, Search } from 'lucide-react'
import { uiText } from '../../shared/localization'
import { fillWords, wordText } from '../../shared/clawWords'
import type { ClawAction, ClawLog as Log, ClawLogEntry } from '../../shared/clawTools'
import { logLevels, logShown, matchingLog, type LogLevel } from '../../shared/clawLog'
import { Button, Row, Section, copy } from '../ui'
import './clawToolFeed.css'
import './clawLog.css'

type Kept = { profile: string; key: string; query: string; levels: LogLevel[]; cleared: number }
// Exporting leaves the list for its review. Coming back finds the filters as they were.
let left: Kept | undefined
const tones: Record<LogLevel, string> = {
  trace: 'idle',
  debug: 'idle',
  info: 'wait',
  warn: 'warn',
  error: 'bad',
  fatal: 'bad',
}
const words = (key: string, ...values: (string | number)[]) => fillWords(uiText(key), values.map(String))
function moment(at: string) {
  const time = new Date(at)
  return Number.isFinite(time.getTime())
    ? time.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
    : at.slice(-12)
}
function Entry({ entry, open, toggle }: { entry: ClawLogEntry; open: boolean; toggle?: () => void }) {
  const content = (
    <>
      {entry.at && <time>{moment(entry.at)}</time>}
      <span className="claw-feed-body">
        {(entry.source || entry.level) && (
          <span>
            {entry.level && (
              <span className="claw-chip" data-tone={tones[entry.level]}>
                {entry.level}
              </span>
            )}
            {entry.source && <strong>{entry.source}</strong>}
          </span>
        )}
        {toggle ? !open && <code>{entry.text}</code> : <code data-open>{entry.text}</code>}
      </span>
    </>
  )
  if (!toggle) return <div className="claw-feed-row">{content}</div>
  return (
    <div className="claw-log-event">
      <button type="button" className="claw-feed-row" aria-expanded={open} onClick={toggle}>
        {content}
      </button>
      {open && (
        <div className="claw-log-record">
          <pre tabIndex={0}>{entry.raw ?? entry.text}</pre>
          <Button
            plain
            icon={Copy}
            label={uiText('Copy event')}
            onClick={() => void copy(entry.raw ?? entry.text)}
          />
        </div>
      )}
    </div>
  )
}
/** The gateway’s log, or this connection’s events, newest first with a search that stays put. */
export function ClawLog({
  log,
  profile,
  paused,
  hidden,
  save,
}: {
  log: Log
  profile: string
  paused: boolean
  hidden: boolean
  save: (action: ClawAction, values: Record<string, string>) => void
}) {
  const gateway = log.kind === 'gateway'
  const [last] = useState(() => (left?.profile === profile && left.key === log.key ? left : undefined))
  const [query, find] = useState(last?.query ?? '')
  const [levels, choose] = useState<LogLevel[]>(last?.levels ?? [...logLevels])
  const [cleared, clear] = useState(last?.cleared ?? -1)
  const [open, expand] = useState<number>()
  useEffect(() => {
    left = { profile, key: log.key, query, levels, cleared }
  }, [profile, log.key, query, levels, cleared])
  const entries = useMemo(() => log.entries.filter((e) => e.id > cleared), [log.entries, cleared])
  const matches = useMemo(() => matchingLog(entries, query, levels), [entries, query, levels])
  const shown = matches.slice(-logShown).reverse()
  const everything = () => {
    find('')
    choose([...logLevels])
  }
  const name = uiText(gateway ? 'Search logs' : 'Filter events by name or payload…')
  return (
    <div className="claw-feed claw-log" data-kind={log.kind} hidden={hidden}>
      <Section
        title={uiText(gateway ? 'Gateway log' : 'Event log') + ' · ' + matches.length.toLocaleString()}
      >
        <div className="claw-feed-filters">
          <label className="search-field">
            <Search size={15} />
            <input
              type="search"
              aria-label={name}
              placeholder={name}
              value={query}
              maxLength={500}
              onChange={(e) => find(e.target.value)}
            />
          </label>
          {gateway && (
            <div className="claw-log-levels" role="group" aria-label={uiText('Levels')}>
              {logLevels.map((level) => {
                const on = levels.includes(level)
                return (
                  <button
                    key={level}
                    type="button"
                    className="claw-log-level"
                    data-tone={tones[level]}
                    aria-pressed={on}
                    onClick={() => choose(logLevels.filter((l) => (l === level ? !on : levels.includes(l))))}
                  >
                    {level}
                  </button>
                )
              })}
            </div>
          )}
          {log.save && (
            <button
              type="button"
              className="secondary"
              disabled={!matches.length}
              title={words('Export all %@ matching log entries', matches.length.toLocaleString())}
              onClick={() => save(log.save!, { query, levels: levels.join(',') })}
            >
              {words('Export (%@)', matches.length.toLocaleString())}
            </button>
          )}
          {!gateway && (
            <button
              type="button"
              className="secondary"
              disabled={!entries.length}
              onClick={() => {
                clear(entries.at(-1)?.id ?? cleared)
                expand(undefined)
              }}
            >
              {uiText('Clear')}
            </button>
          )}
        </div>
        {(gateway || paused) && (
          <p className="claw-log-note">
            {log.file && <span className="claw-log-file">{words('File: %@', log.file)}</span>}
            {log.warning && <span role="status">{wordText(log.warning)}</span>}
            <span>
              {matches.length > logShown
                ? words(
                    'Showing the newest %1$@ of %2$@ matches. Export includes all matches.',
                    logShown,
                    matches.length.toLocaleString(),
                  )
                : words(
                    paused
                      ? '%1$@ of %2$@ buffered · Paused'
                      : '%1$@ of %2$@ buffered · Updates every 5 seconds',
                    matches.length.toLocaleString(),
                    entries.length.toLocaleString(),
                  )}
            </span>
          </p>
        )}
        {shown.length ? (
          <div className="claw-feed-list" role="log" aria-live="off" tabIndex={0}>
            {shown.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                open={open === entry.id}
                toggle={gateway ? undefined : () => expand(open === entry.id ? undefined : entry.id)}
              />
            ))}
          </div>
        ) : (
          <Row
            detail={
              entries.length
                ? gateway && uiText('Try a different search or include more levels.')
                : uiText(
                    gateway
                      ? 'New entries will appear here, newest first.'
                      : paused
                        ? 'Resume to receive new events.'
                        : 'New gateway events will appear here.',
                  )
            }
            right={
              entries.length > 0 && (
                <button type="button" className="secondary" onClick={everything}>
                  {uiText('Clear filters')}
                </button>
              )
            }
          >
            {uiText(
              entries.length
                ? gateway
                  ? 'No matching log entries'
                  : 'No matching events'
                : gateway
                  ? 'No log entries yet'
                  : 'No events yet',
            )}
          </Row>
        )}
      </Section>
    </div>
  )
}
