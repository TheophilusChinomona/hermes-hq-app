import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateManifest } from './betaUpdates'
import { powershell } from './powershell'

const stallMs = 60_000

// The packaging script marks a signed build. An unsigned one has nothing to compare a download with, so it never updates.
export function acceptsUpdates(appPath: string, read: (path: string) => string = (path) => readFileSync(path, 'utf8')) {
  try {
    return JSON.parse(read(join(appPath, 'package.json'))).updates === true
  } catch {
    return false
  }
}

// Same publisher as the running app, still valid, and really the version the feed promised rather than an older one.
const signatureCheck = `$own = Get-AuthenticodeSignature -LiteralPath $env:HQ_OWN
$new = Get-AuthenticodeSignature -LiteralPath $env:HQ_NEW
$version = (Get-Item -LiteralPath $env:HQ_NEW).VersionInfo.ProductVersion.Trim()
if ($own.Status -eq 'Valid' -and $new.Status -eq 'Valid' -and $version -ceq $env:HQ_VERSION -and
    $own.SignerCertificate.Subject -ceq $new.SignerCertificate.Subject) { 'trusted' } else { 'refused' }`

export const samePublisher = (own: string, file: string, version: string) =>
  powershell(signatureCheck, { HQ_OWN: own, HQ_NEW: file, HQ_VERSION: version })
    .then((answer) => answer === 'trusted', () => false)

export const installerArguments = (reopen: boolean) =>
  ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', ...(reopen ? ['/REOPEN'] : [])]

type Options = {
  folder: string
  exe: string
  load: typeof fetch
  quit: () => void
  trusted?: typeof samePublisher
  run?: (file: string, args: string[]) => void
}

function runDetached(file: string, args: string[]) {
  const child = spawn(file, args, { detached: true, stdio: 'ignore' })
  child.on('error', () => console.warn('Could not start the update installer.'))
  child.unref()
}

// Electron's own updater on Windows needs Squirrel. This one downloads HQ's installer and speaks the same events.
export class WindowsUpdater extends EventEmitter {
  private file = ''
  private reopen = false
  constructor(private options: Options) {
    super()
  }
  // Installers from earlier updates. The one that just ran may still be closing, so it can wait for the next time.
  tidy() {
    if (this.file) return
    try {
      for (const name of readdirSync(this.options.folder))
        try { rmSync(join(this.options.folder, name), { force: true }) } catch { /* Still in use. */ }
    } catch { /* Nothing was downloaded yet. */ }
  }
  async download(manifest: UpdateManifest) {
    const { folder, exe, load, trusted = samePublisher } = this.options
    const file = join(folder, manifest.url.slice(manifest.url.lastIndexOf('/') + 1))
    this.emit('update-available')
    try {
      this.tidy()
      mkdirSync(folder, { recursive: true })
      await fetchFile(manifest, file, load)
      if (!(await trusted(exe, file, manifest.name))) throw Error('The update is not signed by the same publisher.')
      this.file = file
      this.emit('update-downloaded', {}, '', manifest.name)
    } catch (error) {
      try { rmSync(file, { force: true }) } catch { /* Removed before the next download. */ }
      this.emit('error', error)
    }
  }
  quitAndInstall() {
    this.reopen = true
    this.options.quit()
  }
  // Someone chose to keep working. The update still installs whenever HQ quits, without opening it again.
  stay() {
    this.reopen = false
  }
  installOnQuit() {
    if (!this.file) return
    const { run = runDetached } = this.options
    run(this.file, installerArguments(this.reopen))
    this.file = ''
  }
}

async function fetchFile(manifest: UpdateManifest, file: string, load: typeof fetch) {
  const { url, sha256, size } = manifest
  if (!sha256 || !size) throw Error('The update has no digest.')
  const stop = new AbortController()
  let stalled = setTimeout(() => stop.abort(), stallMs)
  const target = await open(file, 'w', 0o600)
  try {
    const response = await load(url, {
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal,
    })
    if (!response.ok || !response.body) throw Error('Could not download the update.')
    const hash = createHash('sha256')
    const reader = response.body.getReader()
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      clearTimeout(stalled)
      stalled = setTimeout(() => stop.abort(), stallMs)
      total += value.byteLength
      if (total > size) {
        void reader.cancel().catch(() => {})
        throw Error('The update is larger than expected.')
      }
      hash.update(value)
      await target.writeFile(value)
    }
    if (total !== size || hash.digest('hex') !== sha256) throw Error('The update does not match its digest.')
  } finally {
    clearTimeout(stalled)
    await target.close()
  }
}

