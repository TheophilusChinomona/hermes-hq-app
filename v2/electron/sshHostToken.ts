import { createHash } from 'node:crypto'
import type { Client, SFTPWrapper, Stats } from 'ssh2'
import { record } from '../src/shared/identity'

// Hermes 1.0.8 and later keep the session token out of every page. The running
// dashboard leaves it in a file only its own OS user can read, so an SSH login
// as that user proves the same authority. Never log or report the contents.
const FOLDER = '.local/state/hermes/gateway-locks'
const ROLES = ['serve', 'desktop-serve'] as const
const PROTOCOL = 1
const RECORD_BYTES = 32 * 1024
const TOKEN_BYTES = 1024
const TIMEOUT = 10000
type HostFiles = { record: string; token: string }

export function hostToken(files: HostFiles, port: number) {
  let entry: Record<string, unknown>
  try {
    entry = record(JSON.parse(files.record.replace(/^\ufeff/, '')))
  } catch {
    return
  }
  const token = files.token.replace(/^\ufeff/, '').trim()
  if (entry.protocolVersion !== PROTOCOL || entry.port !== port || !/^[\x21-\x7e]{8,512}$/.test(token)) return
  if (createHash('sha256').update(token).digest('hex').slice(0, 16) !== entry.tokenFingerprint) return
  return token
}

async function overSFTP(client: Client, signal: AbortSignal): Promise<HostFiles[]> {
  const sftp = await new Promise<SFTPWrapper>((resolve, reject) =>
    client.sftp((error, session) => {
      if (error) reject(error)
      else if (signal.aborted) {
        session.end()
        reject(Error())
      } else resolve(session)
    }),
  )
  const end = () => sftp.end()
  signal.addEventListener('abort', end, { once: true })
  const read = async (path: string, limit: number) => {
    const stat = await new Promise<Stats>((resolve, reject) =>
      sftp.lstat(path, (error, value) => (error ? reject(error) : resolve(value))),
    )
    if (!stat.isFile() || stat.size > limit || stat.mode & 0o077) throw Error()
    return new Promise<string>((resolve, reject) =>
      sftp.readFile(path, (error, data) =>
        error || data.byteLength > limit ? reject(error ?? Error()) : resolve(data.toString('utf8')),
      ),
    )
  }
  try {
    const found: HostFiles[] = []
    for (const role of ROLES) {
      const path = `${FOLDER}/host-${role}`
      try {
        found.push({ record: await read(path + '.json', RECORD_BYTES), token: await read(path + '.token', TOKEN_BYTES) })
      } catch {
        if (signal.aborted) break
      }
    }
    return found
  } finally {
    signal.removeEventListener('abort', end)
    end()
  }
}

// One constant command for hosts without SFTP or with a moved state folder. It
// holds no input from HQ, and sh keeps it the same under any login shell.
const MARK = '@hq-host-file@'
export const HOST_FILE_COMMAND =
  "sh -c 'd=$HERMES_GATEWAY_LOCK_DIR; if [ -z \"$d\" ]; then case \"$XDG_STATE_HOME\" in /*) s=$XDG_STATE_HOME;; *) s=$HOME/.local/state;; esac; d=$s/hermes/gateway-locks; fi; " +
  'for r in serve desktop-serve; do for k in json token; do f=$d/host-$r.$k; ' +
  'if [ -f "$f" ] && [ ! -h "$f" ] && [ -O "$f" ] && [ -z "$(find "$f" -prune \\( -perm -040 -o -perm -020 -o -perm -004 -o -perm -002 \\))" ]; ' +
  `then echo; echo "${MARK}$r.$k"; head -c ${RECORD_BYTES} "$f"; fi; done; done; echo; echo "${MARK}"'`

export function parseHostFiles(output: string): HostFiles[] {
  const parts = new Map<string, string>()
  for (const part of output.split('\n' + MARK).slice(1)) {
    const line = part.indexOf('\n')
    if (line > 0) parts.set(part.slice(0, line).trim(), part.slice(line + 1))
  }
  return ROLES.flatMap((role) => {
    const entry = parts.get(role + '.json'),
      token = parts.get(role + '.token')
    return entry && token ? [{ record: entry, token }] : []
  })
}

function overCommand(client: Client, signal: AbortSignal) {
  return new Promise<HostFiles[]>((resolve, reject) => {
    if (signal.aborted) return reject(Error())
    client.exec(HOST_FILE_COMMAND, (error, channel) => {
      if (error) return reject(error)
      const chunks: Buffer[] = []
      let size = 0
      const stop = () => channel.destroy()
      signal.addEventListener('abort', stop, { once: true })
      channel.on('error', () => {})
      channel.stderr.resume()
      channel.on('data', (chunk: Buffer) => {
        size += chunk.byteLength
        if (size > (RECORD_BYTES + TOKEN_BYTES) * 2 + 8192) stop()
        else chunks.push(chunk)
      })
      channel.once('close', () => {
        signal.removeEventListener('abort', stop)
        resolve(signal.aborted ? [] : parseHostFiles(Buffer.concat(chunks).toString('utf8')))
      })
      channel.end()
      if (signal.aborted) stop()
    })
  })
}

// SFTP needs no shell but sees only the usual folder. A refused token can come
// from a leftover file there, so after one ask the host for its folder first.
export async function readHostToken(client: Client, port: number, signal: AbortSignal, refused = '') {
  let leftover: string | undefined
  for (const read of refused ? [overCommand, overSFTP] : [overSFTP, overCommand]) {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)])
    const files = await new Promise<HostFiles[]>((resolve) => {
      limit.addEventListener('abort', () => resolve([]), { once: true })
      Promise.resolve()
        .then(() => read(client, limit))
        .then(resolve, () => resolve([]))
    })
    for (const file of files) {
      const token = hostToken(file, port)
      if (token && token !== refused) return token
      leftover ??= token
    }
    if (signal.aborted) return
  }
  return leftover
}
