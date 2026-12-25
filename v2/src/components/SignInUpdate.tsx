import { useEffect, useRef, useState } from 'react'
import type { SignInUpdate as Result } from '../shared/gateways'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { Dialog, Feedback, Row, Section, Spinner } from './ui'

type Props = {
  gateway: string
  name: string
  older?: { date: string; canUpdate: boolean }
  stayInPicker?: boolean
  close: () => void
}

const stillOlder = 'Still the older version. An update can take a few minutes.'
const finished = (status?: Result['status']) =>
  !!status &&
  !status.running &&
  (status.code === 0 || /^(success|succeeded|updated)$/i.test(status.receipt.outcome))

/** The gateway is signed in, but its Hermes is older than HQ needs. HQ updates it, checks again and opens it. */
export function SignInUpdate({ gateway, name, older, stayInPicker, close }: Props) {
  const [release, setRelease] = useState(older)
  const [check, setCheck] = useState<Result['check']>()
  const [run, setRun] = useState<Result['run']>()
  const [status, setStatus] = useState<Result['status']>()
  const [busy, wait] = useState<'check' | 'start' | 'cancel' | 'release' | 'open' | undefined>('check')
  // The gateway restarts during its update, so a missed answer is expected.
  const [quiet, lose] = useState(false)
  const [notice, announce] = useState('')
  const [error, fail] = useState('')
  const [polls, poll] = useState(0)
  const live = useRef(true)
  const primary = useRef<HTMLButtonElement>(null)

  async function step<T>(kind: NonNullable<typeof busy>, work: () => Promise<T>) {
    wait(kind)
    fail('')
    announce('')
    try {
      return await work()
    } catch (e) {
      if (live.current) fail(errorText(e))
    } finally {
      if (live.current) wait(undefined)
    }
  }
  const call = window.hq.call
  const review = () =>
    step('check', async () => {
      const next = await call('signInUpdate', { gateway, action: 'check' })
      if (live.current) setCheck(next.check)
    })
  const open = () =>
    step('open', async () => {
      if (!stayInPicker) await call('gatewayUse', { id: gateway })
      close()
    })
  // The update is over, or the person ran it on the gateway computer.
  const recheck = (tries = 1) =>
    step('release', async () => {
      let answer: Result | undefined
      while (!answer) {
        try {
          answer = await call('signInUpdate', { gateway, action: 'release' })
        } catch (e) {
          if (--tries < 1 || !live.current) {
            setRun(undefined)
            throw e
          }
          await new Promise((resolve) => setTimeout(resolve, 3000))
        }
      }
      const { older } = answer
      if (!live.current) return
      if (!older) return void (await open())
      setRelease(older)
      setRun(undefined)
      setStatus(undefined)
      setCheck((await call('signInUpdate', { gateway, action: 'check' })).check)
      announce(stillOlder)
    })
  const start = () =>
    step('start', async () => {
      const { run } = await call('signInUpdate', { gateway, action: 'start', review: JSON.stringify(check) })
      if (!live.current) return
      setStatus(undefined)
      lose(false)
      setRun(run)
    }).then(() => live.current && poll((n) => n + 1))
  const cancel = (actionId: string) =>
    step('cancel', () => call('signInUpdate', { gateway, action: 'cancel', actionId }))

  useEffect(() => {
    live.current = true
    void review()
    return () => {
      live.current = false
    }
  }, [])
  useEffect(() => {
    if (!busy) primary.current?.focus()
  }, [busy, run])
  useEffect(() => {
    if (!run) return
    let watching = true
    const timer = setTimeout(
      async () => {
        let next: Result['status']
        let updated = false
        try {
          next = (await call('signInUpdate', { gateway, action: 'status', run })).status
        } catch {
          // Keep asking until the gateway answers again. Its new release may answer before it knows this run.
          updated = await call('signInUpdate', { gateway, action: 'release' }).then(
            ({ older }) => !older,
            () => false,
          )
        }
        if (!watching) return
        lose(!next)
        if (next) setStatus(next)
        // A restarted gateway can forget the run. Its release then says whether the update went in.
        if (updated || finished(next) || next?.reason) await recheck(10)
        else if (!next || next.running) poll((n) => n + 1)
      },
      polls === 1 ? 500 : 3000,
    )
    return () => {
      watching = false
      clearTimeout(timer)
    }
  }, [run, polls])

  const update = status?.update
  const updating =
    !!run && (quiet || busy === 'release' || busy === 'open' || !status || status.running || finished(status))
  const failed = !!run && !updating
  const work = check?.work
  const progress =
    busy === 'open'
      ? 'Opening gateway…'
      : busy === 'release'
        ? 'Checking…'
        : quiet
          ? 'Waiting for the gateway to come back…'
          : update?.cancelling
            ? 'Cancelling update…'
            : update?.waiting
              ? 'Waiting for active work…'
              : 'Updating Hermes…'
  return (
    <Dialog
      label={uiText('Update Hermes')}
      header
      className="gateways-dialog gateway-login"
      onClose={() => {
        if (busy !== 'start') close()
      }}
      footer={
        updating ? (
          <>
            {update?.id && update.canCancel && (
              <button className="secondary" disabled={!!busy} onClick={() => void cancel(update.id!)}>
                {uiText('Cancel update')}
              </button>
            )}
            <button className="secondary" onClick={close}>
              {uiText('Close')}
            </button>
          </>
        ) : (
          <>
            <button className="secondary" disabled={!!busy} onClick={() => void open()}>
              {stayInPicker ? uiText('Skip update') : uiText('Continue anyway')}
            </button>
            {check?.canApply && (
              <button className="secondary" disabled={!!busy} onClick={() => void recheck()}>
                {uiText('Check again')}
              </button>
            )}
            <button
              ref={primary}
              className="primary"
              disabled={!!busy}
              onClick={() => void (check?.canApply ? start() : recheck())}
            >
              {check?.canApply ? uiText('Update Hermes') : uiText('Check again')}
            </button>
          </>
        )
      }
    >
      <div className="dialog-body">
        {updating ? (
          <>
            <p className="gateway-wait" role="status">
              <Spinner size={19} />
              {uiText(progress)}
            </p>
            <p className="hint">
              {uiText('This can take a few minutes. The update continues if you close this window.')}
            </p>
            {!!status?.lines.length && <pre className="update-log">{status.lines.slice(-8).join('\n')}</pre>}
          </>
        ) : (
          <>
            <p className="gateway-instructions">
              {uiText(
                'You are signed in to %1$@. It runs the %2$@ release, and some features need a newer Hermes.',
              )
                .replace('%1$@', () => name)
                .replace('%2$@', () => release?.date ?? '')}
            </p>
            {busy === 'check' && <Feedback loading error={''} />}
            {check && (
              <Section title={uiText('Hermes')}>
                <Row detail={check.message || undefined}>
                  {[
                    check.version,
                    check.available
                      ? check.target || uiText('Update available')
                      : check.known
                        ? uiText('Up to date')
                        : uiText('Version unavailable'),
                  ]
                    .filter(Boolean)
                    .join(' → ')}
                </Row>
                {check.canApply && work && work.count > 0 && (
                  <Row detail={work.labels.slice(0, 6).join('\n')}>
                    {work.count === 1
                      ? uiText('1 active task')
                      : uiText('%@ active tasks').replace('%@', () => String(work.count))}
                  </Row>
                )}
              </Section>
            )}
            {check?.canApply && (
              <p className="hint">
                {uiText(
                  'Update Hermes for every Bot on this gateway? Connections and active work may be interrupted.',
                )}
              </p>
            )}
            {check && !check.canApply && (
              <p className="hint">
                {uiText('Update Hermes with the tool used to install it, then check again.')}
              </p>
            )}
            {failed && (
              <>
                <p className="error" role="alert">
                  {status?.reason ||
                    (update?.cancelled
                      ? uiText('Update cancelled')
                      : uiText('The update did not finish.') +
                        (status?.receipt.outcome ? ' ' + status.receipt.outcome : ''))}
                </p>
                {!!status?.lines.length && (
                  <pre className="update-log">{status.lines.slice(-12).join('\n')}</pre>
                )}
              </>
            )}
            {notice && (
              <p className="hint" role="status">
                {uiText(notice)}
              </p>
            )}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {errorWords(error)}
          </p>
        )}
      </div>
    </Dialog>
  )
}
