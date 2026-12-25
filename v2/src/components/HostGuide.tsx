import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ArrowUpRight, Copy } from 'lucide-react'
import { Button, copy } from './ui'
import { toast } from '../store'

const install = 'https://hermesagent.com/docs/getting-started/installation'
const targets = ['Another Mac', 'Linux server', 'Windows', 'Custom HTTPS'] as const
const env = [
  'HERMES_DASHBOARD_BASIC_AUTH_USERNAME=your-username',
  'HERMES_DASHBOARD_BASIC_AUTH_PASSWORD=your-long-password',
  'HERMES_DASHBOARD_BASIC_AUTH_SECRET=your-generated-secret',
  'HERMES_DASHBOARD_PUBLIC_URL=https://your-host.your-tailnet.ts.net',
].join('\n')
const common = () => computerWords(
  'Install Tailscale on the host and this Mac. Sign in to the same network. Enable MagicDNS and HTTPS certificates in the Tailscale admin console.')
const serve = 'tailscale serve --bg 9119'
const other = 'tailscale serve --bg --https=8443 9119'
const dashboard = 'hermes dashboard --no-open'
function Command({ label, text }: { label: string; text: string }) {
  return (
    <div className="host-command">
      <code>{text}</code>
      <Button plain size={15} icon={Copy} label={'Copy ' + label} onClick={() => void copy(text)} />
    </div>
  )
}

export function HostGuide() {
  const [choice, pick] = useState<string>(targets[0])
  const [occupied, alternate] = useState(false)
  const windows = choice === 'Windows',
    custom = choice === 'Custom HTTPS'
  const shell = windows ? 'PowerShell' : choice === 'Another Mac' ? 'Terminal' : 'a terminal or SSH session'
  const secret = windows
    ? '[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))'
    : 'openssl rand -base64 32'
  const proxy =
    'Use your existing VPN or HTTPS reverse proxy with a trusted certificate. Keep port 9119 on the host’s loopback interface. Forward WebSocket upgrades as well as dashboard requests.'
  const port = occupied
    ? 'Use port 8443 if it is free. Include :8443 in the address.'
    : 'Only use this command when the default port is available. It replaces any site using that port.'
  const login =
    'If you already use Nous or another dashboard sign-in, keep it and skip to step 4. Only set up a new password on a private network. Generate a secret ' +
    (windows ? 'in PowerShell 7' : 'on the host') +
    ' and keep it private.'
  const configure =
    'In the Hermes .env file on the host, replace all four placeholders. Use a unique password and the full HTTPS address, including any custom port.'
  const restart =
    'If you changed settings, restart the dashboard on the host. Leave it running. Enter the HTTPS address in HQ and use your existing sign-in or the dashboard password you just set.'
  const setup = [
    '1. Open ' + shell + ' on the computer running Hermes. Check your installation with hermes --version.',
    '2. Use a private address.',
    ...(custom
      ? [proxy]
      : [
          common(),
          'Check for an existing site first.',
          'tailscale serve status',
          port,
          occupied ? other : serve,
        ]),
    '3. ' + login,
    secret,
    configure,
    env,
    '4. ' + restart,
    dashboard,
  ].join('\n\n')
  return (
    <details className="gateway-assist host-guide">
      <summary>{uiText("Set up or repair a host")}</summary>
      <label className="field-label">
        Computer running Hermes
        <select
          className="field"
          value={choice}
          onChange={(e) => {
            pick(e.target.value)
            alternate(false)
          }}
        >
          {targets.map((target) => (
            <option key={target}>{target}</option>
          ))}
        </select>
      </label>
      <h3>1. Check Hermes</h3>
      <p>
        {uiText("Open")} {shell} on the host.{' '}
        {windows ? 'Use the same Windows or WSL environment where you installed Hermes. ' : ''}If the command
        is missing, install Hermes and choose a model there.
      </p>
      <Command label={uiText("version check")} text="hermes --version" />
      <button
        type="button"
        className="link"
        onClick={() => void window.hq.call('external', { url: install }).catch(toast)}
      >
        Installation instructions <ArrowUpRight size={14} />
      </button>
      <h3>2. Use a private address</h3>
      {custom ? (
        <p>{proxy}</p>
      ) : (
        <>
          <p>{common()} Check for an existing site before using Serve.</p>
          <Command label={uiText("Serve status")} text="tailscale serve status" />
          <label className="gateway-check">
            <input type="checkbox" checked={occupied} onChange={(e) => alternate(e.target.checked)} />
            Another site already uses the default port
          </label>
          <p>{port}</p>
          <Command label={uiText("private address command")} text={occupied ? other : serve} />
        </>
      )}
      <h3>3. Configure dashboard sign-in</h3>
      <p>{login}</p>
      <Command label={uiText("secret generator")} text={secret} />
      <p>{configure}</p>
      <Command label={uiText("dashboard template")} text={env} />
      <h3>4. Check the connection</h3>
      <p>{restart}</p>
      <Command label={uiText("dashboard command")} text={dashboard} />
      <p>
        If the connection fails, check that the host is awake, both devices are on the same network and the
        port matches. For an older gateway, update Hermes on the host and restart the dashboard before
        retrying.
      </p>
      <Command label={uiText("gateway update")} text="hermes update" />
      <button type="button" className="secondary" onClick={() => void copy(setup)}>
        Copy setup steps
      </button>
    </details>
  )
}
