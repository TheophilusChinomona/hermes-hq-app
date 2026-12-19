import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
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

// Never enumerate or import ~/.ssh files. An agent signs with the one identity
// the user chose, and only after the server has proved the pinned host key.
class SelectedAgent extends SSH.OpenSSHAgent {
  constructor(private selected: string) {
    super(process.env.SSH_AUTH_SOCK!)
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
function availableKeys() {
  return new Promise<SSHChallenge['keys']>((resolve) => {
    if (!process.env.SSH_AUTH_SOCK) return resolve([])
    const timer = setTimeout(() => resolve([]), 1800)
    new SSH.OpenSSHAgent(process.env.SSH_AUTH_SOCK).getIdentities((_, keys) => {
      clearTimeout(timer)
      resolve(
        (keys ?? [])
          .filter((key): key is ParsedKey => 'getPublicSSH' in key)
          .slice(0, 40)
          .map((key) => ({ fingerprint: digest(key.getPublicSSH()), algorithm: key.type })),
      )
    })
  })
}

function handshake(q: SSHHost, signal: AbortSignal, auth?: { login: SSHLogin; password?: string }) {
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
    client.on('error', (e: Error & { level?: string }) =>
      finish(
        e.level === 'client-authentication'
          ? auth?.password
            ? 'SSH did not accept this one-time password.'
            : refused
          : 'Could not reach the SSH service. Check the address, port and network.',
      ),
    )
    client.once('close', () => finish('The SSH connection closed. Check your network and try again.'))
    const login = auth?.login
    if (login?.agentKey && !process.env.SSH_AUTH_SOCK) return finish('Unlock your SSH agent and reconnect.')
    try {
      client.connect({
        host: q.host,
        port: q.port,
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
          : login?.agentKey
            ? { agent: new SelectedAgent(login.agentKey) }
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
    const [{ fingerprint, algorithm }, keys] = await Promise.all([handshake(target, signal), availableKeys()])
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
