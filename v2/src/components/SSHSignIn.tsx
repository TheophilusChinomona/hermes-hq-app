import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useId, useRef, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { errorText } from '../shared/identity'
import type { RemoteGatewayState } from '../shared/types'
import type { SSHChallenge } from '../shared/ssh'
import { copy, Dialog, Spinner } from './ui'
import { Field } from './GatewaySignIn'

type Props = {
  gateway?: RemoteGatewayState['gateways'][number]
  initialError: string
  cancel: () => void
  close: () => void
}
export function SSHSignIn({ gateway, initialError, cancel, close }: Props) {
  const id = useId()
  const [host, setHost] = useState(''),
    [user, setUser] = useState('')
  const [port, setPort] = useState('22'),
    [dashboard, setDashboard] = useState('9119')
  const [name, setName] = useState(gateway?.name ?? '')
  const [password, secret] = useState(''),
    [agent, pick] = useState('')
  const [review, setReview] = useState<SSHChallenge>()
  const [trust, accept] = useState(false),
    [enroll, add] = useState(false)
  const [pending, wait] = useState(false),
    [error, fail] = useState(initialError)
  const ref = useRef(0)
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error, pending])
  useEffect(
    () => () => {
      if (ref.current > 0) void window.hq.call('gatewayCancel', undefined).catch(() => {})
      ref.current = -1
    },
    [],
  )
  function back() {
    if (pending) {
      ++ref.current
      wait(false)
      secret('')
      void window.hq.call('gatewayCancel', undefined).catch((e) => fail(errorText(e)))
      return
    }
    if (!review) return cancel()
    setReview(undefined)
    accept(false)
    pick('')
    add(false)
    secret('')
    fail('')
  }
  async function connect() {
    if (pending) return
    const n = ++ref.current
    wait(true)
    fail('')
    try {
      if (!review) {
        const value = await window.hq.call(
          'sshInspect',
          gateway
            ? { existing: gateway.id }
            : { host, user, port: Number(port), dashboard: Number(dashboard) },
        )
        if (n === ref.current) setReview(value)
      } else {
        const { id, fingerprint } = review
        secret('')
        await window.hq.call('sshConnect', {
          id,
          fingerprint,
          name,
          agentKey: agent || undefined,
          ...(enroll ? { enroll, password } : {}),
        })
        if (n === ref.current) {
          ref.current = 0
          close()
        }
      }
    } catch (e) {
      if (n === ref.current) fail(errorText(e))
    } finally {
      if (n === ref.current) wait(false)
    }
  }
  return (
    <Dialog
      header
      label={uiText("Connect with SSH")}
      className="gateways-dialog gateway-login ssh-login"
      onClose={back}
      footer={
        <>
          <button className="secondary" onClick={back}>
            {pending ? uiText("Cancel sign-in") : review ? uiText("Back") : uiText("Cancel")}
          </button>
          {!pending && (
            <button
              className="primary"
              form={id}
              type="submit"
              disabled={!!review && (!trust || (enroll && !password))}
            >
              {review ? uiText("Connect") : 'Check host key'}
            </button>
          )}
        </>
      }
    >
      <div className="dialog-body">
        {pending ? (
          <p className="gateway-wait" role="status">
            <Spinner />
            {review ? 'Connecting to Hermes…' : 'Checking the SSH host key…'}
          </p>
        ) : (
          <form
            id={id}
            onSubmit={(e) => {
              e.preventDefault()
              void connect()
            }}
            onInput={() => fail('')}
          >
            {!review ? (
              <>
                {gateway ? (
                  <p>
                    Check the saved fingerprint for {gateway.name} at {gateway.base}.
                  </p>
                ) : (
                  <>
                    <p className="gateway-instructions">
                      Use the SSH account on the computer running Hermes. The dashboard can stay private.
                    </p>
                    <Field
                      autoFocus
                      label={uiText("SSH host")}
                      placeholder="studio.local"
                      value={host}
                      maxLength={253}
                      change={setHost}
                    />
                    <Field label={uiText("SSH user")} value={user} maxLength={128} change={setUser} />
                    <div className="ssh-ports">
                      <div>
                        <Field
                          label={uiText("SSH port")}
                          type="number"
                          min={1}
                          max={65535}
                          value={port}
                          change={setPort}
                        />
                      </div>
                      <div>
                        <Field
                          label={uiText("Hermes port")}
                          type="number"
                          min={1}
                          max={65535}
                          value={dashboard}
                          change={setDashboard}
                        />
                      </div>
                    </div>
                  </>
                )}
                <Field
                  label={uiText("Gateway name on this Mac")}
                  value={name}
                  maxLength={64}
                  change={setName}
                  required={false}
                />
              </>
            ) : (
              <>
                <section className="gateway-destination" aria-label={uiText("Check the server fingerprint")}>
                  <h3>
                    {review.target.user}@{review.target.host} · {review.target.port}
                  </h3>
                  <p>Check this {review.algorithm} fingerprint with the server owner before continuing.</p>
                  <code dir="ltr">{review.fingerprint}</code>
                  <label className="gateway-check">
                    <input
                      type="checkbox"
                      autoFocus
                      checked={trust}
                      onChange={(e) => {
                        accept(e.target.checked)
                        secret('')
                      }}
                    />
                    I verified this host key
                  </label>
                </section>
                {review.keys.length > 0 && (
                  <label className="field-label">
                    SSH key
                    <select
                      className="field"
                      value={agent}
                      onChange={(e) => {
                        pick(e.target.value)
                        secret('')
                        add(false)
                      }}
                    >
                      <option value="">{uiText("HQ Bot device key")}</option>
                      {review.keys.map((k) => (
                        <option key={k.fingerprint} value={k.fingerprint}>
                          {k.algorithm} · {k.fingerprint}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {agent ? (
                  <p className="hint">{uiText("Unlock this key in your SSH agent when reconnecting.")}</p>
                ) : (
                  <>
                    <p className="hint">
                      {computerWords('Add this Mac’s public key to the SSH user’s authorized keys on the host, or use a password once to add it.')}
                    </p>
                    <button type="button" className="link" onClick={() => void copy(review.publicKey)}>
                      <KeyRound size={15} /> Copy public key
                    </button>
                    <label className="gateway-check">
                      <input
                        type="checkbox"
                        disabled={!trust}
                        checked={enroll}
                        onChange={(e) => {
                          add(e.target.checked)
                          secret('')
                        }}
                      />
                      Add this public key on the host using SFTP
                    </label>
                    {enroll && trust && (
                      <>
                        <Field
                          label={uiText("One-time SSH password")}
                          type="password"
                          value={password}
                          change={secret}
                          maxLength={4096}
                        />
                        <p className="hint">
                          HQ appends this key to ~/.ssh/authorized_keys. The password is discarded after this
                          attempt.
                        </p>
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {error && (
              <p ref={alert} role="alert" className="hint danger">
                {errorWords(error)}
              </p>
            )}
          </form>
        )}
      </div>
    </Dialog>
  )
}
