import { computerWords } from '../../computerText'
import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { websiteOrigin } from '../../shared/vault'
import type { ManagerJob, ManagerQuery, ManagerResponse } from '../../../electron/onePassword'
import { Row, Section, Toggle } from '../ui'
import { useAction } from './Workspace'
type Status = NonNullable<ManagerResponse['status']>
type Step = 'allow' | 'password' | 'move' | 'disconnect'
export function OnePassword({
  profile,
  status,
  prompt,
  moveOrigin,
  close,
}: {
  profile: string
  moveOrigin?: string
  prompt?: { frame: string; origin?: string; finish: (ticket: string) => void }
  status: Status
  close: () => void
}) {
  const action = useAction()
  const [step, setStep] = useState<Step | undefined>(moveOrigin ? 'move' : prompt ? (prompt.origin ? 'move' : 'allow') : undefined)
  const [job, setJob] = useState<ManagerJob>()
  const [review, ask] = useState(false)
  const [selected, pick] = useState<string[]>([])
  const [create, make] = useState(false)
  const [movePrivate, moveAll] = useState(false)
  const [origin, site] = useState(moveOrigin ?? prompt?.origin ?? '')
  const [removed, disconnected] = useState(false)
  const [tick, cycle] = useState(0)
  const password = useRef<HTMLInputElement>(null)
  const active = useRef({ live: true, ticket: '' })
  const exact = websiteOrigin(origin.trim())
  const { revision } = status
  useEffect(() => {
    const current = active.current
    current.live = true
    return () => {
      current.live = false
      if (current.ticket)
        void window.hq
          .call('onePassword', { profile, action: 'close', ticket: current.ticket })
          .catch(() => {})
    }
  }, [profile])
  const run = (q: ManagerQuery) =>
    action.run(async () => {
      const result = await window.hq.call('onePassword', prompt ? { ...q, frame: prompt.frame } : q)
      const current = active.current
      if (!current.live) {
        if (result.job)
          void window.hq
            .call('onePassword', { profile, action: 'close', ticket: result.job.ticket })
            .catch(() => {})
        return
      }
      current.ticket = result.job?.ticket || ''
      if (q.action === 'disconnect') disconnected(true)
      if (job?.revision !== result.job?.revision) {
        pick([])
        make(false)
        moveAll(false)
        ask(false)
      }
      setJob(result.job)
      cycle((c) => c + 1)
    })
  const waiting = job && ['waiting', 'making', 'moving'].includes(job.state)
  useEffect(() => {
    if (!waiting || !job || action.busy || action.error) return
    const timer = setTimeout(() => void run({ profile, action: 'poll', ticket: job.ticket }), 1750)
    return () => clearTimeout(timer)
  }, [waiting, job, action.busy, tick, action.error])
  function start() {
    const secret = password.current?.value
    if (password.current) password.current.value = ''
    if (step === 'disconnect') void run({ profile, action: 'disconnect', revision })
    else if (step === 'move')
      void run({ profile, action: 'find', revision, password: secret || '', origin: exact || '' })
    else void run({ profile, action: 'start', revision, password: step === 'password' ? secret : undefined })
  }
  const finish = job?.state === 'done' || job?.state === 'failed' || removed
  return (
    <Section title="1Password access">
      <fieldset className="agent-form" disabled={action.busy}>
        {action.feedback}
        {removed ? (
          <p role="status">{uiText("The gateway removed its saved 1Password access.")}</p>
        ) : !job ? (
          <>
            <p>
              {status.connected
                ? 'Current access covers ' +
                  (status.vaults.join(', ') || 'externally authorized vaults') +
                  ' for ' +
                  status.bots +
                  ' Bots.'
                : 'Approve access in 1Password on the gateway computer. You’ll choose the vaults before saving access.'}
            </p>
            {!step ? (
              <>
                {status.connected && !status.ours ? (
                  <p>{uiText("An administrator manages this connection.")}</p>
                ) : (
                  <>
                    <button className="secondary" onClick={() => setStep('allow')}>
                      {status.connected ? 'Change vaults' : 'Allow in 1Password'}
                    </button>
                    {status.password && (
                      <button className="secondary" onClick={() => setStep('password')}>
                        Sign in with account password
                      </button>
                    )}
                    {status.connected && status.move && status.password && (
                      <button className="secondary" onClick={() => setStep('move')}>
                        Move one login
                      </button>
                    )}
                    {status.ours && status.connected && (
                      <button className="secondary" onClick={() => setStep('disconnect')}>
                        Disconnect 1Password
                      </button>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                {step === 'disconnect' ? (
                  <p>
                    Remove the read-only key from this gateway? All {status.bots} connected Bots will lose
                    this access. Previously moved logins stay where they are.
                  </p>
                ) : (
                  <>
                    {step === 'move' && (
                      <label>
                        {uiText("Website")}
                        <input
                          className="field"
                          readOnly={!!prompt || !!moveOrigin}
                          value={origin}
                          onChange={(e) => site(e.target.value)}
                          placeholder="https://example.com"
                        />
                      </label>
                    )}
                    {step !== 'allow' ? (
                      <>
                        <p>
                          HQ Bot sends the account password to the gateway for this request. Only continue if
                          you trust the gateway.
                        </p>
                        <label>
                          Account password
                          <input className="field" type="password" autoComplete="off" ref={password} />
                        </label>
                      </>
                    ) : (
                      <p>
                        Click Allow in 1Password on the computer running Hermes. Any saved grant can give
                        other Bots on this gateway access, including Bots besides @{profile}.
                      </p>
                    )}
                  </>
                )}
                <button className="primary" disabled={step === 'move' && !exact} onClick={start}>
                  {step === 'disconnect'
                    ? 'Confirm disconnect'
                    : step === 'move'
                      ? 'Find matching logins'
                      : 'Request access'}
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    if (prompt) return close()
                    setStep(undefined)
                    action.reset()
                  }}
                >
                  {uiText("Back")}
                </button>
              </>
            )}
          </>
        ) : waiting ? (
          <>
            <p role="status">
              {job.state === 'moving'
                ? job.total
                  ? 'Moving logins to Main · ' + job.moved + ' of ' + job.total
                  : 'Moving the approved login…'
                : job.state === 'making'
                  ? 'Saving read-only access on the gateway…'
                  : 'Waiting for 1Password on the gateway computer…'}
            </p>
            <button
              className="secondary"
              onClick={() => void run({ profile, action: 'poll', ticket: job.ticket })}
            >
              Check progress
            </button>
            <p>{uiText("Closing stops progress updates. An approved operation may still finish on the gateway.")}</p>
          </>
        ) : job.state === 'done' ? (
          <p role="status">
            {job.to
              ? 'Login moved to ' + job.to + '.'
              : 'Read-only access saved for ' +
                job.bots +
                ' Bots. ' +
                job.options.map((o) => o.title).join(', ')}
            {job.unmoved > 0 ? ' ' + job.unmoved + ' logins could not be moved.' : ''}
          </p>
        ) : job.state === 'failed' ? (
          <p role="alert">
            1Password didn’t complete the request. Check the gateway computer before trying again.
          </p>
        ) : (
          <>
            {job.state === 'choose' ? (
              <p>
                Select vaults for read-only access{job.account ? ' in ' + job.account : ''}. A saved key lets
                Bots use matching logins even when the 1Password app is locked.
              </p>
            ) : (
              <p>
                Only logins matching {exact} are listed. Choose one login to move into a vault available to
                the Bots.
              </p>
            )}
            {job.options
              .filter((o) => !review || selected.includes(o.id))
              .map((o) => (
                <Row
                  key={o.id}
                  detail={o.detail}
                  right={
                    !review && (
                      <Toggle
                        label={o.title}
                        on={selected.includes(o.id)}
                        change={(on) =>
                          pick(
                            on
                              ? job.state === 'found'
                                ? [o.id]
                                : [...selected, o.id]
                              : selected.filter((id) => id !== o.id),
                          )
                        }
                      />
                    )
                  }
                >
                  {o.title}
                </Row>
              ))}
            {job.state === 'found' && !job.options.length && <p>{uiText("No matching logins were found.")}</p>}
            {job.state === 'choose' && (
              <>
                {(!review || create) && (
                  <Row right={!review && <Toggle label={uiText("Create Hermes vault")} on={create} change={make} />}>
                    Create a new Hermes vault
                  </Row>
                )}
                {job.privateCount > 0 && (!review || movePrivate) && (
                  <Row
                    detail={
                      'This moves ' +
                      job.privateCount +
                      ' logins from ' +
                      job.privateName +
                      ' to Main in 1Password. All Bots with the grant can use them. Disconnecting will not move them back.'
                    }
                    right={
                      !review && <Toggle label={uiText("Move private logins")} on={movePrivate} change={moveAll} />
                    }
                  >
                    Move private logins to Main
                  </Row>
                )}
              </>
            )}
            {review ? (
              <>
                <strong>
                  {job.state === 'found'
                    ? 'Move this login out of its current vault?'
                    : movePrivate
                      ? 'Move ' + job.privateCount + ' logins and grant persistent access?'
                      : 'Grant persistent access to these vaults?'}
                </strong>
                <p>
                  {status.connected
                    ? 'This replaces the saved connection for ' + status.bots + ' Bots.'
                    : 'This change applies across the gateway.'}{' '}
                  {computerWords('Confirm on this Mac to continue.')}
                </p>
                <button
                  className="primary"
                  onClick={() =>
                    void run(
                      job.state === 'found'
                        ? {
                            profile,
                            action: 'move',
                            revision: job.revision,
                            ticket: job.ticket,
                            item: selected[0],
                          }
                        : {
                            profile,
                            action: 'select',
                            ticket: job.ticket,
                            revision: job.revision,
                            vaults: selected,
                            create,
                            movePrivate,
                          },
                    )
                  }
                >
                  {job.state === 'found'
                    ? 'Move login'
                    : movePrivate
                      ? 'Move and grant access'
                      : 'Grant access'}
                </button>
                <button className="secondary" onClick={() => ask(false)}>
                  Change selection
                </button>
              </>
            ) : (
              <button
                className="secondary"
                disabled={!selected.length && !movePrivate && !create}
                onClick={() => ask(true)}
              >
                {uiText("Review access")}
              </button>
            )}
          </>
        )}
        {prompt && job?.state === 'done' && !job.unmoved && (
          <button className="primary" onClick={() => prompt.finish(job.ticket)}>
            Continue in chat
          </button>
        )}
        <button className="secondary" onClick={close}>
          {moveOrigin ? 'Back to saved logins' : prompt ? 'Back to request' : finish ? uiText("Done") : 'Back to Vault'}
        </button>
      </fieldset>
    </Section>
  )
}
