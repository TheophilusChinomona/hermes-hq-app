import { useEffect, useRef, useState } from 'react'
import { uiText } from '../shared/localization'
import { offersUndo, type SavedJob } from '../shared/jobExtras'
import { useHQ } from '../store'

type State = 'hidden' | 'saved' | 'removing' | 'removed' | 'failed'
function Row({ job, profile, session }: { job: SavedJob; profile: string; session: string }) {
  const [state, change] = useState<State>('hidden')
  const run = useRef(0)
  // The job may have been removed, or finished, since this reply. A failed check still offers Undo.
  useEffect(() => {
    const token = ++run.current
    change('hidden')
    void window.hq.call('jobExtras', { profile, action: 'exists', id: job.id }).then(
      (reply) => { if (token === run.current && offersUndo(reply)) change('saved') },
      () => { if (token === run.current && offersUndo()) change('saved') },
    )
    return () => { run.current++ }
  }, [profile, job.id])
  if (state === 'hidden') return null
  const name = job.name || job.id
  async function undo() {
    if (state === 'removing') return
    const token = ++run.current
    change('removing')
    const next: State = await window.hq.call('jobExtras', { profile, action: 'undo', id: job.id, session })
      .then(() => 'removed' as const, () => 'failed' as const)
    if (token === run.current) change(next)
  }
  return (
    <div className="message-note saved-job" role="status">
      {state === 'removed' ? uiText('Removed “%@”').replace('%@', () => name)
        : state === 'failed' ? uiText('Could not remove “%@”').replace('%@', () => name)
        : uiText('Saved “%@”').replace('%@', () => name)}
      {state !== 'removed' && (
        <button className="link" disabled={state === 'removing'} onClick={() => void undo()}
          aria-label={uiText('Undo saving “%@”').replace('%@', () => name)}>
          {state === 'removing' ? uiText('Removing…') : state === 'failed' ? uiText('Try again') : uiText('Undo')}
        </button>
      )}
    </div>
  )
}

/** Jobs a reply saved without asking first, each with a way to take it back. */
export function SavedJobs({ jobs, chatKey }: { jobs: SavedJob[]; chatKey: string }) {
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const session = useHQ((s) => s.threads[chatKey]?.storedId || s.threads[chatKey]?.sid)
  const usable = useHQ((s) => s.status === 'online' && !s.host?.readOnly && !s.threads[chatKey]?.readonly)
  if (!profile || !session || !usable) return null
  return <>{jobs.map((job) => <Row key={job.id} job={job} profile={profile} session={session} />)}</>
}
