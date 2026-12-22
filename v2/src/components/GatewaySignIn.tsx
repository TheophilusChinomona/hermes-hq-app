import { uiText } from '../shared/localization'
import { HostGuide } from './HostGuide'
import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleHelp,
  Copy,
  Globe,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react'
import type { SignInOptions } from '../shared/gateways'
import { errorText } from '../shared/identity'
import { Dialog, Spinner, Toggle } from './ui'

const authGuide = 'https://hermesagent.com/docs/user-guide/features/webapp-auth'
const connectCommand =
  'curl -fsSL https://raw.githubusercontent.com/mrcharlesiv/hermes-hq/main/connect.sh | sh -s --'
const privateCommand = connectCommand + ' --private'
const guides = [
  ['Mac or Linux', 'https://github.com/mrcharlesiv/hermes-hq#readme'],
  ['Windows or a custom server', authGuide],
]

function AddressHelp({ onCopy }: { onCopy: (ready: boolean) => void }) {
  const [error, fail] = useState('')
  const [copied, mark] = useState('')
  const [computer, choose] = useState('Mac or Linux')
  const [privateOnly, restrict] = useState(true)
  const message = [
    'Help me connect HQ on my Mac to this computer running Hermes. Check where Hermes runs and how remote access is configured.',
    privateOnly
      ? 'Keep access private to my Tailscale network. Do not enable public access.'
      : 'Explain how a public HTTPS address with Nous sign-in would work.',
    'Preserve existing sign-in and network settings. Explain any changes and wait for my approval. I’ll enter passwords on the computer or sign-in page, never in chat.',
    computer === 'Windows'
      ? 'Use the Hermes sign-in guide at ' + authGuide + '.'
      : 'If remote access isn’t configured, review HQ Connect on the Mac or Linux host. Stop if your terminal runs elsewhere. After approval, run the command below and walk me through each NEXT STEP until DONE.\n\n' +
        connectCommand +
        ' --agent' +
        (privateOnly ? ' --private' : ''),
    'Check the connection and give me the HTTPS address and sign-in method to use in HQ.',
  ].join('\n\n')
  const sentToClipboard = copied === message
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => onCopy(sentToClipboard), [onCopy, sentToClipboard])
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  function resetCopy() {
    mark('')
    fail(sentToClipboard ? 'Settings changed. Copy the updated message before sending it.' : '')
  }
  async function copyGuide(text: string) {
    fail('')
    try {
      await navigator.clipboard.writeText(text)
      mark(text)
    } catch {
      fail(
        text === privateCommand
          ? 'Couldn’t copy. Select the command and press ⌘ C.'
          : text === message
            ? 'Couldn’t copy. Open Show the message, select the text and press ⌘ C.'
            : 'Couldn’t copy the link. Open the guide and copy its address from your browser.',
      )
    }
  }
  return (
    <div className="gateway-help">
      <h3 aria-live="polite">{sentToClipboard ? uiText("Message copied") : uiText("Ask your Hermes agent")}</h3>
      <ol className="gateway-handoff">
        <li>
          {sentToClipboard
            ? 'Open the chat where you usually talk to your Hermes agent.'
            : 'Copy the setup message below for Hermes on ' + computer + '.'}
        </li>
        <li>
          {!sentToClipboard && (
            <>
              Open your usual chat with <strong>{uiText("your Hermes agent")}</strong>.{' '}
            </>
          )}
          <strong>{uiText("Paste the message and send it.")}</strong> Review any changes before approving them.
        </li>
        <li>
          When Hermes replies with an <strong>https://</strong> address, come back here to enter it.
        </li>
      </ol>
      <button
        data-next
        className={sentToClipboard ? 'secondary' : 'primary'}
        onClick={() => void copyGuide(message)}
      >
        {sentToClipboard ? <Check size={16} /> : <Copy size={16} />}
        {sentToClipboard ? 'Copy again' : 'Copy message for Hermes'}
      </button>
      {error && (
        <p ref={alert} className="error" role="alert">
          {error}
        </p>
      )}
      <details className="gateway-assist">
        <summary>{uiText("Show the message")}</summary>
        <p className="gateway-message">{message}</p>
      </details>
      <label className="field-label">
        Where does your Bot run?
        <select
          className="field"
          value={computer}
          onChange={(event) => {
            choose(event.target.value)
            restrict(true)
            resetCopy()
          }}
        >
          <option>{uiText("Mac or Linux")}</option>
          <option>Windows</option>
        </select>
      </label>
      {computer !== 'Windows' && (
        <div className="gateway-guide">
          {uiText("Private Tailscale network")}
          <Toggle
            label={uiText("Private Tailscale network")}
            on={privateOnly}
            change={(value) => {
              restrict(value)
              resetCopy()
            }}
          />
        </div>
      )}
      <p>
        {privateOnly
          ? 'Tailscale links both computers privately. Sign in with the same account on both.'
          : 'A public address allows anyone to reach the sign-in page.'}
      </p>
      <h3>{uiText("Other ways to get the address")}</h3>
      <p>
        If someone manages your Bot, ask them for the HTTPS address. If you’ve run HQ Connect, it’s below the
        setup QR code in Terminal. Keep the port number if shown. Leave out passwords, keys and one-time
        sign-in links.
      </p>
      <details className="gateway-assist">
        <summary>{uiText("Use Terminal on Mac or Linux")}</summary>
        <p>
          On the computer running Hermes, open Terminal. This command downloads and runs HQ Connect to give
          Hermes a private address. Review the Mac or Linux guide below before running it.
        </p>
        <code className="gateway-command">{privateCommand}</code>
        <button className="secondary" onClick={() => void copyGuide(privateCommand)}>
          {copied === privateCommand ? 'Command copied' : 'Copy private setup command'}
        </button>
        <p>
          Follow the Nous and Tailscale sign-in prompts. Join the same Tailscale network on this Mac. Copy the
          HTTPS address below the QR code and return here.
        </p>
      </details>
      <HostGuide />
      <h3>{uiText("Check the link on this Mac")}</h3>
      <p>
        Keep the other computer awake. Open its HTTPS address in a browser here. If you see the sign-in page,
        enter the same address in HQ.
      </p>
      <p>
        If the page doesn’t open, check the port and your network. If you use Tailscale, connect both
        computers to the same network.
      </p>
      <h3>{uiText("Setup guides")}</h3>
      {guides.map(([label, url]) => (
        <div className="gateway-guide" key={url}>
          <button
            type="button"
            className="link"
            onClick={() => {
              fail('')
              void window.hq
                .call('external', { url })
                .catch(() => fail('Copy the guide link and open it in your browser.'))
            }}
          >
            {label} <ArrowUpRight size={15} />
          </button>
          <button
            className="link"
            aria-label={'Copy guide link for ' + label}
            onClick={() => void copyGuide(url)}
          >
            {copied === url ? (
              <>
                <Check size={14} /> {uiText("Copied")}
              </>
            ) : (
              uiText("Copy link")
            )}
          </button>
        </div>
      ))}
    </div>
  )
}

export function Field({
  label,
  change,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string
  change: (text: string) => void
}) {
  const id = useId()
  return (
    <>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="field"
        autoComplete="off"
        spellCheck={false}
        required
        {...input}
        onChange={(e) => change(e.target.value)}
      />
    </>
  )
}

type Props = {
  stayInPicker?: boolean
  gateway?: { base: string; name: string }
  start?: 'guide' | 'access'
  prefill?: { address: string; name: string }
  initialError: string
  onOpenClaw?: (address: string) => void
  cancel: () => void
  close: () => void
}

export function GatewaySignIn({ gateway, start, prefill, initialError, onOpenClaw, cancel, close, stayInPicker }: Props) {
  const form = useId()
  const [address, setAddress] = useState(gateway?.base ?? prefill?.address ?? '')
  const [name, setName] = useState(gateway?.name ?? prefill?.name ?? '')
  const [guide, help] = useState<'welcome' | 'form' | undefined>(start === 'guide' ? 'welcome' : undefined)
  const [messageCopied, setMessageCopied] = useState(false)
  const [access, protect] = useState(start === 'access')
  const [client, setClient] = useState('')
  const [secret, setSecret] = useState('')
  const [older, showOlder] = useState<SignInOptions>()
  const [options, discovered] = useState<SignInOptions>()
  const [passwordMode, setPasswordMode] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, fail] = useState(initialError)
  const [openClawMatch, setOpenClawMatch] = useState('')
  const [pending, wait] = useState<'probe' | 'login' | 'cancel'>()
  const attempt = useRef<symbol | undefined>(undefined)
  const body = useRef<HTMLDivElement>(null)
  const submit = useRef<HTMLButtonElement>(null)
  const stop = useRef<HTMLButtonElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const ready = options
    ? !passwordMode || (!!username.trim() && !!password)
    : !!address.trim() && (!access || (!!client.trim() && !!secret))

  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
    if (pending) stop.current?.focus()
    else {
      const focus = body.current?.querySelector<HTMLInputElement>('[data-next]') ?? submit.current
      focus?.focus()
    }
  }, [pending, options, passwordMode, guide, access, older])

  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error, pending])

  useEffect(
    () => () => {
      if (attempt.current) {
        attempt.current = undefined
        void window.hq.call('gatewayCancel', undefined).catch(() => {})
      }
    },
    [],
  )

  function resetAccess() {
    setClient('')
    setSecret('')
    protect(false)
  }

  function back() {
    if (attempt.current) {
      attempt.current = undefined
      wait('cancel')
      setPassword('')
      setSecret('')
      showOlder(undefined)
      if (access) discovered(undefined)
      void window.hq
        .call('gatewayCancel', undefined)
        .catch((e) => fail(errorText(e)))
        .finally(() => wait(undefined))
    } else if (pending) return
    else if (guide === 'welcome') cancel()
    else if (guide) help(undefined)
    else if (older) showOlder(undefined)
    else if (options) {
      fail('')
      setOpenClawMatch('')
      discovered(undefined)
      setPassword('')
      setSecret('')
    } else if (access) {
      fail('')
      setOpenClawMatch('')
      resetAccess()
    } else cancel()
  }

  async function proceed() {
    if (!ready || pending || attempt.current) return
    if (!options && /[?#@]/.test(address)) {
      fail(
        'Paste the gateway address alone. Leave out sign-in details and anything after a question mark or #.',
      )
      return
    }
    const id = Symbol()
    attempt.current = id
    const service = access ? { client: client.trim(), secret } : undefined
    wait(options ? 'login' : 'probe')
    fail('')
    setOpenClawMatch('')
    try {
      if (!options) {
        const found = await window.hq.call('gatewayProbe', { address: address.trim(), access: service })
        if (attempt.current !== id) return
        showOlder(undefined)
        if (found.openClaw) {
          setAddress(found.address)
          setOpenClawMatch(found.address.replace(/^http(s?):/i, 'ws$1:'))
          setSecret('')
          fail('This address is an OpenClaw gateway, not Hermes. Connect with OpenClaw instead.')
        } else if (found.olderRelease) {
          showOlder(found)
        } else if (found.protected) {
          setAddress(found.address)
          protect(true)
          setSecret('')
          if (service) fail('Cloudflare didn’t accept this service token. Check the client ID and secret.')
        } else if (found.outdated) {
          setSecret('')
          fail(
            'This gateway doesn’t offer a supported sign-in method. Update Hermes or enable remote sign-in on that computer, then try again.',
          )
        } else {
          discovered(found)
          setPasswordMode(!found.browser)
        }
        return
      }

      await window.hq.call('gatewayAdd', {
        stayInPicker,
        address: options.address,
        name: name.trim(),
        access: service,
        ...(passwordMode ? { method: 'password', username, password } : {}),
      })
      if (attempt.current === id) close()
    } catch (e) {
      if (attempt.current !== id) return
      const message = errorText(e)
      showOlder(undefined)
      setPassword('')
      const accessError = /Cloudflare|Access administrator|service token/i.test(message)
      if (!options || accessError) {
        setSecret('')
        if (accessError) {
          protect(true)
          discovered(undefined)
        }
      }
      fail(
        !options &&
          message.includes('Couldn’t reach the HTTPS gateway') &&
          !/Local Network|certificate|plain HTTP|speak HTTPS|refused/i.test(message)
          ? message +
              ' Keep the other computer awake. Check Local Network permission in macOS System Settings and that this Mac trusts the gateway’s HTTPS certificate. If you use Tailscale, check that both devices are connected to the same network.'
          : message,
      )
    } finally {
      if (attempt.current === id) {
        attempt.current = undefined
        wait(undefined)
      }
    }
  }

  return (
    <Dialog
      label={
        guide
          ? uiText("Find your address")
          : access && !options
            ? 'Cloudflare Access'
            : gateway
              ? uiText("Sign in again")
              : uiText("Add gateway")
      }
      header
      className="gateways-dialog gateway-login"
      onClose={back}
      footer={
        guide ? (
          <button
            ref={submit}
            className={messageCopied ? 'primary' : 'secondary'}
            onClick={() => help(undefined)}
          >
            {guide === 'welcome' ? uiText("I have the address") : uiText("Back to address")}
          </button>
        ) : pending ? (
          <button ref={stop} className="secondary" disabled={pending === 'cancel'} onClick={back}>
            {pending === 'cancel' ? uiText("Canceling…") : pending === 'probe' ? uiText("Cancel check") : uiText("Cancel sign-in")}
          </button>
        ) : (
          <>
            <button className="secondary" onClick={back}>
              {options || access || older ? uiText("Back") : uiText("Cancel")}
            </button>
            <button ref={submit} className="primary" type="submit" form={form} disabled={!ready}>
              {older ? uiText("Check again") : !options ? (
                <>
                  {access ? uiText("Check access") : uiText("Continue")} <ArrowRight size={16} />
                </>
              ) : passwordMode ? (
                uiText("Sign in")
              ) : (
                <>
                  <span>
                    Sign in with <bdi>{options.browser}</bdi>
                  </span>{' '}
                  <ArrowUpRight size={16} />
                </>
              )}
            </button>
          </>
        )
      }
    >
      <div className="dialog-body" ref={body}>
        {older?.olderRelease && !pending ? (
          <form id={form} onSubmit={e => { e.preventDefault(); void proceed() }}>
            <h3>{uiText("Update Hermes")}</h3>
            <p className="gateway-instructions" role="status">
              This gateway runs the {older.olderRelease.date} release. Some features need Hermes 2026.9.21 or later.
              {older.olderRelease.canUpdate ? ' Run “hermes update” on the gateway computer, then check again.'
                : ' Update Hermes with the tool used to install it, then check again.'}
            </p>
            {error && <p ref={alert} role="alert" className="error">{error}</p>}
            {!older.outdated && <button className="secondary" type="button" onClick={() => {
              discovered(older)
              setPasswordMode(!older.browser)
              showOlder(undefined)
            }}>{uiText("Continue anyway")}</button>}
          </form>
        ) : guide ? (
          <AddressHelp onCopy={setMessageCopied} />
        ) : (
          <form
            id={form}
            onInput={() => fail('')}
            onSubmit={(e) => {
              e.preventDefault()
              void proceed()
            }}
          >
            {(!access || options) && (
              <ol className="gateway-steps" aria-label={uiText("Gateway setup")}>
                <li aria-current={!options ? 'step' : undefined}>
                  <span>{options ? <Check size={15} /> : '1'}</span> {uiText("Address")}
                </li>
                <li aria-current={options ? 'step' : undefined}>
                  <span>2</span> {uiText("Sign in")}
                </li>
              </ol>
            )}
            {pending ? (
              <p className="gateway-wait" role="status">
                <Spinner size={19} />
                {pending === 'cancel'
                  ? uiText("Canceling…")
                  : pending === 'probe'
                    ? uiText("Checking sign-in options…")
                    : passwordMode
                      ? uiText("Verifying your sign-in…")
                      : access
                        ? uiText("Use the separate HQ sign-in window, then return here.")
                        : 'Finish signing in with ' +
                          options?.browser +
                          ' in your default browser, then return to HQ.'}
              </p>
            ) : options ? (
              <>
                <div className="gateway-destination">
                  <Globe size={19} />
                  <div>
                    <h3>
                      <bdi>{name.trim() || 'Hermes'}</bdi>
                    </h3>
                    <bdi>{options.address}</bdi>
                  </div>
                </div>
                {options.password && options.browser && (
                  <div className="gateway-method" role="group" aria-label={uiText("Sign-in method")}>
                    {['Browser', 'Password'].map((label, index) => (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={passwordMode === !!index}
                        onClick={() => {
                          setPassword('')
                          fail('')
                          setPasswordMode(!!index)
                        }}
                      >
                        {uiText(label)}
                      </button>
                    ))}
                  </div>
                )}
                {passwordMode ? (
                  <>
                    <p className="gateway-instructions">
                      {uiText("Use the username and password for this Hermes dashboard. Your AI provider may have a different login.")}
                    </p>
                    <Field
                      label={uiText("Gateway username")}
                      autoComplete="username"
                      data-next={!username || undefined}
                      maxLength={512}
                      value={username}
                      change={setUsername}
                    />
                    <Field
                      label={uiText("Gateway password")}
                      autoComplete="current-password"
                      data-next={!!username || undefined}
                      type="password"
                      maxLength={8192}
                      value={password}
                      change={setPassword}
                    />
                  </>
                ) : (
                  <p className="gateway-instructions">
                    {uiText("Use the account you set up with Hermes.")}{' '}
                    {access
                      ? uiText("HQ opens a separate sign-in window.")
                      : uiText("Finish in your default browser, then return here.")}
                  </p>
                )}
                <p className="hint">
                  <LockKeyhole size={15} />
                  {passwordMode ? uiText("HQ uses your password once.") + " " : uiText("Each gateway opens in its own window.") + " "}
                  {uiText("HQ saves your sign-in encrypted on this Mac.")}
                </p>
              </>
            ) : (
              <>
                {!access && (
                  <p className="gateway-instructions">
                    {uiText("Paste the HTTPS address from Hermes, including the port if shown. HQ will check which sign-in methods are available.")}
                  </p>
                )}
                <Field
                  label={uiText("Gateway address")}
                  data-next={!access || !address || undefined}
                  inputMode="url"
                  dir="ltr"
                  placeholder="https://studio.example.com:10000"
                  value={address}
                  change={(value) => {
                    setAddress(value)
                    setOpenClawMatch('')
                    setUsername('')
                    setClient('')
                    setSecret('')
                  }}
                />
                {access ? (
                  <>
                    <p className="hint" role="status">
                      {uiText("Check this address before you continue. HQ sends your service token here and saves it with your encrypted sign-in.")}
                    </p>
                    <Field
                      label={uiText("Access client ID")}
                      data-next={(!!address && !client) || undefined}
                      maxLength={512}
                      value={client}
                      change={setClient}
                    />
                    <Field
                      label={uiText("Access client secret")}
                      data-next={!!client || undefined}
                      type="password"
                      maxLength={8192}
                      value={secret}
                      change={setSecret}
                    />
                  </>
                ) : (
                  <>
                    <Field
                      label={uiText("Gateway name (optional)")}
                      placeholder="Studio"
                      value={name}
                      maxLength={64}
                      required={false}
                      change={setName}
                    />
                    <div className="gateway-options">
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          fail('')
                          setMessageCopied(false)
                          help('form')
                        }}
                      >
                        <CircleHelp size={16} /> {uiText("Find your address")}
                      </button>
                      <button
                        type="button"
                        className="link"
                        disabled={!address.trim()}
                        onClick={() => {
                          fail('')
                          protect(true)
                        }}
                      >
                        <ShieldCheck size={16} /> Cloudflare Access
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </form>
        )}
        {!guide && error && (
          <p ref={alert} className="error" role="alert">
            {error}
          </p>
        )}
        {!guide && openClawMatch && onOpenClaw && (
          <div className="gateway-options">
            <button type="button" className="primary" onClick={() => onOpenClaw(openClawMatch)}>
              {uiText("Connect with OpenClaw")} <ArrowRight size={16} />
            </button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
