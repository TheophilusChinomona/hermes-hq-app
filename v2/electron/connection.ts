import pkg from '../package.json' with { type: 'json' }
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { accessSync, constants, existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { GatewayClient, type GatewayConnection } from '../vendor/hermes/node/gateway-client'

const exec = promisify(execFile)
export const validProfile = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value)

export function localCommand() {
  const home = homedir()
  const paths = [
    join(home, '.local/bin'),
    join(home, '.hermes/hermes-agent/.hermes/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  const bin =
    process.env.HQ_BOT_HERMES || paths.map((p) => join(p, 'hermes')).find((p) => existsSync(p)) || 'hermes'
  const env = {
    ...process.env,
    PATH: [...paths, process.env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin'].join(':'),
  }
  return { bin, env, cwd: home }
}

// Recheck the same locations as attach after installation. The renderer only
// needs to know which instructions to show, never the user's path or environment.
export function localInstallation() {
  const { bin, env, cwd } = localCommand()
  const paths = isAbsolute(bin) ? [bin] : env.PATH.split(delimiter).map(dir => resolve(cwd, dir, bin))
  for (const path of paths) {
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return 'installed'
    } catch {
      // Another PATH entry may contain the executable.
    }
  }
  if (process.env.HQ_BOT_HERMES) return 'override'
  return bootstrap('default') ? 'installed' : 'missing'
}

// Hermes ships this faster equivalent of 'gateway attach' with source installs.
// Only run a helper under the local Hermes installation, never in a bot workspace.
export function bootstrap(profile: string) {
  if (
    process.env.HQ_BOT_HERMES ||
    (process.env.HERMES_HOME && process.env.HERMES_HOME !== join(homedir(), '.hermes'))
  )
    return
  const source = localSource()
  if (!source) return
  const { base, python, script } = source
  const home = profile === 'default' ? base : join(base, 'profiles', profile)
  if (!existsSync(home)) return
  return { python, script, home }
}

export function localSource() {
  const base = join(homedir(), '.hermes')
  const script = join(base, 'hermes-agent/ui-tui/scripts/gateway_bootstrap.py')
  if (!existsSync(script) || !existsSync(join(base, 'tools'))) return
  const python = readdirSync(join(base, 'tools'))
    .filter((s) => /^python-3\.\d+\.\d+/.test(s))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((name) => join(base, 'tools', name, 'bin/python3'))
    .find((f) => existsSync(f))
  if (python) return { python, script, base, root: resolve(script, '../../..') }
}

// Group membership spans local profiles. Hermes Desktop uses the interactive
// host scope for this operation. Reuse the official owner discovery and
// ticket APIs and keep this grant off the ordinary conversation sockets.
const roomDiscovery = `
import contextlib, json, sys
from pathlib import Path
root = Path(sys.argv[1])
sys.path.insert(0, str(root))
with contextlib.redirect_stdout(sys.stderr):
    from pm.environments import activate_dependencies
    activate_dependencies(root)
    from hermes_constants import get_hermes_home
    from hermes_cli.gateway_runtime import attachable, discover_gateway_endpoint
    from hermes_cli.gateway_runtime_attach import mint_ticket, scrub_client_launch_env
    from hermes_cli.gateway_client import gateway_ws_target
    scrub_client_launch_env()
    home = get_hermes_home()
    target = discover_gateway_endpoint(home, timeout=5)
    if not attachable(target) or target.endpoint.profile_id != str(home.resolve()):
        raise RuntimeError("The primary Hermes gateway is unavailable")
    endpoint = target.endpoint
    url, protocols = gateway_ws_target(endpoint, mint_ticket(home, endpoint, scope="host"))
print(json.dumps(dict(url=url, protocols=protocols, profile_id=endpoint.profile_id, instance_id=endpoint.instance_id)))
`

const MAX_LOCAL_GRANTS = 4
let activeGrants = 0
const grantWaiters: (() => void)[] = []

function acquireGrant(signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? Error('Aborted'))
  if (activeGrants < MAX_LOCAL_GRANTS) {
    activeGrants++
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const wake = () => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    const onAbort = () => {
      const idx = grantWaiters.indexOf(wake)
      if (idx >= 0) grantWaiters.splice(idx, 1)
      reject(signal?.reason ?? Error('Aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    grantWaiters.push(wake)
  })
}

function releaseGrant() {
  const next = grantWaiters.shift()
  if (next) next()
  else activeGrants = Math.max(0, activeGrants - 1)
}

async function grant(profile: string, start: boolean, rooms: boolean, signal?: AbortSignal) {
  await acquireGrant(signal)
  try {
    signal?.throwIfAborted()
    const { bin, env, cwd } = localCommand()
    const flags = start ? ['--start'] : []
    const options = { cwd, env, timeout: start ? 75000 : 18000, windowsHide: true, signal }
    const fast = bootstrap(profile)
    if (fast) {
      try {
        const args =
          rooms && profile === 'default'
            ? ['-I', '-c', roomDiscovery, resolve(fast.script, '../../..')]
            : ['-I', fast.script, ...flags]
        const { stdout } = await exec(fast.python, args, {
          ...options,
          env: { ...env, HERMES_HOME: fast.home },
        })
        return { output: stdout, expected: realpathSync(fast.home) }
      } catch {
        signal?.throwIfAborted()
        /* fall through to the installed CLI for other layouts */
      }
    }
    const { stdout } = await exec(bin, ['--profile', profile, 'gateway', 'attach', '--json', ...flags], options)
    return { output: stdout, expected: undefined }
  } finally {
    releaseGrant()
  }
}

// A one-use grant is read from stdout and passed straight to the WebSocket.
// Never forward the subprocess error object (it contains stdout) to the UI.
export async function attach(profile = 'default', start = false, rooms = false, signal?: AbortSignal): Promise<GatewayConnection> {
  if (!validProfile(profile)) throw new Error('Invalid Hermes profile name.')
  let record: Awaited<ReturnType<typeof grant>>
  try {
    record = await grant(profile, start, rooms, signal)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT')
      throw new Error('Install Hermes Agent or set HQ_BOT_HERMES to the path of the Hermes CLI.')
    throw new Error(
      'Could not reach the Hermes gateway for ' + profile + '. Check that Hermes Agent is running.',
    )
  }
  try {
    const raw = JSON.parse(record.output)
    const { url, protocols } = raw
    const endpoint = raw.endpoint ?? raw
    if (record.expected && endpoint.profile_id !== record.expected) throw new Error()
    const target = new URL(url)
    if (
      !['ws:', 'wss:'].includes(target.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !Array.isArray(protocols) ||
      !protocols.length ||
      !endpoint.instance_id ||
      !endpoint.profile_id
    )
      throw new Error()
    return { url, protocols, profile_id: endpoint.profile_id, instance_id: endpoint.instance_id }
  } catch {
    throw new Error('Hermes returned an invalid local connection. Check the installed gateway version.')
  }
}

// Keep only the local origin, without the one-time grant, for sibling services.
export const gatewayBinding = new WeakMap<GatewayClient,import('./gatewayHttp').BoundGateway>()
export const gatewayOrigin = new WeakMap<GatewayClient, string>()
export function clientFor(
  profile = 'default',
  start = false,
  rooms = false,
  remote?: () => Promise<GatewayConnection>,
) {
  const client: GatewayClient = new GatewayClient({
    source: 'gui',
    replySurface: 'desktop',
    client: { name: 'hq-bot', version: pkg.version },
    connect:
      remote ??
      (async (initial, _recover, signal) => {
        const grant = await attach(profile, start && initial, rooms, signal)
        signal?.throwIfAborted()
        const origin=new URL(grant.url).origin
        gatewayOrigin.set(client,origin)
        gatewayBinding.set(client,{origin:origin.replace(/^ws/,'http'),instance_id:grant.instance_id,profile_id:grant.profile_id})
        return grant
      }),
    requestTimeoutMs: 45000,
    startupTimeoutMs: start ? 80000 : 22000,
  })
  return client
}
