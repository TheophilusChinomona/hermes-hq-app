/**
 * A disposable copy of a built HQ.app for live tests.
 *
 * macOS can reopen an app by its bundle identifier, without this run's
 * arguments, settings or guard: the Shortcuts service did so when HQ closed
 * while its entries were being refreshed. In the copy, the program macOS
 * starts only refuses and exits. The real program has another name, which only
 * the runner uses. The copy has its own identifier, so macOS cannot pick the
 * signed app instead, and it leaves out the Shortcuts entries that caused the
 * reopen. HQ's code, app.asar, is byte-identical to the signed build.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const sha = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex')

export type LiveApp = { original: string; bundle: string; executable: string; refusals: string; build: string; asar: string }

export async function prepareApp(source: string): Promise<LiveApp> {
  const original = await realpath(source)
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', original])
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-live-app-')))
  const bundle = join(dir, 'HQ Live Test.app')
  await run('/bin/cp', ['-Rc', original, bundle])
  const plist = join(bundle, 'Contents/Info.plist')
  const get = async (key: string) => (await run('/usr/bin/plutil', ['-extract', key, 'raw', plist])).stdout.trim()
  const name = await get('CFBundleExecutable')
  const programs = join(bundle, 'Contents/MacOS')
  const executable = join(programs, name + '-live')
  const refusals = join(dir, 'refused-launches.log')
  const shQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
  await rename(join(programs, name), executable)
  await writeFile(join(programs, name), `#!/bin/sh\necho "refused $(date '+%T') pid $$ parent $PPID" >> ${shQuote(refusals)}\nexit 78\n`, { mode: 0o755 })
  await run('/usr/bin/plutil', ['-replace', 'CFBundleIdentifier', '-string', (await get('CFBundleIdentifier')) + '.livetest', plist])
  await run('/usr/bin/plutil', ['-replace', 'SUEnableAutomaticChecks', '-bool', 'NO', plist])
  // Nothing on this Mac may route a link, file, share or alert to the copy.
  for (const key of ['CFBundleURLTypes', 'CFBundleDocumentTypes', 'SUFeedURL'])
    await run('/usr/bin/plutil', ['-remove', key, plist]).catch(() => {})
  for (const part of ['PlugIns', 'embedded.provisionprofile', 'Resources/Metadata.appintents'])
    await rm(join(bundle, 'Contents', part), { recursive: true, force: true })
  await run('/usr/bin/codesign', ['--force', '--sign', '-', executable])
  await run('/usr/bin/codesign', ['--force', '--sign', '-', bundle])
  await run('/usr/bin/codesign', ['--verify', '--strict', bundle])
  const asar = await sha(join(bundle, 'Contents/Resources/app.asar'))
  if (asar !== (await sha(join(original, 'Contents/Resources/app.asar')))) throw Error('The copy does not contain the same HQ code.')
  return { original, bundle, executable, refusals, build: `${await get('CFBundleShortVersionString')} (${await get('CFBundleVersion')})`, asar }
}

/** HQ programs from either bundle that this process did not start itself. */
export async function strangers(app: Pick<LiveApp, 'original' | 'bundle' | 'refusals'>, owner = process.pid) {
  const { stdout } = await run('/bin/ps', ['-axww', '-o', 'pid=,ppid=,args='], { maxBuffer: 64_000_000 })
  const found = stdout.split('\n').flatMap((line) => {
    // The refusing program can be seen here for a moment before it exits.
    const [, pid, parent, args] = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/) ?? []
    const ours = args && [app.original, app.bundle].some((bundle) => args.includes(bundle + '/Contents/MacOS/'))
    return ours && Number(parent) !== owner && Number(pid) !== owner ? [`HQ process ${pid} was started outside this run (parent ${parent}): ${args.slice(0, 200)}`] : []
  })
  if (existsSync(app.refusals)) found.unshift('macOS tried to reopen the test app and was refused: ' + readFileSync(app.refusals, 'utf8').trim())
  return found
}

/** Watches for a second HQ. The first sighting calls `onFound` once. */
export function watch(app: LiveApp, onFound: (reason: string) => void) {
  let reason: string | undefined, over = false
  const look = async () => {
    // A failed look is a failed watch, never a clean result.
    const [found] = await strangers(app).catch((error) => ['The process check failed: ' + error])
    if (found && !reason) onFound((reason = found))
  }
  const loop = (async () => {
    while (!over) {
      await look()
      await new Promise((done) => setTimeout(done, 250))
    }
  })()
  return {
    get reason() { return reason },
    /** A fresh look. Throws if a second HQ was ever seen. */
    async check() {
      await look()
      if (reason) throw Error(reason)
    },
    /** macOS reopens an app after it closes, so keep looking for a while. */
    async finish(settle = 6000) {
      await new Promise((done) => setTimeout(done, settle))
      over = true
      await loop
      await look()
      // The first sighting stopped the run. Report everything seen by its end.
      const all = reason ? await strangers(app).catch(() => []) : []
      return reason && [...new Set([reason, ...all])].join('; ')
    },
  }
}
