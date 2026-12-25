import { useEffect, useRef, useState } from 'react'
import { navigate, useHQ } from '../../store'
import { useJobsBadge } from '../../jobsBadge'
import { errorText } from '../../shared/identity'
import { needsJobs } from '../../shared/jobAttention'
import { uiText } from '../../shared/localization'
import type { QuickAction } from '../../shared/quickActions'
import { useProfileResults } from '../sessionDirectory'
import { Feedback } from '../ui'
import { runStep, verifyFavorite } from './launch'
import { favoriteSize } from './targets'

const reasons = { failed: 'Last run failed', overdue: 'Overdue', other: 'Needs attention' }

export async function loadJobs(profile: string) {
  const result = await window.hq.rpc(profile, 'cron.manage', { action: 'list', include_disabled: true })
  if (result.success === false || result.error) throw Error(result.error || 'Unable to load scheduled jobs.')
  return result.jobs ?? []
}

/** Failed and overdue jobs of every visible Bot, or of the card's own Bot. */
export function NeedsJobs({ a, tick, refresh }: { a: QuickAction; tick: number; refresh: () => void }) {
  const online = useHQ((s) => s.status === 'online')
  const writable = useHQ((s) => s.status === 'online' && !s.host?.readOnly)
  const dismissed = useJobsBadge((s) => s.dismissed)
  const bots = useHQ((s) => s.bots).filter((b) => !b.members && !b.hidden && (!a.bot || a.bot === b.id))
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
      const step = { kind: 'run-job', id, job: profile + '|' + id, bot: profile, jobName: name }
      say(await runStep(step, profile, false, () => verifyFavorite(a)))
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
  const rows = needsJobs(
    profiles.flatMap((profile) => {
      const jobs = value?.results.get(profile)
      return jobs ? [{ profile, jobs }] : []
    }),
    dismissed,
  )
  const size = favoriteSize(a)
  const limit = size === 'large' || size === 'extra-large' ? 8 : size === 'small' ? 2 : 4
  return (
    <>
      {!rows.length && pending && <Feedback loading error={undefined} />}
      {!rows.length && !pending && !failures.length && <small>{uiText('No failed or overdue jobs.')}</small>}
      {rows.slice(0, limit).map(({ profile, job, reason }) => {
        const title = job.name || job.job_id
        const key = JSON.stringify([profile, job.job_id, title])
        return (
          <div className="qa-job" key={key}>
            <button className="link" onClick={() => navigate('jobs', profile)}>
              {title}
            </button>
            <small className="qa-late">
              {name(profile)} · {uiText(reasons[reason])}
            </small>
            {writable &&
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
                  {uiText('Retry job')}
                </button>
              ))}
          </div>
        )
      })}
      {rows.length > limit && <small>{uiText('+%@ more').replace('%@', String(rows.length - limit))}</small>}
      {!!failures.length && (
        <small className="qa-late" role="alert">
          {uiText('Could not load jobs for %@.').replace('%@', failures.map(name).join(', '))}
        </small>
      )}
      {info && <small role="status">{info}</small>}
      <button className="link" onClick={() => navigate('jobs', rows[0]?.profile || a.bot || 'default')}>
        {uiText('Open Jobs')}
      </button>
    </>
  )
}
