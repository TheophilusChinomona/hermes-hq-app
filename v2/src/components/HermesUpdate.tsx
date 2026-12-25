import { useEffect, useRef, useState } from 'react'
import {
  Circle,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  CircleX,
  Download,
  Server,
  Terminal,
} from 'lucide-react'
import { callUpdates, hideUpdate, openUpdate, showUpdate, useHermesUpdates } from '../hermesUpdates'
import {
  elapsedWords,
  fillWords,
  normalVersion,
  stepDetail,
  stepTitles,
  updateHeadline,
  updateLine,
  updateVersions,
  type GatewayVersion,
  type HermesUpdateRun,
  type UpdateCommit,
  type UpdateStep,
  type UpdateStepState,
} from '../shared/hermesUpdate'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { CommandOutput } from './CommandOutput'
import { copy, Dialog, Row, Section, Select, Spinner } from './ui'
import '../updates.css'

const stateWords: Record<UpdateStepState, string> = {
  done: 'Done',
  active: 'In progress',
  skipped: 'Not needed',
  failed: 'Failed',
  waiting: 'Waiting',
}
/** The same step list for a Hermes update, an add-on update and a new Cloud agent. */
export function StepList({
  steps,
}: {
  steps: (Omit<UpdateStep, 'id'> & { id: string; title: string; detail?: string })[]
}) {
  return (
    <ol className="step-list">
      {steps.map((step) => {
        const Icon = {
          done: CircleCheck,
          skipped: CircleMinus,
          failed: CircleX,
          waiting: Circle,
          active: Circle,
        }[step.state]
        return (
          <li key={step.id} data-state={step.state}>
            {step.state === 'active' ? <Spinner size={17} /> : <Icon size={17} aria-hidden="true" />}
            <span className="row-body">
              <span>
                {step.title}
                <span className="sr-only"> · {uiText(stateWords[step.state])}</span>
              </span>
              {step.detail && step.state !== 'done' && <small>{step.detail}</small>}
            </span>
            {step.state === 'done' && step.started !== undefined && step.finished !== undefined && (
              <small>{elapsedWords(step.finished - step.started)}</small>
            )}
          </li>
        )
      })}
    </ol>
  )
}
/** Counts while something runs, so "so far" and "up to" stay right between answers. */
export function useNow(active: boolean) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}
export function UpdateSteps({ run }: { run: HermesUpdateRun }) {
  const working = run.phase === 'working'
  const now = useNow(working)
  return (
    <>
      <StepList
        steps={run.steps.map((step) => ({
          ...step,
          title: uiText(stepTitles[step.id]),
          detail: stepDetail(run, step, uiText, now),
        }))}
      />
      {working && run.started !== undefined && (
        <p className="step-elapsed">{fillWords(uiText('%@ so far'), elapsedWords(now - run.started))}</p>
      )}
    </>
  )
}
const shownCommits = 25
export function UpdateChanges({ commits }: { commits: UpdateCommit[] }) {
  const [all, show] = useState(false)
  if (!commits.length) return null
  const rows = all ? commits : commits.slice(0, shownCommits)
  return (
    <Section title={uiText('What’s New')} className="update-changes">
      <ul>
        {rows.map((commit, i) => (
          <li key={commit.sha || i}>{commit.summary}</li>
        ))}
      </ul>
      {rows.length < commits.length && (
        <Row action={() => show(true)}>
          {fillWords(uiText('Show %@ more'), String(commits.length - rows.length))}
        </Row>
      )}
    </Section>
  )
}
const icons = {
  updated: CircleCheck,
  upToDate: CircleCheck,
  cantUpdate: Terminal,
  unchanged: CircleHelp,
  unconfirmed: CircleHelp,
  cancelled: CircleMinus,
  failed: CircleAlert,
}
export function UpdateSummary({ run }: { run: HermesUpdateRun }) {
  const line = updateLine(run, uiText)
  const versions = updateVersions(run)
  const Icon = run.end ? icons[run.end.kind] : Download
  return (
    <div className="update-summary">
      {run.phase === 'checking' || run.phase === 'working' ? (
        <Spinner size={28} />
      ) : (
        <Icon size={28} aria-hidden="true" data-end={run.end?.kind} />
      )}
      <h3 role="status">{updateHeadline(run, uiText)}</h3>
      <small className="update-place">
        <Server size={13} aria-hidden="true" /> {run.name} · {run.address}
      </small>
      {versions && <strong>{versions}</strong>}
      {line && <p>{line}</p>}
    </div>
  )
}

export function HermesUpdateHost() {
  const { runs, shown } = useHermesUpdates()
  const run = runs.find((item) => item.gateway === shown)
  return run ? <UpdateSheet key={run.gateway} run={run} /> : null
}
/** What went wrong, for a report. The output follows it. */
export function updateDetails(run: HermesUpdateRun) {
  return [
    fillWords(uiText('Update Hermes on %@'), run.name),
    updateHeadline(run, uiText),
    updateLine(run, uiText) ?? '',
  ].filter(Boolean)
}
const channels: [string, string][] = [
  ['stable', 'Stable'],
  ['canary', 'Canary'],
  ['main', 'Main'],
]

/** One sheet for updating Hermes, wherever it is opened from. Closing it never stops an update. */
function UpdateSheet({ run }: { run: HermesUpdateRun }) {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [stopping, confirmStop] = useState<string>()
  const [output, showOutput] = useState(false)
  const primary = useRef<HTMLButtonElement>(null)
  const { gateway, phase, end } = run
  async function step(q: Parameters<typeof callUpdates>[0]) {
    if (busy) return
    wait(true)
    fail('')
    try {
      await callUpdates(q)
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    primary.current?.focus()
  }, [phase, run.serial])
  // Work that has changed since the question must be reviewed again.
  useEffect(() => {
    if (stopping && stopping !== run.workRevision) confirmStop(undefined)
  }, [stopping, run.workRevision])
  const again = () => void step({ action: 'check', gateway })
  const details = () => copy([...updateDetails(run), ...run.lines].join('\n'))
  const command = end?.kind === 'cantUpdate' ? end.command : undefined
  const showSteps = run.steps.length > 1
  const showChanges = phase === 'asking' || phase === 'working' || end?.kind === 'updated'
  return (
    <Dialog
      label={uiText('Update Hermes')}
      header
      className="update-sheet"
      onClose={hideUpdate}
      footer={
        <>
          <button className="secondary" onClick={hideUpdate}>
            {uiText(phase === 'asking' ? 'Not Now' : phase === 'ended' ? 'Done' : 'Hide')}
          </button>
          {phase === 'working' && run.canCancel && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void step({ action: 'cancel', gateway })}
            >
              {uiText('Cancel update')}
            </button>
          )}
          {phase === 'working' && run.canForce && !stopping && (
            <button className="secondary" disabled={busy} onClick={() => confirmStop(run.workRevision)}>
              {uiText('Stop work…')}
            </button>
          )}
          {phase === 'asking' && (
            <button
              ref={primary}
              className="primary"
              disabled={busy}
              onClick={() => void step({ action: 'start', gateway })}
            >
              {uiText('Update')}
            </button>
          )}
          {command && (
            <button ref={primary} className="primary" onClick={() => void copy(command)}>
              {uiText('Copy Command')}
            </button>
          )}
          {end?.kind === 'failed' && (
            <>
              <button className="secondary" onClick={() => void details()}>
                {uiText('Copy Details')}
              </button>
              <button ref={primary} className="primary" disabled={busy} onClick={again}>
                {uiText('Try Again')}
              </button>
            </>
          )}
        </>
      }
    >
      <div className="dialog-body">
        <UpdateSummary run={run} />
        {command && <pre className="update-log">{command}</pre>}
        {run.selectable && phase !== 'working' && (
          <Section>
            <Row
              right={
                run.changing ? (
                  <Spinner />
                ) : (
                  <Select
                    label={uiText('Hermes update channel')}
                    disabled={busy}
                    value={run.channel ?? ''}
                    options={[
                      ...(run.channel ? [] : [['', uiText('Choose a channel')] as [string, string]]),
                      ...channels.map(([id, name]): [string, string] => [id, uiText(name)]),
                    ]}
                    change={(channel) => {
                      if (channel && channel !== run.channel)
                        void step({ action: 'channel', gateway, channel })
                    }}
                  />
                )
              }
            >
              {uiText('Update Channel')}
            </Row>
          </Section>
        )}
        {phase === 'asking' && run.workCount > 0 && (
          <p className="hint">
            {run.workCount === 1
              ? uiText('1 active task is running. Hermes waits for it before updating.')
              : fillWords(
                  uiText('%@ active tasks are running. Hermes waits for them before updating.'),
                  String(run.workCount),
                )}
          </p>
        )}
        {showSteps && <UpdateSteps run={run} />}
        {run.work.length > 0 && (
          <Section title={uiText('Active work')}>
            {run.work.slice(0, 12).map((label, i) => (
              <Row key={i}>{label}</Row>
            ))}
            {run.workCount > Math.min(12, run.work.length) && (
              <Row>{uiText('Other tasks are also active.')}</Row>
            )}
          </Section>
        )}
        {stopping && (
          <div className="update-stop" role="group" aria-label={uiText('Stop active work?')}>
            <p>
              {uiText(
                'This can interrupt the listed tasks and lose unfinished work. Hermes will continue updating.',
              )}
            </p>
            <button className="secondary" onClick={() => confirmStop(undefined)}>
              {uiText('Cancel')}
            </button>
            <button
              className="secondary danger"
              disabled={busy}
              onClick={() => {
                confirmStop(undefined)
                void step({ action: 'force', gateway, revision: stopping })
              }}
            >
              {uiText('Stop work')}
            </button>
          </div>
        )}
        {(error || run.error) && (
          <p className="error" role="alert">
            {error || run.error}
          </p>
        )}
        {showChanges && <UpdateChanges commits={run.commits} />}
        {phase === 'ended' && run.lines.length > 0 && (
          <Section>
            <Row action={() => showOutput(!output)}>
              {uiText(output ? 'Hide Update Output' : 'Show Update Output')}
            </Row>
            {output && <CommandOutput title="Update Output" lines={run.lines} />}
          </Section>
        )}
      </div>
    </Dialog>
  )
}

/** Under a gateway's name: its Hermes version and an update that is out, or the update under way. */
export function gatewayUpdate(
  gateway: string,
  versions: Record<string, GatewayVersion>,
  runs: HermesUpdateRun[],
) {
  const run = runs.find(
    (item) => item.gateway === gateway && item.phase !== 'asking' && item.phase !== 'checking',
  )
  const version = versions[gateway]
  if (run) {
    const active = run.steps.find((step) => step.state === 'active')
    return {
      run,
      line:
        run.phase === 'working'
          ? [fillWords(uiText('Updating %@…'), run.name), active && uiText(stepTitles[active.id])]
              .filter(Boolean)
              .join(' ')
          : updateHeadline(run, uiText),
    }
  }
  if (!version) return
  if (version.problem) return { line: uiText(version.problem), available: false, locked: version.locked }
  const available =
    version.available &&
    (version.target
      ? fillWords(uiText('%@ available'), normalVersion(version.target))
      : uiText('Update available'))
  return {
    line: [version.version && 'Hermes ' + normalVersion(version.version), available]
      .filter(Boolean)
      .join(' · '),
    available: !!available,
    locked: version.locked,
  }
}
export function GatewayUpdateButton({
  gateway,
  name,
  update,
  cloud,
}: {
  gateway: string
  name: string
  update: ReturnType<typeof gatewayUpdate>
  /** Nous updates the agents it hosts, so their update is reviewed in Hermes Cloud. */
  cloud?: () => void
}) {
  if (!update || (!update.run && (!update.available || update.locked))) return null
  return update.run ? (
    <button type="button" className="link" onClick={() => showUpdate(gateway)}>
      {uiText('Show update')}
    </button>
  ) : (
    <button
      type="button"
      className="secondary gateway-update"
      aria-label={fillWords(uiText('Update Hermes on %@'), name)}
      onClick={() => (cloud ? cloud() : void openUpdate(gateway))}
    >
      {uiText('Update')}
    </button>
  )
}
