import { say } from './dialogText'
import type { AutoUpdater, Dialog, MenuItem } from 'electron'
import type { HostInfo } from '../src/shared/types'
import { updaterFailure, type UpdaterFailure } from './updaterFailures'

const itemId = 'beta-updates'
const idleLabel = 'Check for Updates…'
const feedOrigin = 'https://gethqapp.com'
const versionPattern = /^2\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
export type UpdateManifest = { name: string; url: string; sha256?: string; size?: number }

// What differs between the platforms: where to ask, which file to expect and how to fetch it.
export type UpdateChannel = {
  path: string
  file: (version: string) => string
  failed: string
  restart: string
  digest?: boolean
  download: (manifest: UpdateManifest, feedUrl: string) => void
}

const maxManifestBytes = 64 * 1024
const maxUpdateBytes = 512 * 1024 * 1024

export function parseBetaVersion(raw: unknown): [number, number, number] | undefined {
  if (typeof raw !== 'string') return
  const match = versionPattern.exec(raw.trim())
  if (!match) return
  return [2, Number(match[1]), Number(match[2])]
}

export function isNewerBetaVersion(candidate: unknown, current: unknown): boolean {
  const next = parseBetaVersion(candidate)
  const base = parseBetaVersion(current)
  if (!next || !base) return false
  return next[1] > base[1] || (next[1] === base[1] && next[2] > base[2])
}

const macFile = (version: string, arch = process.arch) => 'HQ-2-Preview-' + version + '-' + arch + '.zip'

// Squirrel verifies the replacement against the running app's signing requirement.
export function macChannel(updater: Pick<AutoUpdater, 'setFeedURL' | 'checkForUpdates'>, arch = process.arch): UpdateChannel {
  if (arch !== 'arm64' && arch !== 'x64') throw Error('Unsupported Mac architecture.')
  let configured = false
  return {
    path: arch === 'x64' ? 'mac/x64' : 'mac/arm64',
    file: (version) => macFile(version, arch),
    failed: 'Check your connection and make sure HQ 2 Preview is in Applications. Try again or download the latest beta from gethqapp.com/beta.',
    restart: 'Finish any work and quit the separate Workspace app before restarting. If you choose Later, the update installs when you quit HQ 2 Preview.',
    download(_manifest, url) {
      if (!configured) {
        updater.setFeedURL({ url })
        configured = true
      }
      updater.checkForUpdates()
    },
  }
}

export function windowsChannel(arch: string, download: (manifest: UpdateManifest) => void): UpdateChannel {
  return {
    path: 'windows/' + arch,
    file: (version) => 'HQ-2-Preview-' + version + '-' + arch + '-setup.exe',
    failed: 'Check your connection. Try again or download the latest beta from gethqapp.com/beta.',
    restart: 'Finish any work before restarting. If you choose Later, the update installs when you quit HQ 2 Preview.',
    digest: true,
    download,
  }
}

export function validateBetaManifest(
  raw: unknown,
  currentVersion: string,
  file: UpdateChannel['file'] = macFile,
  digest = false,
): UpdateManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid update manifest.')
  const data = raw as Record<string, unknown>
  const name = typeof data.name === 'string' ? data.name : ''
  if (!versionPattern.test(name) || !isNewerBetaVersion(name, currentVersion))
    throw Error('Unexpected update version.')
  const expectedUrl = feedOrigin + '/beta/' + file(name)
  if (data.url !== expectedUrl) throw Error('Unexpected update download location.')
  if (digest && (data.sha256 === undefined || data.size === undefined)) throw Error('Missing update digest.')
  if (data.sha256 !== undefined && (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256)))
    throw Error('Invalid update digest.')
  if (
    data.size !== undefined &&
    (typeof data.size !== 'number' || !Number.isSafeInteger(data.size) || data.size <= 0 || data.size > maxUpdateBytes)
  )
    throw Error('Invalid update size.')
  return { name, url: expectedUrl, sha256: data.sha256, size: data.size }
}

const cleanCopy = (value: string) =>
  value
    .replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, 64)

async function readBoundedText(response: Response, limit: number) {
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > limit) {
    void response.body?.cancel().catch(() => {})
    throw Error('Update manifest is too large.')
  }
  if (!response.body) {
    const text = await response.text()
    if (Buffer.byteLength(text) > limit) throw Error('Update manifest is too large.')
    return text
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => {})
        throw Error('Update manifest is too large.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

// Only the signed Mac beta wires up Squirrel. Keep the channel explicit so
// standalone builds can omit its code while sharing the Windows update logic.
export function betaUpdates(
  updater: Pick<AutoUpdater, 'on' | 'quitAndInstall'>,
  channel: UpdateChannel,
  dialog: Pick<Dialog, 'showMessageBox'>,
  version: string,
  item: (id: string) => Pick<MenuItem, 'label' | 'enabled'> | null | undefined,
  notify?: (phase: HostInfo['appUpdate']) => void,
  load: typeof fetch = fetch,
  record?: (failure: UpdaterFailure) => void,
) {
  // Focus, pins and active gateways can all replace the native application menu.
  // Keep the state here so a new item starts in the same phase as the old one.
  let state = { label: idleLabel, enabled: true }
  let manual = false
  let ready = ''
  let expectedVersion = ''
  let prompting = false
  let phase: HostInfo['appUpdate']
  let flight = 0
  let step: UpdaterFailure['phase'] = 'checking'

  function status(label: string, working = false, next?: HostInfo['appUpdate']) {
    state = { label, enabled: !working }
    const menu = item(itemId)
    if (menu) Object.assign(menu, state)
    if (phase !== next) {
      phase = next
      notify?.(phase)
    }
  }

  function upToDate() {
    expectedVersion = ''
    status(idleLabel)
    if (manual) {
      void dialog.showMessageBox({
        type: 'info',
        noLink: true,
        message: say('You’re up to date'),
        detail: say('HQ 2 Preview %@ is the latest beta.', cleanCopy(version)),
      })
    }
    manual = false
  }

  // Electron emits (Error, message). On macOS the NSError code and domain are
  // properties of the Error. The dialog stays generic, so keep the cause here.
  function failed(error?: unknown, message?: string) {
    try { record?.(updaterFailure(version, step, error, message)) } catch { /* Recovery must remain usable. */ }
    expectedVersion = ''
    status(idleLabel)
    if (manual) {
      void dialog.showMessageBox({
        type: 'warning',
        noLink: true,
        message: say('Couldn’t update HQ 2 Preview'),
        detail:
          say(channel.failed),
      })
    }
    manual = false
  }

  async function restart() {
    if (prompting) return
    prompting = true
    try {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        noLink: true,
        message: say('HQ 2 Preview %@ is ready', cleanCopy(ready)),
        detail:
          say(channel.restart),
        buttons: [say('Restart and Install'), say('Later')],
        defaultId: 1,
        cancelId: 1,
      })
      if (response === 0) updater.quitAndInstall()
    } finally {
      prompting = false
    }
  }

  updater.on('error', failed)
  updater.on('update-not-available', upToDate)
  updater.on('update-available', () => {
    step = 'downloading'
    status('Downloading Update…', true, 'downloading')
  })
  updater.on('update-downloaded', (_event, _notes, name) => {
    const label = typeof name === 'string' ? name.trim() : ''
    if (!expectedVersion || !versionPattern.test(label) || !isNewerBetaVersion(label, version) || label !== expectedVersion) {
      failed(Error('Downloaded update has an unexpected version.'))
      return
    }
    ready = label
    expectedVersion = ''
    manual = false
    status('Restart to Update…', false, 'ready')
    void restart()
  })

  async function check(interactive = true) {
    if (!state.enabled) return
    if (ready) {
      if (interactive) void restart()
      return
    }
    manual = interactive
    step = 'checking'
    if (!parseBetaVersion(version)) {
      failed(Error('This version cannot check for updates.'))
      return
    }
    const feedUrl = feedOrigin + '/beta/' + channel.path + '/' + version
    const current = ++flight
    status('Checking for Updates…', true)
    try {
      const response = await load(feedUrl, {
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(20_000),
      })
      if (flight !== current) return
      if (response.status === 204) {
        void response.body?.cancel().catch(() => {})
        upToDate()
        return
      }
      if (!response.ok || response.redirected) {
        void response.body?.cancel().catch(() => {})
        failed(Error('Update feed returned HTTP ' + response.status + '.'))
        return
      }
      const text = await readBoundedText(response, maxManifestBytes)
      if (flight !== current) return
      const manifest = validateBetaManifest(JSON.parse(text), version, channel.file, channel.digest)
      expectedVersion = manifest.name
      channel.download(manifest, feedUrl)
    } catch (error) {
      if (flight === current) failed(error)
    }
  }

  return {
    check,
    get phase() { return phase },
    review: () => phase === 'ready' ? restart() : undefined,
    menuItem: () => ({ id: itemId, ...state, click: () => void check() }),
  }
}
