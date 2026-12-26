import { uiText } from '../shared/localization'
import { useEffect, useId, useRef, useState } from 'react'
import { Copy, Laptop, LockKeyhole, ScanQrCode, ShieldCheck, TriangleAlert } from 'lucide-react'
import { openClawAddress, openClawSetup, unencryptedOpenClaw } from '../shared/openClaw'
import type { NearbyClaw, OpenClawLogin } from '../shared/gateways'
import type { RemoteGatewayState } from '../shared/types'
import { macOrWindows } from '../shared/computer'
import { errorText } from '../shared/identity'
import { errorWords } from '../shared/errorWords'
import { useHQ } from '../store'
import { Button, copy, Dialog, Spinner } from './ui'
import { Field } from './GatewaySignIn'
import { codeErrors } from '../shared/gatewayCode'
import { ReadQRCode } from './ReadQRCode'

// A quick look right after the request, then a slower one: OpenClaw limits
// sign-ins from one address.
const pause = (checks: number) => [1000, 3000, 6000][checks] ?? 8000
function Command({ text }: { text: string }) {
  return (
    <div className="pairing-command" dir="ltr">
      <code>{text}</code>
      <Button plain size={15} icon={Copy} label={uiText('Copy command')} onClick={() => void copy(text)} />
    </div>
  )
}

type Props = {
  stayInPicker?: boolean
  gateway?: RemoteGatewayState['gateways'][number]
  initialAddress?: string
  /** A setup code read from a QR code. */
  initialSetup?: string
  initialError: string
  cancel: () => void
  close: () => void
}

export function OpenClawSignIn({ gateway, initialAddress, initialSetup, initialError, cancel, close, stayInPicker }: Props) {
  const form = useId()
  const [address, setAddress] = useState(gateway?.base ?? initialAddress ?? '')
  const [checkedAddress, checkAddress] = useState(false)
  const [name, setName] = useState(gateway?.name ?? '')
  const [method, choose] = useState<OpenClawLogin['method']>(initialSetup ? 'setup' : 'token')
  const [management,manage]=useState(false)
  const [secret, setSecret] = useState(initialSetup ?? '')
  const [scanning, scan] = useState(false)
  const [access, protect] = useState(false)
  const [client, setClient] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [error, fail] = useState(initialError)
  const mac = useHQ((s) => s.host?.platform === 'darwin')
  const desktop = useHQ((s) => macOrWindows(s.host?.platform))
  const linux = useHQ((s) => s.host?.platform === 'linux')
  const [pending, wait] = useState(false)
  const [approval, request] = useState<{ id?: string; checks: number; after: number }>()
  const [finding, look] = useState<'nearby' | 'certificate'>()
  const [nearby, results] = useState<NearbyClaw[]>()
  const [certificate, inspect] = useState<{ address: string; fingerprint: string; trusted: boolean }>()
  const [accepted, trust] = useState('')
  const [warning, warn] = useState('')
  const consented = useRef('')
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
    (!access || (destination.startsWith('wss://') && !!client.trim() && !!clientSecret.trim())) &&
    (!fingerprint || confirmation === accepted)
  function changeAddress(value: string) {
    manage(false)
    inspect(undefined)
    trust('')
    checkAddress(false)
    setAddress(value)
    setClient('')
    setClientSecret('')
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
    if (warning) stop.current?.focus()
    else if (pending || approval) {
      if (!approval?.checks) stop.current?.focus()
    } else
      body.current
        ?.querySelector<HTMLInputElement>(setup || gateway || address ? 'input[data-secret]' : 'input')
        ?.focus()
  }, [pending, method, warning, scanning])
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
    if (warning) return warn('')
    if (approval) {
      attempt.current = undefined
      wait(false)
      request(undefined)
      void window.hq.call('gatewayCancel', undefined).catch((e) => fail(errorText(e)))
      return
    }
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
    const unencrypted = unencryptedOpenClaw(destination)
    // Signing in again to a saved address was already accepted.
    if (unencrypted && !gateway && consented.current !== destination) return warn(destination)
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
        ...(unencrypted ? { cleartext: true } : {}),
        ...(access ? { access: { client: client.trim(), secret: clientSecret.trim() } } : {}),
        ...(fingerprint ? { tlsFingerprint: fingerprint } : {}),
      })
      if (id !== attempt.current) return
      if (result?.pairing) {
        const { request: id } = result
        request((old) => ({ id: id ?? old?.id, checks: old ? old.checks + 1 : 0, after: Date.now() }))
      }
      else close()
    } catch (e) {
      if (id !== attempt.current) return
      const message = errorText(e)
      // The request is still waiting. Only slow down.
      if (approval && /limiting requests|busy or reloading|still starting/i.test(message)) {
        request({ ...approval, checks: approval.checks + 1, after: Date.now() + 30000 })
        return
      }
      request(undefined)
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

  useEffect(() => {
    if (!approval || pending) return
    const timer = window.setTimeout(
      () => void connect(),
      Math.max(0, approval.after - Date.now()) + pause(approval.checks),
    )
    return () => window.clearTimeout(timer)
  }, [approval, pending])

  if (scanning)
    return (
      <ReadQRCode
        hint={uiText('Use the QR code from /pair qr in your OpenClaw chat or openclaw qr in Terminal.')}
        close={() => scan(false)}
        accept={(code) => {
          if (code.kind === 'hermes' && code.link) return codeErrors.openClaw
          setClient('')
          setClientSecret('')
          if ('setup' in code) {
            // Keep the address and certificate checks between reading the code and connecting.
            choose('setup')
            inspect(undefined)
            trust('')
            manage(false)
            setSecret(code.setup)
          } else {
            if (gateway) return 'Use a code for the saved address or add a new gateway.'
            choose('token')
            changeAddress(openClawAddress(code.address))
          }
          scan(false)
        }}
      />
    )
  return (
    <Dialog
      label={warning ? uiText('Connect Without Encryption?') : gateway ? 'Sign in to OpenClaw again' : uiText("Connect to OpenClaw")}
      header
      className="gateways-dialog gateway-login openclaw-login"
      onClose={back}
      footer={
        warning ? (
          <>
            <button ref={stop} className="secondary" onClick={back}>
              {uiText('Cancel')}
            </button>
            <button
              className="primary"
              onClick={() => {
                consented.current = warning
                warn('')
                void connect()
              }}
            >
              {uiText('Connect Anyway')}
            </button>
          </>
        ) : approval ? (
          <>
            <button ref={stop} className="secondary" onClick={back}>
              {uiText("Back")}
            </button>
            <button className="primary" disabled={pending} onClick={() => void connect()}>
              {pending ? uiText('Checking…') : uiText('Check now')}
            </button>
          </>
        ) : pending ? (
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
        {warning ? (
          <div className="pairing-wait" role="alert">
            <h3>
              <TriangleAlert size={18} />
              {uiText('Unencrypted')}
            </h3>
            <p>
              {uiText('"%1$@" (%2$@) uses an unencrypted local WebSocket connection (ws://). Anyone on this network could observe credentials or spoof this gateway. Only continue on a network you trust.')
                .replace('%1$@', () => name.trim() || new URL(warning).hostname)
                .replace('%2$@', () => warning.replace(/\/$/, ''))}
            </p>
          </div>
        ) : approval ? (
          <div className="pairing-wait">
            <h3>
              <ShieldCheck size={18} />
              {uiText('Approve this device in OpenClaw')}
            </h3>
            <p>
              {uiText('The gateway has your sign-in. Its owner approves this device once, in one of these ways:')}
            </p>
            <span className="field-label">{uiText('In your OpenClaw chat')}</span>
            <Command text={approval.id ? '/pair approve ' + approval.id : '/pair approve'} />
            <span className="field-label">{uiText('Or in Terminal on the gateway')}</span>
            <Command text={approval.id ? 'openclaw devices approve ' + approval.id : 'openclaw devices list'} />
            <p role="status" className="hint">
              <Spinner size={15} />
              {uiText('Waiting for approval. HQ keeps checking and connects by itself.')}
            </p>
          </div>
        ) : pending ? (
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
            <div className="claw-discovery">
              <button className="link" type="button" disabled={!!finding} onClick={() => { fail(''); scan(true) }}>
                <ScanQrCode size={16} /> {uiText('Read a QR code')}
              </button>
            </div>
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
                      body.current?.querySelector<HTMLInputElement>('input[data-secret]')?.focus()
                    }}
                  >
                    <Laptop size={16} /> {mac ? 'Use this Mac · port 18789' : 'Use this computer · port 18789'}
                  </button>
                )}
              </div>
            )}
            {!setup && (
              <div className="claw-discovery">
                {(desktop || linux) && !gateway && (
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
                    {mac
                      ? 'No nearby gateways found. Check Local Network access or enter an address.'
                      : 'No nearby gateways found. Check that both computers are on the same network, or enter an address.'}
                  </p>
                )}
                {nearby.map((item) => (
                  <button
                    type="button"
                    className="secondary"
                    key={item.host + ':' + item.port}
                    disabled={!!finding || !item.address}
                    title={item.address}
                    onClick={() => {
                      if (!item.address) return
                      changeAddress(item.address)
                      if (!name) setName(item.name)
                      results(undefined)
                      body.current?.querySelector<HTMLInputElement>('input[data-secret]')?.focus()
                    }}
                  >
                    {item.name} · {item.address ?? item.host + ' needs a secure address'}
                    {item.address && unencryptedOpenClaw(item.address) && <small> · {uiText('Unencrypted')}</small>}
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
              key={method}
              data-secret
              reveal={!setup}
              label={
                setup ? 'OpenClaw setup code' : method === 'token' ? 'Gateway token' : uiText("Gateway password")
              }
              placeholder={setup ? 'Paste your code from OpenClaw' : undefined}
              type="password"
              maxLength={setup ? 16384 : 8192}
              value={secret}
              change={(v) => {
                if (setup) {
                  // Another code can name another gateway, which must not get this token.
                  setClient('')
                  setClientSecret('')
                  trust('')
                  manage(false)
                }
                setSecret(v)
              }}
            />
            {access ? (
              <>
                <p className="hint" role="status">
                  {uiText('Check this address before you continue. HQ sends your service token here and saves it with your encrypted sign-in.')}
                </p>
                <Field label={uiText('Access client ID')} maxLength={512} value={client} change={setClient} />
                <Field label={uiText('Access client secret')} type="password" maxLength={8192} value={clientSecret} change={setClientSecret} />
              </>
            ) : (
              <div className="claw-discovery">
                <button className="link" type="button" onClick={() => protect(true)}>
                  <ShieldCheck size={16} /> {uiText('Behind Cloudflare Access?')}
                </button>
              </div>
            )}
            {limited && <p className="hint">{uiText("This setup code allows chat access only.")}</p>}
            {!limited && (mac || linux) && <label className="gateway-check">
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
            {access && destination.startsWith('ws://') && !addressError && (
              <p className="error" role="alert">{uiText('Use a secure OpenClaw address with Cloudflare Access.')}</p>
            )}
            {(error || codeError || ((checkedAddress || secret) && addressError)) && (
              <p className="error" role="alert">
                {errorWords(error || codeError || addressError)}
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
