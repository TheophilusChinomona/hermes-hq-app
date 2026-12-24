import { useEffect, useRef, useState } from 'react'
import { errorText } from '../shared/identity'
import { nameProblem, suggestNames, transferRunning, type NameProblem, type TransferJob } from '../shared/botTransfer'
import { uiText } from '../shared/localization'
import { Feedback, Row, Section, Spinner, Toggle, useResource } from './ui'

const problems: Record<NameProblem, string> = {
  invalid: 'Use lowercase letters, numbers, - and _.',
  taken: 'This name is already used there.',
  duplicate: 'Two bots have this name.',
}

/** Copies bots from this window's gateway to one hosted agent. A copy carries on if this closes. */
export function BotCopy({ address, name }: { address: string; name: string }) {
  const offer = useResource(() => window.hq.call('botTransfer', { action: 'offer', address }), [address])
  const [job, show] = useState<TransferJob>()
  const [names, rename] = useState<Record<string, string>>({})
  const [error, fail] = useState('')
  const [busy, work] = useState(false)
  const [undoing, confirmUndo] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    if (offer.value) show(offer.value.job)
  }, [offer.value])
  const running = transferRunning(job)
  useEffect(() => {
    if (!running) return
    let timer = 0
    const next = () => {
      timer = window.setTimeout(async () => {
        const now = await window.hq.call('botTransfer', { action: 'status' }).catch(() => undefined)
        if (!alive.current || !timer) return
        if (now) show(now.job)
        next()
      }, 1000)
    }
    next()
    return () => {
      window.clearTimeout(timer)
      timer = 0
    }
  }, [running])
  async function act(request: Parameters<typeof window.hq.call<'botTransfer'>>[1]) {
    if (busy) return
    work(true)
    fail('')
    try {
      const { job } = await window.hq.call('botTransfer', request)
      if (alive.current) show(job)
      return true
    } catch (e) {
      if (alive.current) fail(errorText(e))
    } finally {
      if (alive.current) work(false)
    }
  }
  const alert = error && <p className="error" role="alert">{error}</p>
  if (job) {
    const percent = Math.floor((job.progress ?? 0) * 100)
    const here = job.address === address
    const state = job.undo === 'working' ? uiText('Removing the copied bots…')
      : job.phase === 'packing' ? uiText('Getting the bots ready…')
        : job.phase === 'copying' ? uiText('Copying… %@').replace('%@', percent + '%') : uiText('Adding the bots…')
    return (
      <>
        {!here && <p className="hint">{uiText('This copy goes to another hosted agent.')}</p>}
        {running ? (
          <>
            <p className="gateway-wait" role="status"><Spinner />{state}</p>
            <p className="hint">{uiText('You can close this page. Keep HQ open until the copy finishes.')}</p>
            {['packing', 'copying'].includes(job.phase) && (
              <button className="secondary" disabled={busy} onClick={() => void act({ action: 'cancel' })}>{uiText('Stop copying')}</button>
            )}
          </>
        ) : (
          <>
            {job.error && <p className="error" role="alert">{job.error}</p>}
            {job.phase === 'cancelled' && <p role="status">{uiText('Copy stopped. Nothing was added.')}</p>}
            {job.undo === 'done' && <p role="status">{uiText('The copied bots were removed.')}</p>}
            {!!job.created.length && (
              <Section title={uiText('Added')}>
                {job.created.map((bot) => {
                  const signIn = job.signIns.find((row) => row.name === bot)
                  return <Row key={bot} detail={signIn && uiText('Sign in there again: %@').replace('%@', signIn.providers.join(', '))}>{bot}</Row>
                })}
                {!!job.messagingOff.length && (
                  <Row detail={job.messagingOff.join(', ')}>{uiText('Messaging apps are off for these bots')}</Row>
                )}
                {!!job.routinesPaused && (
                  <Row detail={uiText('Turn them on there when you want them to run in both places.')}>
                    {uiText('Scheduled jobs paused: %@').replace('%@', String(job.routinesPaused))}
                  </Row>
                )}
              </Section>
            )}
            {!!job.failed.length && (
              <Section title={uiText('Needs attention')}>
                {job.failed.map((row) => <Row key={row.name} detail={row.error}>{row.name}</Row>)}
              </Section>
            )}
            {alert}
            {job.undo === 'ready' && (undoing ? (
              <>
                <p>{uiText('Remove the bots this copy added, with anything new in them? The originals stay as they are.')}</p>
                <button className="secondary danger" disabled={busy}
                  onClick={() => { confirmUndo(false); void act({ action: 'undo' }) }}>{uiText('Remove copied bots')}</button>
                <button className="secondary" onClick={() => confirmUndo(false)}>{uiText('Keep them')}</button>
              </>
            ) : (
              <button className="secondary" disabled={busy} onClick={() => confirmUndo(true)}>{uiText('Undo this copy')}</button>
            ))}
            <button className="secondary" disabled={busy}
              onClick={() => { rename({}); confirmUndo(false); void act({ action: 'clear' }).then((ok) => ok && offer.reload()) }}>
              {uiText('Copy other bots')}
            </button>
          </>
        )}
      </>
    )
  }
  const value = offer.value?.offer
  if (!value || offer.loading) return <Feedback loading={offer.loading} error={offer.error} reload={offer.reload} />
  if (value.problem) return <p role="status">{uiText(value.problem)}</p>
  const chosen = Object.values(names)
  const wrong = Object.entries(names).some(([, next]) => nameProblem(next, chosen, value.taken))
  const pick = (id: string, on: boolean) =>
    rename((old) => {
      const { [id]: _, ...rest } = old
      if (!on) return rest
      const suggested = suggestNames(value.bots, value.taken, value.host)
      return { ...rest, [id]: suggested[id] }
    })
  return (
    <>
      <p>
        {uiText('Copies chats, memory, files and saved API keys to %@. The bots here stay as they are. Account sign-ins are not copied.')
          .replace('%@', name)}
      </p>
      {alert}
      <Section title={uiText('Bots to copy')}>
        {value.bots.map((bot) => {
          const next = names[bot.id]
          const problem = next === undefined ? undefined : nameProblem(next, chosen, value.taken)
          return (
            <div key={bot.id}>
              <Row right={<Toggle label={uiText('Copy %@').replace('%@', bot.name)} on={next !== undefined} disabled={busy}
                change={(on) => pick(bot.id, on)} />}>{bot.name}</Row>
              {next !== undefined && (
                <label className="field-label">
                  {uiText('Name there')}
                  <input className="field" value={next} maxLength={64} spellCheck={false} disabled={busy}
                    aria-label={uiText('New name for %@').replace('%@', bot.name)} aria-invalid={!!problem}
                    onChange={(e) => rename((old) => ({ ...old, [bot.id]: e.target.value }))} />
                  {problem && <span className="hint" role="alert">{uiText(problems[problem])}</span>}
                </label>
              )}
            </div>
          )
        })}
      </Section>
      <button className="primary" disabled={busy || !chosen.length || wrong}
        onClick={() => void act({ action: 'start', address, bots: Object.entries(names).map(([id, next]) => ({ id, name: next })) })}>
        {uiText('Copy to %@').replace('%@', name)}
      </button>
    </>
  )
}
