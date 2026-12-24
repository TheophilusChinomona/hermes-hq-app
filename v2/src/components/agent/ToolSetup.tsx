import { useEffect, useRef, useState } from 'react'
import { Check, ExternalLink, Search } from 'lucide-react'
import { matchWords } from '../../shared/agent'
import { uiText } from '../../shared/localization'
import type { Ops } from '../../shared/types'
import { Feedback, Row, Section, Spinner, useResource } from '../ui'
import { useAction } from './Workspace'

type Models = Ops['toolModels'][1]
type Job = Ops['installTool'][1]

/** A step running on the gateway's computer, followed until it ends. */
export function useToolJob(profile: string, done: () => void) {
  const [job, follow] = useState<Job>()
  const [line, say] = useState('')
  const [error, fail] = useState('')
  const [tries, again] = useState(0)
  const finish = useRef(done)
  finish.current = done
  useEffect(() => {
    if (!job) return
    let live = true
    const timer = setTimeout(async () => {
      try {
        const next = await window.hq.call('toolJob', { profile, ...job })
        if (!live) return
        say(next.line)
        if (next.running) return again((n) => n + 1)
        follow(undefined)
        if (!next.ok) fail(next.line || uiText('This did not finish. Try again.'))
        finish.current()
      } catch (e) {
        if (!live) return
        follow(undefined)
        fail(e instanceof Error ? e.message : String(e))
      }
    }, 2000)
    return () => { live = false; clearTimeout(timer) }
  }, [job, profile, tries])
  return {
    running: !!job,
    start: (next: Job) => { fail(''); say(''); follow(next) },
    feedback: job ? (
      <p role="status" className="hint"><Spinner size={13} /> {line || uiText('Working on the gateway’s computer…')}</p>
    ) : error ? <p role="alert" className="danger agent-banner">{error}</p> : null,
  }
}

export function InstallTool({ profile, name, provider, disabled, done }: {
  profile: string; name: string; provider: string; disabled: boolean; done: () => void
}) {
  const action = useAction()
  const job = useToolJob(profile, done)
  return (
    <>
      <button
        className="primary"
        disabled={disabled || action.busy || job.running}
        onClick={() => void action.run(async () => job.start(await window.hq.call('installTool', { profile, name, provider })))}
      >
        {uiText('Install')}
      </button>
      {job.feedback}
      {action.feedback}
    </>
  )
}

export function ModelChoices({ models, value, disabled, change }: {
  models: Models; value: string; disabled: boolean; change: (id: string) => void
}) {
  const [query, type] = useState('')
  const rows = models.models.filter((m) => matchWords([m.name, m.id, m.about].join(' '), query))
  return (
    <>
      {models.models.length > 8 && (
        <label className="search-field">
          <Search size={15} />
          <input type="search" value={query} aria-label={uiText('Search models')} placeholder={uiText('Search models')} onChange={(e) => type(e.target.value)} />
        </label>
      )}
      <div className="tool-models" role="group" aria-label={uiText('Toolset model')}>
        {rows.map((m) => (
          <button key={m.id} type="button" className="tool-model" aria-pressed={m.id === value} disabled={disabled} onClick={() => change(m.id)}>
            <span>
              <strong>{m.name}{m.id === models.standard && <small> · {uiText('Default')}</small>}</strong>
              {m.about && <small>{m.about}</small>}
            </span>
            {m.id === value && <Check size={15} aria-hidden />}
          </button>
        ))}
      </div>
      {!rows.length && <p className="hint">{uiText('No matching models.')}</p>}
    </>
  )
}

export function KeyPage({ url }: { url: string }) {
  return (
    <button className="link" onClick={() => void window.hq.call('external', { url })}>
      {uiText('Get a key')} <ExternalLink size={12} aria-hidden />
    </button>
  )
}

const state = (value?: boolean) => uiText(value === true ? 'Allowed' : value === false ? 'Not allowed' : 'Unknown')
/** Whether the computer that runs Hermes is ready to be controlled. */
export function ComputerUseReadiness({ profile, locked }: { profile: string; locked: boolean }) {
  const data = useResource(() => window.hq.call('computerUse', { profile }), [profile])
  const action = useAction()
  const job = useToolJob(profile, data.reload)
  const v = data.value
  if (!v && !data.loading && !data.error) return null
  return (
    <Section className="inset-copy" title={uiText('This gateway’s computer')}>
      <Feedback {...data} />
      {v && (
        <>
          <Row
            detail={v.error || [v.version, ...v.problems].filter(Boolean).join(' · ') || undefined}
            right={uiText(!v.supported ? 'Not supported' : !v.installed ? 'Not installed' : v.ready ? 'Ready' : v.ready === false ? 'Needs setup' : 'Unknown')}
          >
            {uiText('Computer use')}
          </Row>
          {v.mac && v.canGrant && (
            <>
              <Row right={state(v.accessibility)}>{uiText('Accessibility')}</Row>
              <Row right={state(v.screenRecording)}>{uiText('Screen Recording')}</Row>
            </>
          )}
          {v.canGrant && v.ready !== true && !locked && (
            <>
              <p className="hint">{uiText('The permission prompt appears on the Mac that runs Hermes. Approve it there.')}</p>
              <button
                className="primary"
                disabled={action.busy || job.running}
                onClick={() => void action.run(async () => job.start(await window.hq.call('grantComputerUse', { profile })))}
              >
                {uiText('Ask for permission')}
              </button>
            </>
          )}
          <button className="secondary" disabled={job.running} onClick={data.reload}>{uiText('Check again')}</button>
        </>
      )}
      {job.feedback}
      {action.feedback}
    </Section>
  )
}
