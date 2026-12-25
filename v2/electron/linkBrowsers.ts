import { execFile, spawn } from 'node:child_process'
import { record, string } from '../src/shared/identity'
import type { LinkBrowser } from '../src/shared/linkBrowsers'
import { powershell } from './powershell'

// macOS knows which apps open web links. A browser takes both http and https; an app that claims one site doesn't.
const script = `
ObjC.import('AppKit')
const space = $.NSWorkspace.sharedWorkspace
const apps = address => ObjC.deepUnwrap(space.URLsForApplicationsToOpenURL($.NSURL.URLWithString(address)).valueForKey('path')) || []
const plain = apps('http://example.com')
JSON.stringify(apps('https://example.com').filter(path => plain.includes(path)).map(path => {
  const bundle = $.NSBundle.bundleWithPath(path)
  const read = key => ObjC.unwrap(bundle.objectForInfoDictionaryKey(key))
  return { id: ObjC.unwrap(bundle.bundleIdentifier), name: read('CFBundleName') || read('CFBundleDisplayName') || path.split('/').pop().replace(/\\.app$/, '') }
}))`
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/.test(id)
// Windows keeps the same list for its own default apps page. Its ids can hold spaces, such as Google Chrome.
const windowsScript = `$found = foreach ($root in 'HKCU:', 'HKLM:') {
  Get-ChildItem "$root\\SOFTWARE\\Clients\\StartMenuInternet" -ErrorAction SilentlyContinue | ForEach-Object {
    [pscustomobject]@{ id = $_.PSChildName; name = $_.GetValue('')
      command = (Get-ItemProperty "$($_.PSPath)\\shell\\open\\command" -ErrorAction SilentlyContinue).'(default)' }
  }
}
ConvertTo-Json -Compress @($found)`
const windowsId = (id: unknown): id is string => typeof id === 'string' && /^[\w][\w .()-]{0,254}$/.test(id)
export function readWindowsBrowsers(output: string) {
  let rows: unknown
  try {
    rows = JSON.parse(output)
  } catch {
    return []
  }
  const seen = new Set<string>()
  return (Array.isArray(rows) ? rows : [rows]).slice(0, 60).flatMap((raw) => {
    const { id, name, command } = record(raw)
    const program = /^"([^"]+\.exe)"|^(\S.*?\.exe)(?=\s|$)/i.exec(string(command))
    const file = program?.[1] ?? program?.[2]
    const label = string(name).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 60)
    // Internet Explorer is still listed on PCs that no longer have it.
    if (!windowsId(id) || !label || !file || !/^[a-z]:\\/i.test(file) || seen.has(id) || /^iexplore/i.test(id)) return []
    seen.add(id)
    return [{ id, name: label, file }]
  })
}
const start = (file: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })

export function readBrowsers(output: string): LinkBrowser[] {
  let rows: unknown
  try {
    rows = JSON.parse(output)
  } catch {
    return []
  }
  const seen = new Set<string>()
  return (Array.isArray(rows) ? rows : []).slice(0, 60).flatMap((raw) => {
    const { id, name } = record(raw)
    const label = string(name)
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .trim()
      .slice(0, 60)
    if (!validId(id) || !label || seen.has(id)) return []
    seen.add(id)
    return [{ id, name: label }]
  })
}
type Run = (file: string, args: string[]) => Promise<string>
const run: Run = (file, args) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { timeout: 10000, maxBuffer: 1 << 20 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    ),
  )

export class LinkBrowsers {
  constructor(
    private fallback: (url: string) => Promise<void>,
    private exec: Run = run,
    private windows = { read: () => powershell(windowsScript, {}, 10_000), start },
  ) {}
  private files = new Map<string, string>()
  async list(): Promise<LinkBrowser[]> {
    if (process.platform === 'win32') {
      const found = readWindowsBrowsers(await this.windows.read().catch(() => ''))
      this.files = new Map(found.map(({ id, file }) => [id, file]))
      return found.map(({ id, name }) => ({ id, name }))
    }
    if (process.platform !== 'darwin') return []
    return readBrowsers(
      await this.exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script]).catch(() => ''),
    )
  }
  /** The chosen browser, or the default one when it was removed or refuses. A click always opens the page somewhere. */
  async open(url: string, browser?: unknown) {
    if (process.platform === 'darwin' && validId(browser))
      try {
        await this.exec('/usr/bin/open', ['-b', browser, url])
        return
      } catch {
        /* The default browser takes it. */
      }
    if (process.platform === 'win32' && windowsId(browser) && /^https?:\/\//i.test(url))
      try {
        if (!this.files.has(browser)) await this.list()
        const file = this.files.get(browser)
        if (file) {
          await this.windows.start(file, [url])
          return
        }
      } catch {
        this.files.clear()
      }
    await this.fallback(url)
  }
}
