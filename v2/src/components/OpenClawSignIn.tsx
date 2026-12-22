import { uiText } from '../shared/localization'
import { useEffect, useId, useRef, useState } from 'react'
import { Laptop, LockKeyhole } from 'lucide-react'
import { openClawAddress, openClawSetup } from '../shared/openClaw'
import type { NearbyClaw, OpenClawLogin } from '../shared/gateways'
import type { RemoteGatewayState } from '../shared/types'
import { errorText } from '../shared/identity'
import { useHQ } from '../store'
import { Dialog, Spinner } from './ui'
import { Field } from './GatewaySignIn'

type Props = {
  stayInPicker?: boolean
  gateway?: RemoteGatewayState['gateways'][number]
  initialAddress?: string
  initialError: string
  cancel: () => void
  close: () => void
}

export function OpenClawSignIn({ gateway, initialAddress, initialError, cancel, close, stayInPicker }: Props) {
  const form = useId()
  const [address, setAddress] = useState(gateway?.base ?? initialAddress ?? '')
  const [checkedAddress, checkAddress] = useState(false)
  const [name, setName] = useState(gateway?.name ?? '')
  const [method, choose] = useState<OpenClawLogin['method']>('token')
  const [management,manage]=useState(false)
  const [secret, setSecret] = useState('')
  const [error, fail] = useState(initialError)
  const mac = useHQ((s) => s.host?.platform === 'darwin')
  const [pending, wait] = useState(false)
  const [finding, look] = useState<'nearby' | 'certificate'>()
  const [nearby, results] = useState<NearbyClaw[]>()
  const [certificate, inspect] = useState<{ address: string; fingerprint: string; trusted: boolean }>()
  const [accepted, trust] = useState('')
  const attempt = useRef<symbol | undefined>(undefined)
  const body = useRef<HTMLDivElement>(null)
  const pinRef = useRef<HTMLDivElement>(null)
  const stop = useRef<HTMLButtonElement>(null)
  const setup = method === 'setup'
  let destination = setup ? '' : address.trim()
  let setupPin: string | undefined
  let limited = false
  let codeError = ''
  let addressError = ''
  if (!setup && destination) {
    try {
      destination = openClawAddress(destination)
    } catch (e) {
      addressError = errorText(e)
    }
  }
  if (setup && secret.trim()) {
    try {
      const code = openClawSetup(secret)
      destination = code.address
      setupPin = code.tlsFingerprint
      limited = !!code.limitedAccess
      if (gateway && destination !== gateway.base)
        codeError = 'Use a code for the saved address or add a new gateway.'
    } catch (e) {
      codeError = errorText(e)
    }
  }
  const verified = certificate?.address === destination ? certificate : undefined
  const fingerprint = setupPin ?? verified?.fingerprint
  const confirmation = fingerprint ? JSON.stringify([destination, fingerprint]) : ''
  const ready =
    !finding &&
    !!destination &&
    !!secret.trim() &&
    !codeError &&
    !addressError &&
    (!fingerprint || confirmation === accepted)
  function changeAddress(value: string) {
    manage(false)
    inspect(undefined)
    trust('')
    checkAddress(false)
    setAddress(value)
    setSecret('')
    fail('')
  }
  async function check(kind: 'nearby' | 'certificate') {
    if (attempt.current) return
    const id = (attempt.current = Symbol())
    look(kind)
    fail('')
    try {
      if (kind === 'nearby') {
        const found = await window.hq.call('openClawFind', undefined)
        if (attempt.current === id) results(found)
      } else {
        const value = await window.hq.call('openClawInspect', { address: destination })
        if (attempt.current === id) {
          inspect(value)
          trust('')
        }
      }
    } catch (e) {
      if (attempt.current === id) fail(errorText(e))
    } finally {
      if (attempt.current === id) {
        attempt.current = undefined
        look(undefined)
      }
    }
  }
  const local = 'ws://127.0.0.1:18789'

  useEffect(() => {
    if (pending) stop.current?.focus()
    else
      body.current
        ?.querySelector<HTMLInputElement>(setup || gateway || address ? 'input[type=password]' : 'input')
        ?.focus()
  }, [pending, method])
  useEffect(() => {
    if (error) body.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' })
  }, [error, pending])
  useEffect(() => {
    if (fingerprint) pinRef.current?.scrollIntoView({ block: 'nearest' })
  }, [fingerprint])
  useEffect(
    () => () => {
      if (attempt.current) {
        attempt.current = undefined
        void window.hq.call('gatewayCancel', undefined).catch(() => {})
      }
    },
    [],
  )

  function back() {
    if (!pending) {
      attempt.current = undefined
      look(undefined)
      void window.hq.call('gatewayCancel', undefined).catch(() => {})
      return cancel()
    }
    attempt.current = undefined
    setSecret('')
    void window.hq.call('gatewayCancel', undefined).catch((e) => fail(errorText(e)))
    wait(false)
    look(undefined)
  }

  async function connect() {
    if (!ready || pending || attempt.current) return
    const id = Symbol()
    attempt.current = id
    wait(true)
    fail('')
    try {
      const result = await window.hq.call('openClawAdd', {
        stayInPicker,
        address: destination,
        name: name.trim(),
        method,
        secret,
        gateway: gateway?.id,
        ...(management && !limited ? { management: true } : {}),
        ...(fingerprint ? { tlsFingerprint: fingerprint } : {}),
      })
      if (id !== attempt.current) return
      if (result?.pairing) fail(result.pairing)
      else close()
    } catch (e) {
      if (id !== attempt.current) return
      const message = errorText(e)
      if (/refused this sign-in|setup code is invalid|sign-in details/i.test(message)) {
        setSecret('')
      }
      fail(message)
    } finally {
      if (id === attempt.current) {
        attempt.current = undefined
        wait(false)
      }
    }
  }

  return (
    <Dialog
      label={gateway ? 'Sign in to OpenClaw again' : uiText("Connect to OpenClaw")}
      header
      className="gateways-dialog gateway-login openclaw-login"
      onClose={back}
      footer={
        pending ? (
          <button ref={stop} className="secondary" onClick={back}>
            {uiText("Cancel sign-in")}
          </button>
        ) : (
          <>
            <button className="secondary" onClick={back}>
              {uiText("Cancel")}
            </button>
            <button className="primary" type="submit" form={form} disabled={!ready}>
              {error && ready ? uiText("Try again") : uiText("Connect")}
            </button>
          </>
        )
      }
    >
      <div className="dialog-body" ref={body}>
        {pending ? (
          <p role="status" className="gateway-wait">
            <Spinner size={19} />
            Connecting to OpenClaw…
          </p>
        ) : (
          <form
            id={form}
            onInput={() => fail('')}
            onSubmit={(e) => {
              e.preventDefault()
              void connect()
            }}
          >
            <p className="gateway-instructions">
              {setup
                ? 'Ask the owner for a setup code, or run /pair qr in your OpenClaw chat. Paste the code here and check the address before connecting.'
                : 'Use the address and credentials from the computer running OpenClaw. Have a pairing code? Choose Setup code below.'}
            </p>
            {!setup && (
              <div className="openclaw-address">
                <Field
                  label={uiText("Gateway address")}
                  inputMode="url"
                  dir="ltr"
                  placeholder="wss://studio.example.com"
                  value={address}
                  readOnly={!!gateway || !!finding}
                  maxLength={2048}
                  aria-invalid={checkedAddress && !!addressError}
                  onBlur={() => checkAddress(true)}
                  change={changeAddress}
                />
                {!gateway && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      changeAddress(local)
                      body.current?.querySelector<HTMLInputElement>('input[type=password]')?.focus()
                    }}
                  >
                    <Laptop size={16} /> {mac ? 'Use this Mac · port 18789' : 'Use this computer · port 18789'}
                  </button>
                )}
              </div>
            )}
            {!setup && (
              <div className="claw-discovery">
                {mac && !gateway && (
                  <button
                    className="link"
                    type="button"
                    disabled={!!finding}
                    onClick={() => void check('nearby')}
                  >
                    Find nearby
                  </button>
                )}
                {destination.startsWith('wss://') && !addressError && (
                  <button
                    className="link"
                    type="button"
                    disabled={!!finding}
                    onClick={() => void check('certificate')}
                  >
                    Check certificate
                  </button>
                )}
                {finding && (
                  <span role="status">
                    <Spinner />
                    {finding === 'nearby' ? 'Looking for OpenClaw…' : 'Checking certificate…'}
                  </span>
                )}
              </div>
            )}
            {!gateway && !setup && nearby && (
              <div className="claw-nearby">
                {!nearby.length && (
                  <p className="hint" role="status">
                    No nearby gateways found. Check Local Network access or enter an address.
                  </p>
                )}
                {nearby.map((item) => (
                  <button
                    type="button"
                    className="secondary"
                    key={item.host + ':' + item.port}
                    disabled={!!finding || !item.address}
                    onClick={() => {
                      if (!item.address) return
                      changeAddress(item.address)
                      if (!name) setName(item.name)
                      results(undefined)
                      body.current?.querySelector<HTMLInputElement>('input[type=password]')?.focus()
                    }}
                  >
                    {item.name} · {item.address ?? item.host + ' needs a secure address'}
                  </button>
                ))}
              </div>
            )}
            {!gateway && (
              <Field
                label={uiText("Gateway name (optional)")}
                placeholder="Studio"
                value={name}
                maxLength={64}
                required={false}
                change={setName}
              />
            )}
            <div className="gateway-method" role="group" aria-label={uiText("Sign-in method")}>
              {(['token', 'password', 'setup'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={method === id}
                  onClick={() => {
                    if (method !== id) {
                      setSecret('')
                      fail('')
                      inspect(undefined)
                      trust('')
                      manage(false)
                      choose(id)
                    }
                  }}
                >
                  {id === 'setup' ? 'Setup code' : id === 'token' ? uiText("Token") : uiText("Password")}
                </button>
              ))}
            </div>
            <Field
              label={
                setup ? 'OpenClaw setup code' : method === 'token' ? 'Gateway token' : uiText("Gateway password")
              }
              placeholder={setup ? 'Paste your code from OpenClaw' : undefined}
              type="password"
              maxLength={setup ? 16384 : 8192}
              value={secret}
              change={(v) => {
                if (setup) {
                  trust('')
                  manage(false)
                }
                setSecret(v)
              }}
            />
            {limited && <p className="hint">{uiText("This setup code allows chat access only.")}</p>}
            {mac && !limited && <label className="gateway-check">
              <input type="checkbox" checked={management} onChange={e=>manage(e.target.checked)}/>
              Request management access
            </label>}
            {management && (
              <p className="hint">
                {mac
                  ? 'With Mac approval, request admin access for this device, including configuration, devices and integrations. The gateway decides what to grant.'
                  : 'With device approval, request admin access for this device, including configuration, devices and integrations. The gateway decides what to grant.'}
              </p>
            )}
            {setup && destination && (
              <div className="gateway-destination" role="status" dir="ltr">
                <Laptop size={16} />
                {destination}
              </div>
            )}
            {fingerprint && (
              <div className="claw-pin" ref={pinRef}>
                <p>
                  {setupPin
                    ? 'Setup code certificate'
                    : verified?.trusted
                      ? 'Trusted certificate'
                      : 'Private certificate'}{' '}
                  · SHA-256
                </p>
                <code dir="ltr">{fingerprint}</code>
                <label className="gateway-check">
                  <input
                    type="checkbox"
                    checked={confirmation === accepted}
                    onChange={(e) => trust(e.target.checked ? confirmation : '')}
                  />
                  I verified this fingerprint with the gateway owner. Require it on every connection.
                </label>
                {!setupPin && verified?.trusted && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      inspect(undefined)
                      trust('')
                    }}
                  >
                    Use standard certificate verification
                  </button>
                )}
              </div>
            )}
            <p className="hint">
              <LockKeyhole size={15} />
              HQ encrypts the device key and token on this {mac ? 'Mac' : 'computer'}.
            </p>
            {(error || codeError || ((checkedAddress || secret) && addressError)) && (
              <p className="error" role="alert">
                {error || codeError || addressError}
              </p>
            )}
            {!setup &&
              !finding &&
              destination.startsWith('wss://') &&
              !addressError &&
              !fingerprint &&
              error &&
              /couldn’t sign in|certificate|tls|interrupted|didn’t respond/i.test(error) && (
                <p className="hint">
                  Using a private or self-signed certificate?{' '}
                  <button type="button" className="link" onClick={() => void check('certificate')}>
                    Inspect certificate
                  </button>
                </p>
              )}
          </form>
        )}
      </div>
    </Dialog>
  )
}
