import { useEffect, useRef, useState } from 'react'
import { useJobsBadge } from '../../jobsBadge'
import { errorText } from '../../shared/identity'
import { upcomingJobs } from '../../shared/jobAttention'
import { uiText } from '../../shared/localization'
import type { QuickAction } from '../../shared/quickActions'
import { navigate, useHQ } from '../../store'
import { useProfileResults } from '../sessionDirectory'
import { Feedback } from '../ui'
import { runStep, verifyFavorite } from './launch'
import { loadJobs } from './NeedsJobs'
import { favoriteSize } from './targets'

/** Every visible Bot's next jobs in one list, with what went wrong and a way to run it again. */
export function UpcomingJobs({ a, tick, refresh }: { a: QuickAction; tick: number; refresh: () => void }) {
  const online = useHQ((s) => s.status === 'online')
  const writable = useHQ((s) => s.status === 'online' && !s.host?.readOnly)
  const dismissed = useJobsBadge((s) => s.dismissed)
  const bots = useHQ((s) => s.bots).filter((b) => !b.members && !b.hidden)
  const profiles = bots.map((b) => b.id)
  const { value, pending, reload } = useProfileResults(
    profiles,
    loadJobs,
    ['needs-jobs', profiles],
    [tick],
    online,
  )
  const reloading = useRef(reload)
  reloading.current = reload
  const scope = JSON.stringify(profiles)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const stop = window.hq.listen((event) => {
      if (event.kind !== 'refresh' || !event.jobs || !JSON.parse(scope).includes(event.profile)) return
      clearTimeout(timer)
      timer = setTimeout(() => reloading.current(), 400)
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [scope])
  const [review, ask] = useState('')
  const [running, wait] = useState(false)
  const [info, say] = useState('')
  const busy = useRef(false)
  async function run(profile: string, id: string, name: string) {
    if (busy.current) return
    busy.current = true
    wait(true)
    say('')
    try {
      say(
        await runStep(
          { kind: 'run-job', id, job: profile + '|' + id, bot: profile, jobName: name },
          profile,
          false,
          () => verifyFavorite(a),
        ),
      )
      refresh()
    } catch (e) {
      say(errorText(e))
    } finally {
      busy.current = false
      wait(false)
      ask('')
    }
  }
  if (!online) return <small>{uiText('Reconnect for job status.')}</small>
  const name = (profile: string) => bots.find((b) => b.id === profile)?.name || profile
  const failures = (value?.failures ?? []).filter((id) => profiles.includes(id))
  const rows = upcomingJobs(
    profiles.flatMap((profile) => {
      const jobs = value?.results.get(profile)
      return jobs ? [{ profile, jobs }] : []
    }),
    dismissed,
  )
  const size = favoriteSize(a)
  const limit =
    size === 'small' || size === 'mini' ? 2 : ['tall-card', 'large', 'extra-large'].includes(size) ? 6 : 4
  return (
    <>
      {!rows.length && pending && <Feedback loading error={undefined} />}
      {!rows.length && !pending && !failures.length && <small>{uiText('No scheduled jobs yet.')}</small>}
      {rows.slice(0, limit).map(({ profile, job, running: now, failed, overdue, next }) => {
        const title = job.name || job.job_id
        const key = JSON.stringify([profile, job.job_id, title])
        const issue = failed ? uiText('Last run failed') : overdue ? uiText('Overdue') : ''
        const when = Number.isFinite(next) ? new Date(next).toLocaleString() : job.schedule
        return (
          <div className="qa-job" key={key}>
            <button className="link" onClick={() => navigate('jobs', profile)}>
              {title}
            </button>
            <small className={issue ? 'qa-late' : undefined}>
              {[name(profile), now ? uiText('Running…') : issue, !now && when].filter(Boolean).join(' · ')}
            </small>
            {writable &&
              !now &&
              (review === key ? (
                <div className="qa-buttons">
                  <button className="secondary" disabled={running} onClick={() => ask('')}>
                    {uiText('Cancel')}
                  </button>
                  <button
                    className="primary"
                    disabled={running}
                    onClick={() => void run(profile, job.job_id, title)}
                  >
                    {uiText('Confirm run')}
                  </button>
                </div>
              ) : (
                <button className="link" disabled={running} onClick={() => ask(key)}>
                  {issue ? uiText('Retry') : uiText('Run now')}
                </button>
              ))}
          </div>
        )
      })}
      {rows.length > limit && <small>{uiText('+%@ more').replace('%@', String(rows.length - limit))}</small>}
      {!!failures.length && (
        <small className="qa-late" role="alert">
          {uiText('Could not load jobs for %@.').replace('%@', () => failures.map(name).join(', '))}
        </small>
      )}
      {info && <small role="status">{info}</small>}
      <button className="link" onClick={() => navigate('jobs', rows[0]?.profile || a.bot || 'default')}>
        {uiText('Open Jobs')}
      </button>
    </>
  )
}
