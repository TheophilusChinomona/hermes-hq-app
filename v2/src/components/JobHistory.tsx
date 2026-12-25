import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ClipboardCopy, Download } from 'lucide-react'
import { selectBot, toast } from '../store'
import { resultFirst } from '../shared/jobSchedule'
import { JobText } from './JobText'
import { copy, Feedback, Spinner, useResource } from './ui'
import { deliveryLabel } from '../shared/jobExtras'
import { useAction } from './agent/Workspace'

// The saved file's own name, as Hermes wrote it.
const outputName = (run: string) => (/\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d$/.exec(run)?.[0] ?? 'output') + '.md'

export function JobHistory({ profile, id }: { profile: string; id: string }) {
  const history = useResource(
    () => window.hq.call('jobDetails', { profile, id, action: 'runs' }),
    [profile, id],
  )
  const [opened, show] = useState<{ profile: string; job: string; id: string; text: string }>()
  const doc = opened?.profile === profile && opened.job === id ? opened : undefined
  const action = useAction()
  return (
    <section aria-label={uiText('Job history')} className="job-history">
      <div className="job-template">
        <strong>{uiText('Run history')}</strong>
        <button
          className="secondary"
          disabled={history.loading}
          onClick={() => {
            show(undefined)
            history.reload()
          }}
        >
          {uiText('Refresh history')}
        </button>
      </div>
      <Feedback {...history} />
      {action.feedback}
      {!history.loading && history.value && !history.value.runs?.length && (
        <small>{uiText('No runs yet.')}</small>
      )}
      {history.value?.runs?.map((run) => (
        <div key={run.id}>
          <small>
            {run.started ? new Date(run.started * 1000).toLocaleString() : uiText('Time unavailable')}
            {run.state && ' · ' + uiText(run.state)}
            {deliveryLabel(run.delivery) && (
              <strong className="job-delivery"> · {uiText(deliveryLabel(run.delivery))}</strong>
            )}
          </small>
          <p>{run.title || run.preview || uiText('Saved result')}</p>
          {run.preview && run.title !== run.preview && <small>{run.preview}</small>}
          {run.session && (
            <button className="secondary" onClick={() => void selectBot(profile, run.id)}>
              {uiText('Open run chat')}
            </button>
          )}
          {run.output && (
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  if (doc?.id === run.id) return show(undefined)
                  const result = await window.hq.call('jobDetails', {
                    profile,
                    id,
                    action: 'output',
                    run: run.id,
                  })
                  show({ profile, job: id, id: run.id, text: resultFirst(result.output || '') })
                })
              }
            >
              {action.busy ? <Spinner /> : doc?.id === run.id ? uiText('Hide output') : uiText('View output')}
            </button>
          )}
          {doc?.id === run.id &&
            (doc.text.trim() ? (
              <>
                <JobText key={run.id} text={doc.text} profile={profile} label={uiText('Saved output')} />
                <div className="job-actions">
                  <button className="secondary" onClick={() => void copy(doc.text)}>
                    <ClipboardCopy size={14} /> {uiText('Copy')}
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      void window.hq
                        .call('export', { name: outputName(run.id), content: doc.text })
                        .catch(toast)
                    }
                  >
                    <Download size={14} /> {uiText('Save…')}
                  </button>
                </div>
              </>
            ) : (
              <small>{uiText('Empty output')}</small>
            ))}
        </div>
      ))}
    </section>
  )
}
