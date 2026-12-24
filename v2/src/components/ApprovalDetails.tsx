import './approvalDetails.css'
import { useState } from 'react'
import { effectLines, placeLines, type ApprovalCard, type ApprovalLine } from '../shared/approvalCard'
import { uiText } from '../shared/localization'

/** Every listed job starts ticked. A changed request starts over with its own list. */
export function useJobChoices(card: ApprovalCard | undefined, review: string) {
  const [saved, save] = useState<{ review: string; off: number[] }>({ review, off: [] })
  const jobs = card?.jobs
  const off = saved.review === review ? saved.off : []
  const include = jobs?.filter((job) => !off.includes(job.index)).map((job) => job.index)
  return {
    jobs,
    include,
    none: !!jobs && !include?.length,
    toggle: (index: number) =>
      save({ review, off: off.includes(index) ? off.filter((i) => i !== index) : [...off, index] }),
  }
}
export function JobChoices({ choices, disabled }: { choices: ReturnType<typeof useJobChoices>; disabled: boolean }) {
  const { jobs, include = [], none, toggle } = choices
  if (!jobs) return null
  return (
    <fieldset className="approval-jobs">
      <legend>{uiText('Jobs to schedule')}</legend>
      {jobs.map((job) => (
        <label key={job.index}>
          <input type="checkbox" checked={include.includes(job.index)} disabled={disabled} onChange={() => toggle(job.index)} />
          <span>{job.index}. {job.name || job.summary}</span>
        </label>
      ))}
      <small role="status">
        {none ? uiText('Select at least one job to allow')
          : uiText('%@ of %@ selected').replace('%@', String(include.length)).replace('%@', String(jobs.length))}
      </small>
    </fieldset>
  )
}

/** The job as Hermes will save it, as prose. A cut is always marked and can be opened. */
export function JobText({ text }: { text: string }) {
  const [open, show] = useState(false)
  const long = text.length > 700 || text.split('\n').length > 9
  return (
    <div className="approval-job">
      <p className={long && !open ? 'clamped' : undefined} tabIndex={0} aria-label={uiText('Request details')}>{text}</p>
      {long && (
        <button type="button" className="link" aria-expanded={open} onClick={() => show(!open)}>
          {open ? uiText('Show less') : uiText('Show All')}
        </button>
      )}
    </div>
  )
}

function Lines({ lines }: { lines: ApprovalLine[] }) {
  return (
    <dl className="approval-lines">
      {lines.map(({ label, text, warn }, i) => (
        <div key={i} className={warn ? 'warn' : undefined}>
          {label && <dt>{label}</dt>}
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  )
}
export function ApprovalFacts({ card }: { card?: ApprovalCard }) {
  const effect = effectLines(card?.effect)
  const place = placeLines(card?.place)
  return (
    <>
      {card?.unclear && (
        <p className="approval-unclear" role="status">
          {uiText('HQ can’t show everything in this request. Review it in Hermes, or deny it here.')}
        </p>
      )}
      {!!effect.length && <Lines lines={effect} />}
      {place && (
        <details className="approval-place">
          <summary className={place.line.warn ? 'warn' : undefined}>{place.line.text}</summary>
          <Lines lines={place.facts} />
        </details>
      )}
    </>
  )
}
export function ApprovalWhy({ card }: { card?: ApprovalCard }) {
  // Rule names arrive in backticks.
  return card?.why ? (
    <p className="approval-why">
      {card.why.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
    </p>
  ) : null
}

/** Always covers every chat from now on, so it takes a second press that says so. */
export function AlwaysNewJobs({ bot, disabled, allow, close }: {
  bot: string; disabled: boolean; allow: () => void; close: () => void
}) {
  return (
    <div className="approval-always" role="group" aria-label={uiText('Always allow new jobs?')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}>
      <strong>{uiText('Always allow new jobs?')}</strong>
      <p>
        {uiText('New jobs from %@ that only message you will be saved without asking, in every chat. Jobs that do anything else, and changes to jobs, still ask.')
          .replace('%@', () => bot)}
      </p>
      <div className="prompt-options">
        <button type="button" className="secondary" autoFocus onClick={close}>{uiText('Cancel')}</button>
        <button type="button" className="secondary danger" disabled={disabled} onClick={allow}>{uiText('Always allow')}</button>
      </div>
    </div>
  )
}
