import { execFile } from 'node:child_process'
import { record, string } from '../src/shared/identity'
import type { LinkBrowser } from '../src/shared/linkBrowsers'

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
  ) {}
  async list() {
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
    await this.fallback(url)
  }
}
