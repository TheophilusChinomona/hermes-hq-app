import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import SSH, { type Client, type IdentityCallback, type ParsedKey, type SFTPWrapper } from 'ssh2'
import type { SSHChoice, SSHChallenge, SSHHost } from '../src/shared/ssh'

export type SSHLogin = SSHHost & { fingerprint: string; privateKey?: string; agentKey?: string }
export type SSHRecord = { base: string; ssh: SSHLogin }
const digest = (raw: Buffer) =>
  'SHA256:' + createHash('sha256').update(raw).digest('base64url').replace(/-/g, '+').replace(/_/g, '/')
const validPin = (v: unknown) => typeof v === 'string' && /^SHA256:[\w+/]{43}$/.test(v)
const changed =
  'The SSH host key changed. Check the fingerprint with the server owner before adding a new gateway.'
const refused = 'SSH did not accept this key. Add the public key on the host, or choose another SSH key.'
const stopped = 'SSH sign-in cancelled.'
export function validateHost(q: SSHHost): SSHHost {
  const host =
    typeof q?.host === 'string'
      ? q.host
          .trim()
          .replace(/^\[([^\]]+)\]$/, '$1')
          .toLowerCase()
      : ''
  if (
    !host ||
    host.length > 253 ||
    (!isIP(host) && !host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
  )
    throw Error('Enter a host name or IP address without a scheme, path or port.')
  const user = typeof q.user === 'string' ? q.user.trim() : ''
  if (!/^[\w.][\w.\-@]{0,127}$/.test(user)) throw Error('Enter the SSH user name on this computer.')
  if (![q.port, q.dashboard].every((port) => Number.isInteger(port) && port >= 1 && port <= 65535))
    throw Error('Enter port numbers from 1 to 65535.')
  return { host, user, port: q.port, dashboard: q.dashboard }
}
export const sshBase = (q: SSHHost) =>
  'ssh://' + (isIP(q.host) === 6 ? '[' + q.host + ']' : q.host) + ':' + q.port
export function isSSHRecord(record: SSHRecord) {
  try {
    const { ssh } = record
    return (
      record.base === sshBase(validateHost(ssh)) &&
      validPin(ssh.fingerprint) &&
      (ssh.agentKey
        ? validPin(ssh.agentKey) && !ssh.privateKey
        : typeof ssh.privateKey === 'string' &&
          ssh.privateKey.startsWith('-----BEGIN OPENSSH PRIVATE KEY-----') &&
          ssh.privateKey.length < 8192)
    )
  } catch {
    return false
  }
}

export type SSHConfigEntry = {
  hostName?: string
  user?: string
  port?: number
  identityAgent?: string
  identityFiles: string[]
  exactMatch: boolean
}

function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp('^' + escaped + '$', 'i').test(value)
}

function hostPatternsMatch(patterns: string[], alias: string): { matched: boolean; exact: boolean } {
  let positive = false
  let exact = false
  for (const raw of patterns) {
    if (!raw) continue
    if (raw.startsWith('!')) {
      if (globMatch(raw.slice(1), alias)) return { matched: false, exact: false }
    } else if (globMatch(raw, alias)) {
      positive = true
      if (raw !== '*' && raw !== '*.*') exact = true
    }
  }
  return { matched: positive, exact }
}

function expandConfigPath(raw: string, homeDir: string): string {
  const quoted = /^"(.*)"$/.exec(raw.trim())
  const unquoted = quoted ? quoted[1].trim() : raw.trim().replaceAll('\\ ', ' ')
  if (!unquoted) return ''
  const envExpanded = unquoted
    .replace(/^\$\{HOME\}(?=\/|$)/, homeDir)
    .replace(/^\$HOME(?=\/|$)/, homeDir)
    .replace(/^%d(?=\/|$)/, homeDir)
  if (envExpanded === '~') return homeDir
  if (envExpanded.startsWith('~/')) return join(homeDir, envExpanded.slice(2))
  return envExpanded
}

function tokenizeConfigValues(raw: string): string[] {
  const out: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '"') {
      inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && /\s/.test(ch)) {
      if (current) {
        out.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current) out.push(current)
  return out
}

function validHostName(value: string): boolean {
  const host = value.trim().replace(/^\[([^\]]+)\]$/, '$1').toLowerCase()
  return (
    !!host &&
    host.length <= 253 &&
    (isIP(host) !== 0 ||
      host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
  )
}

/**
 * Safely parses OpenSSH `ssh_config(5)` for a single host alias without executing
 * `Match exec`, `ProxyCommand`, or external includes. First matching directive wins.
 */
export function parseSSHConfig(text: string, hostAlias: string, homeDir = homedir()): SSHConfigEntry {
  const entry: SSHConfigEntry = { identityFiles: [], exactMatch: false }
  const alias = hostAlias.trim().toLowerCase()
  if (!alias) return entry
  let active = true
  let blockExact = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([A-Za-z][A-Za-z0-9_-]*)(?:\s*=\s*|\s+)(.+)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const rawVal = match[2].trim()
    if (key === 'match') {
      active = false
      blockExact = false
      continue
    }
    if (key === 'host') {
      const result = hostPatternsMatch(tokenizeConfigValues(rawVal), alias)
      active = result.matched
      blockExact = result.exact
      if (active && blockExact) entry.exactMatch = true
      continue
    }
    if (!active) continue
    const val = rawVal.replace(/^"(.*)"$/, '$1').trim()
    if (!val) continue
    if (key === 'hostname' && entry.hostName === undefined) {
      const expanded = val.replaceAll('%h', alias).toLowerCase()
      if (validHostName(expanded)) entry.hostName = expanded.replace(/^\[([^\]]+)\]$/, '$1')
    } else if (key === 'user' && entry.user === undefined) {
      if (/^[\w.][\w.\-@]{0,127}$/.test(val)) entry.user = val
    } else if (key === 'port' && entry.port === undefined) {
      if (/^\d{1,5}$/.test(val)) {
        const port = Number(val)
        if (port >= 1 && port <= 65535) entry.port = port
      }
    } else if (key === 'identityagent' && entry.identityAgent === undefined) {
      if (/^none$/i.test(val)) entry.identityAgent = 'none'
      else if (val === 'SSH_AUTH_SOCK' || val === '$SSH_AUTH_SOCK') entry.identityAgent = 'SSH_AUTH_SOCK'
      else {
        const expanded = expandConfigPath(val, homeDir)
        if (expanded && isAbsolute(expanded) && !/[\x00-\x1f\x7f]/.test(expanded))
          entry.identityAgent = expanded
      }
    } else if (key === 'identityfile') {
      const expanded = expandConfigPath(val, homeDir)
      if (expanded && !/[\x00-\x1f\x7f]/.test(expanded)) {
        const resolved = isAbsolute(expanded) ? expanded : resolve(homeDir, expanded)
        if (!entry.identityFiles.includes(resolved) && entry.identityFiles.length < 16)
          entry.identityFiles.push(resolved)
      }
    }
  }
  return entry
}

const MAX_SSH_CONFIG_BYTES = 256 * 1024

export function resolveSSHConfig(
  hostAlias: string,
  options: { configPath?: string; homeDir?: string } = {},
): SSHConfigEntry {
  const homeDir = options.homeDir ?? homedir()
  const configPath = options.configPath ?? join(homeDir, '.ssh', 'config')
  try {
    const info = statSync(configPath)
    if (!info.isFile() || info.size > MAX_SSH_CONFIG_BYTES) return { identityFiles: [], exactMatch: false }
    return parseSSHConfig(readFileSync(configPath, 'utf8'), hostAlias, homeDir)
  } catch {
    return { identityFiles: [], exactMatch: false }
  }
}

export function wellKnownMacAgentSockets(homeDir = homedir()): string[] {
  return [
    join(homeDir, 'Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock'),
    join(homeDir, '.1password/agent.sock'),
    join(homeDir, 'Library/Containers/com.maxgoedjen.Secretive.SecretAgent/Data/socket.ssh'),
  ]
}

// Windows OpenSSH and 1Password both answer on this pipe while their agent is running.
export const windowsAgentPipe = '\\\\.\\pipe\\openssh-ssh-agent'
const pipePath = (path: string) => /^[\\/]{2}[.?][\\/]pipe[\\/][^\\/]/i.test(path)

function isSocketPath(path: string): boolean {
  // Checking a pipe can use up its only free connection, so let the agent request find out.
  if (process.platform === 'win32') return pipePath(path)
  try {
    return statSync(path).isSocket()
  } catch {
    return false
  }
}

export function candidateAgentSockets(
  config?: Pick<SSHConfigEntry, 'identityAgent'>,
  env: NodeJS.ProcessEnv = process.env,
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
  checkSocket: (path: string) => boolean = isSocketPath,
): { primary: string[]; fallback: string[] } {
  if (config?.identityAgent === 'none') return { primary: [], fallback: [] }
  const primary: string[] = []
  const fallback: string[] = []
  const add = (list: string[], path?: string) => {
    if (!path || primary.includes(path) || fallback.includes(path)) return
    if (checkSocket(path)) list.push(path)
  }
  if (config?.identityAgent && config.identityAgent !== 'SSH_AUTH_SOCK') {
    add(primary, config.identityAgent)
  }
  if (env.SSH_AUTH_SOCK) add(primary, env.SSH_AUTH_SOCK)
  if (platform === 'darwin') {
    for (const sock of wellKnownMacAgentSockets(homeDir)) add(fallback, sock)
  }
  if (platform === 'win32') add(fallback, windowsAgentPipe)
  return { primary, fallback }
}

// Never enumerate or import ~/.ssh files. An agent signs with the one identity
// the user chose, and only after the server has proved the pinned host key.
class SelectedAgent extends SSH.OpenSSHAgent {
  constructor(
    private selected: string,
    socketPath: string,
  ) {
    super(socketPath)
  }
  override getIdentities(done: IdentityCallback<ParsedKey>) {
    super.getIdentities((err, keys) =>
      done(
        err,
        keys?.filter((key) => 'getPublicSSH' in key && digest(key.getPublicSSH()) === this.selected),
      ),
    )
  }
}

function readAgentIdentities(socketPath: string): Promise<SSHChallenge['keys']> {
  return new Promise<SSHChallenge['keys']>((resolveKeys) => {
    let settled = false
    const finish = (keys: SSHChallenge['keys']) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveKeys(keys)
    }
    const timer = setTimeout(() => finish([]), 1800)
    try {
      new SSH.OpenSSHAgent(socketPath).getIdentities((_, keys) => {
        finish(
          (keys ?? [])
            .filter((key): key is ParsedKey => 'getPublicSSH' in key)
            .slice(0, 40)
            .map((key) => ({ fingerprint: digest(key.getPublicSSH()), algorithm: key.type })),
        )
      })
    } catch {
      finish([])
    }
  })
}

export async function availableKeys(
  host?: string,
  options: {
    config?: SSHConfigEntry
    env?: NodeJS.ProcessEnv
    homeDir?: string
    platform?: NodeJS.Platform
    checkSocket?: (path: string) => boolean
    readSocket?: (path: string) => Promise<SSHChallenge['keys']>
  } = {},
): Promise<SSHChallenge['keys']> {
  const cfg = options.config ?? (host ? resolveSSHConfig(host) : undefined)
  const { primary, fallback } = candidateAgentSockets(
    cfg,
    options.env,
    options.homeDir,
    options.platform,
    options.checkSocket,
  )
  const reader = options.readSocket ?? readAgentIdentities
  const seen = new Map<string, SSHChallenge['keys'][number]>()
  const collect = async (paths: string[]) => {
    const groups = await Promise.all(paths.map((p) => reader(p)))
    for (const group of groups) {
      for (const item of group) {
        if (!seen.has(item.fingerprint) && seen.size < 40) seen.set(item.fingerprint, item)
      }
    }
  }
  if (primary.length) await collect(primary)
  if (!seen.size && fallback.length) await collect(fallback)
  return [...seen.values()]
}

async function findAgentSocketForKey(
  selectedFingerprint: string,
  cfg?: SSHConfigEntry,
): Promise<string | undefined> {
  const { primary, fallback } = candidateAgentSockets(cfg)
  const ordered = [...primary, ...fallback]
  if (!ordered.length) return undefined
  for (const sock of ordered) {
    const keys = await readAgentIdentities(sock)
    if (keys.some((k) => k.fingerprint === selectedFingerprint)) return sock
  }
  return ordered[0]
}

const localNetCodes = new Set(['EHOSTUNREACH', 'EPERM', 'ENETUNREACH', 'EHOSTDOWN'])
const dnsCodes = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME'])

function extractSSHCode(err: unknown, depth = 0): string | undefined {
  if (!err || typeof err !== 'object' || depth > 4) return undefined
  const e = err as { code?: unknown; cause?: unknown; errors?: unknown }
  if (typeof e.code === 'string' && e.code) return e.code
  if (e.cause) {
    const nested = extractSSHCode(e.cause, depth + 1)
    if (nested) return nested
  }
  if (Array.isArray(e.errors)) {
    for (const item of e.errors) {
      const nested = extractSSHCode(item, depth + 1)
      if (nested) return nested
    }
  }
  return undefined
}

export function classifySSHError(error: unknown, isPasswordAuth = false): string {
  const e = (error && typeof error === 'object' ? error : {}) as { level?: string; message?: string }
  if (e.level === 'client-authentication')
    return isPasswordAuth ? 'SSH did not accept this one-time password.' : refused
  const code = extractSSHCode(error)
  if (code && localNetCodes.has(code))
    return 'Could not reach the SSH service. On Mac, allow HQ in System Settings → Privacy & Security → Local Network, and check your network or VPN.'
  if (code === 'ECONNREFUSED')
    return 'The SSH service refused the connection. Check that SSH is running on this host and port.'
  if (code && dnsCodes.has(code))
    return 'Could not find the SSH host. Check the address, DNS, VPN or Tailscale connection.'
  if (code === 'ETIMEDOUT' || e.level === 'client-timeout' || /timed?\s*out/i.test(e.message ?? ''))
    return 'The SSH connection timed out. Check the host address, port and firewall.'
  return 'Could not reach the SSH service. Check the address, port and network.'
}

async function handshake(q: SSHHost, signal: AbortSignal, auth?: { login: SSHLogin; password?: string }) {
  const cfg = resolveSSHConfig(q.host)
  const connectHost = cfg.hostName ?? q.host
  const connectPort = q.port === 22 && cfg.exactMatch && cfg.port ? cfg.port : q.port
  const login = auth?.login
  let agentSocket: string | undefined
  if (login?.agentKey) {
    if (signal.aborted) throw Error(stopped)
    agentSocket = await findAgentSocketForKey(login.agentKey, cfg)
    if (signal.aborted) throw Error(stopped)
    if (!agentSocket) throw Error('Unlock your SSH agent and reconnect.')
  }
  return new Promise<{ client: Client; fingerprint: string; algorithm: string }>((resolve, reject) => {
    const client = new SSH.Client()
    let settled = false,
      fingerprint = '',
      algorithm = ''
    const finish = (error?: string) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      if (error || !auth) {
        client.destroy()
      }
      if (error) reject(Error(error))
      else resolve({ client, fingerprint, algorithm })
    }
    const abort = () => finish(stopped)
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    client.once('ready', () => finish())
    client.on('error', (e: Error & { level?: string; code?: string }) =>
      finish(classifySSHError(e, !!auth?.password)),
    )
    client.once('close', () => finish('The SSH connection closed. Check your network and try again.'))
    try {
      client.connect({
        host: connectHost,
        port: connectPort,
        username: q.user,
        readyTimeout: 16000,
        keepaliveInterval: 20000,
        keepaliveCountMax: 3,
        hostVerifier: (key: Buffer) => {
          fingerprint = digest(key)
          const size = key.length >= 4 ? key.readUInt32BE(0) : 0
          algorithm = size > 0 && size < 128 ? key.subarray(4, 4 + size).toString('ascii') : 'SSH'
          if (!auth) {
            finish()
            return false
          }
          if (fingerprint !== auth.login.fingerprint) {
            finish(changed)
            return false
          }
          return true
        },
        ...(auth?.password
          ? { password: auth.password }
          : login?.agentKey && agentSocket
            ? { agent: new SelectedAgent(login.agentKey, agentSocket) }
            : login?.privateKey
              ? { privateKey: login.privateKey }
              : {}),
      })
    } catch {
      finish('Could not open this SSH key. Reconnect with another key.')
    }
  })
}
export async function openSSH(login: SSHLogin, signal: AbortSignal) {
  return (await handshake(login, signal, { login })).client
}

async function enrollDevice(client: Client, key: string, signal: AbortSignal) {
  const abort = () => client.destroy()
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    const sftp = await new Promise<SFTPWrapper>((resolve, reject) =>
      client.sftp((err, s) => (err ? reject(err) : resolve(s))),
    )
    const stat = (path: string) =>
      new Promise<import('ssh2').Stats | undefined>((resolve, reject) =>
        sftp.lstat(path, (e, data) => {
          if (!e) resolve(data)
          else if ('code' in e && e.code === 2) resolve(undefined)
          else reject(e)
        }),
      )
    const folder = await stat('.ssh')
    if (!folder)
      await new Promise<void>((ok, fail) => sftp.mkdir('.ssh', { mode: 0o700 }, (e) => (e ? fail(e) : ok())))
    else if (!folder.isDirectory() || folder.mode & 0o022) throw Error()
    const path = '.ssh/authorized_keys'
    const file = await stat(path)
    if (file && (!file.isFile() || file.mode & 0o022)) throw Error()
    signal.throwIfAborted()
    // Only the generated public key can be appended. Never replace a file,
    // change an existing permission or interpolate a shell command.
    const data = Buffer.from('\n' + key + ' HQ-Bot\n')
    await new Promise<void>((ok, fail) =>
      sftp.appendFile(path, data, { mode: 0o600 }, (e) => (e ? fail(e) : ok())),
    )
    sftp.end()
  } catch {
    throw Error(
      signal.aborted
        ? stopped
        : 'SSH could not add this public key with SFTP. Ask the host owner to add it manually.',
    )
  } finally {
    signal.removeEventListener('abort', abort)
    client.end()
  }
}
type Pending = { view: SSHChallenge; privateKey: string; expires: number; existing?: string }

// Check a new key locally before showing its public half. ssh2 can reject
// its own freshly encoded output. Never regenerate a reviewed or saved key.
export function checkedSSHKey(saved?: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const privateKey = saved ?? SSH.utils.generateKeyPairSync('ed25519').private
    const key = SSH.utils.parseKey(privateKey)
    if (!(key instanceof Error)) return { privateKey, key }
    if (saved !== undefined) break
  }
  throw Error('Could not open this Mac’s SSH key.')
}

export class SSHSignIn {
  private pending?: Pending
  clear() {
    this.pending = undefined
  }
  async inspect(input: SSHHost, signal: AbortSignal, existing?: { id: string; login: SSHLogin }) {
    const target = validateHost(input)
    const prior = this.pending
    this.clear()
    const [{ fingerprint, algorithm }, keys] = await Promise.all([
      handshake(target, signal),
      availableKeys(target.host),
    ])
    if (signal.aborted) throw Error(stopped)
    if (
      existing &&
      (existing.login.fingerprint !== fingerprint ||
        JSON.stringify(validateHost(existing.login)) !== JSON.stringify(target))
    )
      throw Error(changed)
    const reuse =
      prior &&
      prior.expires > Date.now() &&
      prior.view.fingerprint === fingerprint &&
      JSON.stringify(prior.view.target) === JSON.stringify(target)
    const { privateKey, key } = checkedSSHKey(existing?.login.privateKey ?? (reuse ? prior.privateKey : undefined))
    const publicKey = key.type + ' ' + key.getPublicSSH().toString('base64')
    const view = { target, id: randomUUID(), fingerprint, algorithm, keys, publicKey }
    this.pending = { view, privateKey, expires: Date.now() + 15 * 60 * 1000, existing: existing?.id }
    return view
  }
  async verify(choice: SSHChoice, signal: AbortSignal) {
    const item = this.pending
    if (
      !item ||
      Date.now() > item.expires ||
      choice.id !== item.view.id ||
      choice.fingerprint !== item.view.fingerprint
    )
      throw Error('Check and confirm the SSH fingerprint again.')
    const { view, privateKey } = item
    if (choice.agentKey && !view.keys.some((k) => k.fingerprint === choice.agentKey))
      throw Error('Select a key from your SSH agent.')
    const login: SSHLogin = {
      ...view.target,
      fingerprint: view.fingerprint,
      ...(choice.agentKey ? { agentKey: choice.agentKey } : { privateKey }),
    }
    if (choice.password) {
      if (
        typeof choice.password !== 'string' ||
        choice.password.length > 4096 ||
        !choice.enroll ||
        choice.agentKey
      )
        throw Error('Confirm adding the public key on this host first.')
      const { client } = await handshake(login, signal, { login, password: choice.password })
      await enrollDevice(client, view.publicKey, signal)
    }
    if (this.pending !== item || signal.aborted) throw Error(stopped)
    return { record: { base: sshBase(login), ssh: login }, existing: item.existing }
  }
}
